import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { Match, Single } from "../drizzle/schema";

const forbidden = vi.hoisted(() => ({
  db: vi.fn(() => { throw new Error("LIVE_DB_FORBIDDEN"); }),
  pool: vi.fn(() => { throw new Error("LIVE_POOL_FORBIDDEN"); }),
  email: vi.fn(() => { throw new Error("LIVE_EMAIL_FORBIDDEN"); }),
  sms: vi.fn(() => { throw new Error("LIVE_SMS_FORBIDDEN"); }),
  fetch: vi.fn(() => { throw new Error("LIVE_NETWORK_FORBIDDEN"); }),
}));
vi.mock("./db", () => ({ getDb: forbidden.db }));
vi.mock("mysql2/promise", () => ({ createPool: forbidden.pool }));
vi.mock("./brevo", () => ({ sendEmail: forbidden.email, addContactToList: forbidden.email }));
vi.mock("./vibrate", () => ({ sendSMS: forbidden.sms, sendSMSDetailed: forbidden.sms }));

import { readRegularReviewInterests, saveRegularReviewInterest } from "./regularReviewInterest";
import { getCrmMatchDetails, getCrmMatchIndex } from "./crmMatchReadModel";
import { initialReviewCandidateRef } from "./initialReviewReference";
import { initialReviewInterestKey } from "./initialReviewInterest";

const NOW = 1796983200000;
const dialect = new MySqlDialect();
const key = (matchId: number, singleId: number) => `regular-review-interest:${matchId}:${singleId}`;
function ledgerDb(initial: Array<[string, number | string]> = []) {
  const persisted = new Map(initial);
  const statements: ReturnType<typeof dialect.sqlToQuery>[] = [];
  const db: any = {
    execute: vi.fn(async (statement: Parameters<typeof dialect.sqlToQuery>[0]) => {
      const query = dialect.sqlToQuery(statement);
      statements.push(query);
      if (/^\s*INSERT IGNORE INTO lifecycle_message_keys/.test(query.sql)) {
        const [messageKey, createdAt] = query.params as [string, number];
        if (persisted.has(messageKey)) return [{ affectedRows: 0 }];
        persisted.set(messageKey, createdAt);
        await Promise.resolve();
        return [{ affectedRows: 1 }];
      }
      if (/^\s*SELECT message_key, created_at FROM lifecycle_message_keys/.test(query.sql)) {
        return [query.params.filter(value => persisted.has(String(value)))
          .map(value => ({ message_key: String(value), created_at: persisted.get(String(value)) })), []];
      }
      throw new Error("UNEXPECTED_SQL");
    }),
    insert: vi.fn(() => { throw new Error("UNEXPECTED_INSERT"); }),
    update: vi.fn(() => { throw new Error("UPDATE_FORBIDDEN"); }),
    delete: vi.fn(() => { throw new Error("DELETE_FORBIDDEN"); }),
  };
  return { db, persisted, statements };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  vi.stubGlobal("fetch", forbidden.fetch);
});
afterEach(() => {
  for (const operation of Object.values(forbidden)) expect(operation).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("durable regular review interest storage", () => {
  it("inserts only a parameterized namespaced key and original millisecond timestamp, without an email log", async () => {
    const { db, persisted, statements } = ledgerDb();
    expect(await saveRegularReviewInterest(db, 71, 101)).toEqual({ createdAt: NOW, alreadyInterested: false });
    expect(persisted).toEqual(new Map([[key(71, 101), NOW]]));
    expect(statements).toHaveLength(2);
    expect(statements[0].sql).toMatch(/INSERT IGNORE INTO lifecycle_message_keys \(message_key, created_at\)/);
    expect(statements[0].params).toEqual([key(71, 101), NOW]);
    expect(statements[0].sql).not.toContain(key(71, 101));
    expect(statements[0].sql).not.toContain("email_log_id");
    expect(statements[1].sql).toMatch(/WHERE message_key IN \(\?\)/);
    expect(statements[1].params).toEqual([key(71, 101)]);
    for (const operation of [db.insert, db.update, db.delete]) expect(operation).not.toHaveBeenCalled();
  });

  it("keeps the first stored timestamp across retries and a new service/DB wrapper", async () => {
    const first = ledgerDb();
    await saveRegularReviewInterest(first.db, 71, 101);
    vi.mocked(Date.now).mockReturnValue(NOW + 60000);
    const restarted = ledgerDb([...first.persisted]);
    expect(await saveRegularReviewInterest(restarted.db, 71, 101)).toEqual({ createdAt: NOW, alreadyInterested: true });
    expect(restarted.persisted.size).toBe(1);
  });

  it("makes simultaneous duplicate attempts idempotent without updating the first timestamp", async () => {
    const { db, persisted } = ledgerDb();
    let currentTime = NOW;
    vi.mocked(Date.now).mockImplementation(() => currentTime++);
    const results = await Promise.all(Array.from({ length: 12 }, () => saveRegularReviewInterest(db, 71, 101)));
    expect(results.filter(result => !result.alreadyInterested)).toHaveLength(1);
    expect(results.every(result => result.createdAt === NOW)).toBe(true);
    expect(persisted).toEqual(new Map([[key(71, 101), NOW]]));
    expect(db.update).not.toHaveBeenCalled();
  });

  it("deduplicates requested pairs in one exact-scope read and never confuses other participants, matches or reminders", async () => {
    const { db, statements } = ledgerDb([
      [key(71, 101), String(NOW)], [key(71, 202), NOW + 1], [key(72, 101), NOW + 2],
      [key(71, 303), NOW + 3], [key(99, 101), NOW + 4], ["match-reminder:71:101:email", NOW],
    ]);
    const result = await readRegularReviewInterests(db, [
      { matchId: 71, singleId: 101 }, { matchId: 71, singleId: 202 },
      { matchId: 72, singleId: 101 }, { matchId: 71, singleId: 101 }, { matchId: 72, singleId: 202 },
    ]);
    expect(result).toEqual(new Map([["71:101", NOW], ["71:202", NOW + 1], ["72:101", NOW + 2]]));
    expect(db.execute).toHaveBeenCalledTimes(1);
    expect(statements[0].params).toEqual([key(71, 101), key(71, 202), key(72, 101), key(72, 202)]);
    expect(statements[0].sql).not.toMatch(/LIKE|match-reminder|JOIN|singles|matches/);
    db.execute.mockClear();
    expect(await readRegularReviewInterests(db, [])).toEqual(new Map());
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("ignores out-of-scope rows even if a database mock returns them", async () => {
    const { db } = ledgerDb();
    db.execute.mockResolvedValueOnce([[
      { message_key: key(71, 101), created_at: NOW },
      { message_key: key(71, 202), created_at: NOW },
      { message_key: "match-reminder:71:101:sms", created_at: NOW },
    ], []]);
    expect(await readRegularReviewInterests(db, [{ matchId: 71, singleId: 101 }])).toEqual(new Map([["71:101", NOW]]));
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "71 OR 1=1", null])(
    "rejects unsafe identifiers %s before any SQL", async invalid => {
      const { db } = ledgerDb();
      await expect(saveRegularReviewInterest(db, invalid as number, 101)).rejects.toThrow("Invalid regular review interest identifiers");
      await expect(saveRegularReviewInterest(db, 71, invalid as number)).rejects.toThrow("Invalid regular review interest identifiers");
      await expect(readRegularReviewInterests(db, [{ matchId: 71, singleId: invalid as number }])).rejects.toThrow();
      expect(db.execute).not.toHaveBeenCalled();
    },
  );

  it("accepts positive safe-integer identifiers without storing any profile identifiers beyond numeric IDs", async () => {
    const { db, statements } = ledgerDb();
    await saveRegularReviewInterest(db, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    expect(String(statements[0].params[0]).length).toBeLessThan(191);
    const service = readFileSync(new URL("./regularReviewInterest.ts", import.meta.url), "utf8");
    expect(service).not.toMatch(/from ["'].*(?:brevo|vibrate|grow|automation|lifecycleEmailQueue)|\b(?:fetch|sendEmail|sendSMS|getDb)\(/);
    expect(service).not.toMatch(/\b(?:email|firstName|lastName|approvalToken|questionnaireToken)\s*:/);
  });

  it("propagates failed writes and never reads or reports fake success", async () => {
    const { db, persisted } = ledgerDb();
    db.execute.mockRejectedValueOnce(new Error("DATABASE_UNAVAILABLE"));
    await expect(saveRegularReviewInterest(db, 71, 101)).rejects.toThrow("DATABASE_UNAVAILABLE");
    expect(db.execute).toHaveBeenCalledTimes(1);
    expect(persisted.size).toBe(0);
  });

  it.each([0, 1])("rejects missing persisted data after an affectedRows=%s write", async affectedRows => {
    const { db } = ledgerDb();
    db.execute.mockResolvedValueOnce([{ affectedRows }]);
    await expect(saveRegularReviewInterest(db, 71, 101)).rejects.toThrow("was not persisted");
  });

  it("propagates a post-write read failure; a retry still recovers the original persisted claim", async () => {
    const { db, persisted } = ledgerDb();
    const originalExecute = db.execute.getMockImplementation();
    db.execute.mockImplementationOnce(originalExecute).mockRejectedValueOnce(new Error("READ_FAILED"));
    await expect(saveRegularReviewInterest(db, 71, 101)).rejects.toThrow("READ_FAILED");
    expect(persisted.get(key(71, 101))).toBe(NOW);
    vi.mocked(Date.now).mockReturnValue(NOW + 100);
    expect(await saveRegularReviewInterest(db, 71, 101)).toEqual({ createdAt: NOW, alreadyInterested: true });
  });

  it.each([undefined, [{ affectedRows: 2 }], [{ affectedRows: "1" }]])("rejects malformed write results %j", async result => {
    const { db } = ledgerDb();
    db.execute.mockResolvedValueOnce(result);
    await expect(saveRegularReviewInterest(db, 71, 101)).rejects.toThrow("Invalid regular review interest write result");
    expect(db.execute).toHaveBeenCalledTimes(1);
  });

  it.each([null, undefined, false, 0, -1, 1.5, "not-a-timestamp", Number.MAX_SAFE_INTEGER + 1])(
    "rejects malformed stored timestamp %s instead of replacing it with now", async createdAt => {
      const { db } = ledgerDb();
      db.execute.mockResolvedValueOnce([[{ message_key: key(71, 101), created_at: createdAt }], []]);
      await expect(readRegularReviewInterests(db, [{ matchId: 71, singleId: 101 }])).rejects.toThrow("Invalid regular review interest timestamp");
    },
  );

  it("rejects unreadable database results and failed batch reads", async () => {
    const { db } = ledgerDb();
    db.execute.mockResolvedValueOnce({ rows: [] });
    await expect(readRegularReviewInterests(db, [{ matchId: 71, singleId: 101 }])).rejects.toThrow("Invalid regular review interest database result");
    db.execute.mockRejectedValueOnce(new Error("BATCH_READ_FAILED"));
    await expect(readRegularReviewInterests(db, [{ matchId: 71, singleId: 101 }])).rejects.toThrow("BATCH_READ_FAILED");
  });
});

function match(id: number, singleAId = 101, singleBId = 202): Match {
  return { id, singleAId, singleBId, status: "pending", score: 80, notes: "[REGULAR_REVIEW] synthetic",
    createdAt: new Date(1000), proposedAt: null, autoExplanation: null, scoreBreakdown: null,
    approvedByA: false, approvedByB: false, tokenAUsedAt: null, tokenBUsedAt: null,
    returnedToPoolAt: null, matchDetailStatus: null } as Match;
}
const people = [
  { id: 101, firstName: "Synthetic A", gender: "male", seekingGender: "female", age: 31, city: "תל אביב", isActive: true },
  { id: 202, firstName: "Synthetic B", gender: "female", seekingGender: "male", age: 31, city: "תל אביב", isActive: true },
] as Single[];
function staffDb(records: Match[], initial: Array<[string, number]> = [], detail = false) {
  const store = ledgerDb(initial);
  const executeInterest = store.db.execute.getMockImplementation()!;
  store.db.execute.mockImplementation(async (statement: Parameters<typeof dialect.sqlToQuery>[0]) => {
    const query = dialect.sqlToQuery(statement);
    if (query.sql.includes("FROM personal_matchmaking_assignments a")) {
      store.statements.push(query);
      return [[], []];
    }
    return executeInterest(statement);
  });
  const rows = detail ? [records, people, [], []] : [records, [], people, []];
  let cursor = 0;
  store.db.select = vi.fn(() => {
    const data = rows[cursor++] || [];
    const query: any = {
      from: vi.fn(() => query), where: vi.fn(() => query), orderBy: vi.fn(() => query), limit: vi.fn(async () => data),
      then: (resolve: any, reject: any) => Promise.resolve(data).then(resolve, reject),
    };
    return query;
  });
  return store;
}

describe("actual CRM staff review-interest projection", () => {
  it("adds only the requesting side timestamps to real compact rows with one scoped batch, including separate match events", async () => {
    const records = [match(71), match(72), match(73)];
    const { db, statements } = staffDb(records, [
      [key(71, 101), NOW], [key(72, 202), NOW + 1], [key(73, 101), NOW + 2], [key(73, 202), NOW + 3],
      [key(71, 303), NOW + 4], [key(99, 101), NOW + 5], ["match-reminder:72:101:email", NOW],
    ]);
    const result = await getCrmMatchIndex(db);
    const byId = new Map(result.map(row => [row.id, row]));
    expect(byId.get(71)?.singleAReviewInterestAt).toBe(NOW);
    expect(byId.get(71)).not.toHaveProperty("singleBReviewInterestAt");
    expect(byId.get(72)?.singleBReviewInterestAt).toBe(NOW + 1);
    expect(byId.get(72)).not.toHaveProperty("singleAReviewInterestAt");
    expect(byId.get(73)?.singleAReviewInterestAt).toBe(NOW + 2);
    expect(byId.get(73)?.singleBReviewInterestAt).toBe(NOW + 3);
    expect(result).toHaveLength(3);
    expect(db.select).toHaveBeenCalledTimes(4);
    expect(db.execute).toHaveBeenCalledTimes(2);
    expect(statements[0].params).toEqual(records.flatMap(record => [key(record.id, 101), key(record.id, 202)]));
    for (const row of result) {
      expect(row.approvedByA).toBe(false); expect(row.approvedByB).toBe(false); expect(row.status).toBe("pending");
      expect(row.proposalSource).toBe("regular"); expect(row.proposedAt).toBeNull();
    }
    for (const operation of [db.insert, db.update, db.delete]) expect(operation).not.toHaveBeenCalled();
  });

  it("loads interest into real full details using only that record's two participant keys", async () => {
    const { db, statements } = staffDb([match(71)], [[key(71, 202), NOW], [key(72, 101), NOW + 1]], true);
    const result = await getCrmMatchDetails(db, 71);
    expect(result?.singleBReviewInterestAt).toBe(NOW);
    expect(result).not.toHaveProperty("singleAReviewInterestAt");
    expect(result?.approvedByA).toBe(false); expect(result?.approvedByB).toBe(false);
    expect(statements).toHaveLength(2);
    expect(statements[0].params).toEqual([key(71, 101), key(71, 202)]);
    expect(db.select).toHaveBeenCalledTimes(4);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("retains legacy rows with missing participants while reading only valid interest keys", async () => {
    const records = [match(71, 0, 202), match(72, 0, 0)];
    const index = staffDb(records, [[key(71, 202), NOW]]);
    const result = await getCrmMatchIndex(index.db);
    expect(result).toHaveLength(2);
    expect(result.find(row => row.id === 71)?.singleBReviewInterestAt).toBe(NOW);
    expect(index.statements[0].params).toEqual([key(71, 202)]);
    const detail = staffDb([match(72, 0, 0)], [], true);
    expect((await getCrmMatchDetails(detail.db, 72))?.id).toBe(72);
    expect(detail.db.execute).not.toHaveBeenCalled();
  });

  it("does not read ledger data for empty indexes or hidden/missing detail records", async () => {
    const index = staffDb([]);
    expect(await getCrmMatchIndex(index.db)).toEqual([]);
    expect(index.db.execute).not.toHaveBeenCalled();
    const hidden = staffDb([], [], true);
    expect(await getCrmMatchDetails(hidden.db, 999)).toBeNull();
    expect(hidden.db.select).toHaveBeenCalledTimes(1);
    expect(hidden.db.execute).not.toHaveBeenCalled();
  });

  it("propagates interest read failures from staff projections instead of silently hiding durable interest", async () => {
    const index = staffDb([match(71)]);
    index.db.execute.mockRejectedValueOnce(new Error("STAFF_INDEX_READ_FAILED"));
    await expect(getCrmMatchIndex(index.db)).rejects.toThrow("STAFF_INDEX_READ_FAILED");
    const detail = staffDb([match(71)], [], true);
    detail.db.execute.mockRejectedValueOnce(new Error("STAFF_DETAIL_READ_FAILED"));
    await expect(getCrmMatchDetails(detail.db, 71)).rejects.toThrow("STAFF_DETAIL_READ_FAILED");
  });

  it("places exactly two passive badges beside the respective CRM proposal person names, not in decision controls", () => {
    const source = readFileSync(new URL("../client/src/pages/CRMMatchmaking.tsx", import.meta.url), "utf8");
    expect(source.match(/ביקש בדיקת אפשרות/g)).toHaveLength(2);
    for (const side of ["A", "B"]) {
      const line = source.split("\n").find(line => line.includes(`{match.single${side}Name}`) && line.includes("ביקש בדיקת אפשרות"));
      expect(line).toContain(`match.single${side}ReviewInterestAt != null`);
      expect(line).toContain("<Badge className=");
      expect(line).not.toMatch(/onClick|mutation|trpc|approvedBy|token.*UsedAt/);
    }
    expect(source).not.toMatch(/trpc\.[^\n]*[Rr]eviewInterest/);
  });
});

describe("initial candidate interest remains visible in the existing staff projection", () => {
  beforeEach(() => vi.stubEnv("JWT_SECRET", "synthetic-initial-review-test-secret"));
  afterEach(() => vi.unstubAllEnvs());
  const initialKey = (ownerId: number, otherId: number) =>
    initialReviewInterestKey(ownerId, initialReviewCandidateRef(ownerId, otherId));

  it("combines legacy and initial keys in one exact read, retaining the first timestamp", async () => {
    const ref = initialReviewCandidateRef(101, 202);
    const { db, statements } = ledgerDb([
      [key(71, 101), NOW - 100], [initialKey(101, 202), NOW],
      [initialKey(202, 101), NOW + 1], [initialKey(303, 202), NOW + 2],
    ]);
    expect(await readRegularReviewInterests(db, [{ matchId: 71, singleId: 101, candidateRef: ref }]))
      .toEqual(new Map([["71:101", NOW - 100]]));
    expect(statements).toHaveLength(1);
    expect(statements[0].params).toEqual([key(71, 101), initialKey(101, 202)]);
    expect(statements[0].sql).not.toMatch(/LIKE|INSERT|UPDATE|DELETE/);
  });

  it("projects a pair-scoped interest onto later draft rows without losing duplicate-pair targets", async () => {
    const ref = initialReviewCandidateRef(101, 202);
    const { db, statements } = ledgerDb([[initialKey(101, 202), NOW]]);
    expect(await readRegularReviewInterests(db, [
      { matchId: 71, singleId: 101, candidateRef: ref },
      { matchId: 72, singleId: 101, candidateRef: ref },
      { matchId: 71, singleId: 101, candidateRef: ref },
    ])).toEqual(new Map([["71:101", NOW], ["72:101", NOW]]));
    expect(statements).toHaveLength(1);
    expect(statements[0].params).toEqual([key(71, 101), initialKey(101, 202), key(72, 101)]);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("ignores foreign-owner and foreign-counterpart keys even when returned by the store", async () => {
    const { db } = ledgerDb();
    db.execute.mockResolvedValueOnce([[
      { message_key: initialKey(202, 101), created_at: NOW },
      { message_key: initialKey(303, 202), created_at: NOW },
      { message_key: initialKey(101, 303), created_at: NOW },
    ], []]);
    expect(await readRegularReviewInterests(db, [{
      matchId: 71, singleId: 101, candidateRef: initialReviewCandidateRef(101, 202),
    }])).toEqual(new Map());
  });

  it("rejects malformed references before SQL", async () => {
    const { db } = ledgerDb();
    await expect(readRegularReviewInterests(db, [{ matchId: 71, singleId: 101, candidateRef: "rr1_invalid" }]))
      .rejects.toThrow("STALE");
    expect(db.execute).not.toHaveBeenCalled();
  });

  it("shows initial interest on the correct side of actual CRM index rows with the existing query count", async () => {
    const { db, statements } = staffDb([match(71)], [
      [initialKey(101, 202), NOW], [initialKey(202, 303), NOW + 1], [initialKey(303, 202), NOW + 2],
    ]);
    const [row] = await getCrmMatchIndex(db);
    expect(row.singleAReviewInterestAt).toBe(NOW);
    expect(row).not.toHaveProperty("singleBReviewInterestAt");
    expect(row.approvedByA).toBe(false); expect(row.approvedByB).toBe(false);
    expect(row.status).toBe("pending"); expect(row.proposedAt).toBeNull();
    expect(db.select).toHaveBeenCalledTimes(4); expect(db.execute).toHaveBeenCalledTimes(2);
    expect(statements[0].params).toEqual([
      key(71, 101), initialKey(101, 202), key(71, 202), initialKey(202, 101),
    ]);
    expect(row).not.toHaveProperty("candidateRef");
    for (const operation of [db.insert, db.update, db.delete]) expect(operation).not.toHaveBeenCalled();
  });

  it("loads both initial interests into actual full details without changing approval or delivery", async () => {
    const { db } = staffDb([match(71)], [[initialKey(101, 202), NOW], [initialKey(202, 101), NOW + 1]], true);
    const row = await getCrmMatchDetails(db, 71);
    expect(row?.singleAReviewInterestAt).toBe(NOW);
    expect(row?.singleBReviewInterestAt).toBe(NOW + 1);
    expect(row?.approvedByA).toBe(false); expect(row?.approvedByB).toBe(false);
    expect(row?.proposedAt).toBeNull(); expect(row?.status).toBe("pending");
    expect(db.select).toHaveBeenCalledTimes(4); expect(db.execute).toHaveBeenCalledTimes(2);
    for (const operation of [db.insert, db.update, db.delete]) expect(operation).not.toHaveBeenCalled();
  });
});
