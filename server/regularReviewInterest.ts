import { sql } from "drizzle-orm";
import type { getDb } from "./db";
import { initialReviewInterestKey } from "./initialReviewInterest";

type Db = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">;
type InterestPair = { matchId: number; singleId: number; candidateRef?: string };
const PREFIX = "regular-review-interest:";

function interestKey(matchId: number, singleId: number): string {
  if (!Number.isSafeInteger(matchId) || matchId <= 0 || !Number.isSafeInteger(singleId) || singleId <= 0) {
    throw new Error("Invalid regular review interest identifiers");
  }
  return `${PREFIX}${matchId}:${singleId}`;
}

function timestamp(value: unknown): number {
  if (typeof value !== "number" && typeof value !== "string" && typeof value !== "bigint") {
    throw new Error("Invalid regular review interest timestamp");
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error("Invalid regular review interest timestamp");
  return parsed;
}

function resultRows(result: unknown): Array<{ message_key: string; created_at: unknown }> {
  // mysql2/Drizzle returns [rows, fields]; accept a direct row array as well.
  const rows = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
  if (!Array.isArray(rows)) throw new Error("Invalid regular review interest database result");
  return rows;
}

/** Read only the requested match/participant pairs, never tokens or profile data. */
export async function readRegularReviewInterests(db: Db, pairs: InterestPair[]): Promise<Map<string, number>> {
  const requested = new Map<string, Set<string>>();
  for (const { matchId, singleId, candidateRef } of pairs) {
    const pair = `${matchId}:${singleId}`;
    for (const key of [interestKey(matchId, singleId), ...(candidateRef ? [initialReviewInterestKey(singleId, candidateRef)] : [])]) {
      const targets = requested.get(key) ?? new Set<string>(); targets.add(pair); requested.set(key, targets);
    }
  }
  if (!requested.size) return new Map();
  const keys = sql.join(Array.from(requested.keys(), key => sql`${key}`), sql`, `);
  const result = await db.execute(sql`
    SELECT message_key, created_at FROM lifecycle_message_keys
    WHERE message_key IN (${keys})
  `);
  const interests = new Map<string, number>();
  for (const row of resultRows(result)) {
    const targets = requested.get(row.message_key);
    if (targets !== undefined) for (const pair of Array.from(targets)) {
      const savedAt = timestamp(row.created_at);
      interests.set(pair, Math.min(interests.get(pair) ?? savedAt, savedAt));
    }
  }
  return interests;
}

/** A durable one-bit interest signal only. Authorization/availability belong to the router.
 * The primary key serializes concurrent retries. No email log, approval, or delivery is created.
 * Database failures propagate: never substitute an in-memory claim or a fresh timestamp. */
export async function saveRegularReviewInterest(db: Db, matchId: number, singleId: number): Promise<{ createdAt: number; alreadyInterested: boolean }> {
  const key = interestKey(matchId, singleId);
  const now = timestamp(Date.now());
  const result = await db.execute(sql`
    INSERT IGNORE INTO lifecycle_message_keys (message_key, created_at)
    VALUES (${key}, ${now})
  `);
  const header = (Array.isArray(result) ? result[0] : result) as { affectedRows?: unknown; rowsAffected?: unknown } | undefined;
  const affectedRows = header?.affectedRows ?? header?.rowsAffected;
  if (affectedRows !== 0 && affectedRows !== 1) throw new Error("Invalid regular review interest write result");
  const interests = await readRegularReviewInterests(db, [{ matchId, singleId }]);
  const createdAt = interests.get(`${matchId}:${singleId}`);
  if (createdAt === undefined) throw new Error("Regular review interest was not persisted");
  return { createdAt, alreadyInterested: affectedRows === 0 };
}
