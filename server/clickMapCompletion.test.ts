import { createHash } from "node:crypto";
import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  forbidden: vi.fn(() => {
    throw new Error("External effects forbidden");
  }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
import { clickMaps, type ClickMapRow } from "../drizzle/clickMapSchema";
import { singles } from "../drizzle/schema";
import { emptyClickMap, type ClickMapDocument } from "../shared/clickMap";
import { clickMapRouter } from "./clickMapRouter";
import {
  getClickMap,
  saveClickMap,
  openClickMap,
  saveClickMapPreparation,
  saveClickMapRefinement,
  finalizeClickMap,
  clickMapActivity,
  markClickMapReviewed,
} from "./clickMapService";

const now = Date.parse("2026-12-14T12:00:00+02:00");
const token = "a".repeat(64);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const document: ClickMapDocument = {
  ...emptyClickMap(),
  intro: "Synthetic introduction",
  relationship: "A shared everyday life",
  priorities: [{ title: "Respect", detail: "Mutual respect", source: "said" }],
  openQuestions: ["First original question?", "Second original question?"],
};
const profile = {
  id: 7,
  firstName: "Synthetic",
  lastName: "PRIVATE_LAST_NAME",
  gender: "female",
  isSeed: false,
  isPersonalMatchmaking: true,
  market: "il",
  isActive: false,
  isPaid: false,
  email: "PRIVATE_EMAIL",
  phone: "PRIVATE_PHONE",
  adminNotes: "PRIVATE_NOTES",
  questionnaireToken: "PRIVATE_QUESTIONNAIRE_TOKEN",
  questionnaireCompletedAt: null,
  dnaScores: "PRIVATE_DNA",
  about: "Synthetic owner description",
  partnerDescription: "Synthetic owner preference",
};
const profileContext = {
  photoUrl: null,
  facts: [
    { key: "about", label: "עליי", value: "Synthetic owner description" },
    {
      key: "partnerDescription",
      label: "מה חשוב לי בזוגיות",
      value: "Synthetic owner preference",
    },
  ],
  dna: null,
  knownAnswers: {},
};
const staffContext = () => ({
  req: {},
  res: { setHeader: vi.fn() },
  user: null,
  teamMember: {
    id: 8,
    name: "Synthetic staff",
    email: "staff@example.test",
    role: "team",
  },
});
const publicContext = () => ({
  req: {},
  res: { setHeader: vi.fn() },
  user: null,
  teamMember: null,
});
function mapRow(patch: Partial<ClickMapRow> = {}): ClickMapRow {
  return {
    id: 1,
    singleId: 7,
    draftJson: JSON.stringify({ ...document, intro: "PRIVATE_DRAFT" }),
    revision: 2,
    publishedJson: JSON.stringify(document),
    publishedRevision: 1,
    publishedAt: now - 1000,
    shareTokenHash: hash(token),
    expiresAt: now + 100000,
    revokedAt: null,
    preparationJson: null,
    preparationAt: null,
    responseJson: null,
    responseRevision: null,
    responseAt: null,
    createdAt: now - 2000,
    updatedAt: now - 1000,
    ...patch,
  };
}

/** Mock only external DB transport. Real tRPC auth/input validation, services,
 * Drizzle SQL generation and MySQL result mapping run unchanged. Unknown SQL
 * fails closed; source profile tables are read-only in the transport. */
function harness(
  options: {
    profile?: any;
    row?: ClickMapRow | null;
    profiles?: any[];
    rows?: ClickMapRow[];
  } = {}
) {
  const definitions: Map<string, unknown> = new Map(
    [singles, clickMaps].map(table => [
      getTableName(table),
      getTableColumns(table),
    ])
  );
  const raw = (table: any, row: any) =>
    Object.fromEntries(
      Object.entries(getTableColumns(table)).map(([key, column]: any) => [
        column.name,
        row[key] ?? null,
      ])
    );
  const currentProfile =
    options.profile === undefined ? { ...profile } : options.profile;
  const data = new Map<string, any[]>([
    [
      "singles",
      options.profiles?.map(p => raw(singles, p)) ??
        (currentProfile ? [raw(singles, currentProfile)] : []),
    ],
    [
      "click_maps",
      options.rows?.map(r => raw(clickMaps, r)) ??
        (options.row ? [raw(clickMaps, options.row)] : []),
    ],
  ]);
  const queries: { sql: string; params: any[] }[] = [];
  const writes: { sql: string; values: any }[] = [];
  let beforeUpdate: (() => void) | undefined;
  let beforeInsert: (() => void) | undefined;
  const afterSelect = new Map<string, () => void | Promise<void>>();
  let failUpdate = false;

  function predicate(expression: string, params: any[], offset = 0) {
    let index = offset;
    // The eligibility subquery is evaluated at statement time, not from a stale
    // application projection. Preserve its parameter position.
    const existsPattern =
      /exists \(select 1 from `singles` where `singles`\.`id` = \? and `singles`\.`isSeed` = false and \(`singles`\.`market` = 'il' or `singles`\.`market` is null\) and `singles`\.`isPersonalMatchmaking` = true\)/;
    const outer = expression.replace(existsPattern, "ELIGIBILITY");
    const clauses = outer
      .split(/\s+and\s+/)
      .filter(Boolean)
      .map(clause => {
        const normalized = clause
          .trim()
          .replace(/^\(+/, "")
          .replace(/\)+$/, "");
        if (normalized === "ELIGIBILITY") {
          const singleId = params[index++];
          return () =>
            data
              .get("singles")!
              .some(
                row =>
                  row.id === singleId &&
                  !row.isSeed &&
                  (row.market === "il" || row.market == null) &&
                  Boolean(row.isPersonalMatchmaking)
              );
        }
        const comparison = normalized.match(
          /^(?:binary )?(?:`\w+`\.)?`(\w+)`\s*(=|>)\s*(?:binary )?\?$/
        );
        if (comparison) {
          const [, column, op] = comparison;
          const value = params[index++];
          return (row: any) =>
            op === "="
              ? row[column] === value
              : row[column] != null && row[column] > value;
        }
        const nullCheck = normalized.match(
          /^(?:`\w+`\.)?`(\w+)` is (not )?null$/
        );
        if (nullCheck)
          return (row: any) =>
            nullCheck[2]
              ? row[nullCheck[1]] != null
              : row[nullCheck[1]] == null;
        throw new Error("Unsupported test WHERE");
      });
    return {
      used: index,
      filter: (row: any) => clauses.every(test => test(row)),
    };
  }

  const client: any = {
    query: vi.fn(async (query: any, params: any[] = []) => {
      const statement: string = typeof query === "string" ? query : query.sql;
      queries.push({ sql: statement, params: [...params] });
      const joined = statement.match(
        /^select (.+?) from `click_maps` inner join `singles` on `singles`\.`id` = `click_maps`\.`single_id` where (.+) order by `click_maps`\.`updated_at` desc, `click_maps`\.`single_id` desc limit \?$/
      );
      if (joined) {
        // Evaluate this SELECT as transport, not service behavior. Reject unknown
        // clauses/projections, and honor the actual SQL filter/order/limit.
        expect(joined[2]).toBe(
          "(`singles`.`isSeed` = ? and (`singles`.`market` = ? or `singles`.`market` is null) and `singles`.`isPersonalMatchmaking` = ? and `click_maps`.`published_json` is not null and `click_maps`.`published_revision` is not null)"
        );
        const columns = joined[1].split(",").map(part => {
          const match = part.trim().match(/^`(click_maps|singles)`\.`(\w+)`$/);
          if (!match) throw new Error("Unsupported joined projection");
          return { table: match[1], column: match[2] };
        });
        const selected = data
          .get("click_maps")!
          .flatMap(map =>
            data
              .get("singles")!
              .filter(
                person =>
                  person.id === map.single_id &&
                  person.isSeed === params[0] &&
                  (person.market === params[1] || person.market == null) &&
                  person.isPersonalMatchmaking === params[2] &&
                  map.published_json != null &&
                  map.published_revision != null
              )
              .map(person => ({ click_maps: map, singles: person }))
          )
          .sort(
            (a, b) =>
              b.click_maps.updated_at - a.click_maps.updated_at ||
              b.click_maps.single_id - a.click_maps.single_id
          )
          .slice(0, params[3]);
        return [
          selected.map(row =>
            columns.map(
              ({ table, column }) =>
                row[table as "singles" | "click_maps"][column]
            )
          ),
          [],
        ];
      }
      const select = statement.match(
        /^select (.+?) from `(\w+)` where (.+) limit \?$/
      );
      if (select) {
        const [, projection, table, where] = select;
        expect(definitions.has(table)).toBe(true);
        const condition = predicate(where, params);
        const rows = data
          .get(table)!
          .filter(condition.filter)
          .slice(0, params[condition.used]);
        const columns = projection.split(",").map(part => {
          const result = part.trim().match(/^(?:`\w+`\.)?`(\w+)`$/);
          if (!result) throw new Error("Unsupported test projection");
          return result[1];
        });
        const result = rows.map(row => columns.map(column => row[column]));
        const hook = afterSelect.get(table);
        afterSelect.delete(table);
        // Capture the SELECT snapshot before yielding, just like DB transport.
        if (hook) await hook();
        return [result, []];
      }
      const insert = statement.match(
        /^insert ignore into `click_maps` \((.+)\) values \((.+)\)$/
      );
      if (insert) {
        beforeInsert?.();
        beforeInsert = undefined;
        const columns = insert[1]
          .split(",")
          .map(column => column.trim().replace(/`/g, ""));
        let i = 0;
        const values = Object.fromEntries(
          insert[2]
            .split(",")
            .map((value, column) => [
              columns[column],
              value.trim() === "default"
                ? columns[column] === "revision"
                  ? 0
                  : null
                : params[i++],
            ])
        );
        const rows = data.get("click_maps")!;
        if (rows.some(row => row.single_id === values.single_id))
          return [{ affectedRows: 0 }, []];
        values.id = 1;
        rows.push(values);
        writes.push({ sql: statement, values: structuredClone(values) });
        return [{ affectedRows: 1, insertId: 1 }, []];
      }
      const update = statement.match(
        /^update `click_maps` set (.+?) where (.+)$/
      );
      if (update) {
        const columns = update[1].split(",").map(part => {
          const result = part.trim().match(/^`(\w+)` = \?$/);
          if (!result) throw new Error("Unsupported test SET");
          return result[1];
        });
        const values = Object.fromEntries(
          columns.map((column, i) => [column, params[i]])
        );
        beforeUpdate?.();
        beforeUpdate = undefined;
        const condition = predicate(update[2], params, columns.length);
        const selected = failUpdate
          ? []
          : data.get("click_maps")!.filter(condition.filter);
        for (const row of selected) Object.assign(row, values);
        if (selected.length) writes.push({ sql: statement, values });
        return [
          { affectedRows: selected.length, changedRows: selected.length },
          [],
        ];
      }
      throw new Error("Unsupported test SQL; no permissive fallbacks");
    }),
  };
  mocks.getDb.mockResolvedValue(drizzle(client));
  const ctx = staffContext();
  return {
    data,
    queries,
    writes,
    client,
    ctx,
    caller: clickMapRouter.createCaller(ctx as any),
    publicCaller: clickMapRouter.createCaller(publicContext() as any),
    row: () => data.get("click_maps")![0],
    mutateProfile: (patch: any) =>
      Object.assign(data.get("singles")![0], patch),
    beforeUpdate: (fn: () => void) => {
      beforeUpdate = fn;
    },
    beforeInsert: (fn: () => void) => {
      beforeInsert = fn;
    },
    afterSelect: (
      table: "singles" | "click_maps",
      fn: () => void | Promise<void>
    ) => {
      afterSelect.set(table, fn);
    },
    failUpdate: () => {
      failUpdate = true;
    },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubEnv("JWT_SECRET", "synthetic-click-map-test-secret-only");
  vi.stubGlobal("fetch", mocks.forbidden);
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const noQuestions = { ...document, openQuestions: [] };
const finalInput = (expectedUpdatedAt: number | null = null) => ({
  token,
  publishedRevision: 1,
  expectedUpdatedAt,
});
async function saveCompleteRefinement(
  h: ReturnType<typeof harness>,
  expectedUpdatedAt: number | null = null
) {
  return h.publicCaller.saveRefinement({
    ...finalInput(expectedUpdatedAt),
    document: { ...document, intro: "Saved owner edit" },
    openAnswers: document.openQuestions.map(question => ({
      question,
      answer: "Saved answer",
    })),
  });
}
const emptyQuestionHarness = (patch: Partial<ClickMapRow> = {}) =>
  harness({
    row: mapRow({
      publishedJson: JSON.stringify(noQuestions),
      draftJson: JSON.stringify(noQuestions),
      ...patch,
    }),
  });

describe("explicit saved-snapshot finalization", () => {
  it("legacy approval never counts as completion, and absent map has completion null", async () => {
    const h = harness({
      row: mapRow({
        responseJson: '{"status":"approved","text":""}',
        responseAt: now,
        responseRevision: 1,
      }),
    });
    expect((await h.caller.get({ singleId: 7 })).completion).toBeNull();
    expect((await h.publicCaller.open({ token })).completion).toBeNull();
    expect((await h.caller.activity()).items[0].status).toBe("awaiting");
    const absent = harness();
    expect((await absent.caller.get({ singleId: 7 })).completion).toBeNull();
    expect(absent.writes).toHaveLength(0);
  });
  it("finalizes original map without refinement when there are no open questions", async () => {
    const h = emptyQuestionHarness();
    const before = structuredClone(h.row());
    const result = await h.publicCaller.finalize(finalInput());
    expect(result).toEqual({
      saved: true,
      updatedAt: now,
      completion: {
        publishedRevision: 1,
        confirmedAt: now,
        isCurrent: true,
        reviewedAt: null,
      },
    });
    expect(h.writes).toHaveLength(1);
    for (const key of Object.keys(before)) {
      if (!["preparation_json", "preparation_at", "updated_at"].includes(key))
        expect(h.row()[key]).toEqual(before[key]);
    }
    expect((await h.publicCaller.open({ token })).refinement).toBeNull();
    expect((await h.publicCaller.open({ token })).preparation).toEqual({
      answers: {},
      updatedAt: now,
    });
    expect((await h.caller.get({ singleId: 7 })).completion).toEqual(
      result.completion
    );
    for (const clause of [
      "binary `click_maps`.`published_json` = binary ?",
      "`click_maps`.`published_revision` = ?",
      "`click_maps`.`published_at` = ?",
      "`click_maps`.`preparation_json` is null",
      "`click_maps`.`preparation_at` is null",
      "exists (select 1 from `singles`",
      "`click_maps`.`share_token_hash` = ?",
      "`click_maps`.`expires_at` > ?",
      "`click_maps`.`revoked_at` is null",
    ])
      expect(h.writes[0].sql).toContain(clause);
  });
  it("requires every original question in saved current refinement, not preparation or legacy response", async () => {
    const h = harness({
      row: mapRow({
        preparationJson:
          '{"additions":"Answers elsewhere","relationship":"Not a question answer"}',
        preparationAt: now - 1,
      }),
    });
    await expect(
      h.publicCaller.finalize(finalInput(now - 1))
    ).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: "יש למלא ולשמור את התשובות לכל השאלות הנדרשות לפני האישור הסופי",
    });
    expect(h.writes).toHaveLength(0);
    await h.publicCaller.saveRefinement({
      ...finalInput(now - 1),
      document,
      openAnswers: [
        { question: document.openQuestions[0], answer: "Only first" },
        { question: document.openQuestions[1], answer: "   " },
      ],
    });
    await expect(
      h.publicCaller.finalize(finalInput(now))
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await saveCompleteRefinement(h, now);
    const final = await h.publicCaller.finalize(finalInput(now + 1));
    expect(final.updatedAt).toBe(now + 2);
    const loaded = await h.publicCaller.open({ token });
    expect(loaded.preparation?.answers).toEqual({
      additions: "Answers elsewhere",
      relationship: "Not a question answer",
    });
    expect(loaded.refinement?.document.intro).toBe("Saved owner edit");
    expect(loaded.published?.intro).toBe(document.intro);
    expect(loaded.completion).toEqual(final.completion);
    expect(JSON.stringify(loaded)).not.toMatch(
      /_completion|_refinementPublication|baseUpdatedAt|PRIVATE_/
    );
    expect(JSON.stringify(loaded)).not.toContain(token);
    expect(JSON.stringify(loaded)).not.toContain(hash(token));
  });
  it.each([
    "new revision",
    "same revision snapshot",
    "same revision republication",
  ])("%s requires saved current-refinement answers", async kind => {
    const h = harness({ row: mapRow() });
    await saveCompleteRefinement(h);
    if (kind === "new revision") h.row().published_revision = 2;
    else if (kind === "same revision snapshot")
      h.row().published_json = JSON.stringify({
        ...document,
        intro: "New snapshot",
      });
    else h.row().published_at++;
    await expect(
      h.publicCaller.finalize({
        ...finalInput(now),
        publishedRevision: h.row().published_revision,
      })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(1);
  });
  it("repeated finalize and concurrent doubleclick return one durable event without clock churn", async () => {
    const h = emptyQuestionHarness({
      preparationAt: now + 5,
      preparationJson: '{"additions":"Kept"}',
    });
    const input = finalInput(now + 5);
    const results = await Promise.all([
      h.publicCaller.finalize(input),
      h.publicCaller.finalize(input),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0].updatedAt).toBe(now + 6);
    expect(h.writes).toHaveLength(1);
    expect(await h.publicCaller.finalize(input)).toEqual(results[0]);
    expect(await h.publicCaller.finalize(finalInput(now + 6))).toEqual(
      results[0]
    );
    expect(h.writes).toHaveLength(1);
  });
  it.each(["preparation", "refinement"])(
    "a later %s save invalidates approval but retains audit and permits explicit re-finalization",
    async kind => {
      const h = harness({ row: mapRow() });
      await saveCompleteRefinement(h);
      const first = await h.publicCaller.finalize(finalInput(now));
      if (kind === "preparation")
        await h.publicCaller.savePreparation({
          token,
          expectedUpdatedAt: first.updatedAt,
          answers: { additions: "New contribution" },
        });
      else await saveCompleteRefinement(h, first.updatedAt);
      expect((await h.publicCaller.open({ token })).completion).toEqual({
        ...first.completion,
        isCurrent: false,
      });
      expect((await h.caller.activity()).items[0].status).toBe("edited");
      await expect(
        h.publicCaller.finalize(finalInput(now))
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const next = await h.publicCaller.finalize(finalInput(now + 2));
      expect(next.completion).toEqual({
        publishedRevision: 1,
        confirmedAt: now + 3,
        isCurrent: true,
        reviewedAt: null,
      });
      expect((await h.caller.activity()).unreadCount).toBe(1);
    }
  );
  it.each(["revision", "snapshot", "republication"])(
    "publication %s invalidates completion without rewriting old confirmation",
    async kind => {
      const h = emptyQuestionHarness();
      const first = await h.publicCaller.finalize(finalInput());
      const originalEnvelope = h.row().preparation_json;
      if (kind === "revision") h.row().published_revision = 2;
      if (kind === "snapshot")
        h.row().published_json = JSON.stringify({
          ...noQuestions,
          intro: "new binary snapshot",
        });
      if (kind === "republication") {
        h.row().revision = 1;
        await h.caller.publish({ singleId: 7, expectedRevision: 1 });
        await h.caller.publish({ singleId: 7, expectedRevision: 1 });
        expect(h.row().published_at).toBe(now + 1);
      }
      expect((await h.publicCaller.open({ token })).completion).toEqual({
        ...first.completion,
        isCurrent: false,
      });
      expect(h.row().preparation_json).toBe(originalEnvelope);
      expect((await h.caller.activity()).unreadCount).toBe(0);
      expect((await h.caller.activity()).items[0].status).toBe("edited");
    }
  );
});

describe("finalization concurrency and stale snapshot guards", () => {
  it.each([{ expectedUpdatedAt: now }, { publishedRevision: 2 }])(
    "rejects stale observed version %j without writes",
    async patch => {
      const h = emptyQuestionHarness();
      await expect(
        h.publicCaller.finalize({ ...finalInput(), ...patch })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(h.writes).toHaveLength(0);
    }
  );
  it.each([
    "contribution JSON",
    "contribution clock",
    "publication revision",
    "publication JSON",
    "publication time",
    "missing publication",
  ])("CAS rejects concurrent %s", async race => {
    const h = emptyQuestionHarness({
      preparationJson: '{"additions":"Case"}',
      preparationAt: now,
    });
    h.beforeUpdate(() => {
      if (race === "contribution JSON")
        h.row().preparation_json = '{"additions":"case"}';
      if (race === "contribution clock") h.row().preparation_at++;
      if (race === "publication revision") h.row().published_revision++;
      if (race === "publication JSON")
        h.row().published_json = JSON.stringify({
          ...noQuestions,
          intro: "Race",
        });
      if (race === "publication time") h.row().published_at++;
      if (race === "missing publication") h.row().published_json = null;
    });
    await expect(
      h.publicCaller.finalize(finalInput(now))
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it("a contribution writer cannot overwrite finalization from its stale clock", async () => {
    const h = emptyQuestionHarness();
    const results = await Promise.allSettled([
      h.publicCaller.finalize(finalInput()),
      h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: null,
        answers: { additions: "Competing owner" },
      }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(
      (
        results.find(
          result => result.status === "rejected"
        ) as PromiseRejectedResult
      ).reason
    ).toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(1);
  });
  it("preparation saves guard publication too", async () => {
    const h = emptyQuestionHarness();
    h.beforeUpdate(() => {
      h.row().published_json = JSON.stringify({
        ...noQuestions,
        intro: "Race",
      });
    });
    await expect(
      h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: null,
        answers: { additions: "Independent" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it("unconfirmed affectedRows and clock overflow fail closed", async () => {
    const h = emptyQuestionHarness();
    h.failUpdate();
    await expect(h.publicCaller.finalize(finalInput())).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(h.writes).toHaveLength(0);
    const overflow = emptyQuestionHarness({
      preparationAt: Number.MAX_SAFE_INTEGER,
      preparationJson: "{}",
    });
    await expect(
      overflow.publicCaller.finalize(finalInput(Number.MAX_SAFE_INTEGER))
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(overflow.writes).toHaveLength(0);
  });
  it.each([
    "revoke",
    "rotation",
    "expiry",
    "unflag",
    "seed",
    "US",
    "missing profile",
  ])("CAS rejects concurrent %s generically", async race => {
    const h = emptyQuestionHarness();
    h.beforeUpdate(() => {
      if (race === "revoke") h.row().revoked_at = now;
      if (race === "rotation") h.row().share_token_hash = hash("b".repeat(64));
      if (race === "expiry") h.row().expires_at = now;
      if (race === "unflag") h.mutateProfile({ isPersonalMatchmaking: false });
      if (race === "seed") h.mutateProfile({ isSeed: true });
      if (race === "US") h.mutateProfile({ market: "us" });
      if (race === "missing profile") h.data.set("singles", []);
    });
    await expect(h.publicCaller.finalize(finalInput())).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "הקישור אינו תקף או אינו זמין עוד",
    });
    expect(h.writes).toHaveLength(0);
  });
  it.each(["revoked", "expired", "rotated", "unflagged", "seed", "US"])(
    "idempotent finalize rechecks %s after profile lookup yields",
    async change => {
      const h = emptyQuestionHarness();
      await h.publicCaller.finalize(finalInput());
      h.afterSelect("singles", () => {
        if (change === "revoked") h.row().revoked_at = now;
        if (change === "expired") h.row().expires_at = now;
        if (change === "rotated")
          h.row().share_token_hash = hash("b".repeat(64));
        if (change === "unflagged")
          h.mutateProfile({ isPersonalMatchmaking: false });
        if (change === "seed") h.mutateProfile({ isSeed: true });
        if (change === "US") h.mutateProfile({ market: "us" });
      });
      await expect(h.publicCaller.finalize(finalInput())).rejects.toMatchObject(
        { code: "NOT_FOUND" }
      );
      expect(h.writes).toHaveLength(1);
    }
  );
});

describe("staff activity and durable review", () => {
  it("polling/opening do not consume notification; review preserves owner content and clock", async () => {
    const h = emptyQuestionHarness({
      preparationJson: '{"additions":"Owner text"}',
      preparationAt: now - 1,
    });
    const final = await h.publicCaller.finalize(finalInput(now - 1));
    const before = structuredClone(h.row());
    for (let i = 0; i < 3; i++) {
      expect(await h.caller.activity()).toEqual({
        items: [
          {
            singleId: 7,
            firstName: "Synthetic",
            updatedAt: now,
            publishedRevision: 1,
            status: "finalized",
            completion: final.completion,
          },
        ],
        unreadCount: 1,
      });
      await h.caller.get({ singleId: 7 });
      await h.publicCaller.open({ token });
    }
    expect(h.writes).toHaveLength(1);
    const input = { singleId: 7, confirmedAt: final.completion.confirmedAt };
    expect(await h.caller.markReviewed(input)).toEqual({ reviewed: true });
    for (const key of Object.keys(before))
      if (key !== "preparation_json") expect(h.row()[key]).toEqual(before[key]);
    const oldEnvelope = JSON.parse(before.preparation_json);
    expect(JSON.parse(h.row().preparation_json)).toEqual({
      ...oldEnvelope,
      _completion: { ...oldEnvelope._completion, reviewedAt: now },
    });
    expect(h.writes[1].values).toEqual({
      preparation_json: h.row().preparation_json,
    });
    expect((await h.caller.activity()).unreadCount).toBe(0);
    expect((await h.publicCaller.open({ token })).completion).toEqual({
      ...final.completion,
      reviewedAt: now,
    });
    expect(await h.caller.markReviewed(input)).toEqual({ reviewed: true });
    expect(h.writes).toHaveLength(2);
    const edit = await h.publicCaller.savePreparation({
      token,
      expectedUpdatedAt: final.updatedAt,
      answers: { additions: "After review" },
    });
    expect((await h.caller.get({ singleId: 7 })).completion?.isCurrent).toBe(
      false
    );
    const next = await h.publicCaller.finalize(finalInput(edit.updatedAt));
    expect(next.completion.reviewedAt).toBeNull();
    expect((await h.caller.activity()).unreadCount).toBe(1);
  });
  it("review can acknowledge revoked link but not edited/missing/different finalization", async () => {
    const h = emptyQuestionHarness();
    await expect(
      h.caller.markReviewed({ singleId: 7, confirmedAt: now })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const final = await h.publicCaller.finalize(finalInput());
    await expect(
      h.caller.markReviewed({ singleId: 7, confirmedAt: now - 1 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    h.row().revoked_at = now;
    expect(
      await h.caller.markReviewed({ singleId: 7, confirmedAt: final.updatedAt })
    ).toEqual({ reviewed: true });
    h.row().preparation_at++;
    await expect(
      h.caller.markReviewed({ singleId: 7, confirmedAt: final.updatedAt })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it.each([
    "owner JSON",
    "owner timestamp",
    "publication JSON",
    "publication revision",
    "publication time",
    "unflag",
  ])("review CAS cannot acknowledge concurrent %s", async race => {
    const h = emptyQuestionHarness();
    const final = await h.publicCaller.finalize(finalInput());
    h.beforeUpdate(() => {
      if (race === "owner JSON")
        h.row().preparation_json = h
          .row()
          .preparation_json.replace(
            '"reviewedAt":null',
            '"reviewedAt":null,"bad":true'
          );
      if (race === "owner timestamp") h.row().preparation_at++;
      if (race === "publication JSON")
        h.row().published_json = JSON.stringify({
          ...noQuestions,
          intro: "Race",
        });
      if (race === "publication revision") h.row().published_revision++;
      if (race === "publication time") h.row().published_at++;
      if (race === "unflag") h.mutateProfile({ isPersonalMatchmaking: false });
    });
    await expect(
      h.caller.markReviewed({ singleId: 7, confirmedAt: final.updatedAt })
    ).rejects.toMatchObject({
      code:
        race === "unflag"
          ? "NOT_FOUND"
          : race === "owner JSON"
            ? "INTERNAL_SERVER_ERROR"
            : "CONFLICT",
    });
    expect(h.writes).toHaveLength(1);
  });
  it("simultaneous staff reviews converge without changing owner clock", async () => {
    const h = emptyQuestionHarness();
    const final = await h.publicCaller.finalize(finalInput());
    const input = { singleId: 7, confirmedAt: final.updatedAt };
    expect(
      await Promise.all([
        h.caller.markReviewed(input),
        h.caller.markReviewed(input),
      ])
    ).toEqual([{ reviewed: true }, { reviewed: true }]);
    expect(h.writes).toHaveLength(2);
    expect(h.row().preparation_at).toBe(final.updatedAt);
    expect((await h.caller.activity()).unreadCount).toBe(0);
  });
  it("activity is one bounded joined read, filters eligibility and never exposes documents/contacts/bearers", async () => {
    const profiles = Array.from({ length: 105 }, (_, i) => ({
      ...profile,
      id: i + 1,
      firstName: `Name ${i + 1}`,
      market: i === 0 ? null : "il",
    }));
    const rows = profiles.map(person =>
      mapRow({ singleId: person.id, id: person.id, updatedAt: now + person.id })
    );
    profiles[1].isSeed = true;
    profiles[2].market = "us";
    profiles[3].isPersonalMatchmaking = false;
    rows[4].publishedJson = null;
    const h = harness({ profiles, rows });
    const result = await h.caller.activity();
    expect(h.queries).toHaveLength(1);
    expect(h.queries[0].sql).toContain("inner join `singles`");
    expect(h.queries[0].params.at(-1)).toBe(100);
    expect(result.items).toHaveLength(100);
    expect(result.items[0].singleId).toBe(105);
    expect(result.items.at(-1)?.singleId).toBe(6);
    expect(result.unreadCount).toBe(0);
    expect(result.items.every(item => item.status === "awaiting")).toBe(true);
    expect(Object.keys(result.items[0]).sort()).toEqual([
      "completion",
      "firstName",
      "publishedRevision",
      "singleId",
      "status",
      "updatedAt",
    ]);
    expect(JSON.stringify(result)).not.toMatch(
      /PRIVATE_|publishedJson|preparationJson|phone|email|shareToken|profileContext|document/
    );
    expect(JSON.stringify(result)).not.toContain(token);
    expect(h.writes).toHaveLength(0);
    const legacy = harness({
      profiles: [{ ...profile, market: null }],
      rows: [mapRow()],
    });
    expect((await legacy.caller.activity()).items).toHaveLength(1);
  });
  it.each([
    "not json",
    '{"_completion":{"confirmedAt":"PRIVATE_CORRUPT"}}',
    '{"PRIVATE_UNKNOWN":"secret"}',
  ])("activity sanitizes corrupt envelope %s", async preparationJson => {
    const h = emptyQuestionHarness({ preparationJson, preparationAt: now });
    const error = await h.caller.activity().catch(error => error);
    expect(error).toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "לא ניתן לטעון את המפה כרגע",
    });
    expect(error.cause).toBeUndefined();
    expect(String(error)).not.toContain("PRIVATE_");
    expect(h.writes).toHaveLength(0);
  });
});

describe("new endpoint authorization, strict inputs and privacy", () => {
  it.each(["activity", "markReviewed"] as const)(
    "%s is staff-only before DB with private failure headers",
    async operation => {
      const h = emptyQuestionHarness();
      const ctx = publicContext();
      const caller = clickMapRouter.createCaller(ctx as any);
      await expect(
        operation === "activity"
          ? caller.activity()
          : caller.markReviewed({ singleId: 7, confirmedAt: now })
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      expect(mocks.getDb).not.toHaveBeenCalled();
      expect(ctx.res.setHeader).toHaveBeenCalledWith(
        "Cache-Control",
        "private, no-store"
      );
      expect(ctx.res.setHeader).toHaveBeenCalledWith(
        "X-Robots-Tag",
        "noindex, nofollow, noarchive"
      );
      expect(h.writes).toHaveLength(0);
    }
  );
  it.each(["activity", "markReviewed"] as const)(
    "%s respects admin/staff policy",
    async operation => {
      emptyQuestionHarness();
      for (const teamMember of [null, staffContext().teamMember]) {
        const caller = clickMapRouter.createCaller({
          ...publicContext(),
          user: { id: 1, role: "user" },
          teamMember,
        } as any);
        await expect(
          operation === "activity"
            ? caller.activity()
            : caller.markReviewed({ singleId: 7, confirmedAt: now })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it.each([
    { token: "invalid" },
    { publishedRevision: 0 },
    { publishedRevision: 1.5 },
    { publishedRevision: 2147483647 },
    { expectedUpdatedAt: undefined },
    { expectedUpdatedAt: -1 },
    { expectedUpdatedAt: 0.5 },
    { expectedUpdatedAt: Number.MAX_SAFE_INTEGER + 1 },
    { document },
    { completion: { confirmedAt: now } },
    { _completion: {} },
    { singleId: 7 },
    { answers: { additions: "unsaved" } },
  ])("finalize rejects invalid/unsaved fields before DB: %j", async patch => {
    const h = emptyQuestionHarness();
    await expect(
      h.publicCaller.finalize({ ...finalInput(), ...patch } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(h.writes).toHaveLength(0);
  });
  it.each([
    { singleId: 0 },
    { confirmedAt: -1 },
    { confirmedAt: 0.5 },
    { confirmedAt: Number.MAX_SAFE_INTEGER + 1 },
    { reviewedAt: now },
    { token },
  ])("markReviewed rejects invalid/unknown fields: %j", async patch => {
    const h = emptyQuestionHarness();
    await expect(
      h.caller.markReviewed({ singleId: 7, confirmedAt: now, ...patch } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(h.writes).toHaveLength(0);
  });
  it("private envelope cannot be injected through preparation/refinement", async () => {
    const h = emptyQuestionHarness();
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { _completion: {} },
      } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      h.publicCaller.saveRefinement({
        ...finalInput(),
        document: noQuestions,
        openAnswers: [],
        _completion: {},
      } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("finalize is POST and new endpoints all use privacy middleware on success", async () => {
    const h = emptyQuestionHarness();
    const ctx = publicContext();
    const caller = clickMapRouter.createCaller(ctx as any);
    expect(clickMapRouter._def.procedures.finalize._def.type).toBe("mutation");
    expect(clickMapRouter._def.procedures.markReviewed._def.type).toBe(
      "mutation"
    );
    await caller.finalize(finalInput());
    await h.caller.activity();
    await h.caller.markReviewed({ singleId: 7, confirmedAt: now });
    for (const context of [ctx, h.ctx])
      for (const [name, value] of [
        ["Cache-Control", "private, no-store"],
        ["Pragma", "no-cache"],
        ["X-Robots-Tag", "noindex, nofollow, noarchive"],
        ["Referrer-Policy", "no-referrer"],
      ])
        expect(context.res.setHeader).toHaveBeenCalledWith(name, value);
  });
  it.each(["service", "router"])(
    "%s sanitizes finalization SQL failure without cause",
    async transport => {
      const h = emptyQuestionHarness();
      h.beforeUpdate(() => {
        throw new Error(`PRIVATE_SQL ${token}`);
      });
      const error = await (
        transport === "service"
          ? finalizeClickMap(finalInput())
          : h.publicCaller.finalize(finalInput())
      ).catch(error => error);
      expect(error).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "לא ניתן לטעון את המפה כרגע",
      });
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toMatch(/PRIVATE_|aaaaaaaa/);
      expect(h.writes).toHaveLength(0);
    }
  );
  it("direct finalization/review validate before DB", async () => {
    emptyQuestionHarness();
    const error = await finalizeClickMap({
      ...finalInput(),
      document,
    } as any).catch(error => error);
    expect(error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(error.cause).toBeUndefined();
    await expect(
      markClickMapReviewed({ singleId: 7, confirmedAt: -1 })
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});
