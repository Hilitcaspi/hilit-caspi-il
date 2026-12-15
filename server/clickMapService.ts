import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { clickMaps, type ClickMapRow } from "../drizzle/clickMapSchema";
import { singles } from "../drizzle/schema";
import {
  clickMapDocumentSchema,
  clickMapPreparationSchema,
  clickMapPublishable,
  clickMapResponseSchema,
  clickMapRevisionSchema,
  clickMapTokenSchema,
  clickMapShareUrl,
  emptyClickMap,
  type ClickMapDocument,
  type ClickMapPreparation,
  type ClickMapResponse,
} from "../shared/clickMap";
import { clickMapRefinementSchema } from "../shared/clickMapRefinement";
import {
  clickMapFinalizeInputSchema,
  clickMapMarkReviewedInputSchema,
  clickMapTimestampSchema,
  type ClickMapActivityItem,
  type ClickMapCompletion,
} from "../shared/clickMapCompletion";
import { getDb } from "./db";
import {
  buildClickMapProfileContext,
  clickMapProfileContextFields,
  type ClickMapContextProfile,
} from "./clickMapProfileContext";

const LINK_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
// Private storage envelope only: public preparation.answers remains the plain
// preparation contract and never exposes internal keys.
const publicationBindingSchema = z
  .object({
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    publishedAt: clickMapTimestampSchema.nullable(),
  })
  .strict();
const storedCompletionSchema = publicationBindingSchema
  .extend({
    publishedRevision: clickMapRevisionSchema.min(1),
    confirmedAt: clickMapTimestampSchema,
    baseUpdatedAt: clickMapTimestampSchema.nullable(),
    reviewedAt: clickMapTimestampSchema.nullable(),
  })
  .strict();
const storedPreparationSchema = clickMapPreparationSchema.extend({
  _refinement: clickMapRefinementSchema.optional(),
  _refinementPublication: publicationBindingSchema.optional(),
  _completion: storedCompletionSchema.optional(),
});
const saveRefinementInputSchema = clickMapRefinementSchema
  .omit({ baseRevision: true })
  .extend({
    token: clickMapTokenSchema,
    publishedRevision: clickMapRevisionSchema.min(1),
    expectedUpdatedAt: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable(),
  })
  .strict();
const profileFields = {
  id: singles.id,
  firstName: singles.firstName,
  gender: singles.gender,
  isSeed: singles.isSeed,
  market: singles.market,
  isPersonalMatchmaking: singles.isPersonalMatchmaking,
  ...clickMapProfileContextFields,
};
type Profile = ClickMapContextProfile & {
  id: number;
  firstName: string;
  gender: "male" | "female";
  isSeed: boolean;
  market: "il" | "us" | null;
  isPersonalMatchmaking: boolean;
  phone?: string | null;
};

function unavailable(): never {
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "לא ניתן לטעון את המפה כרגע",
  });
}
/** Sanitize even direct service callers: Drizzle errors contain SQL and bound
 * documents. Do not log them or attach them as TRPC error causes. */
function privateOperation<Input, Output>(
  operation: (input: Input) => Promise<Output>
) {
  return async (input: Input): Promise<Output> => {
    try {
      return await operation(input);
    } catch (error) {
      if (error instanceof TRPCError && error.code !== "INTERNAL_SERVER_ERROR")
        throw error;
      unavailable();
    }
  };
}
async function requireDb(): Promise<Db> {
  const db = await getDb();
  if (!db) unavailable();
  return db;
}
function invalidLink(): never {
  throw new TRPCError({
    code: "NOT_FOUND",
    message: "הקישור אינו תקף או אינו זמין עוד",
  });
}
function conflict(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message: "המפה השתנתה. יש לרענן ולנסות שוב",
  });
}
function eligible(profile: Profile | undefined): profile is Profile {
  // Null market is the existing legacy Israeli market convention. Activity,
  // payment, questionnaire completeness and purchase history are not gates.
  return Boolean(
    profile &&
      !profile.isSeed &&
      (profile.market === "il" || profile.market === null) &&
      profile.isPersonalMatchmaking
  );
}
async function requireProfile(
  db: Db,
  singleId: number,
  publicAccess = false
): Promise<Profile> {
  const [profile] = await db
    .select({
      ...profileFields,
      ...(!publicAccess ? { phone: singles.phone } : {}),
    })
    .from(singles)
    .where(eq(singles.id, singleId))
    .limit(1);
  if (!eligible(profile)) {
    if (publicAccess) invalidLink();
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "לא נמצא פרופיל קליק אישי זמין",
    });
  }
  return profile;
}
/** Evaluate eligibility again inside the guarded statement, closing the
 * read/write race without ever changing profile source fields. */
function eligibilityGuard(singleId: number) {
  return sql`exists (select 1 from ${singles} where ${singles.id} = ${singleId} and ${singles.isSeed} = false and (${singles.market} = 'il' or ${singles.market} is null) and ${singles.isPersonalMatchmaking} = true)`;
}
async function findMap(db: Db, singleId: number) {
  const [row] = await db
    .select()
    .from(clickMaps)
    .where(eq(clickMaps.singleId, singleId))
    .limit(1);
  return row;
}
async function ensureMap(db: Db, singleId: number) {
  // INSERT IGNORE is intentionally not an upsert: existing drafts, responses,
  // timestamps and revisions remain completely untouched.
  const now = Date.now();
  await db
    .insert(clickMaps)
    .ignore()
    .values({
      singleId,
      draftJson: JSON.stringify(emptyClickMap()),
      revision: 0,
      createdAt: now,
      updatedAt: now,
    });
}
function decoded<T>(value: string, schema: { parse(value: unknown): T }): T {
  try {
    return schema.parse(JSON.parse(value));
  } catch {
    unavailable();
  }
}
type CompletionRow = Pick<
  ClickMapRow,
  | "preparationJson"
  | "preparationAt"
  | "publishedJson"
  | "publishedRevision"
  | "publishedAt"
>;
function storedPreparation(row: CompletionRow | undefined) {
  return row?.preparationJson != null && row.preparationAt != null
    ? decoded(row.preparationJson, storedPreparationSchema)
    : null;
}
function publicationBinding(row: CompletionRow) {
  return {
    hash: createHash("sha256").update(row.publishedJson!).digest("hex"),
    publishedAt: row.publishedAt,
  };
}
function matchesPublication(
  row: CompletionRow,
  binding: z.infer<typeof publicationBindingSchema> | undefined
) {
  return (
    row.publishedJson != null &&
    binding != null &&
    binding.hash === publicationBinding(row).hash &&
    binding.publishedAt === row.publishedAt
  );
}
/** Omitted phase is the original post-meeting contract, not preparation. */
function effectivePhase(document: ClickMapDocument) {
  return document.phase ?? "after";
}
function completionFor(
  row: CompletionRow | undefined
): ClickMapCompletion | null {
  const completion = storedPreparation(row)?._completion;
  if (!row || !completion) return null;
  return {
    publishedRevision: completion.publishedRevision,
    confirmedAt: completion.confirmedAt,
    isCurrent:
      completion.confirmedAt === row.preparationAt &&
      completion.publishedRevision === row.publishedRevision &&
      matchesPublication(row, completion) &&
      effectivePhase(decoded(row.publishedJson!, clickMapDocumentSchema)) ===
        "after",
    reviewedAt: completion.reviewedAt,
  };
}
function nextContributionAt(row: Pick<ClickMapRow, "preparationAt">) {
  if ((row.preparationAt ?? 0) >= Number.MAX_SAFE_INTEGER) conflict();
  return Math.max(Date.now(), (row.preparationAt ?? 0) + 1);
}
function content(row: ClickMapRow | undefined) {
  const stored = storedPreparation(row);
  const { _refinement, _refinementPublication, _completion, ...answers } =
    stored ?? {};
  return {
    published:
      row?.publishedJson != null
        ? decoded(row.publishedJson, clickMapDocumentSchema)
        : null,
    publishedRevision: row?.publishedRevision ?? null,
    publishedAt: row?.publishedAt ?? null,
    preparation:
      stored != null
        ? {
            answers,
            updatedAt: row!.preparationAt!,
          }
        : null,
    refinement:
      _refinement != null
        ? { ..._refinement, updatedAt: row!.preparationAt! }
        : null,
    completion: completionFor(row),
    response:
      row?.responseJson != null &&
      row.responseRevision != null &&
      row.responseAt != null
        ? {
            ...decoded(row.responseJson, clickMapResponseSchema),
            revision: row.responseRevision,
            updatedAt: row.responseAt,
          }
        : null,
  };
}
function active(row: ClickMapRow, now: number) {
  return Boolean(
    row.shareTokenHash &&
      row.revokedAt == null &&
      row.expiresAt != null &&
      row.expiresAt > now
  );
}
function hashToken(token: string): string {
  return createHash("sha256")
    .update(clickMapTokenSchema.parse(token))
    .digest("hex");
}
function deriveToken(singleId: number, expiresAt: number, secret: string) {
  // Versioned domain separation prevents reuse across other JWT/HMAC purposes.
  return createHmac("sha256", secret)
    .update(`hilit-caspi:click-map:share:v1:${singleId}:${expiresAt}`)
    .digest("hex");
}
function linkSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret?.trim()) unavailable();
  return secret;
}
function recoverToken(row: ClickMapRow): string | null {
  const secret = process.env.JWT_SECRET;
  if (
    !secret?.trim() ||
    row.expiresAt == null ||
    !row.shareTokenHash ||
    !/^[a-f0-9]{64}$/.test(row.shareTokenHash)
  )
    return null;
  const token = deriveToken(row.singleId, row.expiresAt, secret);
  return timingSafeEqual(
    Buffer.from(hashToken(token), "hex"),
    Buffer.from(row.shareTokenHash, "hex")
  )
    ? token
    : null;
}
function newLink(row: ClickMapRow) {
  const expiresAt = Math.max(
    Date.now() + LINK_LIFETIME_MS,
    (row.expiresAt ?? 0) + 1
  );
  const token = deriveToken(row.singleId, expiresAt, linkSecret());
  return {
    token,
    hash: hashToken(token),
    expiresAt,
  };
}
function changed(result: unknown): boolean {
  // mysql2/Drizzle returns [ResultSetHeader, fields]. Fail closed on an
  // unfamiliar result instead of acknowledging an unconfirmed write.
  return (
    Array.isArray(result) &&
    (result[0] as { affectedRows?: number } | undefined)?.affectedRows === 1
  );
}
async function requirePublic(db: Db, token: string) {
  const hash = hashToken(token);
  const [row] = await db
    .select()
    .from(clickMaps)
    .where(eq(clickMaps.shareTokenHash, hash))
    .limit(1);
  if (!row || row.shareTokenHash !== hash || !active(row, Date.now()))
    invalidLink();
  const profile = await requireProfile(db, row.singleId, true);
  return { row, profile, hash };
}
function publicWriteGuard(row: ClickMapRow, hash: string) {
  return and(
    eq(clickMaps.singleId, row.singleId),
    eq(clickMaps.shareTokenHash, hash),
    isNull(clickMaps.revokedAt),
    gt(clickMaps.expiresAt, Date.now()),
    eligibilityGuard(row.singleId)
  );
}
function contributionGuard(row: CompletionRow) {
  return and(
    row.preparationJson == null
      ? isNull(clickMaps.preparationJson)
      : sql`binary ${clickMaps.preparationJson} = binary ${row.preparationJson}`,
    row.preparationAt == null
      ? isNull(clickMaps.preparationAt)
      : eq(clickMaps.preparationAt, row.preparationAt)
  );
}
function publicationGuard(row: CompletionRow) {
  return and(
    row.publishedRevision == null
      ? isNull(clickMaps.publishedRevision)
      : eq(clickMaps.publishedRevision, row.publishedRevision),
    row.publishedJson == null
      ? isNull(clickMaps.publishedJson)
      : sql`binary ${clickMaps.publishedJson} = binary ${row.publishedJson}`,
    row.publishedAt == null
      ? isNull(clickMaps.publishedAt)
      : eq(clickMaps.publishedAt, row.publishedAt)
  );
}
/** A stale staff action must not resurrect a concurrently revoked link, replace
 * a newly published token, or return success after another replacement won. */
function linkStateGuard(row: ClickMapRow) {
  return and(
    eq(clickMaps.revision, row.revision),
    row.shareTokenHash == null
      ? isNull(clickMaps.shareTokenHash)
      : eq(clickMaps.shareTokenHash, row.shareTokenHash),
    row.publishedRevision == null
      ? isNull(clickMaps.publishedRevision)
      : eq(clickMaps.publishedRevision, row.publishedRevision),
    row.expiresAt == null
      ? isNull(clickMaps.expiresAt)
      : eq(clickMaps.expiresAt, row.expiresAt),
    row.revokedAt == null
      ? isNull(clickMaps.revokedAt)
      : eq(clickMaps.revokedAt, row.revokedAt)
  );
}

/** Team getter is strictly read-only, including the absent-map case. */
async function getClickMapImpl(input: { singleId: number }) {
  const db = await requireDb();
  const profile = await requireProfile(db, input.singleId);
  const row = await findMap(db, input.singleId);
  const linkActive = row ? active(row, Date.now()) : false;
  const token = row && linkActive ? recoverToken(row) : null;
  return {
    profile: {
      id: profile.id,
      firstName: profile.firstName,
      gender: profile.gender,
      phone: profile.phone ?? null,
    },
    profileContext: buildClickMapProfileContext(profile),
    draft: row
      ? decoded(row.draftJson, clickMapDocumentSchema)
      : emptyClickMap(),
    revision: row?.revision ?? 0,
    ...content(row),
    link: {
      active: linkActive,
      expiresAt: row?.expiresAt ?? null,
      url: token ? clickMapShareUrl(token) : null,
    },
  };
}

async function saveClickMapImpl(input: {
  singleId: number;
  expectedRevision: number;
  document: ClickMapDocument;
}) {
  const document = clickMapDocumentSchema.parse(input.document);
  const expectedRevision = clickMapRevisionSchema.parse(input.expectedRevision);
  const db = await requireDb();
  await requireProfile(db, input.singleId);
  await ensureMap(db, input.singleId);
  const revision = expectedRevision + 1;
  const result = await db
    .update(clickMaps)
    .set({
      draftJson: JSON.stringify(document),
      revision,
      updatedAt: Date.now(),
    })
    .where(
      and(
        eq(clickMaps.singleId, input.singleId),
        eq(clickMaps.revision, expectedRevision),
        eligibilityGuard(input.singleId)
      )
    );
  if (!changed(result)) conflict();
  return { revision };
}

async function publishClickMapImpl(input: {
  singleId: number;
  expectedRevision: number;
}) {
  const expectedRevision = clickMapRevisionSchema.parse(input.expectedRevision);
  const db = await requireDb();
  await requireProfile(db, input.singleId);
  const row = await findMap(db, input.singleId);
  if (!row || row.revision < 1)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "יש לשמור מפה לפני הפרסום",
    });
  if (row.revision !== expectedRevision) conflict();
  const document = decoded(row.draftJson, clickMapDocumentSchema);
  if (!clickMapPublishable(document))
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "יש למלא את הזוגיות הרצויה ודבר מרכזי לחיפוש לפני הפרסום",
    });
  const now = Math.max(Date.now(), (row.publishedAt ?? 0) + 1);
  // Publishing does not replace any active bearer, including random legacy
  // links which cannot be recovered. Only explicit createLink rotates those.
  const link = active(row, now)
    ? {
        token: recoverToken(row),
        hash: row.shareTokenHash!,
        expiresAt: row.expiresAt!,
      }
    : newLink(row);
  const result = await db
    .update(clickMaps)
    .set({
      publishedJson: JSON.stringify(document),
      publishedRevision: expectedRevision,
      publishedAt: now,
      shareTokenHash: link.hash,
      expiresAt: link.expiresAt,
      revokedAt: null,
      updatedAt: now,
      // Retain the previous response with its own revision; never relabel it as
      // an approval of the newly published snapshot.
    })
    .where(
      and(
        eq(clickMaps.singleId, input.singleId),
        eq(clickMaps.revision, expectedRevision),
        linkStateGuard(row),
        publicationGuard(row),
        eligibilityGuard(input.singleId)
      )
    );
  if (!changed(result)) conflict();
  return {
    token: link.token,
    expiresAt: link.expiresAt,
    revision: expectedRevision,
  };
}

/** Explicit replacement; does not publish, change a draft, or erase answers. */
async function createClickMapLinkImpl(input: { singleId: number }) {
  const db = await requireDb();
  await requireProfile(db, input.singleId);
  linkSecret(); // Fail before even inserting an empty map if signing is unavailable.
  let row = await findMap(db, input.singleId);
  if (!row) {
    await ensureMap(db, input.singleId);
    row = await findMap(db, input.singleId);
  }
  if (!row) conflict();
  const link = newLink(row);
  const result = await db
    .update(clickMaps)
    .set({
      shareTokenHash: link.hash,
      expiresAt: link.expiresAt,
      revokedAt: null,
      updatedAt: Date.now(),
    })
    .where(
      and(
        eq(clickMaps.singleId, input.singleId),
        linkStateGuard(row),
        eligibilityGuard(input.singleId)
      )
    );
  if (!changed(result)) conflict();
  return { token: link.token, expiresAt: link.expiresAt };
}

async function revokeClickMapLinkImpl(input: { singleId: number }) {
  const db = await requireDb();
  await requireProfile(db, input.singleId);
  // No insertion for an already absent link. Revocation is idempotent, and
  // deliberately wins against an older replacement or publication action.
  await db
    .update(clickMaps)
    .set({ shareTokenHash: null, revokedAt: Date.now(), updatedAt: Date.now() })
    .where(
      and(
        eq(clickMaps.singleId, input.singleId),
        eligibilityGuard(input.singleId)
      )
    );
  return { revoked: true as const };
}

/** Router exposes this as a POST mutation although it is strictly read-only. */
async function openClickMapImpl(input: { token: string }) {
  const db = await requireDb();
  const { row: resolved, profile, hash } = await requirePublic(db, input.token);
  // Profile lookup yields: never disclose the earlier map snapshot after a
  // completed revocation, rotation, expiry or eligibility change. All guards
  // are evaluated with the latest map content in this read-only statement.
  const [row] = await db
    .select()
    .from(clickMaps)
    .where(publicWriteGuard(resolved, hash))
    .limit(1);
  if (!row || row.shareTokenHash !== hash) invalidLink();
  const result = {
    profile: { firstName: profile.firstName, gender: profile.gender },
    profileContext: buildClickMapProfileContext(profile),
    ...content(row),
    expiresAt: row.expiresAt!,
  };
  // The SELECT itself can yield past expiry; check the current time immediately
  // before returning, including time spent decoding the public projection.
  if (!active(row, Date.now())) invalidLink();
  return result;
}

async function saveClickMapPreparationImpl(input: {
  token: string;
  answers: ClickMapPreparation;
  expectedUpdatedAt?: number | null;
}) {
  const answers = clickMapPreparationSchema.parse(input.answers);
  if (!Object.values(answers).some(answer => typeof answer === "string")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "יש לשלוח לפחות שדה אחד לעדכון",
    });
  }
  if (
    input.expectedUpdatedAt != null &&
    (!Number.isSafeInteger(input.expectedUpdatedAt) ||
      input.expectedUpdatedAt < 0)
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "מועד השמירה אינו תקף",
    });
  }
  const db = await requireDb();
  const { row, hash } = await requirePublic(db, input.token);
  if (
    input.expectedUpdatedAt !== undefined &&
    input.expectedUpdatedAt !== row.preparationAt
  )
    conflict();
  const savedAnswers =
    row.preparationJson == null
      ? {}
      : decoded(row.preparationJson, storedPreparationSchema);
  // Optional undefined is not a contribution. An explicitly supplied empty
  // string clears that field, without erasing any unmentioned saved answers.
  const contributions = Object.fromEntries(
    Object.entries(answers).filter(([, value]) => value !== undefined)
  );
  const merged = storedPreparationSchema.parse({
    ...savedAnswers,
    ...contributions,
  });
  const now = nextContributionAt(row);
  const result = await db
    .update(clickMaps)
    .set({
      preparationJson: JSON.stringify(merged),
      preparationAt: now,
      updatedAt: now,
    })
    .where(
      and(
        publicWriteGuard(row, hash),
        contributionGuard(row),
        publicationGuard(row)
      )
    );
  if (!changed(result)) {
    // Preserve the generic invalid-link boundary for revoke/rotation/eligibility,
    // while an otherwise valid stale writer gets CONFLICT, never false success.
    await requirePublic(db, input.token);
    conflict();
  }
  return { saved: true as const, updatedAt: now };
}

async function saveClickMapRefinementImpl(
  input: z.infer<typeof saveRefinementInputSchema>
) {
  // Also validate direct callers before DB access; the router uses the same
  // public refinement fields, without accepting the internal storage envelope.
  const validated = saveRefinementInputSchema.parse(input);
  const db = await requireDb();
  const { row, hash } = await requirePublic(db, validated.token);
  if (
    row.publishedJson == null ||
    row.publishedRevision !== validated.publishedRevision ||
    row.preparationAt !== validated.expectedUpdatedAt
  )
    conflict();
  const published = decoded(row.publishedJson, clickMapDocumentSchema);
  if (effectivePhase(validated.document) !== effectivePhase(published)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "אין לשנות את שלב המפה שפורסמה",
    });
  }
  if (effectivePhase(published) === "before") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "לפני הפגישה יש לשמור את התשובות כהכנה, ולא כעדכון למפה",
    });
  }
  if (
    validated.document.openQuestions.length !==
      published.openQuestions.length ||
    validated.document.openQuestions.some(
      (question, index) => question !== published.openQuestions[index]
    ) ||
    validated.openAnswers.some(
      answer => !published.openQuestions.includes(answer.question)
    )
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "יש לענות רק על השאלות במפה שפורסמה, בלי לשנות אותן",
    });
  }
  const stored =
    row.preparationJson == null
      ? {}
      : decoded(row.preparationJson, storedPreparationSchema);
  const merged = storedPreparationSchema.parse({
    ...stored,
    _refinement: {
      baseRevision: validated.publishedRevision,
      document: validated.document,
      openAnswers: validated.openAnswers,
    },
    _refinementPublication: publicationBinding(row),
  });
  const now = nextContributionAt(row);
  const result = await db
    .update(clickMaps)
    .set({
      preparationJson: JSON.stringify(merged),
      preparationAt: now,
      updatedAt: now,
    })
    .where(
      and(
        publicWriteGuard(row, hash),
        contributionGuard(row),
        publicationGuard(row)
      )
    );
  if (!changed(result)) {
    await requirePublic(db, validated.token);
    conflict();
  }
  return { saved: true as const, updatedAt: now };
}

function finalizationMatches(
  row: ClickMapRow,
  input: z.infer<typeof clickMapFinalizeInputSchema>
) {
  const completion = completionFor(row);
  const stored = storedPreparation(row)?._completion;
  return (
    completion?.isCurrent &&
    completion.publishedRevision === input.publishedRevision &&
    (input.expectedUpdatedAt === stored?.baseUpdatedAt ||
      input.expectedUpdatedAt === row.preparationAt)
  );
}
async function confirmedResult(
  db: Db,
  row: ClickMapRow,
  hash: string,
  input: z.infer<typeof clickMapFinalizeInputSchema>
) {
  // An idempotent retry is read-only, but must still recheck bearer, eligibility,
  // publication and the exact contribution after the profile lookup yielded.
  const [current] = await db
    .select()
    .from(clickMaps)
    .where(
      and(
        publicWriteGuard(row, hash),
        contributionGuard(row),
        publicationGuard(row)
      )
    )
    .limit(1);
  if (!current || !finalizationMatches(current, input)) {
    await requirePublic(db, input.token);
    conflict();
  }
  if (!active(current, Date.now())) invalidLink();
  return {
    saved: true as const,
    updatedAt: current.preparationAt!,
    completion: completionFor(current)!,
  };
}
async function finalizeClickMapImpl(
  input: z.infer<typeof clickMapFinalizeInputSchema>
) {
  const validated = clickMapFinalizeInputSchema.parse(input);
  const db = await requireDb();
  const { row, hash } = await requirePublic(db, validated.token);
  // Check before idempotent replay as well: preparation is never an approval
  // of an actual post-meeting map, even if an old completion envelope exists.
  if (
    row.publishedJson != null &&
    effectivePhase(decoded(row.publishedJson, clickMapDocumentSchema)) ===
      "before"
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "אפשר לאשר סופית רק מפה שפורסמה לאחר הפגישה",
    });
  }
  if (finalizationMatches(row, validated))
    return confirmedResult(db, row, hash, validated);
  if (
    row.publishedJson == null ||
    row.publishedRevision !== validated.publishedRevision ||
    row.preparationAt !== validated.expectedUpdatedAt
  )
    conflict();
  const document = decoded(row.publishedJson, clickMapDocumentSchema);
  const stored = storedPreparation(row) ?? {};
  const refinement = stored._refinement;
  if (
    document.openQuestions.length > 0 &&
    (refinement?.baseRevision !== row.publishedRevision ||
      !matchesPublication(row, stored._refinementPublication) ||
      refinement.document.openQuestions.length !==
        document.openQuestions.length ||
      refinement.document.openQuestions.some(
        (question, i) => question !== document.openQuestions[i]
      ) ||
      !document.openQuestions.every(question =>
        refinement.openAnswers.some(
          answer =>
            answer.question === question && answer.answer.trim().length > 0
        )
      ))
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "יש למלא ולשמור את התשובות לכל השאלות הנדרשות לפני האישור הסופי",
    });
  }
  const now = nextContributionAt(row);
  const merged = storedPreparationSchema.parse({
    ...stored,
    _completion: {
      ...publicationBinding(row),
      publishedRevision: validated.publishedRevision,
      confirmedAt: now,
      baseUpdatedAt: row.preparationAt,
      reviewedAt: null,
    },
  });
  const result = await db
    .update(clickMaps)
    .set({
      preparationJson: JSON.stringify(merged),
      preparationAt: now,
      updatedAt: now,
    })
    .where(
      and(
        publicWriteGuard(row, hash),
        contributionGuard(row),
        publicationGuard(row)
      )
    );
  if (!changed(result)) {
    // Double-clicks on the same snapshot converge on the single saved event;
    // a competing content save/publication is never treated as success.
    const latest = await requirePublic(db, validated.token);
    if (finalizationMatches(latest.row, validated))
      return confirmedResult(db, latest.row, latest.hash, validated);
    conflict();
  }
  return {
    saved: true as const,
    updatedAt: now,
    completion: {
      publishedRevision: validated.publishedRevision,
      confirmedAt: now,
      isCurrent: true,
      reviewedAt: null,
    } satisfies ClickMapCompletion,
  };
}

async function clickMapActivityImpl(_input: void) {
  const db = await requireDb();
  // One bounded joined read. Private documents are used only to derive state;
  // the projection below never returns documents, contacts or bearer material.
  const rows = await db
    .select({
      singleId: clickMaps.singleId,
      firstName: singles.firstName,
      updatedAt: clickMaps.updatedAt,
      publishedRevision: clickMaps.publishedRevision,
      publishedJson: clickMaps.publishedJson,
      publishedAt: clickMaps.publishedAt,
      preparationJson: clickMaps.preparationJson,
      preparationAt: clickMaps.preparationAt,
    })
    .from(clickMaps)
    .innerJoin(singles, eq(singles.id, clickMaps.singleId))
    .where(
      and(
        eq(singles.isSeed, false),
        or(eq(singles.market, "il"), isNull(singles.market)),
        eq(singles.isPersonalMatchmaking, true),
        isNotNull(clickMaps.publishedJson),
        isNotNull(clickMaps.publishedRevision)
      )
    )
    .orderBy(desc(clickMaps.updatedAt), desc(clickMaps.singleId))
    .limit(100);
  const items: ClickMapActivityItem[] = rows.map(row => {
    const completion = completionFor(row);
    return {
      singleId: row.singleId,
      firstName: row.firstName,
      updatedAt: row.updatedAt,
      publishedRevision: row.publishedRevision,
      status: completion?.isCurrent
        ? "finalized"
        : row.preparationAt != null
          ? "edited"
          : "awaiting",
      completion,
    };
  });
  return {
    items,
    unreadCount: items.filter(
      item => item.completion?.isCurrent && item.completion.reviewedAt == null
    ).length,
  };
}

async function markClickMapReviewedImpl(
  input: z.infer<typeof clickMapMarkReviewedInputSchema>
) {
  const validated = clickMapMarkReviewedInputSchema.parse(input);
  const db = await requireDb();
  await requireProfile(db, validated.singleId);
  const row = await findMap(db, validated.singleId);
  const completion = completionFor(row);
  if (
    !row ||
    !completion?.isCurrent ||
    completion.confirmedAt !== validated.confirmedAt
  )
    conflict();
  const guard = and(
    eq(clickMaps.singleId, validated.singleId),
    eligibilityGuard(validated.singleId),
    contributionGuard(row),
    publicationGuard(row)
  );
  if (completion.reviewedAt != null) {
    const [current] = await db.select().from(clickMaps).where(guard).limit(1);
    if (!current) conflict();
    return { reviewed: true as const };
  }
  const stored = storedPreparation(row)!;
  const merged = storedPreparationSchema.parse({
    ...stored,
    _completion: {
      ...stored._completion!,
      reviewedAt: Math.max(Date.now(), completion.confirmedAt),
    },
  });
  // No owner clock or updated_at change: review is an acknowledgement of the
  // exact event, never an owner contribution or an invalidation of approval.
  const result = await db
    .update(clickMaps)
    .set({
      preparationJson: JSON.stringify(merged),
    })
    .where(guard);
  if (!changed(result)) {
    await requireProfile(db, validated.singleId);
    const latestRow = await findMap(db, validated.singleId);
    const latest = completionFor(latestRow);
    if (
      !latestRow ||
      !latest?.isCurrent ||
      latest.confirmedAt !== validated.confirmedAt ||
      latest.reviewedAt == null
    )
      conflict();
    const [current] = await db
      .select()
      .from(clickMaps)
      .where(
        and(
          eq(clickMaps.singleId, validated.singleId),
          eligibilityGuard(validated.singleId),
          contributionGuard(latestRow),
          publicationGuard(latestRow)
        )
      )
      .limit(1);
    if (!current) conflict();
  }
  return { reviewed: true as const };
}

async function respondToClickMapImpl(input: {
  token: string;
  publishedRevision: number;
  response: ClickMapResponse;
}) {
  const response = clickMapResponseSchema.parse(input.response);
  const publishedRevision = clickMapRevisionSchema.parse(
    input.publishedRevision
  );
  const db = await requireDb();
  const { row, hash } = await requirePublic(db, input.token);
  if (row.publishedJson == null || row.publishedRevision !== publishedRevision)
    conflict();
  const now = Date.now();
  const result = await db
    .update(clickMaps)
    .set({
      responseJson: JSON.stringify(response),
      responseRevision: publishedRevision,
      responseAt: now,
      updatedAt: now,
    })
    .where(
      and(
        publicWriteGuard(row, hash),
        eq(clickMaps.publishedRevision, publishedRevision),
        isNotNull(clickMaps.publishedJson)
      )
    );
  if (!changed(result)) conflict();
  return { saved: true as const };
}

export const getClickMap = privateOperation(getClickMapImpl);
export const saveClickMap = privateOperation(saveClickMapImpl);
export const publishClickMap = privateOperation(publishClickMapImpl);
export const createClickMapLink = privateOperation(createClickMapLinkImpl);
export const revokeClickMapLink = privateOperation(revokeClickMapLinkImpl);
export const openClickMap = privateOperation(openClickMapImpl);
export const saveClickMapPreparation = privateOperation(
  saveClickMapPreparationImpl
);
export const saveClickMapRefinement = privateOperation(
  saveClickMapRefinementImpl
);
export const finalizeClickMap = privateOperation(finalizeClickMapImpl);
export const clickMapActivity = privateOperation(clickMapActivityImpl);
export const markClickMapReviewed = privateOperation(markClickMapReviewedImpl);
export const respondToClickMap = privateOperation(respondToClickMapImpl);
