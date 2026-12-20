// Run: pnpm exec vitest run server/clickCentralizationRoutes.test.ts
// Real router, middleware, schemas and helpers are imported. Only external
// database/network effects are guarded; these rejection cases never enter a helper.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const io = vi.hoisted(() => ({
  forbidden: vi.fn(() => {
    throw new Error("Live DB/network access forbidden");
  }),
}));
vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: io.forbidden,
}));
vi.mock("mysql2/promise", async importOriginal => ({
  ...(await importOriginal<typeof import("mysql2/promise")>()),
  createPool: io.forbidden,
  createConnection: io.forbidden,
}));
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";

const tag = {
  singleId: 11,
  candidateSingleId: 22,
  purchaseId: 51,
  matchId: 71,
};
const read = {
  matchId: 71,
  singleId: 11,
  respondedAt: 1_800_000_000_000,
  response: "yes" as const,
};
const context = (role: "admin" | "user" | null) =>
  ({
    user: role ? { id: 900, role } : null,
    teamMember: null,
    req: { headers: {}, cookies: {} },
    res: { setHeader: vi.fn() },
  }) as unknown as TrpcContext;
const privacyHeaders = (ctx: TrpcContext) => {
  expect(ctx.res.setHeader).toHaveBeenCalledWith(
    "Cache-Control",
    "private, no-store"
  );
  expect(ctx.res.setHeader).toHaveBeenCalledWith("Pragma", "no-cache");
  expect(ctx.res.setHeader).toHaveBeenCalledWith(
    "X-Robots-Tag",
    "noindex, nofollow, noarchive"
  );
  expect(ctx.res.setHeader).toHaveBeenCalledWith(
    "Referrer-Policy",
    "no-referrer"
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", io.forbidden);
});
afterEach(() => {
  expect(io.forbidden).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("private Click centralization route boundaries", () => {
  it("rejects anonymous callers on all four new routes before any DB/provider access", async () => {
    const ctx = context(null);
    const caller = personalMatchmakingRouter.createCaller(ctx);
    for (const request of [
      () => caller.serviceFrames({ singleId: 11 }),
      () => caller.goldResponses(),
      () => caller.markGoldResponsesRead({ responses: [read] }),
      () => caller.tagSentProposal(tag),
    ])
      await expect(request()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    privacyHeaders(ctx);
  });

  it("rejects ordinary authenticated users on all four routes rather than treating login as staff", async () => {
    const ctx = context("user");
    const caller = personalMatchmakingRouter.createCaller(ctx);
    for (const request of [
      () => caller.serviceFrames({ singleId: 11 }),
      () => caller.goldResponses(),
      () => caller.markGoldResponsesRead({ responses: [read] }),
      () => caller.tagSentProposal(tag),
    ])
      await expect(request()).rejects.toMatchObject({ code: "FORBIDDEN" });
    privacyHeaders(ctx);
  });

  it("strictly rejects malformed or extra owner/tag identities for staff before helpers run", async () => {
    const ctx = context("admin");
    const caller = personalMatchmakingRouter.createCaller(ctx);
    for (const input of [
      { singleId: 0 },
      { singleId: -1 },
      { singleId: 1.5 },
      { singleId: "11" },
      { singleId: 11, purchaseId: 51 },
      { singleId: 11, includePrivateMaps: true },
    ])
      await expect(caller.serviceFrames(input as any)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    for (const input of [
      { ...tag, candidateSingleId: 0 },
      { ...tag, singleId: 1.5 },
      { ...tag, purchaseId: "51" },
      { ...tag, matchId: -1 },
      { ...tag, proposalSource: "boost" },
      { ...tag, sendWhatsApp: true },
      { singleId: 11, purchaseId: 51, matchId: 71 },
    ])
      await expect(caller.tagSentProposal(input as any)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    privacyHeaders(ctx);
  });

  it("requires a bounded strict batch of exact stored yes/no read evidence, with no tokens or invented defaults", async () => {
    const ctx = context("admin");
    const caller = personalMatchmakingRouter.createCaller(ctx);
    for (const input of [
      { responses: [] },
      { responses: Array(101).fill(read) },
      { responses: [read], notifyOwner: true },
      { responses: [{ ...read, readAt: 1_800_000_000_001 }] },
      { responses: [{ ...read, approvalToken: "never-accepted" }] },
      { responses: [{ ...read, response: false }] },
      { responses: [{ ...read, response: "pending" }] },
      { responses: [{ ...read, singleId: 0 }] },
      { responses: [{ ...read, respondedAt: 0 }] },
      { responses: [{ ...read, respondedAt: "1800000000000" }] },
      { responses: [{ matchId: 71, singleId: 11, response: "no" }] },
    ])
      await expect(
        caller.markGoldResponsesRead(input as any)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    privacyHeaders(ctx);
  });
});
