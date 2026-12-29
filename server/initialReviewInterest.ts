import { sql } from "drizzle-orm";
import { INITIAL_REVIEW_REF_PATTERN } from "../shared/initialReviewCandidates";

type Store = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };
const PREFIX = "initial-review-interest:v1:";
export function initialReviewInterestKey(ownerId: number, candidateRef: string) {
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0 || !INITIAL_REVIEW_REF_PATTERN.test(candidateRef)) throw new Error("STALE");
  return `${PREFIX}${ownerId}:${candidateRef}`;
}
function rows(result: unknown): Array<{ message_key: string; created_at: unknown }> {
  const values = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  if (!Array.isArray(values)) throw new Error("Review interest unavailable");
  return values;
}
function time(value: unknown, now: number): number {
  if (!["number", "string", "bigint"].includes(typeof value)) throw new Error("Review interest unavailable");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > now) throw new Error("Review interest unavailable");
  return parsed;
}
/** SELECT-only, exact visible references for this owner; no cross-owner interest reads. */
export async function readInitialReviewInterests(db: Store, ownerId: number, refs: string[], now: number) {
  const requested = new Map(refs.map(ref => [initialReviewInterestKey(ownerId, ref), ref]));
  if (!requested.size) return new Map<string, number>();
  const keys = sql.join(Array.from(requested.keys(), value => sql`${value}`), sql`, `);
  const result = await db.execute(sql`SELECT message_key, created_at FROM lifecycle_message_keys WHERE message_key IN (${keys})`);
  const values = new Map<string, number>();
  for (const row of rows(result)) {
    const ref = requested.get(row.message_key);
    if (ref !== undefined) values.set(ref, time(row.created_at, now));
  }
  return values;
}
/** The sole write is an idempotent one-bit interest. Never a proposal, reservation or approval. */
export async function persistInitialReviewInterest(db: Store, ownerId: number, candidateRef: string, now: number) {
  const messageKey = initialReviewInterestKey(ownerId, candidateRef);
  time(now, now);
  const result = await db.execute(sql`INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at) VALUES (${messageKey}, ${now})`);
  const header = (Array.isArray(result) ? result[0] : result) as { affectedRows?: unknown; rowsAffected?: unknown } | undefined;
  const affectedRows = header?.affectedRows ?? header?.rowsAffected;
  if (affectedRows !== 0 && affectedRows !== 1) throw new Error("Review interest unavailable");
  const createdAt = (await readInitialReviewInterests(db, ownerId, [candidateRef], now)).get(candidateRef);
  if (createdAt === undefined) throw new Error("Review interest unavailable");
  return { createdAt, alreadyInterested: affectedRows === 0 };
}
