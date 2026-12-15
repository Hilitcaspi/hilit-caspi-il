import { createHash } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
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
import {
  emptyClickMap,
  type ClickMapDocument,
  type ClickMapPreference,
} from "../shared/clickMap";
import { clickMapRouter } from "./clickMapRouter";
import { finalizeClickMap, saveClickMapRefinement } from "./clickMapService";

const now = 1800000000000;
const token = "a".repeat(64);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const preference: ClickMapPreference = {
  title: "Shared routine",
  detail: "A calm evening together",
  source: "profile",
  topic: "routine",
  kind: "important",
};
const document: ClickMapDocument = {
  ...emptyClickMap(),
  phase: "after",
  intro: "Synthetic map",
  relationship: "Mutual respect",
  priorities: [
    { title: "Respect", detail: "Shared everyday life", source: "written" },
  ],
  lookingFor: [preference],
  notForMe: [
    {
      ...preference,
      title: "No rushed decisions",
      topic: "communication",
      kind: "boundary",
      source: "written",
    },
  ],
};
const beforeDocument: ClickMapDocument = {
  ...emptyClickMap(),
  phase: "before",
  intro: "Preparation for our meeting",
  lookingFor: [preference],
};
const profile = {
  id: 7,
  firstName: "Synthetic",
  gender: "female",
  isSeed: false,
  market: "il",
  isPersonalMatchmaking: true,
  about: "Existing self description",
  partnerDescription: "Existing explicit preference",
  relationshipPace: "slow",
  locationPreference: "close",
  isActive: false,
  isPaid: false,
  phone: "PRIVATE_PHONE",
  email: "PRIVATE_EMAIL",
  adminNotes: "PRIVATE_NOTES",
};
const privacy = {
  "Cache-Control": "private, no-store",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
};
function context(staff = false) {
  return {
    req: {},
    res: { setHeader: vi.fn() },
    user: null,
    teamMember: staff
      ? {
          id: 99,
          role: "team",
          name: "Synthetic staff",
          email: "staff@example.test",
        }
      : null,
  };
}
function row(patch: Partial<ClickMapRow> = {}): ClickMapRow {
  return {
    id: 1,
    singleId: 7,
    draftJson: JSON.stringify(document),
    revision: 1,
    publishedJson: JSON.stringify(document),
    publishedRevision: 1,
    publishedAt: now - 100,
    shareTokenHash: hash(token),
    expiresAt: now + 600000,
    revokedAt: null,
    preparationJson: null,
    preparationAt: null,
    responseJson: '{"status":"approved","text":"Legacy response"}',
    responseRevision: 1,
    responseAt: now - 10,
    createdAt: now - 1000,
    updatedAt: now - 100,
    ...patch,
  };
}
/** Only database transport is stubbed. No service/router behavior or WHERE
 * evaluator is duplicated; actual guarded SQL is inspected and actual TiDB
 * execution is covered by the separate fail-closed integration runner. */
function harness(
  patch: Partial<ClickMapRow> = {},
  profilePatch: Record<string, unknown> = {}
) {
  const current = row(patch),
    source = { ...profile, ...profilePatch };
  const writes: Record<string, unknown>[] = [],
    guards: string[] = [];
  let updateResult: unknown = [{ affectedRows: 1 }, []];
  let beforeWrite: (() => void) | undefined;
  let failure: Error | undefined;
  const db = {
    select: vi.fn(() => ({
      from: (table: unknown) => ({
        where: (_guard: unknown) => ({
          limit: async () => {
            if (failure) throw failure;
            return [structuredClone(table === singles ? source : current)];
          },
        }),
      }),
    })),
    update: vi.fn((table: unknown) => {
      expect(table).toBe(clickMaps);
      return {
        set: (values: Record<string, unknown>) => ({
          where: async (guard: any) => {
            guards.push(new MySqlDialect().sqlToQuery(guard).sql);
            beforeWrite?.();
            beforeWrite = undefined;
            if (failure) throw failure;
            if (
              Array.isArray(updateResult) &&
              updateResult[0]?.affectedRows === 1
            ) {
              Object.assign(current, values);
              writes.push(values);
            }
            return updateResult;
          },
        }),
      };
    }),
    insert: vi.fn(() => ({
      ignore: () => ({ values: async () => undefined }),
    })),
  };
  mocks.getDb.mockResolvedValue(db);
  const staffCtx = context(true),
    guestCtx = context();
  return {
    current,
    source,
    db,
    writes,
    guards,
    staffCtx,
    guestCtx,
    staff: clickMapRouter.createCaller(staffCtx as any),
    guest: clickMapRouter.createCaller(guestCtx as any),
    failWrite: (result: unknown = [{ affectedRows: 0 }, []]) => {
      updateResult = result;
    },
    beforeWrite: (hook: () => void) => {
      beforeWrite = hook;
    },
    fail: (error: Error) => {
      failure = error;
    },
  };
}
const refinementInput = (
  doc: ClickMapDocument = document,
  expectedUpdatedAt: number | null = null
) => ({
  token,
  publishedRevision: 1,
  expectedUpdatedAt,
  document: doc,
  openAnswers: [],
});
const finalInput = (expectedUpdatedAt: number | null = null) => ({
  token,
  publishedRevision: 1,
  expectedUpdatedAt,
});
function assertPrivateHeaders(ctx: ReturnType<typeof context>) {
  for (const [key, value] of Object.entries(privacy))
    expect(ctx.res.setHeader).toHaveBeenCalledWith(key, value);
}
function immutable(r: ClickMapRow) {
  const { preparationJson, preparationAt, updatedAt, ...rest } = r;
  return rest;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubEnv("JWT_SECRET", "synthetic-preference-test-secret");
  vi.stubGlobal("fetch", mocks.forbidden);
});
afterEach(() => {
  expect(mocks.forbidden).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("preparation phase cannot become post-meeting approval", () => {
  it("publishes valid before introduction, opens publicly and saves preparation preferences", async () => {
    const h = harness({
      draftJson: JSON.stringify(beforeDocument),
      publishedJson: null,
      publishedRevision: null,
      publishedAt: null,
    });
    await h.staff.publish({ singleId: 7, expectedRevision: 1 });
    const opened = await h.guest.open({ token });
    expect(opened.published).toEqual(beforeDocument);
    expect(opened.completion).toBeNull();
    const saved = await h.guest.savePreparation({
      token,
      expectedUpdatedAt: null,
      answers: {
        lookingFor: "My own appearance and routine words",
        notForMe: "My own explicit boundary",
      },
    });
    expect(saved.saved).toBe(true);
    expect((await h.staff.get({ singleId: 7 })).preparation?.answers).toEqual({
      lookingFor: "My own appearance and routine words",
      notForMe: "My own explicit boundary",
    });
    expect(h.source).toEqual(profile);
    assertPrivateHeaders(h.guestCtx);
  });
  it.each(["router", "service"])(
    "%s rejects before finalization without writes",
    async path => {
      const h = harness({ publishedJson: JSON.stringify(beforeDocument) });
      const initial = structuredClone(h.current);
      await expect(
        path === "router"
          ? h.guest.finalize(finalInput())
          : finalizeClickMap(finalInput())
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(h.current).toEqual(initial);
      expect(h.writes).toHaveLength(0);
    }
  );
  it("before finalization rejects even an exact previously stored completion replay", async () => {
    const publishedJson = JSON.stringify(beforeDocument);
    const completion = {
      hash: hash(publishedJson),
      publishedAt: now - 100,
      publishedRevision: 1,
      confirmedAt: now - 1,
      baseUpdatedAt: null,
      reviewedAt: null,
    };
    const h = harness({
      publishedJson,
      preparationJson: JSON.stringify({ _completion: completion }),
      preparationAt: now - 1,
    });
    expect((await h.guest.open({ token })).completion?.isCurrent).toBe(false);
    await expect(h.guest.finalize(finalInput())).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(h.guest.finalize(finalInput(now - 1))).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(h.writes).toHaveLength(0);
  });
  it.each(["router", "service"])(
    "%s rejects same-phase before refinement; preparation is required",
    async path => {
      const h = harness({ publishedJson: JSON.stringify(beforeDocument) });
      await expect(
        path === "router"
          ? h.guest.saveRefinement(refinementInput(beforeDocument))
          : saveClickMapRefinement(refinementInput(beforeDocument))
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(h.writes).toHaveLength(0);
    }
  );
  it.each([
    ["before", "after"],
    ["after", "before"],
    [undefined, "before"],
    ["before", undefined],
  ] as const)(
    "rejects effective phase change %s to %s",
    async (publishedPhase, inputPhase) => {
      const published = { ...document, phase: publishedPhase },
        input = { ...document, phase: inputPhase };
      const h = harness({ publishedJson: JSON.stringify(published) });
      await expect(
        h.guest.saveRefinement(refinementInput(input))
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(h.writes).toHaveLength(0);
    }
  );
  it.each([
    [undefined, "after"],
    ["after", undefined],
  ] as const)(
    "legacy effective after accepts equivalent phase %s to %s",
    async (publishedPhase, inputPhase) => {
      const h = harness({
        publishedJson: JSON.stringify({ ...document, phase: publishedPhase }),
      });
      await expect(
        h.guest.saveRefinement(
          refinementInput({ ...document, phase: inputPhase })
        )
      ).resolves.toMatchObject({ saved: true });
    }
  );
  it.each(["after", undefined] as const)(
    "%s still requires relationship and priority for staff publication",
    async phase => {
      const h = harness({
        draftJson: JSON.stringify({ ...beforeDocument, phase }),
      });
      await expect(
        h.staff.publish({ singleId: 7, expectedRevision: 1 })
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(h.writes).toHaveLength(0);
    }
  );
});

describe("preferences persist separately with provenance and completion invalidation", () => {
  it("roundtrips staff draft/publication and owner refinement without changing original or profile", async () => {
    const h = harness();
    await h.staff.save({ singleId: 7, expectedRevision: 1, document });
    expect((await h.staff.get({ singleId: 7 })).draft).toEqual(document);
    await h.staff.publish({ singleId: 7, expectedRevision: 2 });
    const before = immutable(h.current);
    const refined = {
      ...document,
      lookingFor: [
        {
          ...preference,
          source: "written" as const,
          detail: "Owner's revised preference",
        },
      ],
      notForMe: [],
    };
    await h.guest.saveRefinement({
      ...refinementInput(refined),
      publishedRevision: 2,
    });
    const owner = await h.guest.open({ token }),
      team = await h.staff.get({ singleId: 7 });
    expect(owner.refinement?.document).toEqual(refined);
    expect(team.refinement).toEqual(owner.refinement);
    expect(owner.published).toEqual(document);
    expect(team.draft).toEqual(document);
    expect(owner.published?.lookingFor?.[0].source).toBe("profile");
    expect(owner.refinement?.document.lookingFor?.[0].source).toBe("written");
    expect(immutable(h.current)).toEqual(before);
    expect(h.source).toEqual(profile);
    expect(JSON.stringify(owner)).not.toMatch(
      /PRIVATE_|_refinementPublication|_completion/
    );
    expect(
      owner.profileContext.facts.find(f => f.key === "partnerDescription")
        ?.value
    ).toBe(profile.partnerDescription);
    expect(owner.profileContext.knownAnswers.pace).toContain("איטי");
  });
  it.each(["lookingFor", "notForMe"] as const)(
    "owner changed %s invalidates finalization and stale finalize conflicts",
    async field => {
      const h = harness();
      const first = await h.guest.finalize(finalInput());
      const changed = {
        ...document,
        [field]: [
          {
            ...preference,
            source: "written",
            detail: "Owner changed explicit preference",
          },
        ],
      };
      const saved = await h.guest.saveRefinement(
        refinementInput(changed, first.updatedAt)
      );
      const opened = await h.guest.open({ token });
      expect(opened.completion).toEqual({
        ...first.completion,
        isCurrent: false,
      });
      expect(opened.refinement?.document[field]).toEqual(changed[field]);
      await expect(
        h.guest.finalize(finalInput(first.updatedAt))
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(
        (await h.guest.finalize(finalInput(saved.updatedAt))).completion
          .isCurrent
      ).toBe(true);
    }
  );
  it("preparation preference edits stay written answers and never infer profile or document points", async () => {
    const h = harness();
    const first = await h.guest.finalize(finalInput());
    await h.guest.savePreparation({
      token,
      expectedUpdatedAt: first.updatedAt,
      answers: {
        lookingFor: "What I explicitly wrote",
        notForMe: "What I explicitly ruled out",
      },
    });
    const opened = await h.guest.open({ token });
    expect(opened.preparation?.answers).toEqual({
      lookingFor: "What I explicitly wrote",
      notForMe: "What I explicitly ruled out",
    });
    expect(opened.published).toEqual(document);
    expect(opened.refinement).toBeNull();
    expect(opened.completion?.isCurrent).toBe(false);
    expect(h.source).toEqual(profile);
  });
  it("legacy documents with all new fields absent retain exact byte shape and response semantics", async () => {
    const { phase, lookingFor, notForMe, ...legacy } = document;
    const json = JSON.stringify(legacy);
    const h = harness({ draftJson: json, publishedJson: json });
    const opened = await h.guest.open({ token });
    expect(opened.published).toEqual(legacy);
    expect(opened.published).not.toHaveProperty("phase");
    expect(opened.published).not.toHaveProperty("lookingFor");
    expect(opened.completion).toBeNull();
    const initial = immutable(h.current);
    await h.guest.saveRefinement(refinementInput(legacy));
    expect((await h.guest.open({ token })).refinement?.document).toEqual(
      legacy
    );
    await h.guest.finalize(finalInput(now));
    expect(immutable(h.current)).toEqual(initial);
    expect(h.current.publishedJson).toBe(json);
    expect((await h.guest.open({ token })).response?.status).toBe("approved");
  });
});

const invalidDocuments = [
  { ...document, arbitrary: "PRIVATE_SPOOF" },
  { ...document, phase: "meeting" },
  { ...document, lookingFor: [{ ...preference, kind: "anchor" }] },
  { ...document, notForMe: [{ ...preference, kind: "forbidden" }] },
  { ...document, lookingFor: [{ ...preference, topic: "dna" }] },
  { ...document, lookingFor: [{ ...preference, source: "inferred" }] },
  { ...document, lookingFor: [{ ...preference, arbitrary: "PRIVATE_SPOOF" }] },
  { ...document, lookingFor: Array.from({ length: 13 }, () => preference) },
  { ...document, notForMe: Array.from({ length: 13 }, () => preference) },
];
describe("strict preference contracts and preserved security/CAS", () => {
  it.each(invalidDocuments)(
    "staff and owner reject invalid preference payload before DB: %j",
    async invalid => {
      const h = harness();
      await expect(
        h.staff.save({
          singleId: 7,
          expectedRevision: 1,
          document: invalid,
        } as any)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        h.guest.saveRefinement(refinementInput(invalid as any))
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(mocks.getDb).not.toHaveBeenCalled();
      expect(h.writes).toHaveLength(0);
      assertPrivateHeaders(h.guestCtx);
    }
  );
  it("accepts twelve explicit points in each section with all new provenance sources", async () => {
    const max = {
      ...document,
      lookingFor: Array.from({ length: 12 }, (_, i) => ({
        ...preference,
        title: `Point ${i}`,
        source: i % 2 ? ("written" as const) : ("profile" as const),
      })),
      notForMe: Array.from({ length: 12 }, () => ({
        ...preference,
        kind: "boundary" as const,
      })),
    };
    const h = harness();
    await h.guest.saveRefinement(refinementInput(max));
    expect((await h.guest.open({ token })).refinement?.document).toEqual(max);
  });
  it.each(["savePreparation", "saveRefinement", "finalize"] as const)(
    "%s stale clock rejects without false success",
    async operation => {
      const h = harness({
        preparationJson: '{"lookingFor":"Existing answer"}',
        preparationAt: now - 1,
      });
      const input =
        operation === "savePreparation"
          ? {
              token,
              expectedUpdatedAt: null,
              answers: { lookingFor: "Stale preference" },
            }
          : operation === "saveRefinement"
            ? refinementInput()
            : finalInput();
      await expect((h.guest[operation] as any)(input)).rejects.toMatchObject({
        code: "CONFLICT",
      });
      expect(h.writes).toHaveLength(0);
    }
  );
  it.each([
    { result: [{ affectedRows: 0 }, []] },
    { result: [{ affectedRows: 2 }, []] },
    { result: { affectedRows: 1 } },
    { result: [] },
  ])("unknown or losing affectedRows %j fails closed", async ({ result }) => {
    const h = harness();
    h.failWrite(result);
    await expect(
      h.guest.saveRefinement(refinementInput())
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0);
  });
  it("preference writes retain binary contribution/publication, bearer, expiry and eligibility CAS clauses", async () => {
    const h = harness({
      preparationJson: '{"lookingFor":"Earlier words"}',
      preparationAt: now - 1,
    });
    await h.guest.saveRefinement(refinementInput(document, now - 1));
    for (const clause of [
      "binary `click_maps`.`preparation_json` = binary ?",
      "`click_maps`.`preparation_at` = ?",
      "binary `click_maps`.`published_json` = binary ?",
      "`click_maps`.`published_revision` = ?",
      "`click_maps`.`published_at` = ?",
      "`click_maps`.`share_token_hash` = ?",
      "`click_maps`.`revoked_at` is null",
      "`click_maps`.`expires_at` > ?",
      "exists (select 1 from `singles`",
    ])
      expect(h.guards[0]).toContain(clause);
    expect(Object.keys(h.writes[0]).sort()).toEqual([
      "preparationAt",
      "preparationJson",
      "updatedAt",
    ]);
  });
  it.each([
    { revokedAt: now },
    { expiresAt: now },
    { shareTokenHash: hash("b".repeat(64)) },
  ])("invalid bearer state %j remains generic", async patch => {
    const h = harness(patch);
    await expect(
      h.guest.saveRefinement(refinementInput())
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "הקישור אינו תקף או אינו זמין עוד",
    });
    expect(h.writes).toHaveLength(0);
  });
  it.each([
    { isSeed: true },
    { market: "us" },
    { isPersonalMatchmaking: false },
  ])("ineligible profile %j remains generic", async patch => {
    const h = harness({}, patch);
    await expect(h.guest.open({ token })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(h.writes).toHaveLength(0);
  });
  it("preference staff actions still require staff before database access", async () => {
    const h = harness();
    await expect(
      h.guest.save({ singleId: 7, expectedRevision: 1, document })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      h.guest.publish({ singleId: 7, expectedRevision: 1 })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.getDb).not.toHaveBeenCalled();
    assertPrivateHeaders(h.guestCtx);
  });
  it.each(["service", "router"])(
    "%s sanitizes private SQL failures and causes",
    async path => {
      const h = harness();
      h.fail(
        new Error(`SQL PRIVATE_NOTES ${token} ${JSON.stringify(document)}`)
      );
      const error = await (
        path === "service"
          ? saveClickMapRefinement(refinementInput())
          : h.guest.saveRefinement(refinementInput())
      ).catch(e => e);
      expect(error).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "לא ניתן לטעון את המפה כרגע",
      });
      expect(error.cause).toBeUndefined();
      expect(String(error)).not.toMatch(/PRIVATE_|SQL|Shared routine/);
      expect(String(error)).not.toContain(token);
      expect(h.writes).toHaveLength(0);
    }
  );
});
