import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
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
function harness(options: { profile?: any; row?: ClickMapRow | null } = {}) {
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
    ["singles", currentProfile ? [raw(singles, currentProfile)] : []],
    ["click_maps", options.row ? [raw(clickMaps, options.row)] : []],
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
const refinedDocument: ClickMapDocument = {
  ...document,
  intro: "Owner refinement",
  relationship: "Owner's own relationship words",
  priorities: [],
};
const refinement = {
  baseRevision: 1,
  document: refinedDocument,
  openAnswers: [
    { question: document.openQuestions[0], answer: "Original answer" },
  ],
};
const refinementInput = (patch: Record<string, unknown> = {}) => ({
  token,
  publishedRevision: 1,
  expectedUpdatedAt: null,
  document: refinedDocument,
  openAnswers: refinement.openAnswers,
  ...patch,
});

describe("owner refinement persistence and exact projections", () => {
  it.each([null, "{}", '{"relationship":"Legacy answer"}'])(
    "legacy stored preparation %s reads as refinement null for team and bearer",
    async preparationJson => {
      const h = harness({
        row: mapRow({
          preparationJson,
          preparationAt: preparationJson == null ? null : now - 1,
        }),
      });
      for (const result of [
        await h.caller.get({ singleId: 7 }),
        await h.publicCaller.open({ token }),
      ]) {
        expect(result.refinement).toBeNull();
        expect(result.preparation?.answers ?? {}).not.toHaveProperty(
          "_refinement"
        );
      }
      expect(h.writes).toHaveLength(0);
    }
  );
  it("absent map includes refinement null without creating a row", async () => {
    const h = harness();
    expect((await h.caller.get({ singleId: 7 })).refinement).toBeNull();
    expect(h.writes).toHaveLength(0);
  });
  it("saves complete refinement, reloads team/public and leaves every other source unchanged", async () => {
    const h = harness({
      row: mapRow({
        responseJson: '{"status":"approved","text":""}',
        responseAt: now - 2,
        responseRevision: 1,
      }),
    });
    const before = structuredClone(h.row());
    const sources = structuredClone(h.data.get("singles"));
    expect(await h.publicCaller.saveRefinement(refinementInput())).toEqual({
      saved: true,
      updatedAt: now,
    });
    expect(JSON.parse(h.row().preparation_json)).toEqual({
      _refinement: refinement,
      _refinementPublication: {
        hash: hash(JSON.stringify(document)),
        publishedAt: now - 1000,
      },
    });
    expect(h.row().preparation_at).toBe(now);
    expect(h.writes).toHaveLength(1);
    expect(Object.keys(h.writes[0].values).sort()).toEqual([
      "preparation_at",
      "preparation_json",
      "updated_at",
    ]);
    for (const [key, value] of Object.entries(before)) {
      if (!["preparation_at", "preparation_json", "updated_at"].includes(key))
        expect(h.row()[key]).toEqual(value);
    }
    expect(h.data.get("singles")).toEqual(sources);
    const staff = await h.caller.get({ singleId: 7 });
    const owner = await h.publicCaller.open({ token });
    expect(staff.refinement).toEqual({ ...refinement, updatedAt: now });
    expect(owner.refinement).toEqual(staff.refinement);
    expect(owner.preparation).toEqual({ answers: {}, updatedAt: now });
    expect(owner.published).toEqual(document);
    expect(JSON.stringify(owner)).not.toContain("PRIVATE_");
    expect(JSON.stringify(owner)).not.toContain(token);
    expect(JSON.stringify(owner)).not.toContain(hash(token));
    expect(h.writes[0].sql).toContain(
      "binary `click_maps`.`published_json` = binary ?"
    );
    expect(h.writes[0].sql).toContain("`click_maps`.`published_revision` = ?");
    expect(h.writes[0].sql).toContain(
      "`click_maps`.`preparation_json` is null"
    );
    expect(h.writes[0].sql).toContain("`click_maps`.`preparation_at` is null");
    expect(h.writes[0].sql).toContain("exists (select 1 from `singles`");
  });
  it("merges preparation before and after refinement with one monotonic timestamp", async () => {
    const answers = {
      relationship: "Before",
      family: "Family",
      futureVision: "Vision",
      strength: "Strength",
      additions: "Additional words",
    };
    const h = harness({
      row: mapRow({
        preparationJson: JSON.stringify(answers),
        preparationAt: now + 3,
      }),
    });
    expect(
      await h.publicCaller.saveRefinement(
        refinementInput({ expectedUpdatedAt: now + 3 })
      )
    ).toEqual({ saved: true, updatedAt: now + 4 });
    expect(JSON.parse(h.row().preparation_json)).toEqual({
      ...answers,
      _refinement: refinement,
      _refinementPublication: {
        hash: hash(JSON.stringify(document)),
        publishedAt: now - 1000,
      },
    });
    expect(
      await h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: now + 4,
        answers: { additions: "New", family: "" },
      })
    ).toEqual({ saved: true, updatedAt: now + 5 });
    expect(JSON.parse(h.row().preparation_json)).toEqual({
      ...answers,
      additions: "New",
      family: "",
      _refinement: refinement,
      _refinementPublication: {
        hash: hash(JSON.stringify(document)),
        publishedAt: now - 1000,
      },
    });
    const loaded = await h.publicCaller.open({ token });
    expect(loaded.preparation).toEqual({
      answers: { ...answers, additions: "New", family: "" },
      updatedAt: now + 5,
    });
    expect(loaded.refinement).toEqual({ ...refinement, updatedAt: now + 5 });
    expect(
      await h.publicCaller.saveRefinement(
        refinementInput({
          expectedUpdatedAt: now + 5,
          document: { ...refinedDocument, intro: "Newest" },
          openAnswers: [],
        })
      )
    ).toEqual({ saved: true, updatedAt: now + 6 });
    expect((await h.caller.get({ singleId: 7 })).preparation?.answers).toEqual({
      ...answers,
      additions: "New",
      family: "",
    });
    expect(
      (await h.caller.get({ singleId: 7 })).refinement?.openAnswers
    ).toEqual([]);
    expect(h.writes[1].sql).toContain(
      "binary `click_maps`.`preparation_json` = binary ?"
    );
    expect(h.writes[1].sql).toContain("`click_maps`.`preparation_at` = ?");
  });
  it("complete replacements permit deliberate clearing, preserving original publication and preparation", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: JSON.stringify({
          additions: "Retained",
          _refinement: refinement,
        }),
        preparationAt: now,
      }),
    });
    const clearedDocument = {
      ...emptyClickMap(),
      openQuestions: document.openQuestions,
    };
    await h.publicCaller.saveRefinement(
      refinementInput({
        expectedUpdatedAt: now,
        document: clearedDocument,
        openAnswers: [{ question: document.openQuestions[0], answer: "  " }],
      })
    );
    let loaded = await h.publicCaller.open({ token });
    expect(loaded.refinement).toEqual({
      baseRevision: 1,
      document: clearedDocument,
      openAnswers: [{ question: document.openQuestions[0], answer: "" }],
      updatedAt: now + 1,
    });
    await h.publicCaller.saveRefinement(
      refinementInput({
        expectedUpdatedAt: now + 1,
        document: clearedDocument,
        openAnswers: [],
      })
    );
    loaded = await h.publicCaller.open({ token });
    expect(loaded.refinement?.openAnswers).toEqual([]);
    expect(loaded.preparation?.answers).toEqual({ additions: "Retained" });
    expect(loaded.published).toEqual(document);
  });
  it("new publication retains the older refinement's original base revision", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: JSON.stringify({ _refinement: refinement }),
        preparationAt: now,
      }),
    });
    await h.caller.publish({ singleId: 7, expectedRevision: 2 });
    const loaded = await h.publicCaller.open({ token });
    expect(loaded.publishedRevision).toBe(2);
    expect(loaded.refinement).toEqual({ ...refinement, updatedAt: now });
  });
});

describe("refinement publication/version and link guards", () => {
  it.each([
    ["no publication", { publishedJson: null, publishedRevision: null }],
    ["null JSON", { publishedJson: null }],
    ["stale publication", { publishedRevision: 2 }],
    ["stale timestamp", { preparationAt: now }],
  ] as const)("%s conflicts without writes", async (_name, patch) => {
    const h = harness({ row: mapRow(patch) });
    await expect(
      h.publicCaller.saveRefinement(refinementInput())
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it.each([
    ["invalid", { shareTokenHash: hash("b".repeat(64)) }],
    ["revoked", { revokedAt: now }],
    ["expired", { expiresAt: now - 1 }],
    ["exact expiry", { expiresAt: now }],
    ["missing bearer", { shareTokenHash: null }],
  ] as const)("%s bearer returns generic NOT_FOUND", async (_name, patch) => {
    const h = harness({ row: mapRow(patch) });
    await expect(
      h.publicCaller.saveRefinement(refinementInput())
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "הקישור אינו תקף או אינו זמין עוד",
    });
    expect(h.writes).toHaveLength(0);
  });
  it.each([
    ["missing", null],
    ["seed", { ...profile, isSeed: true }],
    ["US", { ...profile, market: "us" }],
    ["unflagged", { ...profile, isPersonalMatchmaking: false }],
  ])(
    "%s profile rejects bearer write generically",
    async (_name, changedProfile) => {
      const h = harness({ profile: changedProfile, row: mapRow() });
      await expect(
        h.publicCaller.saveRefinement(refinementInput())
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(h.writes).toHaveLength(0);
    }
  );
  it.each([
    "preparation JSON",
    "timestamp",
    "published revision",
    "published JSON",
    "removed publication",
  ])("atomic CAS rejects concurrent %s", async race => {
    const h = harness({
      row: mapRow({
        preparationJson: '{"additions":"Case sensitive"}',
        preparationAt: now,
      }),
    });
    h.beforeUpdate(() => {
      if (race === "preparation JSON")
        h.row().preparation_json = '{"additions":"case sensitive"}';
      if (race === "timestamp") h.row().preparation_at = now + 1;
      if (race === "published revision") h.row().published_revision = 2;
      if (race === "published JSON")
        h.row().published_json = JSON.stringify({
          ...document,
          intro: "Concurrent publication",
        });
      if (race === "removed publication") h.row().published_json = null;
    });
    await expect(
      h.publicCaller.saveRefinement(refinementInput({ expectedUpdatedAt: now }))
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it.each(["revoke", "rotate", "expiry", "unflag", "seed", "US", "missing"])(
    "atomic guard rejects concurrent %s generically",
    async race => {
      const h = harness({ row: mapRow() });
      h.beforeUpdate(() => {
        if (race === "revoke")
          Object.assign(h.row(), { revoked_at: now, share_token_hash: null });
        if (race === "rotate") h.row().share_token_hash = hash("b".repeat(64));
        if (race === "expiry") h.row().expires_at = now;
        if (race === "unflag")
          h.mutateProfile({ isPersonalMatchmaking: false });
        if (race === "seed") h.mutateProfile({ isSeed: true });
        if (race === "US") h.mutateProfile({ market: "us" });
        if (race === "missing") h.data.set("singles", []);
      });
      await expect(
        h.publicCaller.saveRefinement(refinementInput())
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: "הקישור אינו תקף או אינו זמין עוד",
      });
      expect(h.writes).toHaveLength(0);
    }
  );
  it("exactly one concurrent refinement writer wins; stale retry cannot overwrite", async () => {
    const h = harness({ row: mapRow() });
    const results = await Promise.allSettled([
      h.publicCaller.saveRefinement(refinementInput()),
      h.publicCaller.saveRefinement(
        refinementInput({
          document: { ...refinedDocument, intro: "Other writer" },
        })
      ),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(
      1
    );
    expect(
      (
        results.find(
          result => result.status === "rejected"
        ) as PromiseRejectedResult
      ).reason
    ).toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(1);
    await expect(
      h.publicCaller.saveRefinement(refinementInput())
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("competing preparation/refinement writers never lose an update", async () => {
    const h = harness({ row: mapRow() });
    const results = await Promise.allSettled([
      h.publicCaller.saveRefinement(refinementInput()),
      h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: null,
        answers: { additions: "Concurrent answer" },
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
  it("unconfirmed affectedRows never returns false success", async () => {
    const h = harness({ row: mapRow() });
    h.failUpdate();
    await expect(
      h.publicCaller.saveRefinement(refinementInput())
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
});

describe("refinement strict validation and privacy boundaries", () => {
  it.each([
    { expectedUpdatedAt: undefined },
    { expectedUpdatedAt: -1 },
    { expectedUpdatedAt: 0.5 },
    { expectedUpdatedAt: Number.MAX_SAFE_INTEGER + 1 },
    { expectedUpdatedAt: "bad" },
    { publishedRevision: 0 },
    { publishedRevision: 1.5 },
    { publishedRevision: 2147483647 },
    { singleId: 7 },
    { baseRevision: 1 },
    { _refinement: refinement },
    { updatedAt: now },
    { document: { ...refinedDocument, phone: "Spoof" } },
    { document: { ...refinedDocument, relationship: "x".repeat(1801) } },
    {
      openAnswers: Array.from({ length: 9 }, (_, i) => ({
        question: `Question ${i}`,
        answer: "",
      })),
    },
    { openAnswers: [{ question: "x".repeat(241), answer: "" }] },
    { openAnswers: [{ question: "", answer: "" }] },
    {
      openAnswers: [
        { question: document.openQuestions[0], answer: "x".repeat(1401) },
      ],
    },
    { openAnswers: [{ question: document.openQuestions[0], answer: 1 }] },
    {
      openAnswers: [
        {
          question: document.openQuestions[0],
          answer: "",
          adminNotes: "Spoof",
        },
      ],
    },
    {
      openAnswers: [
        { question: document.openQuestions[0], answer: "" },
        { question: ` ${document.openQuestions[0]} `, answer: "Duplicate" },
      ],
    },
  ])("router rejects invalid fields before DB: %j", async patch => {
    const h = harness({ row: mapRow() });
    await expect(
      h.publicCaller.saveRefinement(refinementInput(patch) as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(h.writes).toHaveLength(0);
  });
  it.each([
    { openAnswers: [{ question: "Unknown question", answer: "" }] },
    { document: { ...refinedDocument, openQuestions: [] } },
    {
      document: {
        ...refinedDocument,
        openQuestions: [...document.openQuestions].reverse(),
      },
    },
    {
      document: {
        ...refinedDocument,
        openQuestions: [...document.openQuestions, "Spoof"],
      },
    },
    {
      document: {
        ...refinedDocument,
        openQuestions: ["Replacement", document.openQuestions[1]],
      },
    },
  ])(
    "unknown questions or edits to original questions rejected: %j",
    async patch => {
      const h = harness({ row: mapRow() });
      await expect(
        h.publicCaller.saveRefinement(refinementInput(patch))
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(h.writes).toHaveLength(0);
    }
  );
  it("trims questions/answers and supports exact maximum bounds", async () => {
    const longQuestion = "Q".repeat(240);
    const fullDocument = {
      ...document,
      openQuestions: [
        longQuestion,
        ...Array.from({ length: 7 }, (_, i) => `Question ${i}`),
      ],
    };
    const h = harness({
      row: mapRow({ publishedJson: JSON.stringify(fullDocument) }),
    });
    const openAnswers = fullDocument.openQuestions.map(question => ({
      question: ` ${question} `,
      answer: ` ${"x".repeat(1400)} `,
    }));
    await h.publicCaller.saveRefinement(
      refinementInput({ document: fullDocument, openAnswers })
    );
    expect(
      (await h.publicCaller.open({ token })).refinement?.openAnswers
    ).toEqual(
      fullDocument.openQuestions.map(question => ({
        question,
        answer: "x".repeat(1400),
      }))
    );
  });
  it("private POST mutation sets all privacy headers on success and input failure", async () => {
    harness({ row: mapRow() });
    const ctx = publicContext();
    const caller = clickMapRouter.createCaller(ctx as any);
    expect(clickMapRouter._def.procedures.saveRefinement._def.type).toBe(
      "mutation"
    );
    await caller.saveRefinement(refinementInput());
    await expect(
      caller.saveRefinement(refinementInput({ token: "invalid" }))
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const [name, value] of [
      ["Cache-Control", "private, no-store"],
      ["Pragma", "no-cache"],
      ["X-Robots-Tag", "noindex, nofollow, noarchive"],
      ["Referrer-Policy", "no-referrer"],
    ]) {
      expect(ctx.res.setHeader).toHaveBeenCalledWith(name, value);
    }
  });
  it.each(["service", "router"])(
    "%s strips private SQL errors and causes",
    async transport => {
      const h = harness({ row: mapRow() });
      h.beforeUpdate(() => {
        throw new Error(
          `PRIVATE_SQL ${token} ${JSON.stringify(refinedDocument)}`
        );
      });
      const error = await (
        transport === "service"
          ? saveClickMapRefinement(refinementInput())
          : h.publicCaller.saveRefinement(refinementInput())
      ).catch(error => error);
      expect(error).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "לא ניתן לטעון את המפה כרגע",
      });
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toContain("PRIVATE_");
      expect(String(error)).not.toContain(token);
      expect(h.writes).toHaveLength(0);
    }
  );
  it("direct service validates before DB and sanitizes validation errors", async () => {
    harness({ row: mapRow() });
    const error = await saveClickMapRefinement(
      refinementInput({
        document: { ...refinedDocument, privateNotes: "Spoof" },
      }) as any
    ).catch(error => error);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(error.cause).toBeUndefined();
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("cannot inject refinement through preparation.answers", async () => {
    const h = harness({ row: mapRow() });
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { _refinement: refinement },
      } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(h.writes).toHaveLength(0);
  });
});
