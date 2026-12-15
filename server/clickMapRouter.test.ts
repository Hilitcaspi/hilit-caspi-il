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

const staffOperations = [
  "get",
  "save",
  "publish",
  "createLink",
  "revoke",
] as const;
const staffInput = (operation: (typeof staffOperations)[number]) =>
  operation === "save"
    ? { singleId: 7, expectedRevision: 2, document }
    : operation === "publish"
      ? { singleId: 7, expectedRevision: 2 }
      : { singleId: 7 };

describe("existing staff authorization and privacy headers", () => {
  it.each(staffOperations)(
    "%s rejects unauthenticated access before DB with private headers",
    async operation => {
      harness({ row: mapRow() });
      const ctx = publicContext();
      await expect(
        (clickMapRouter.createCaller(ctx as any)[operation] as any)(
          staffInput(operation)
        )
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
      expect(ctx.res.setHeader).toHaveBeenCalledWith(
        "Referrer-Policy",
        "no-referrer"
      );
    }
  );
  it.each([false, true])(
    "rejects non-admin Manus user, including alongside staff=%s",
    async withTeam => {
      harness();
      const ctx = {
        ...staffContext(),
        user: { id: 4, role: "user" },
        teamMember: withTeam ? staffContext().teamMember : null,
      };
      await expect(
        clickMapRouter.createCaller(ctx as any).get({ singleId: 7 })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it("accepts Manus admin and JWT staff using the unchanged existing procedure", async () => {
    const h = harness();
    expect(await h.caller.get({ singleId: 7 })).toMatchObject({
      profile: { id: 7 },
    });
    expect(
      await clickMapRouter
        .createCaller({
          ...publicContext(),
          user: { id: 9, role: "admin" },
        } as any)
        .get({ singleId: 7 })
    ).toMatchObject({ profile: { id: 7 } });
  });
  it("sets privacy headers for schema rejection and does not connect to DB", async () => {
    harness();
    const ctx = publicContext();
    await expect(
      clickMapRouter.createCaller(ctx as any).open({ token: "invalid" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(ctx.res.setHeader).toHaveBeenCalledWith(
      "Cache-Control",
      "private, no-store"
    );
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("strips database details from unexpected failures", async () => {
    const h = harness();
    h.client.query.mockRejectedValueOnce(new Error("PRIVATE_SQL_TOKEN"));
    await expect(h.caller.get({ singleId: 7 })).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "לא ניתן לטעון את המפה כרגע",
    });
  });
  it("direct service also strips SQL errors and their causes", async () => {
    const h = harness();
    h.client.query.mockRejectedValueOnce(new Error("PRIVATE_SQL_TOKEN"));
    try {
      await getClickMap({ singleId: 7 });
      throw new Error("Expected failure");
    } catch (error: any) {
      expect(error).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "לא ניתן לטעון את המפה כרגע",
      });
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toContain("PRIVATE_");
    }
  });
});

describe("eligibility on every operation; manual flags and inactive profiles are valid", () => {
  for (const [name, change] of [
    ["missing", null],
    ["seed", { ...profile, isSeed: true }],
    ["US", { ...profile, market: "us" }],
    ["unflagged", { ...profile, isPersonalMatchmaking: false }],
  ] as const) {
    it.each(staffOperations)(
      `${name}: staff %s denied without writes`,
      async operation => {
        const h = harness({ profile: change, row: mapRow() });
        await expect(
          (h.caller[operation] as any)(staffInput(operation))
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        expect(h.writes).toHaveLength(0);
      }
    );
    it.each(["open", "savePreparation", "respond"] as const)(
      `${name}: public %s denied without writes`,
      async operation => {
        const h = harness({ profile: change, row: mapRow() });
        const input =
          operation === "savePreparation"
            ? { token, answers: { relationship: "Synthetic" } }
            : operation === "respond"
              ? {
                  token,
                  publishedRevision: 1,
                  response: { status: "approved", text: "" },
                }
              : { token };
        await expect(
          (h.publicCaller[operation] as any)(input)
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
        expect(h.writes).toHaveLength(0);
      }
    );
  }
  it("legacy null market, inactive, unpaid, incomplete, manual-flagged profile is allowed", async () => {
    const h = harness({ profile: { ...profile, market: null }, row: mapRow() });
    expect(await h.caller.get({ singleId: 7 })).toMatchObject({
      profile: { id: 7 },
    });
    expect(await h.publicCaller.open({ token })).toMatchObject({
      profile: { firstName: "Synthetic", gender: "female" },
    });
    expect(
      h.queries.every(query => /from `(?:singles|click_maps)`/.test(query.sql))
    ).toBe(true);
  });
});

describe("staff documents, saved snapshot, links and compare-and-swap", () => {
  it("direct service initial save exercises actual write transport", async () => {
    harness();
    await expect(
      saveClickMap({ singleId: 7, expectedRevision: 0, document })
    ).resolves.toEqual({ revision: 1 });
  });
  it("getter returns exact empty draft revision zero and never inserts", async () => {
    const h = harness();
    expect(await h.caller.get({ singleId: 7 })).toEqual({
      profile: {
        id: 7,
        firstName: "Synthetic",
        gender: "female",
        phone: "PRIVATE_PHONE",
      },
      profileContext,
      draft: emptyClickMap(),
      revision: 0,
      published: null,
      publishedRevision: null,
      publishedAt: null,
      preparation: null,
      refinement: null,
      completion: null,
      response: null,
      link: { active: false, expiresAt: null, url: null },
    });
    expect(h.writes).toHaveLength(0);
    expect(h.queries.every(query => query.sql.startsWith("select"))).toBe(true);
    expect(await getClickMap({ singleId: 7 })).toMatchObject({ revision: 0 });
    expect(h.writes).toHaveLength(0);
  });
  it("initial save INSERT IGNOREs zero row then atomically increments revision", async () => {
    const h = harness();
    expect(
      await h.caller.save({ singleId: 7, expectedRevision: 0, document })
    ).toEqual({ revision: 1 });
    expect(h.writes[0].sql).toMatch(/^insert ignore/);
    expect(h.writes[0].values).toMatchObject({ revision: 0 });
    expect(h.row()).toMatchObject({
      revision: 1,
      draft_json: JSON.stringify(document),
      published_json: null,
      share_token_hash: null,
    });
    expect(h.writes[1].sql).toContain("`revision` = ?");
    expect(h.writes[1].sql).toContain("exists (select 1 from `singles`");
  });
  it("stale saves conflict; INSERT IGNORE leaves existing document and metadata unchanged", async () => {
    const h = harness({ row: mapRow() });
    const original = structuredClone(h.row());
    await expect(
      h.caller.save({ singleId: 7, expectedRevision: 1, document })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.row()).toEqual(original);
    expect(h.writes).toHaveLength(0);
  });
  it("two simultaneous initial saves cannot overwrite each other", async () => {
    const h = harness();
    const results = await Promise.allSettled([
      h.caller.save({ singleId: 7, expectedRevision: 0, document }),
      h.caller.save({
        singleId: 7,
        expectedRevision: 0,
        document: { ...document, intro: "Second writer" },
      }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(
      1
    );
    expect(h.data.get("click_maps")).toHaveLength(1);
    expect(h.row().revision).toBe(1);
  });
  it("save race after precheck conflicts and preserves the newer draft", async () => {
    const h = harness({ row: mapRow() });
    h.beforeUpdate(() => {
      h.row().revision = 3;
      h.row().draft_json = "NEWER_DRAFT";
    });
    await expect(
      h.caller.save({ singleId: 7, expectedRevision: 2, document })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.row().draft_json).toBe("NEWER_DRAFT");
    expect(h.writes).toHaveLength(0);
  });
  it("publishes saved document only, preserving revision and independent response", async () => {
    const response = { status: "correction", text: "Previous feedback" };
    const h = harness({
      row: mapRow({
        responseJson: JSON.stringify(response),
        responseRevision: 1,
        responseAt: now - 50,
      }),
    });
    const result = await h.caller.publish({ singleId: 7, expectedRevision: 2 });
    expect(result).toEqual({
      token: null,
      expiresAt: now + 100000,
      revision: 2,
    });
    expect(h.row()).toMatchObject({
      published_json: h.row().draft_json,
      published_revision: 2,
      revision: 2,
      response_revision: 1,
      share_token_hash: hash(token),
      revoked_at: null,
    });
    expect(h.writes[0].values).not.toHaveProperty("draft_json");
    expect(JSON.stringify(h.row())).not.toContain(token);
    expect((await h.caller.get({ singleId: 7 })).response).toMatchObject({
      revision: 1,
      ...response,
    });
    expect(await h.publicCaller.open({ token })).toMatchObject({
      publishedRevision: 2,
    });
  });
  it.each([
    null,
    mapRow({ revision: 0 }),
    mapRow({ draftJson: JSON.stringify(emptyClickMap()) }),
  ])("rejects absent/unsaved/unpublishable map", async row => {
    const h = harness({ row });
    await expect(
      h.caller.publish({ singleId: 7, expectedRevision: row?.revision ?? 0 })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.writes).toHaveLength(0);
  });
  it("stale publish is rejected and a save during publish CAS cannot publish the old snapshot", async () => {
    const h = harness({ row: mapRow() });
    await expect(
      h.caller.publish({ singleId: 7, expectedRevision: 1 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    h.beforeUpdate(() => {
      h.row().revision = 3;
    });
    await expect(
      h.caller.publish({ singleId: 7, expectedRevision: 2 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it("preparation link creates empty row without publishing; replacement rotates hash only", async () => {
    const h = harness();
    const first = await h.caller.createLink({ singleId: 7 });
    expect(first).toEqual({
      token: expect.stringMatching(/^[a-f0-9]{64}$/),
      expiresAt: now + 90 * 24 * 60 * 60 * 1000,
    });
    expect(h.row()).toMatchObject({
      draft_json: JSON.stringify(emptyClickMap()),
      revision: 0,
      published_json: null,
      published_revision: null,
      share_token_hash: hash(first.token),
    });
    expect(await h.publicCaller.open({ token: first.token })).toMatchObject({
      published: null,
      publishedRevision: null,
    });
    const second = await h.caller.createLink({ singleId: 7 });
    expect(second.token).not.toBe(first.token);
    await expect(
      h.publicCaller.open({ token: first.token })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await h.publicCaller.open({ token: second.token })).toMatchObject({
      published: null,
    });
    expect(h.row().revision).toBe(0);
    expect(h.data.get("click_maps")).toHaveLength(1);
  });
  it("creating replacement on an existing map preserves draft/publication/preparation/response", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: '{"relationship":"Independent"}',
        preparationAt: now - 10,
        responseJson: '{"status":"approved","text":""}',
        responseRevision: 1,
        responseAt: now - 5,
      }),
    });
    const before = structuredClone(h.row());
    await h.caller.createLink({ singleId: 7 });
    for (const key of [
      "draft_json",
      "revision",
      "published_json",
      "published_revision",
      "preparation_json",
      "response_json",
      "response_revision",
    ])
      expect(h.row()[key]).toEqual(before[key]);
  });
  it("revocation clears hash; absent revocation never inserts; revoked map can explicitly get new link", async () => {
    const h = harness({ row: mapRow() });
    expect(await h.caller.revoke({ singleId: 7 })).toEqual({ revoked: true });
    expect(h.row()).toMatchObject({ share_token_hash: null, revoked_at: now });
    await expect(h.publicCaller.open({ token })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const link = await h.caller.createLink({ singleId: 7 });
    expect(h.row().revoked_at).toBeNull();
    expect(await h.publicCaller.open({ token: link.token })).toMatchObject({
      publishedRevision: 1,
    });
    const absent = harness();
    expect(await absent.caller.revoke({ singleId: 7 })).toEqual({
      revoked: true,
    });
    expect(absent.data.get("click_maps")).toHaveLength(0);
    expect(absent.writes).toHaveLength(0);
  });
  it("unconfirmed affectedRows fails closed for staff save and publish", async () => {
    const h = harness({ row: mapRow() });
    h.failUpdate();
    await expect(
      h.caller.save({ singleId: 7, expectedRevision: 2, document })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      h.caller.publish({ singleId: 7, expectedRevision: 2 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
});

describe("public projection, token security and independent preparation/feedback", () => {
  it("open is mutation/POST and strictly read-only, with exact public whitelist", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: '{"relationship":"Independent"}',
        preparationAt: now - 10,
        responseJson: '{"status":"clarify","text":"Synthetic question"}',
        responseRevision: 1,
        responseAt: now - 5,
      }),
    });
    expect(clickMapRouter._def.procedures.open._def.type).toBe("mutation");
    for (const operation of ["savePreparation", "respond"] as const)
      expect(clickMapRouter._def.procedures[operation]._def.type).toBe(
        "mutation"
      );
    const result = await h.publicCaller.open({ token });
    expect(result).toEqual({
      profile: { firstName: "Synthetic", gender: "female" },
      profileContext,
      published: document,
      publishedRevision: 1,
      publishedAt: now - 1000,
      preparation: {
        answers: { relationship: "Independent" },
        updatedAt: now - 10,
      },
      refinement: null,
      completion: null,
      response: {
        status: "clarify",
        text: "Synthetic question",
        revision: 1,
        updatedAt: now - 5,
      },
      expiresAt: now + 100000,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("PRIVATE_");
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain(hash(token));
    expect(result.profile).not.toHaveProperty("id");
    expect(result).not.toHaveProperty("draft");
    expect(result).not.toHaveProperty("singleId");
    expect(h.writes).toHaveLength(0);
    expect(h.queries.every(query => query.sql.startsWith("select"))).toBe(true);
    expect(h.queries[0].sql).toContain("`click_maps`.`share_token_hash` = ?");
    expect(h.queries[0].params[0]).toBe(hash(token));
  });
  it.each(["invalid", "expired", "exact-expiry", "revoked", "rotated"])(
    "%s token denied for all public operations",
    async kind => {
      const patch =
        kind === "expired"
          ? { expiresAt: now - 1 }
          : kind === "exact-expiry"
            ? { expiresAt: now }
            : kind === "revoked"
              ? { revokedAt: now }
              : kind === "rotated"
                ? { shareTokenHash: hash("b".repeat(64)) }
                : {};
      const h = harness({ row: mapRow(patch) });
      const bearer = kind === "invalid" ? "c".repeat(64) : token;
      await expect(
        h.publicCaller.open({ token: bearer })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        h.publicCaller.savePreparation({
          token: bearer,
          answers: { relationship: "Synthetic answer" },
        })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        h.publicCaller.respond({
          token: bearer,
          publishedRevision: 1,
          response: { status: "approved", text: "" },
        })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(h.writes).toHaveLength(0);
    }
  );
  it("preparation is saved before publication and never copies answers into draft/profile", async () => {
    const h = harness();
    const link = await h.caller.createLink({ singleId: 7 });
    const sources = structuredClone(h.data.get("singles"));
    expect(
      await h.publicCaller.savePreparation({
        token: link.token,
        answers: {
          relationship: "  Synthetic answer  ",
          distance: "Thirty minutes",
        },
      })
    ).toEqual({ saved: true, updatedAt: now });
    expect(h.row()).toMatchObject({
      preparation_json:
        '{"relationship":"Synthetic answer","distance":"Thirty minutes"}',
      preparation_at: now,
      draft_json: JSON.stringify(emptyClickMap()),
      revision: 0,
      published_json: null,
    });
    expect(h.data.get("singles")).toEqual(sources);
    expect((await h.caller.get({ singleId: 7 })).preparation).toEqual({
      answers: { relationship: "Synthetic answer", distance: "Thirty minutes" },
      updatedAt: now,
    });
  });
  it.each([{}, { relationship: undefined }])(
    "completely empty preparation is rejected without a DB call",
    async answers => {
      harness({ row: mapRow() });
      await expect(
        clickMapRouter
          .createCaller(publicContext() as any)
          .savePreparation({ token, answers })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it.each(["approved", "correction", "clarify"] as const)(
    "%s response binds exact published revision and changes no profile/draft",
    async status => {
      const h = harness({ row: mapRow() });
      const before = structuredClone(h.row());
      const sources = structuredClone(h.data.get("singles"));
      const response = {
        status,
        text: status === "approved" ? "" : "Synthetic feedback",
      };
      expect(
        await h.publicCaller.respond({ token, publishedRevision: 1, response })
      ).toEqual({ saved: true });
      expect(h.row()).toMatchObject({
        response_json: JSON.stringify(response),
        response_revision: 1,
        response_at: now,
        draft_json: before.draft_json,
        revision: before.revision,
        published_json: before.published_json,
      });
      expect(h.data.get("singles")).toEqual(sources);
      expect(h.writes[0].sql).toContain("`published_revision` = ?");
      expect(h.writes[0].sql).toContain("`share_token_hash` = ?");
      expect(h.writes[0].sql).toContain("`revoked_at` is null");
      expect(h.writes[0].sql).toContain("`expires_at` > ?");
    }
  );
  it.each([0, 2])(
    "stale revision %s feedback rejected without overwriting response",
    async publishedRevision => {
      const h = harness({ row: mapRow() });
      await expect(
        h.publicCaller.respond({
          token,
          publishedRevision,
          response: { status: "approved", text: "" },
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(h.writes).toHaveLength(0);
    }
  );
  it("feedback requires a published map, not merely a preparation link", async () => {
    const h = harness({
      row: mapRow({
        publishedJson: null,
        publishedRevision: null,
        publishedAt: null,
      }),
    });
    await expect(
      h.publicCaller.respond({
        token,
        publishedRevision: 0,
        response: { status: "approved", text: "" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it("public POST errors and success have privacy headers", async () => {
    harness({ row: mapRow() });
    const ctx = publicContext();
    const caller = clickMapRouter.createCaller(ctx as any);
    await caller.open({ token });
    await caller.savePreparation({
      token,
      answers: { relationship: "Synthetic" },
    });
    await caller.respond({
      token,
      publishedRevision: 1,
      response: { status: "approved", text: "" },
    });
    expect(ctx.res.setHeader).toHaveBeenCalledWith(
      "Referrer-Policy",
      "no-referrer"
    );
    expect(ctx.res.setHeader).toHaveBeenCalledWith(
      "X-Robots-Tag",
      "noindex, nofollow, noarchive"
    );
  });
});

describe("public open revalidates after the profile lookup yields", () => {
  for (const transport of ["service", "router"] as const) {
    const open = (h: ReturnType<typeof harness>) =>
      transport === "service"
        ? openClickMap({ token })
        : h.publicCaller.open({ token });
    const assertReadOnly = (h: ReturnType<typeof harness>) => {
      expect(h.writes).toHaveLength(0);
      expect(h.queries.every(query => query.sql.startsWith("select"))).toBe(
        true
      );
    };
    const changes = [
      ["revoke", { revoked_at: now }],
      ["revoke-clearing-hash", { revoked_at: now, share_token_hash: null }],
      ["rotate", { share_token_hash: hash("b".repeat(64)) }],
      ["exact-expiry", { expires_at: now }],
      ["expired", { expires_at: now - 1 }],
      ["unflag", { isPersonalMatchmaking: false }],
      ["seed", { isSeed: true }],
      ["US", { market: "us" }],
      ["missing", null],
    ] as const;
    it.each(changes)(
      `${transport}: open rejects %s completed while requireProfile yields`,
      async (change, patch) => {
        const h = harness({ row: mapRow() });
        h.afterSelect("singles", async () => {
          // The eligible profile has already been projected, but the service
          // awaits its transport promise while the concurrent change completes.
          await Promise.resolve();
          if (change === "missing") h.data.set("singles", []);
          else if (["unflag", "seed", "US"].includes(change))
            h.mutateProfile(patch);
          else Object.assign(h.row(), patch);
        });
        await expect(open(h)).rejects.toMatchObject({
          code: "NOT_FOUND",
          message: "הקישור אינו תקף או אינו זמין עוד",
        });
        expect(h.queries).toHaveLength(3);
        const final = h.queries[2];
        expect(final.sql).toContain("`click_maps`.`single_id` = ?");
        expect(final.sql).toContain("`click_maps`.`share_token_hash` = ?");
        expect(final.sql).toContain("`click_maps`.`revoked_at` is null");
        expect(final.sql).toContain("`click_maps`.`expires_at` > ?");
        expect(final.sql).toContain("exists (select 1 from `singles`");
        expect(final.params).toEqual([7, hash(token), now, 7, 1]);
        assertReadOnly(h);
      }
    );
    it(`${transport}: open returns the latest still-valid map snapshot after requireProfile yields`, async () => {
      const h = harness({
        row: mapRow({
          publishedJson: JSON.stringify({
            ...document,
            intro: "STALE_CONTENT",
          }),
        }),
      });
      const latestDocument = { ...document, intro: "Latest publication" };
      h.afterSelect("singles", async () => {
        await Promise.resolve();
        Object.assign(h.row(), {
          published_json: JSON.stringify(latestDocument),
          published_revision: 3,
          published_at: now,
          preparation_json: '{"relationship":"Latest preparation"}',
          preparation_at: now,
          response_json: '{"status":"clarify","text":"Latest feedback"}',
          response_revision: 2,
          response_at: now,
          expires_at: now + 200000,
        });
      });
      const result = await open(h);
      expect(result).toEqual({
        profile: { firstName: "Synthetic", gender: "female" },
        profileContext,
        published: latestDocument,
        publishedRevision: 3,
        publishedAt: now,
        preparation: {
          answers: { relationship: "Latest preparation" },
          updatedAt: now,
        },
        refinement: null,
        completion: null,
        response: {
          status: "clarify",
          text: "Latest feedback",
          revision: 2,
          updatedAt: now,
        },
        expiresAt: now + 200000,
      });
      expect(JSON.stringify(result)).not.toMatch(/STALE_CONTENT|PRIVATE_/);
      assertReadOnly(h);
    });
    it(`${transport}: open uses current time after requireProfile yields past expiry`, async () => {
      const h = harness({ row: mapRow() });
      h.afterSelect("singles", async () => {
        await Promise.resolve();
        vi.mocked(Date.now).mockReturnValue(now + 100000);
      });
      await expect(open(h)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(h.queries[2].params).toEqual([7, hash(token), now + 100000, 7, 1]);
      assertReadOnly(h);
    });
    it(`${transport}: open rechecks current expiry when the guarded final SELECT yields`, async () => {
      const h = harness({ row: mapRow() });
      h.afterSelect("singles", () => {
        h.afterSelect("click_maps", async () => {
          await Promise.resolve();
          vi.mocked(Date.now).mockReturnValue(now + 100000);
        });
      });
      await expect(open(h)).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(h.queries[2].params).toEqual([7, hash(token), now, 7, 1]);
      assertReadOnly(h);
    });
    it(`${transport}: open sanitizes guarded final SELECT failures without writes`, async () => {
      const h = harness({ row: mapRow() });
      h.afterSelect("singles", () => {
        h.client.query.mockRejectedValueOnce(new Error("PRIVATE_SQL_TOKEN"));
      });
      const error = await open(h).catch(error => error);
      expect(error).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "לא ניתן לטעון את המפה כרגע",
      });
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toContain("PRIVATE_");
      assertReadOnly(h);
    });
  }
});

describe("atomic public writes defend revoke/rotation/publication/expiry/eligibility races", () => {
  it.each(["createLink", "publish"] as const)(
    "staff %s rejects concurrent link revocation or publication",
    async operation => {
      for (const change of [
        { share_token_hash: null, revoked_at: now },
        { share_token_hash: hash("b".repeat(64)), published_revision: 2 },
      ]) {
        const h = harness({ row: mapRow() });
        h.beforeUpdate(() => Object.assign(h.row(), change));
        await expect(
          (h.caller[operation] as any)(
            operation === "publish"
              ? { singleId: 7, expectedRevision: 2 }
              : { singleId: 7 }
          )
        ).rejects.toMatchObject({ code: "CONFLICT" });
        expect(h.writes).toHaveLength(0);
        expect(h.row().response_json).toBeNull();
      }
    }
  );
  it("two simultaneous link replacements yield exactly one success and one conflict", async () => {
    const h = harness({ row: mapRow() });
    const results = await Promise.allSettled([
      h.caller.createLink({ singleId: 7 }),
      h.caller.createLink({ singleId: 7 }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(
      1
    );
    expect(h.writes).toHaveLength(1);
  });
  it("replacement rejects a concurrently saved draft without altering it or publishing", async () => {
    const h = harness({ row: mapRow() });
    h.beforeUpdate(() => {
      h.row().revision = 3;
      h.row().draft_json = "NEWER_PRIVATE_DRAFT";
    });
    await expect(h.caller.createLink({ singleId: 7 })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(h.row().draft_json).toBe("NEWER_PRIVATE_DRAFT");
    expect(h.row().published_revision).toBe(1);
    expect(h.writes).toHaveLength(0);
  });
  const races = [
    "revoke",
    "rotate",
    "publish",
    "expiry",
    "unflag",
    "seed",
    "US",
    "missing",
  ] as const;
  it.each(races)("preparation rejects a concurrent %s", async race => {
    const h = harness({ row: mapRow() });
    h.beforeUpdate(() => applyRace(h, race));
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { relationship: "Synthetic" },
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.row().preparation_json).toBeNull();
    expect(h.writes).toHaveLength(0);
  });
  it.each(races)("response rejects a concurrent %s", async race => {
    const h = harness({ row: mapRow() });
    h.beforeUpdate(() => applyRace(h, race));
    await expect(
      h.publicCaller.respond({
        token,
        publishedRevision: 1,
        response: { status: "approved", text: "" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.row().response_json).toBeNull();
    expect(h.writes).toHaveLength(0);
  });
  it("response rejects changed publishedRevision even if hash has not yet changed", async () => {
    const h = harness({ row: mapRow() });
    h.beforeUpdate(() => {
      h.row().published_revision = 2;
    });
    await expect(
      h.publicCaller.respond({
        token,
        publishedRevision: 1,
        response: { status: "approved", text: "" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it("staff write rechecks eligibility atomically after reading it", async () => {
    const h = harness({ row: mapRow() });
    h.beforeUpdate(() => h.mutateProfile({ isPersonalMatchmaking: false }));
    await expect(
      h.caller.save({ singleId: 7, expectedRevision: 2, document })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  function applyRace(
    h: ReturnType<typeof harness>,
    race: (typeof races)[number]
  ) {
    if (race === "revoke") {
      h.row().revoked_at = now;
      h.row().share_token_hash = null;
    } else if (race === "rotate")
      h.row().share_token_hash = hash("b".repeat(64));
    else if (race === "publish") {
      h.row().published_revision = 2;
      h.row().share_token_hash = hash("b".repeat(64));
    } else if (race === "expiry") h.row().expires_at = now;
    else if (race === "missing") h.data.set("singles", []);
    else
      h.mutateProfile(
        race === "unflag"
          ? { isPersonalMatchmaking: false }
          : race === "seed"
            ? { isSeed: true }
            : { market: "us" }
      );
  }
});

describe("strict bounded schema and source isolation", () => {
  it.each([
    { ...document, extra: "unexpected" },
    { ...document, relationship: "x".repeat(1801) },
    {
      ...document,
      priorities: [{ title: "Synthetic", detail: "", source: "invalid" }],
    },
    {
      ...document,
      compass: [
        { area: "family", summary: "", kind: "anchor", source: "said" },
        { area: "family", summary: "", kind: "flexible", source: "said" },
      ],
    },
  ])("invalid document rejected at actual router before DB", async invalid => {
    harness();
    await expect(
      clickMapRouter
        .createCaller(staffContext() as any)
        .save({ singleId: 7, expectedRevision: 0, document: invalid as any })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("strict public inputs reject profile/internal keys, oversized answers, invalid statuses and blank corrections", async () => {
    const h = harness({ row: mapRow() });
    await expect(
      h.publicCaller.open({ token, singleId: 7 } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { adminNotes: "Injected" },
      } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { relationship: "x".repeat(1401) },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      h.publicCaller.respond({
        token,
        publishedRevision: 1,
        response: { status: "correction", text: " " },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      h.publicCaller.respond({
        token,
        publishedRevision: 1,
        response: { status: "wrong", text: "Synthetic" },
      } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      h.publicCaller.respond({
        token,
        publishedRevision: 1,
        response: { status: "approved", text: "x".repeat(4001) },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.writes).toHaveLength(0);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("direct service reuses document/token/empty preparation validation", async () => {
    harness();
    await expect(
      saveClickMap({
        singleId: 7,
        expectedRevision: 0,
        document: { ...document, hidden: "Invalid" } as any,
      })
    ).rejects.toThrow();
    expect(mocks.getDb).not.toHaveBeenCalled();
    await expect(
      saveClickMapPreparation({ token, answers: {} })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(openClickMap({ token: "malformed" })).rejects.toThrow();
  });
  it("complete lifecycle writes only the new table and leaves all profile sources byte-for-byte unchanged", async () => {
    const h = harness();
    const sources = structuredClone(h.data.get("singles"));
    const preparationLink = await h.caller.createLink({ singleId: 7 });
    await h.publicCaller.savePreparation({
      token: preparationLink.token,
      answers: { relationship: "Independent preparation" },
    });
    await h.caller.save({ singleId: 7, expectedRevision: 0, document });
    const published = await h.caller.publish({
      singleId: 7,
      expectedRevision: 1,
    });
    await h.publicCaller.respond({
      token: published.token!,
      publishedRevision: 1,
      response: { status: "correction", text: "Independent feedback" },
    });
    await h.caller.revoke({ singleId: 7 });
    expect(h.data.get("singles")).toEqual(sources);
    expect(
      h.writes.every(write =>
        /^(?:insert ignore into|update) `click_maps`/.test(write.sql)
      )
    ).toBe(true);
    expect(
      h.queries
        .filter(
          query =>
            query.sql.startsWith("select") &&
            query.sql.includes("from `singles`")
        )
        .every(
          query => !/email|dnaScores|questionnaire|adminNotes/.test(query.sql)
        )
    ).toBe(true);
  });
  it("migration columns/indexes match the dedicated Drizzle table; 0060 is additive", () => {
    const migration = readFileSync(
      "drizzle/migrations/0060_click_maps.sql",
      "utf8"
    );
    for (const column of Object.values(getTableColumns(clickMaps)))
      expect(migration).toContain(`\`${column.name}\``);
    expect(migration).toContain(
      "UNIQUE KEY `click_maps_single_uq` (`single_id`)"
    );
    expect(migration).toContain(
      "UNIQUE KEY `click_maps_token_hash_uq` (`share_token_hash`)"
    );
    expect(migration).not.toMatch(/\b(?:ALTER|UPDATE|DELETE|INSERT|DROP)\b/i);
  });
});

describe("recoverable stable HMAC links", () => {
  const lifetime = 90 * 24 * 60 * 60 * 1000;
  const derive = (singleId: number, expiry: number) =>
    createHmac("sha256", "synthetic-click-map-test-secret-only")
      .update(`hilit-caspi:click-map:share:v1:${singleId}:${expiry}`)
      .digest("hex");
  it("creates a deterministic link stored only as hash, recoverable across editor visits and publication", async () => {
    const h = harness();
    const link = await h.caller.createLink({ singleId: 7 });
    expect(link.token).toBe(derive(7, now + lifetime));
    expect(JSON.stringify(h.row())).not.toContain(link.token);
    const getter = await h.caller.get({ singleId: 7 });
    expect(getter.link).toEqual({
      active: true,
      expiresAt: link.expiresAt,
      url: `https://hilitcaspi.com/click-map#${link.token}`,
    });
    await h.publicCaller.savePreparation({
      token: link.token,
      answers: {
        strength: "Synthetic strength",
        additions: "Synthetic additions",
      },
    });
    await h.caller.save({ singleId: 7, expectedRevision: 0, document });
    const published = await h.caller.publish({
      singleId: 7,
      expectedRevision: 1,
    });
    expect(published).toEqual({ ...link, revision: 1 });
    expect(await h.publicCaller.open({ token: link.token })).toMatchObject({
      publishedRevision: 1,
      preparation: {
        answers: {
          strength: "Synthetic strength",
          additions: "Synthetic additions",
        },
      },
    });
    expect((await h.caller.get({ singleId: 7 })).link.url).toBe(
      getter.link.url
    );
    await h.caller.save({
      singleId: 7,
      expectedRevision: 1,
      document: { ...document, intro: "Updated saved map" },
    });
    expect(
      await h.caller.publish({ singleId: 7, expectedRevision: 2 })
    ).toEqual({ ...link, revision: 2 });
    expect(
      (await h.publicCaller.open({ token: link.token })).published?.intro
    ).toBe("Updated saved map");
  });
  it("publishes an absent link as recoverable and later preserves it", async () => {
    const h = harness({
      row: mapRow({ shareTokenHash: null, expiresAt: null }),
    });
    const link = await h.caller.publish({ singleId: 7, expectedRevision: 2 });
    expect(link.token).toBe(derive(7, now + lifetime));
    expect((await h.caller.get({ singleId: 7 })).link.url).toBe(
      `https://hilitcaspi.com/click-map#${link.token}`
    );
    expect(
      await h.caller.publish({ singleId: 7, expectedRevision: 2 })
    ).toEqual(link);
  });
  it("same-clock explicit replacement increments expiry, isolates ids and does not reuse a revoked token", async () => {
    const a = harness();
    const first = await a.caller.createLink({ singleId: 7 });
    const second = await a.caller.createLink({ singleId: 7 });
    expect(second.expiresAt).toBe(first.expiresAt + 1);
    expect(second.token).toBe(derive(7, second.expiresAt));
    expect(second.token).not.toBe(first.token);
    await a.caller.revoke({ singleId: 7 });
    expect((await a.caller.get({ singleId: 7 })).link).toMatchObject({
      active: false,
      url: null,
    });
    const third = await a.caller.createLink({ singleId: 7 });
    expect(third.expiresAt).toBe(second.expiresAt + 1);
    expect(third.token).not.toBe(second.token);
    const b = harness({ profile: { ...profile, id: 8 } });
    const other = await b.caller.createLink({ singleId: 8 });
    expect(other.expiresAt).toBe(first.expiresAt);
    expect(other.token).toBe(derive(8, other.expiresAt));
    expect(other.token).not.toBe(first.token);
    await expect(
      b.publicCaller.open({ token: first.token })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      b.publicCaller.savePreparation({
        token: first.token,
        answers: { additions: "Other owner" },
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("preserves a legacy active bearer and exposes no recovery URL until explicit rotation", async () => {
    const h = harness({ row: mapRow() });
    expect((await h.caller.get({ singleId: 7 })).link).toEqual({
      active: true,
      expiresAt: now + 100000,
      url: null,
    });
    expect(
      await h.caller.publish({ singleId: 7, expectedRevision: 2 })
    ).toEqual({ token: null, expiresAt: now + 100000, revision: 2 });
    expect(h.row().share_token_hash).toBe(hash(token));
    expect((await h.publicCaller.open({ token })).publishedRevision).toBe(2);
    const replacement = await h.caller.createLink({ singleId: 7 });
    expect((await h.caller.get({ singleId: 7 })).link.url).toBe(
      `https://hilitcaspi.com/click-map#${replacement.token}`
    );
    await expect(h.publicCaller.open({ token })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it.each(["", "   "])(
    "missing signing secret fails closed without insertion or random fallback (%s)",
    async secret => {
      vi.stubEnv("JWT_SECRET", secret);
      const h = harness();
      await expect(h.caller.createLink({ singleId: 7 })).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
      });
      expect(h.writes).toHaveLength(0);
      const published = harness({
        row: mapRow({ shareTokenHash: null, expiresAt: null }),
      });
      await expect(
        published.caller.publish({ singleId: 7, expectedRevision: 2 })
      ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect(published.writes).toHaveLength(0);
    }
  );
  it("secret changes cannot falsely recover stored tokens, but do not invalidate legacy bearer lookup", async () => {
    const h = harness();
    const link = await h.caller.createLink({ singleId: 7 });
    vi.stubEnv("JWT_SECRET", "different-synthetic-secret");
    expect((await h.caller.get({ singleId: 7 })).link).toMatchObject({
      active: true,
      url: null,
    });
    expect(
      (await h.publicCaller.open({ token: link.token })).published
    ).toBeNull();
    await h.caller.save({ singleId: 7, expectedRevision: 0, document });
    expect(
      await h.caller.publish({ singleId: 7, expectedRevision: 1 })
    ).toEqual({ token: null, expiresAt: link.expiresAt, revision: 1 });
  });
  it("expired links expose no URL and publication rotates with a new expiry", async () => {
    const expiry = now - 1;
    const h = harness({
      row: mapRow({
        expiresAt: expiry,
        shareTokenHash: hash(derive(7, expiry)),
      }),
    });
    expect((await h.caller.get({ singleId: 7 })).link).toEqual({
      active: false,
      expiresAt: expiry,
      url: null,
    });
    const result = await h.caller.publish({ singleId: 7, expectedRevision: 2 });
    expect(result.token).toBe(derive(7, now + lifetime));
    expect(result.expiresAt).toBe(now + lifetime);
  });
});

describe("partial preparation contributions and exact observed-state CAS", () => {
  const initial = {
    relationship: "Existing relationship",
    family: "Existing family",
    strength: "Existing strength",
    futureVision: "Existing vision",
    beliefHolding: "Existing thought",
    beliefOpening: "Existing opening",
    nextStep: "Existing next step",
    additions: "Existing additions",
  };
  it.each(["additions", "futureVision", "relationship"] as const)(
    "explicitly clears only %s while preserving every other answer",
    async key => {
      const h = harness({
        row: mapRow({
          preparationJson: JSON.stringify(initial),
          preparationAt: now - 5,
        }),
      });
      expect(
        await h.publicCaller.savePreparation({
          token,
          expectedUpdatedAt: now - 5,
          answers: { [key]: "   " },
        })
      ).toEqual({ saved: true, updatedAt: now });
      expect(JSON.parse(h.row().preparation_json)).toEqual({
        ...initial,
        [key]: "",
      });
      expect(
        (await h.caller.get({ singleId: 7 })).preparation?.answers[key]
      ).toBe("");
    }
  );
  it("merges partial answers preserving every unmentioned exercise/addition and keeps sources unchanged", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: JSON.stringify(initial),
        preparationAt: now - 5,
      }),
    });
    const sources = structuredClone(h.data.get("singles"));
    const before = structuredClone(h.row());
    expect(
      await h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: now - 5,
        answers: { distance: "New distance" },
      })
    ).toEqual({ saved: true, updatedAt: now });
    expect(JSON.parse(h.row().preparation_json)).toEqual({
      ...initial,
      distance: "New distance",
    });
    expect(
      await h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: now,
        answers: { strength: "New strength", additions: "New additions" },
      })
    ).toEqual({ saved: true, updatedAt: now + 1 });
    expect(JSON.parse(h.row().preparation_json)).toEqual({
      ...initial,
      distance: "New distance",
      strength: "New strength",
      additions: "New additions",
    });
    expect(h.row().draft_json).toBe(before.draft_json);
    expect(h.row().response_json).toBe(before.response_json);
    expect(h.row().revision).toBe(before.revision);
    expect(h.data.get("singles")).toEqual(sources);
    const update = h.writes[0].sql;
    expect(update).toContain(
      "binary `click_maps`.`preparation_json` = binary ?"
    );
    expect(update).toContain("`click_maps`.`preparation_at` = ?");
    expect(update).toContain("`click_maps`.`share_token_hash` = ?");
  });
  it("null expectedUpdatedAt accepts only a never-saved row; a stale client cannot overwrite newer text", async () => {
    const h = harness({ row: mapRow() });
    expect(
      await h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: null,
        answers: { additions: "First text" },
      })
    ).toEqual({ saved: true, updatedAt: now });
    const before = structuredClone(h.row());
    await expect(
      h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: null,
        answers: { additions: "Stale text" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      h.publicCaller.savePreparation({
        token,
        expectedUpdatedAt: now - 1,
        answers: { additions: "Other stale text" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.row()).toEqual(before);
  });
  it.each([false, true])(
    "same-clock concurrent saves yield one winner and no lost update, expected version supplied=%s",
    async withExpected => {
      const h = harness({
        row: mapRow({
          preparationJson: JSON.stringify(initial),
          preparationAt: now,
        }),
      });
      const version = withExpected ? { expectedUpdatedAt: now } : {};
      const results = await Promise.allSettled([
        h.publicCaller.savePreparation({
          token,
          ...version,
          answers: { additions: "Writer A" },
        }),
        h.publicCaller.savePreparation({
          token,
          ...version,
          answers: { additions: "Writer B" },
        }),
      ]);
      expect(
        results.filter(result => result.status === "fulfilled")
      ).toHaveLength(1);
      const failed = results.find(
        result => result.status === "rejected"
      ) as PromiseRejectedResult;
      expect(failed.reason).toMatchObject({ code: "CONFLICT" });
      expect(h.row().preparation_at).toBe(now + 1);
      expect(JSON.parse(h.row().preparation_json)).toEqual({
        ...initial,
        additions: expect.stringMatching(/^Writer [AB]$/),
      });
      expect(h.writes).toHaveLength(1);
      await expect(
        h.publicCaller.savePreparation({
          token,
          expectedUpdatedAt: now,
          answers: { additions: "Still stale" },
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
    }
  );
  it("exact JSON guard rejects a concurrent edit even if timestamp did not change", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: '{"additions":"Case sensitive"}',
        preparationAt: now,
      }),
    });
    h.beforeUpdate(() => {
      h.row().preparation_json = '{"additions":"case sensitive"}';
    });
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { strength: "Contribution" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.row().preparation_json).toBe('{"additions":"case sensitive"}');
    expect(h.writes).toHaveLength(0);
  });
  it("timestamp guard rejects a concurrent timestamp-only change", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: JSON.stringify(initial),
        preparationAt: now,
      }),
    });
    h.beforeUpdate(() => {
      h.row().preparation_at = now + 1;
    });
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { strength: "Contribution" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(JSON.parse(h.row().preparation_json)).toEqual(initial);
    expect(h.writes).toHaveLength(0);
  });
  it("explicit blank clears only a mentioned field and undefined direct-service fields preserve stored values", async () => {
    const h = harness({
      row: mapRow({
        preparationJson: JSON.stringify(initial),
        preparationAt: now - 1,
      }),
    });
    await saveClickMapPreparation({
      token,
      answers: {
        strength: undefined,
        family: "",
        additions: "New contribution",
      },
    });
    expect(JSON.parse(h.row().preparation_json)).toEqual({
      ...initial,
      family: "",
      additions: "New contribution",
    });
  });
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "wrong"])(
    "invalid expected timestamp %s rejected before DB",
    async expectedUpdatedAt => {
      harness();
      await expect(
        clickMapRouter.createCaller(publicContext() as any).savePreparation({
          token,
          answers: { additions: "Text" },
          expectedUpdatedAt,
        } as any)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(mocks.getDb).not.toHaveBeenCalled();
    }
  );
  it("publication change during preparation conflicts without discarding the new publication", async () => {
    const h = harness({ row: mapRow() });
    h.beforeUpdate(() => {
      h.row().published_revision = 2;
    });
    await expect(
      h.publicCaller.savePreparation({
        token,
        answers: { additions: "Independent contribution" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.row().published_revision).toBe(2);
    expect(h.row().preparation_json).toBeNull();
    expect(h.writes).toHaveLength(0);
  });
});

describe("profile context public/team boundary", () => {
  it("both getters share facts and canonical DNA; only staff profile includes phone", async () => {
    const h = harness({
      profile: {
        ...profile,
        age: 42,
        city: "עיר בדיקה",
        dnaType: "romantic",
        hasKids: false,
        numKids: 0,
        shomerShabbat: false,
        wantsKids: "open",
        relationshipPace: "slow",
        locationPreference: "close",
        photoUrl: "/manus-storage/singles/synthetic-owner.jpg",
      },
      row: mapRow(),
    });
    const staff = await h.caller.get({ singleId: 7 });
    const publicResult = await h.publicCaller.open({ token });
    expect(publicResult.profileContext).toEqual(staff.profileContext);
    expect(staff.profile).toEqual({
      id: 7,
      firstName: "Synthetic",
      gender: "female",
      phone: "PRIVATE_PHONE",
    });
    expect(publicResult.profile).toEqual({
      firstName: "Synthetic",
      gender: "female",
    });
    expect(publicResult.profileContext).toMatchObject({
      photoUrl: "/manus-storage/singles/synthetic-owner.jpg",
      dna: {
        code: "romantic",
        label: "הרומנטיקנית העמוקה",
        subtitle: "עומק, רגש, חיבור נשמתי",
      },
    });
    expect(JSON.stringify(publicResult)).not.toContain("PRIVATE_");
    const selects = h.queries.filter(query =>
      /^select [^()]+ from `singles` where/.test(query.sql)
    );
    expect(selects[0].sql).toContain("`phone`");
    expect(selects[1].sql).not.toContain("`phone`");
    for (const query of selects) {
      expect(query.sql).toContain("`photoUrl`");
      expect(query.sql).not.toMatch(
        /lastName|email|adminNotes|dnaScores|questionnaireToken|matchingDifficultyNote/
      );
    }
    expect(h.writes).toHaveLength(0);
  });
  it("missing phone remains explicit null on staff only", async () => {
    const h = harness({ profile: { ...profile, phone: null }, row: mapRow() });
    expect((await h.caller.get({ singleId: 7 })).profile.phone).toBeNull();
    expect((await h.publicCaller.open({ token })).profile).not.toHaveProperty(
      "phone"
    );
  });
});
