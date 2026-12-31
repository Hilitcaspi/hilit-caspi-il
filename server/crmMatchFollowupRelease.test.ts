// Run: pnpm exec vitest run server/crmMatchFollowupRelease.test.ts
// Actual appRouter/middleware, Drizzle predicates, lifecycle and notes helpers.
// Only persistence and external effects are replaced; no production data is used.
import { Socket } from "node:net";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matches, type Match } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

const io = vi.hoisted(() => {
  const forbidden = vi.fn(() => {
    throw new Error("CRM release QA forbids real DB, providers and network");
  });
  // Also block import-time fetch, before the actual router graph is loaded.
  vi.stubGlobal("fetch", forbidden);
  return {
    forbidden,
    getDb: vi.fn(),
    recordSelfServiceEventSafely: vi.fn(),
  };
});

vi.mock("./db", () => ({
  getDb: io.getDb,
  resetDb: io.forbidden,
  upsertUser: io.forbidden,
  getUserByOpenId: io.forbidden,
}));
vi.mock("mysql2/promise", async importOriginal => ({
  ...(await importOriginal<typeof import("mysql2/promise")>()),
  createPool: io.forbidden,
  createConnection: io.forbidden,
  default: { createPool: io.forbidden, createConnection: io.forbidden },
}));
vi.mock("./usageMetrics", async importOriginal => ({
  ...(await importOriginal<typeof import("./usageMetrics")>()),
  recordSelfServiceEventSafely: io.recordSelfServiceEventSafely,
}));
vi.mock("./brevo", async importOriginal => ({
  ...(await importOriginal<typeof import("./brevo")>()),
  sendEmail: io.forbidden,
  sendEmailBatch: io.forbidden,
  blacklistBrevoContactEmail: io.forbidden,
  resumeTransactionalEmail: io.forbidden,
  getOrCreateList: io.forbidden,
  addContactToList: io.forbidden,
}));
vi.mock("./vibrate", async importOriginal => ({
  ...(await importOriginal<typeof import("./vibrate")>()),
  sendSMS: io.forbidden,
  sendSMSDetailed: io.forbidden,
  sendSMSBulkDetailed: io.forbidden,
  getVibrateSmsBalance: io.forbidden,
}));
vi.mock("./_core/notification", () => ({ notifyOwner: io.forbidden }));
vi.mock("./storage", () => ({
  storagePut: io.forbidden,
  storageGet: io.forbidden,
  storageGetSignedUrl: io.forbidden,
}));

import { appRouter } from "./routers";

const NOW = Date.parse("2026-12-31T11:38:00.000Z");
const MATCH_ID = 73001;
const dialect = new MySqlDialect();
type StoredMatch = Pick<Match,
  "id" | "singleAId" | "singleBId" | "status" | "approvedByA" | "approvedByB"
  | "matchedAt" | "contactRevealedAt" | "proposedAt" | "returnedToPoolAt"
  | "matchDetailStatus" | "notes" | "updatedAt" | "score" | "approvalTokenA"
  | "approvalTokenB" | "singleAConsent" | "singleBConsent"
>;
type Patch = Record<string, unknown>;

function syntheticMatch(overrides: Partial<StoredMatch> = {}): StoredMatch {
  return {
    id: MATCH_ID,
    singleAId: 73101,
    singleBId: 73102,
    status: "matched",
    approvedByA: true,
    approvedByB: true,
    proposedAt: NOW - 2_000_000,
    matchedAt: NOW - 1_000_000,
    contactRevealedAt: NOW - 900_000,
    returnedToPoolAt: null,
    matchDetailStatus: "dating",
    notes: null,
    updatedAt: NOW - 1_000,
    score: 87,
    approvalTokenA: "synthetic-token-a",
    approvalTokenB: "synthetic-token-b",
    singleAConsent: true,
    singleBConsent: true,
    ...overrides,
  };
}

function context(role: "admin" | "team" | "user" | null = "admin"): TrpcContext {
  return {
    user: role === "admin" || role === "user" ? {
      id: 73901,
      openId: "synthetic-crm-release-user",
      email: "crm.release.admin@example.test",
      name: "Synthetic CRM Release Admin",
      loginMethod: "manus",
      role,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      lastSignedIn: new Date("2026-01-01T00:00:00.000Z"),
    } : null,
    teamMember: role === "team" ? {
      id: 73902,
      email: "crm.release.team@example.test",
      name: "Synthetic CRM Release Team",
      role: "team",
    } : null,
    req: { headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function release(ctx = context(), matchId = MATCH_ID) {
  return appRouter.createCaller(ctx).matchmaking.releaseFromMatch({ matchId });
}

function createDbHarness({
  row = syntheticMatch(),
  writeFailure,
  beforeCommit,
}: {
  row?: StoredMatch | null;
  writeFailure?: Error;
  beforeCommit?: () => Promise<void>;
} = {}) {
  const stored = row ? { ...row } : null;
  const original = stored ? { ...stored } : null;
  const attempted: Patch[] = [];
  const committed: Patch[] = [];
  const sequence: string[] = [];
  const assertIdPredicate = (predicate: SQL) => {
    const query = dialect.sqlToQuery(predicate);
    expect(query.sql).toBe("`matches`.`id` = ?");
    expect(query.params).toEqual([MATCH_ID]);
  };
  const db = {
    select: vi.fn((projection: Record<string, { name: string }>) => {
      const chain = {
        from: vi.fn((table: unknown) => {
          expect(table).toBe(matches);
          return chain;
        }),
        where: vi.fn((predicate: SQL) => {
          assertIdPredicate(predicate);
          return chain;
        }),
        limit: vi.fn(async (limit: number) => {
          expect(limit).toBe(1);
          sequence.push("read");
          if (!stored) return [];
          // Honor the real route's projection; do not supply missing columns.
          return [Object.fromEntries(Object.entries(projection).map(([key, column]) => [
            key, stored[column.name as keyof StoredMatch],
          ]))];
        }),
      };
      return chain;
    }),
    update: vi.fn((table: unknown) => {
      expect(table).toBe(matches);
      return {
        set: vi.fn((patch: Patch) => {
          attempted.push({ ...patch });
          return {
            where: vi.fn(async (predicate: SQL) => {
              assertIdPredicate(predicate);
              sequence.push("write-attempt");
              await beforeCommit?.();
              if (writeFailure) throw writeFailure;
              if (!stored) throw new Error("Harness cannot update a missing match");
              // Drizzle omits undefined values in SQL UPDATE rather than clearing.
              const effective = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
              Object.assign(stored, effective);
              committed.push(effective);
              sequence.push("write-committed");
              return [{ affectedRows: 1 }];
            }),
          };
        }),
      };
    }),
    insert: io.forbidden,
    delete: io.forbidden,
    execute: io.forbidden,
    transaction: io.forbidden,
  };
  io.getDb.mockResolvedValue(db);
  io.recordSelfServiceEventSafely.mockImplementation(async (eventDb, event) => {
    expect(eventDb).toBe(db);
    expect(committed).toHaveLength(1);
    expect(stored?.returnedToPoolAt).toBe(NOW);
    expect(event).toEqual({
      eventKey: `match:${MATCH_ID}:released:${NOW}`,
      actionKey: "match.release",
      category: "database",
      channel: "self_service",
      outcome: "completed",
      actorHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      occurredAt: NOW,
    });
    sequence.push("success-event");
  });
  return { db, stored, original, attempted, committed, sequence };
}

function expectPreservedHistory(h: ReturnType<typeof createDbHarness>) {
  for (const key of [
    "approvedByA", "approvedByB", "matchedAt", "contactRevealedAt", "proposedAt",
    "singleAId", "singleBId", "singleAConsent", "singleBConsent", "score",
    "approvalTokenA", "approvalTokenB",
  ] as const) {
    expect(h.stored?.[key]).toEqual(h.original?.[key]);
    expect(h.attempted[0]).not.toHaveProperty(key);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  io.getDb.mockReset();
  io.recordSelfServiceEventSafely.mockReset();
  vi.stubGlobal("fetch", io.forbidden);
  // Blocks all socket-based providers, HTTP(S), SMTP and database clients too.
  vi.spyOn(Socket.prototype, "connect").mockImplementation(io.forbidden);
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});
afterEach(() => {
  try {
    expect(io.forbidden).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

describe("CRM follow-up release: actual matchmaking.releaseFromMatch", () => {
  it.each(["admin", "team"] as const)("allows %s and ends a mutual matched pair without altering approvals or original timestamps", async role => {
    const h = createDbHarness();

    await expect(release(context(role))).resolves.toEqual({ success: true });

    expect(io.getDb).toHaveBeenCalledOnce();
    expect(h.db.select).toHaveBeenCalledOnce();
    expect(h.db.update).toHaveBeenCalledOnce();
    expect(h.attempted).toEqual([{
      status: "matched",
      matchDetailStatus: "ended",
      returnedToPoolAt: NOW,
      updatedAt: NOW,
      notes: expect.any(String),
    }]);
    expect(h.stored).toMatchObject({ status: "matched", matchDetailStatus: "ended", returnedToPoolAt: NOW });
    expectPreservedHistory(h);
    expect(JSON.parse(h.stored!.notes!)).toMatchObject({ version: 1, legacyNote: "שוחרר ידנית" });
    expect(io.recordSelfServiceEventSafely).toHaveBeenCalledOnce();
    expect(h.sequence).toEqual(["read", "write-attempt", "write-committed", "success-event"]);
  });

  it.each([
    ["both approvals", { approvedByA: true, approvedByB: true, matchedAt: null, contactRevealedAt: null }],
    ["historical matchedAt", { approvedByA: false, approvedByB: false, matchedAt: NOW - 1_000_000, contactRevealedAt: null }],
    ["historical contactRevealedAt", { approvedByA: true, approvedByB: false, matchedAt: null, contactRevealedAt: NOW - 900_000 }],
  ] satisfies Array<[string, Partial<StoredMatch>]>)("retains historical matched status for an old proposed pair evidenced by %s", async (_label, evidence) => {
    const h = createDbHarness({ row: syntheticMatch({ status: "proposed", ...evidence }) });

    await expect(release()).resolves.toEqual({ success: true });

    expect(h.stored).toMatchObject({ status: "matched", matchDetailStatus: "ended", returnedToPoolAt: NOW });
    expectPreservedHistory(h);
    expect(io.recordSelfServiceEventSafely).toHaveBeenCalledOnce();
  });

  it.each(["pending", "proposed", "rejected", "expired"] as const)("keeps existing non-mutual release policy for %s, without manufacturing mutual approval or an ended detail", async status => {
    const h = createDbHarness({ row: syntheticMatch({
      status, approvedByA: true, approvedByB: false,
      matchedAt: null, contactRevealedAt: null, matchDetailStatus: "talking",
    }) });

    await expect(release()).resolves.toEqual({ success: true });

    expect(h.attempted[0]).toMatchObject({ status: "rejected", matchDetailStatus: undefined, returnedToPoolAt: NOW });
    expect(h.stored).toMatchObject({ status: "rejected", matchDetailStatus: "talking", returnedToPoolAt: NOW });
    expectPreservedHistory(h);
    expect(io.recordSelfServiceEventSafely).toHaveBeenCalledOnce();
  });

  it.each([
    ["unauthenticated", null, "UNAUTHORIZED"],
    ["non-admin user", "user", "FORBIDDEN"],
  ] as const)("rejects %s before DB access or success recording", async (_label, role, code) => {
    const h = createDbHarness();

    await expect(release(context(role))).rejects.toMatchObject({ code });

    expect(io.getDb).not.toHaveBeenCalled();
    expect(h.db.select).not.toHaveBeenCalled();
    expect(h.db.update).not.toHaveBeenCalled();
    expect(h.stored).toEqual(h.original);
    expect(io.recordSelfServiceEventSafely).not.toHaveBeenCalled();
  });

  it("rejects a missing match with NOT_FOUND and no update or success event", async () => {
    const h = createDbHarness({ row: null });

    await expect(release()).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(h.db.select).toHaveBeenCalledOnce();
    expect(h.db.update).not.toHaveBeenCalled();
    expect(h.attempted).toEqual([]);
    expect(io.recordSelfServiceEventSafely).not.toHaveBeenCalled();
  });

  it("rejects an unavailable DB without reporting release success", async () => {
    io.getDb.mockResolvedValue(null);

    await expect(release()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });

    expect(io.recordSelfServiceEventSafely).not.toHaveBeenCalled();
  });

  it("propagates a failed update without returning success, changing persisted history or recording completion", async () => {
    const failure = new Error("synthetic release persistence failure");
    const h = createDbHarness({ writeFailure: failure });

    await expect(release()).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", cause: failure });

    expect(h.db.update).toHaveBeenCalledOnce();
    expect(h.attempted).toHaveLength(1);
    expect(h.committed).toEqual([]);
    expect(h.stored).toEqual(h.original);
    expect(h.sequence).toEqual(["read", "write-attempt"]);
    expect(io.recordSelfServiceEventSafely).not.toHaveBeenCalled();
  });

  it("awaits persistence before resolving success or recording the completed release", async () => {
    let allowCommit!: () => void;
    let enteredWrite!: () => void;
    const writing = new Promise<void>(resolve => { enteredWrite = resolve; });
    const gate = new Promise<void>(resolve => { allowCommit = resolve; });
    const h = createDbHarness({ beforeCommit: async () => { enteredWrite(); await gate; } });
    let resolved = false;
    const operation = release().then(result => { resolved = true; return result; });
    try {
      await writing;
      expect(resolved).toBe(false);
      expect(h.stored).toEqual(h.original);
      expect(io.recordSelfServiceEventSafely).not.toHaveBeenCalled();
    } finally {
      allowCommit();
    }
    await expect(operation).resolves.toEqual({ success: true });
    expect(h.sequence).toEqual(["read", "write-attempt", "write-committed", "success-event"]);
  });

  it.each(["free-text", "structured"] as const)("preserves existing %s legacy notes alongside the manual-release marker", async format => {
    const legacyNote = "Synthetic historic note: keep the couple's previous follow-up history";
    const metadata = {
      version: 1,
      legacyNote,
      participantA: { status: "continuing", publicityScope: "none", consentToFollowUp: false, consentConfirmed: false, submittedAt: NOW - 20_000, source: "admin" },
      adminNote: "Synthetic staff note that must survive",
      adminVerifiedAt: NOW - 10_000,
      updatedAt: NOW - 5_000,
    };
    const h = createDbHarness({ row: syntheticMatch({ notes: format === "free-text" ? legacyNote : JSON.stringify(metadata) }) });

    await expect(release()).resolves.toEqual({ success: true });

    const notes = JSON.parse(h.stored!.notes!);
    expect(notes.legacyNote).toContain("שוחרר ידנית");
    if (format === "structured") {
      expect(notes).toMatchObject({ participantA: metadata.participantA, adminNote: metadata.adminNote, adminVerifiedAt: metadata.adminVerifiedAt });
    }
    // A failing assertion here is a genuine existing production regression,
    // not a mocked route or a test-only replacement for the notes helper.
    expect(notes.legacyNote).toContain(legacyNote);
  });
});
