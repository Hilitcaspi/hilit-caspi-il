import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { eq, getTableName } from "drizzle-orm";
import { lifecycleRunClaims, singles } from "../drizzle/schema";
import { PERMANENTLY_BLOCKED_EMAILS } from "./brevo";
import {
  createProfileSelfPauseRouter,
  invalidateProfileSelfPause,
} from "./profileSelfPauseRouter";

const input = { email: "synthetic@example.test", token: "a".repeat(64) };
const operation = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const profile = (extra: Record<string, unknown> = {}) => ({
  id: 7,
  email: input.email,
  questionnaireToken: input.token,
  isActive: true,
  isPaid: true,
  isSeed: false,
  questionnaireCompletedAt: 500,
  age: 35,
  city: "בדיקה",
  consentMatchmaking: true,
  consentDataSharing: true,
  consentEmailMarketing: false,
  subscriptionStatus: "active",
  subscriptionCancelledAt: null,
  updatedAt: 1000,
  market: "il",
  country: "IL",
  ...extra,
});
const dialect = new MySqlDialect();

/** External DB stand-in, not a service stub. Executes actual Drizzle predicates,
 * serializes transactions, implements primary-key uniqueness, rollback and row locks.
 * The production router and all its ownership/marker/write/read logic execute unchanged.
 */
function database(initial = [profile()]) {
  let store: Record<string, any[]> = {
    singles: structuredClone(initial),
    lifecycle_run_claims: [],
    matches: [{ id: 1, status: "matched", singleAId: 7 }],
    plus_pilot_members: [{ singleId: 7, billingStatus: "active" }],
    matchmaking_answers: [{ singleId: 7, answersJson: "private" }],
  };
  let queue = Promise.resolve();
  const trace: Array<{ op: string; table: string; data?: any }> = [];
  const faults = {
    fail: "",
    drop: "",
    casMismatch: false,
    failCommit: false,
    corruptFresh: false,
  };
  let started: (() => void) | undefined;
  function filtered(rows: any[], expression?: any) {
    if (!expression) return rows;
    const query = dialect.sqlToQuery(expression);
    const predicates = [
      ...query.sql.matchAll(
        /(?:LOWER\(TRIM\(`[^`]+`\.`([^`]+)`\)\)|`[^`]+`\.`([^`]+)`) = \?/g
      ),
    ];
    if (predicates.length !== query.params.length)
      throw new Error(`Unsupported mock predicate ${query.sql}`);
    return rows.filter(row =>
      predicates.every((match, index) => {
        const column = match[1] || match[2];
        const key = column.replace(/_([a-z])/g, (_, letter: string) =>
          letter.toUpperCase()
        );
        const value = match[1]
          ? String(row[key] ?? "")
              .trim()
              .toLowerCase()
          : row[key];
        return value === query.params[index];
      })
    );
  }
  async function transaction<T>(work: (tx: any) => Promise<T>) {
    let release!: () => void;
    const preceding = queue;
    queue = new Promise<void>(resolve => {
      release = resolve;
    });
    await preceding;
    const snapshot = structuredClone(store);
    started?.();
    started = undefined;
    function check(op: string, table: string) {
      if (faults.fail === `${op}:${table}`)
        throw new Error("secret SQL and credentials must not escape");
    }
    const tx: any = {
      select: (columns?: Record<string, any>) => ({
        from: (table: any) => {
          const name = getTableName(table);
          let condition: any,
            count = Infinity;
          const execute = () => {
            trace.push({ op: "select", table: name });
            check("select", name);
            let rows = filtered(snapshot[name], condition)
              .slice(0, count)
              .map(row => {
                if (!columns) return { ...row };
                return Object.fromEntries(
                  Object.entries(columns).map(([alias, column]) => [
                    alias,
                    row[column.name],
                  ])
                );
              });
            if (
              faults.corruptFresh &&
              name === "singles" &&
              trace.some(x => x.op === "update")
            )
              rows = rows.map(row => ({ ...row, consentEmailMarketing: true }));
            return rows;
          };
          const builder: any = {
            where: (value: any) => {
              condition = value;
              return builder;
            },
            limit: (value: number) => {
              count = value;
              return builder;
            },
            for: (lock: string) => {
              trace.push({ op: `lock:${lock}`, table: name });
              return builder;
            },
            then: (resolve: any, reject: any) =>
              Promise.resolve().then(execute).then(resolve, reject),
          };
          return builder;
        },
      }),
      update: (table: any) => ({
        set: (patch: any) => ({
          where: async (condition: any) => {
            const name = getTableName(table);
            trace.push({ op: "update", table: name, data: patch });
            check("update", name);
            if (faults.casMismatch && name === "singles")
              snapshot.singles[0].updatedAt++;
            const rows = filtered(snapshot[name], condition);
            if (faults.drop !== `update:${name}`)
              rows.forEach(row => Object.assign(row, patch));
            return [{ affectedRows: rows.length }];
          },
        }),
      }),
      insert: (table: any) => ({
        values: async (value: any) => {
          const name = getTableName(table);
          trace.push({ op: "insert", table: name, data: value });
          check("insert", name);
          if (snapshot[name].some(row => row.runKey === value.runKey))
            throw new Error("duplicate primary key");
          if (faults.drop !== `insert:${name}`)
            snapshot[name].push({ ...value });
          return [{ affectedRows: 1 }];
        },
      }),
    };
    try {
      const result = await work(tx);
      if (faults.failCommit) throw new Error("commit failed with secret");
      store = snapshot;
      return result;
    } finally {
      release();
    }
  }
  return {
    db: { transaction },
    faults,
    trace,
    rows: () => structuredClone(store),
    nextTransaction: () =>
      new Promise<void>(resolve => {
        started = resolve;
      }),
    patch: (patch: Record<string, unknown>) =>
      Object.assign(store.singles[0], patch),
    markers: (rows: any[]) => {
      store.lifecycle_run_claims = structuredClone(rows);
    },
  };
}
function setup(extra: Record<string, unknown> = {}) {
  const memory = database([profile(extra)]);
  const caller = createProfileSelfPauseRouter({
    getDb: async () => memory.db as any,
    now: () => 2000,
  }).createCaller({} as any);
  const state = () => caller.getState(input);
  const change = (
    action: "pause" | "resume",
    expectedRevision: string,
    n = 1,
    extraInput: Record<string, unknown> = {}
  ) =>
    caller.change({
      ...input,
      action,
      expectedRevision,
      operationId: operation(n),
      confirmation: true,
      ...extraInput,
    });
  const pause = async (n = 1) => change("pause", (await state()).revision, n);
  return { ...memory, caller, state, change, pause };
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("provider calls forbidden");
    })
  );
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("profile self pause: actual public router + transactional external DB", () => {
  it("pauses and resumes persistently, touching only activity and timestamp plus isolated proof/receipts", async () => {
    const h = setup();
    const original = h.rows();
    const first = await h.state();
    expect(first).toMatchObject({
      status: "active",
      canPause: true,
      canResume: false,
    });
    const paused = await h.pause();
    expect(paused).toMatchObject({
      status: "self_paused",
      canPause: false,
      canResume: true,
    });
    expect(h.rows().singles[0]).toEqual({
      ...original.singles[0],
      isActive: false,
      updatedAt: 2000,
    });
    const marker = h
      .rows()
      .lifecycle_run_claims.find(
        row => row.runKey === "profile-self-pause:v1:7"
      );
    expect(JSON.parse(marker.resultJson)).toMatchObject({
      kind: "profile_self_pause",
      state: "paused",
    });
    expect(marker.resultJson).not.toContain(input.token);
    expect(marker.resultJson).not.toContain(input.email);
    const resumed = await h.change("resume", paused.revision, 2);
    expect(resumed).toMatchObject({
      status: "active",
      canResume: false,
      canPause: true,
    });
    expect(h.rows().singles[0]).toEqual({
      ...original.singles[0],
      updatedAt: 2001,
    });
    expect(h.rows().matches).toEqual(original.matches);
    expect(h.rows().plus_pilot_members).toEqual(original.plus_pilot_members);
    expect(h.rows().matchmaking_answers).toEqual(original.matchmaking_answers);
    const restarted = createProfileSelfPauseRouter({
      getDb: async () => h.db as any,
    }).createCaller({} as any);
    expect(await restarted.getState(input)).toEqual(resumed);
    expect(new Set(h.trace.map(x => x.table))).toEqual(
      new Set(["singles", "lifecycle_run_claims"])
    );
    expect(
      h.trace
        .filter(x => x.op === "update" && x.table === "singles")
        .map(x => Object.keys(x.data).sort())
    ).toEqual([
      ["isActive", "updatedAt"],
      ["isActive", "updatedAt"],
    ]);
    expect(
      h.trace.some(x => x.op === "lock:update" && x.table === "singles")
    ).toBe(true);
  });

  it.each([
    { email: "foreign@example.test" },
    { token: "b".repeat(64) },
    { token: "A".repeat(64) },
  ])(
    "denies mismatched email/token without profile data: %j",
    async credentials => {
      const h = setup();
      const before = h.rows();
      await expect(
        h.caller.getState({ ...input, ...credentials })
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(
        h.change("pause", "0".repeat(64), 1, credentials)
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      expect(h.rows()).toEqual(before);
    }
  );

  it("normalizes email only and requires exact token, rejecting duplicate ambiguous owners", async () => {
    const h = setup({ email: " SYNTHETIC@EXAMPLE.TEST " });
    expect(
      (await h.caller.getState({ ...input, email: " SYNTHETIC@EXAMPLE.TEST " }))
        .canPause
    ).toBe(true);
    const memory = database([profile(), profile({ id: 8 })]);
    const caller = createProfileSelfPauseRouter({
      getDb: async () => memory.db as any,
    }).createCaller({} as any);
    await expect(caller.getState(input)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it.each([
    { isPaid: false },
    { isSeed: true },
    { consentMatchmaking: false },
    { consentDataSharing: false },
    { market: "us" },
    { country: "US" },
    { market: null },
    { country: null },
    { subscriptionStatus: "cancelled" },
    { subscriptionCancelledAt: 5 },
    { questionnaireCompletedAt: null },
    { age: 0 },
    { city: " " },
  ])(
    "does not enable incomplete/seed/unpaid/nonconsenting profiles: %j",
    async extra => {
      const h = setup(extra);
      const state = await h.state();
      expect(state.canPause).toBe(false);
      await expect(h.change("pause", state.revision)).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
      });
      expect(h.rows().lifecycle_run_claims).toEqual([]);
    }
  );

  it("respects every permanent blocked identity from the existing policy", async () => {
    for (const email of PERMANENTLY_BLOCKED_EMAILS) {
      const h = setup({ email });
      const credentials = { ...input, email };
      const state = await h.caller.getState(credentials);
      expect(state).toMatchObject({
        canPause: false,
        canResume: false,
        reason: "not_eligible",
      });
      await expect(
        h.change("pause", state.revision, 1, credentials)
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
  });

  it("does not equate arbitrary inactive paid profiles with self-pause", async () => {
    const h = setup({ isActive: false });
    const state = await h.state();
    expect(state).toMatchObject({
      status: "inactive",
      canResume: false,
      reason: "not_self_paused",
    });
    await expect(h.change("resume", state.revision)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it.each([
    { updatedAt: 3000 },
    { isPaid: false },
    { isSeed: true },
    { questionnaireCompletedAt: null },
    { market: "us" },
    { country: "US" },
    { market: null },
    { country: null },
    { consentDataSharing: false },
    { subscriptionCancelledAt: 3000 },
  ])(
    "cannot resume after a fresh staff/eligibility change and keeps paused label: %j",
    async patch => {
      const h = setup();
      const paused = await h.pause();
      h.patch(patch);
      const fresh = await h.state();
      expect(fresh.status).toBe("self_paused");
      expect(fresh.canResume).toBe(false);
      await expect(
        h.change("resume", paused.revision, 2)
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(h.change("resume", fresh.revision, 2)).rejects.toMatchObject(
        { code: "PRECONDITION_FAILED" }
      );
      expect(h.rows().singles[0].isActive).toBe(false);
    }
  );

  it("staff close revokes ownership and cannot be bypassed with marker or old receipt", async () => {
    const h = setup();
    const first = await h.state();
    const paused = await h.pause();
    h.patch({
      questionnaireToken: null,
      consentMatchmaking: false,
      consentDataSharing: false,
      updatedAt: 3000,
    });
    await expect(h.state()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(h.change("resume", paused.revision, 2)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(h.change("pause", first.revision)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(h.rows().singles[0].isActive).toBe(false);
  });

  it("staff deactivation explicitly revokes pause proof even if its timestamp equals the pause timestamp", async () => {
    const h = setup();
    const initial = await h.state();
    const paused = await h.pause();
    await h.db.transaction(async tx => {
      await tx
        .update(singles)
        .set({ isActive: false, updatedAt: 2000 })
        .where(eq(singles.id, 7));
      await invalidateProfileSelfPause(tx, 7);
    });
    const fresh = await h.state();
    expect(fresh).toMatchObject({ status: "inactive", canResume: false });
    await expect(h.change("resume", paused.revision, 2)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(h.change("resume", fresh.revision, 2)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(h.change("pause", initial.revision)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(h.rows().singles[0].isActive).toBe(false);
  });

  it("a staff write queued behind owner pause wins, while an owner request queued behind staff fails closed", async () => {
    const h = setup();
    const state = await h.state();
    const started = h.nextTransaction();
    const owner = h.change("pause", state.revision);
    await started;
    const staff = h.db.transaction(async tx => {
      await tx
        .update(singles)
        .set({ isActive: false, updatedAt: 2000 })
        .where(eq(singles.id, 7));
      await invalidateProfileSelfPause(tx, 7);
    });
    await Promise.all([owner, staff]);
    expect((await h.state()).canResume).toBe(false);
    const blocked = await h.state();
    const result = await Promise.allSettled([
      h.db.transaction(async tx => {
        await tx
          .update(singles)
          .set({ isActive: false, questionnaireToken: null, updatedAt: 2000 })
          .where(eq(singles.id, 7));
        await invalidateProfileSelfPause(tx, 7);
      }),
      h.change("resume", blocked.revision, 2),
    ]);
    expect(result.map(item => item.status)).toEqual(["fulfilled", "rejected"]);
    expect((result[1] as PromiseRejectedResult).reason.code).toBe(
      "UNAUTHORIZED"
    );
    expect(h.rows().singles[0].isActive).toBe(false);
  });

  it.each(["foreign", "corrupt", "running", "missing"])(
    "fails closed for %s proof",
    async kind => {
      const h = setup();
      await h.pause();
      const markers = h.rows().lifecycle_run_claims;
      if (kind === "foreign") {
        const value = JSON.parse(markers[0].resultJson);
        value.ownerHash = "0".repeat(64);
        markers[0].resultJson = JSON.stringify(value);
      }
      if (kind === "corrupt") markers[0].resultJson = "{}";
      if (kind === "running") markers[0].status = "running";
      h.markers(kind === "missing" ? [] : markers);
      const state = await h.state();
      expect(state.canResume).toBe(false);
      await expect(h.change("resume", state.revision, 2)).rejects.toMatchObject(
        { code: "PRECONDITION_FAILED" }
      );
    }
  );

  it("idempotently verifies repeated pause/resume operations without repeating writes", async () => {
    const h = setup();
    const initial = await h.state();
    const paused = await h.change("pause", initial.revision);
    const writes = h.trace.filter(x =>
      ["insert", "update"].includes(x.op)
    ).length;
    expect(await h.change("pause", initial.revision)).toEqual(paused);
    expect(
      h.trace.filter(x => ["insert", "update"].includes(x.op))
    ).toHaveLength(writes);
    const resumed = await h.change("resume", paused.revision, 2);
    expect(await h.change("resume", paused.revision, 2)).toEqual(resumed);
    // Replaying historical pause after a resume must not silently report success or pause again.
    await expect(h.change("pause", initial.revision)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    h.patch({ updatedAt: 9000 });
    await expect(h.change("resume", paused.revision, 2)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("serializes competing pauses: same operation returns fresh idempotent state, a different operation is stale", async () => {
    const h = setup();
    const state = await h.state();
    const duplicate = await Promise.all([
      h.change("pause", state.revision),
      h.change("pause", state.revision),
    ]);
    expect(duplicate[0]).toEqual(duplicate[1]);
    expect(
      h.trace.filter(x => x.op === "update" && x.table === "singles")
    ).toHaveLength(1);
    const resumed = await h.change("resume", duplicate[0].revision, 2);
    const results = await Promise.allSettled([
      h.change("pause", resumed.revision, 3),
      h.change("pause", resumed.revision, 4),
    ]);
    expect(results.map(x => x.status)).toEqual(["fulfilled", "rejected"]);
    expect((results[1] as PromiseRejectedResult).reason.code).toBe("CONFLICT");
  });

  it("concurrent resumes cannot write twice or use an old pause snapshot", async () => {
    const h = setup();
    const paused = await h.pause();
    const result = await Promise.allSettled([
      h.change("resume", paused.revision, 2),
      h.change("resume", paused.revision, 3),
    ]);
    expect(result.map(x => x.status)).toEqual(["fulfilled", "rejected"]);
    expect(
      h.trace.filter(x => x.op === "update" && x.table === "singles")
    ).toHaveLength(2);
  });

  it("CAS rejects an intervening row change even with a non-locking/faulty adapter", async () => {
    const h = setup();
    const before = h.rows();
    const state = await h.state();
    h.faults.casMismatch = true;
    await expect(h.change("pause", state.revision)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(h.rows()).toEqual(before);
  });

  it.each([
    "update:singles",
    "insert:lifecycle_run_claims",
    "select:lifecycle_run_claims",
  ])("rolls back and sanitizes DB errors at %s", async fault => {
    const h = setup();
    const before = h.rows();
    const state = await h.state();
    h.faults.fail = fault;
    await expect(h.change("pause", state.revision)).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: expect.not.stringContaining("secret"),
    });
    expect(h.rows()).toEqual(before);
  });

  it("does not succeed if profile or marker/receipt persistence cannot be verified", async () => {
    for (const fault of [
      "update:singles",
      "insert:lifecycle_run_claims",
      "corruptFresh",
      "commit",
    ]) {
      const h = setup();
      const before = h.rows();
      const state = await h.state();
      if (fault === "corruptFresh") h.faults.corruptFresh = true;
      else if (fault === "commit") h.faults.failCommit = true;
      else h.faults.drop = fault;
      await expect(h.change("pause", state.revision)).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
      });
      expect(h.rows()).toEqual(before);
    }
  });

  it("verifies resume marker persistence and rolls back a silently lost update", async () => {
    const h = setup();
    const paused = await h.pause();
    const before = h.rows();
    h.faults.drop = "update:lifecycle_run_claims";
    await expect(h.change("resume", paused.revision, 2)).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(h.rows()).toEqual(before);
  });

  it("requires explicit confirmation, a revision and operation ID; unavailable DB is not a success", async () => {
    const h = setup();
    const state = await h.state();
    await expect(
      h.change("pause", state.revision, 1, { confirmation: false })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(h.change("pause", "bad", 1)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    const caller = createProfileSelfPauseRouter({
      getDb: async () => null,
    }).createCaller({} as any);
    await expect(caller.getState(input)).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect(h.rows().lifecycle_run_claims).toHaveLength(0);
  });

  it("returns only minimal state: no IDs, identity, tokens, questionnaire or payment payload", async () => {
    const h = setup();
    const state = await h.state();
    expect(Object.keys(state).sort()).toEqual([
      "canPause",
      "canResume",
      "reason",
      "revision",
      "status",
    ]);
    expect(JSON.stringify(state)).not.toContain(input.email);
    expect(JSON.stringify(state)).not.toContain(input.token);
  });
});
