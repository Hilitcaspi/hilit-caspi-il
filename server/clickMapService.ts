import { createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { clickMaps, type ClickMapRow } from "../drizzle/clickMapSchema";
import { singles } from "../drizzle/schema";
import {
  clickMapDocumentSchema,
  clickMapPreparationSchema,
  clickMapPublishable,
  clickMapResponseSchema,
  clickMapRevisionSchema,
  clickMapTokenSchema,
  emptyClickMap,
  type ClickMapDocument,
  type ClickMapPreparation,
  type ClickMapResponse,
} from "../shared/clickMap";
import { getDb } from "./db";

const LINK_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const profileFields = {
  id: singles.id,
  firstName: singles.firstName,
  gender: singles.gender,
  isSeed: singles.isSeed,
  market: singles.market,
  isPersonalMatchmaking: singles.isPersonalMatchmaking,
};
type Profile = {
  id: number;
  firstName: string;
  gender: "male" | "female";
  isSeed: boolean;
  market: "il" | "us" | null;
  isPersonalMatchmaking: boolean;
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
    .select(profileFields)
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
function content(row: ClickMapRow | undefined) {
  return {
    published:
      row?.publishedJson != null
        ? decoded(row.publishedJson, clickMapDocumentSchema)
        : null,
    publishedRevision: row?.publishedRevision ?? null,
    publishedAt: row?.publishedAt ?? null,
    preparation:
      row?.preparationJson != null && row.preparationAt != null
        ? {
            answers: decoded(row.preparationJson, clickMapPreparationSchema),
            updatedAt: row.preparationAt,
          }
        : null,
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
function newLink() {
  const token = randomBytes(32).toString("hex");
  return {
    token,
    hash: hashToken(token),
    expiresAt: Date.now() + LINK_LIFETIME_MS,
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
  return {
    profile: {
      id: profile.id,
      firstName: profile.firstName,
      gender: profile.gender,
    },
    draft: row
      ? decoded(row.draftJson, clickMapDocumentSchema)
      : emptyClickMap(),
    revision: row?.revision ?? 0,
    ...content(row),
    link: {
      active: row ? active(row, Date.now()) : false,
      expiresAt: row?.expiresAt ?? null,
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
  const link = newLink();
  const now = Date.now();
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
  let row = await findMap(db, input.singleId);
  if (!row) {
    await ensureMap(db, input.singleId);
    row = await findMap(db, input.singleId);
  }
  if (!row) conflict();
  const link = newLink();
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
}) {
  const answers = clickMapPreparationSchema.parse(input.answers);
  if (!Object.values(answers).some(answer => Boolean(answer?.trim()))) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "יש למלא לפחות תשובה אחת",
    });
  }
  const db = await requireDb();
  const { row, hash } = await requirePublic(db, input.token);
  const now = Date.now();
  const result = await db
    .update(clickMaps)
    .set({
      preparationJson: JSON.stringify(answers),
      preparationAt: now,
      updatedAt: now,
    })
    .where(publicWriteGuard(row, hash));
  if (!changed(result)) invalidLink();
  return { saved: true as const };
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
export const respondToClickMap = privateOperation(respondToClickMapImpl);
