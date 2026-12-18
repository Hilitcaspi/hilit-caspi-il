import { readFileSync } from "node:fs";
import ts from "typescript";
import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { and, eq, or } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { singles, matches, matchmakingAnswers } from "../drizzle/schema";
import { router, teamProcedure } from "./_core/trpc";
import { computeFullScoreForAdminSend } from "./compatibility";
import { wasMatchProposalSent } from "../shared/matchDelivery";
import { clickRecommendationSendInputSchema } from "../shared/personalMatchmakingRecommendations";
import { clickRecommendationNarrativeForRecipient } from "./personalMatchmakingRecommendations";
import { orientParticipantsToStoredMatch } from "./matchParticipantOrientation";
import { matchEmailProfile, matchEmailReason } from "./matchEmailProfile";
import { classifyMatchDecision } from "./matchDecision";

const source = ts.createSourceFile("routers.ts", readFileSync(new URL("./routers.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const procedures = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && ["createAndSendMatch", "sendMatchReminder"].includes(node.name.getText(source))) procedures.set(node.name.getText(source), node.initializer.getText(source));
  ts.forEachChild(node, visit);
}
visit(source);
if (procedures.size !== 2) throw new Error("Actual send/reminder routes missing");
const id = "12345678-1234-4234-8234-123456789001";
const now = Date.parse("2026-12-18T10:00:00Z");
const owner = { id: 7, firstName: "Owner", gender: "female", seekingGender: "male", age: 30, city: "Synthetic", isActive: true, isSeed: false, email: "owner@example.invalid", phone: null };
const other = { ...owner, id: 8, firstName: "Other", gender: "male", seekingGender: "female", email: "other@example.invalid" };
const recommendation = { id, ownerSingleId: 7, candidateSingleId: 8, clickNarrative: "OWNER-ONLY-MEETING", otherNarrative: "OTHER-REGULAR", staffRationale: "STAFF-SECRET", revision: 1 };
const effects = {
  send: vi.fn(async () => ({ success: true, messageId: "synthetic" })), sms: vi.fn(async () => ({ sentA: false, sentB: false })),
  record: vi.fn(async () => undefined), event: vi.fn(async () => undefined), blocking: vi.fn(async () => null),
  prepare: vi.fn(async () => ({ matchId: 44, recommendation })), resolver: vi.fn(async (_db: unknown, _match: unknown, recipient: number) => recipient === 7 ? recommendation.clickNarrative : recommendation.otherNarrative),
};
let db: any;
const dependencies = {
  router, teamProcedure, z, TRPCError, eq, and, or, singles, matches, matchmakingAnswers, crypto,
  getDb: async () => db, computeFullScoreForAdminSend, wasMatchProposalSent, orientParticipantsToStoredMatch,
  clickRecommendationSendInputSchema, clickRecommendationNarrativeForRecipient,
  prepareClickRecommendationMatch: effects.prepare, getClickRecommendationRecipientNarrative: effects.resolver,
  findBlockingMatchForSingle: effects.blocking, matchEmailProfile, matchEmailReason, classifyMatchDecision,
  DNA_HEBREW_LABELS: {}, DNA_PROFILES: {},
  buildMatchProposalEmailTemplate: (input: any) => ({ subject: "Synthetic proposal", htmlBody: input.hilitsNote, textBody: input.hilitsNote }),
  sendMatchProposalEmail: effects.send, sendInitialMatchSmsOnce: effects.sms,
  recordProposalEmailResults: effects.record, recordMatchDelivery: effects.record, recordSelfServiceEventSafely: effects.event,
  hashActor: () => "synthetic", matchDeliveryEventKey: () => "synthetic-event",
};
const compiled = ts.transpileModule(`const testRouter = router({${[...procedures].map(([name, body]) => `${name}:${body}`).join(",")}});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const testRouter = new Function(...Object.keys(dependencies), `${compiled}\nreturn testRouter;`)(...Object.values(dependencies));
const context = () => ({ user: null, teamMember: { id: 9, role: "team" }, res: { setHeader: vi.fn() } });
function harness(a = owner, b = other, existing?: any) {
  const row = existing || { id: 44, singleAId: a.id, singleBId: b.id, status: "pending", notes: null };
  const queue: any[][] = [[a], [b], [row], [], []];
  const writes: any[] = [];
  db = {
    select: vi.fn(() => { const data = queue.shift() || []; const q: any = { from: () => q, where: () => q, limit: async () => data, then: (resolve: any, reject: any) => Promise.resolve(data).then(resolve, reject) }; return q; }),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); return [{ affectedRows: 1 }]; } }) })),
    insert: vi.fn(() => { throw new Error("Unexpected new row outside preparation"); }),
  };
  return { writes, queue, row };
}
beforeEach(() => {
  vi.clearAllMocks(); vi.spyOn(Date, "now").mockReturnValue(now);
  effects.prepare.mockResolvedValue({ matchId: 44, recommendation }); effects.resolver.mockImplementation(async (_db, _match, recipient) => recipient === 7 ? recommendation.clickNarrative : recommendation.otherNarrative);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NETWORK_FORBIDDEN"); }));
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("actual manual proposal route with isolated providers", () => {
  it.each([false, true])("sends only the recipient's authoritative saved narrative, reversed=%s", async reversed => {
    const a = reversed ? other : owner, b = reversed ? owner : other;
    const h = harness(a, b); const result = await testRouter.createCaller(context()).createAndSendMatch({ idA: a.id, idB: b.id, hilitsNote: "CLIENT-IGNORED", clickRecommendation: { id, expectedRevision: 1 } });
    expect(result.success).toBe(true); expect(effects.prepare).toHaveBeenCalledWith(db, { id, expectedRevision: 1 }, a.id, b.id);
    for (const [, recipient, , input] of effects.send.mock.calls as any[]) {
      expect(input.textContent).toBe(recipient === 7 ? recommendation.clickNarrative : recommendation.otherNarrative);
      expect(input.htmlContent).not.toContain("STAFF-SECRET");
      expect(input.htmlContent).not.toContain("CLIENT-IGNORED");
    }
    expect(effects.send).toHaveBeenCalledTimes(2); expect(JSON.stringify(h.writes.map(write => write.values))).not.toMatch(/OWNER-ONLY|OTHER-REGULAR|STAFF-SECRET/);
  });
  it("existing reversed stored A/B order is preserved without wrong-side narrative", async () => {
    harness(owner, other, { id: 44, singleAId: 8, singleBId: 7, status: "pending", notes: null });
    await testRouter.createCaller(context()).createAndSendMatch({ idA: 7, idB: 8, clickRecommendation: { id, expectedRevision: 1 } });
    expect((effects.send.mock.calls as any)[0][1]).toBe(8); expect((effects.send.mock.calls as any)[0][3].textContent).toBe(recommendation.otherNarrative);
    expect((effects.send.mock.calls as any)[1][1]).toBe(7); expect((effects.send.mock.calls as any)[1][3].textContent).toBe(recommendation.clickNarrative);
  });
  it("normal manual flow retains shared note and does not access preparation", async () => {
    harness(); await testRouter.createCaller(context()).createAndSendMatch({ idA: 7, idB: 8, hilitsNote: "ordinary shared note" });
    expect(effects.prepare).not.toHaveBeenCalled(); expect((effects.send.mock.calls as any)[0][3].textContent).toBe("ordinary shared note"); expect((effects.send.mock.calls as any)[1][3].textContent).toBe("ordinary shared note");
  });
  it("invalid/stale recommendation fails before ANY writes or provider", async () => {
    const h = harness(); effects.prepare.mockRejectedValueOnce(new TRPCError({ code: "CONFLICT" }));
    await expect(testRouter.createCaller(context()).createAndSendMatch({ idA: 7, idB: 8, clickRecommendation: { id, expectedRevision: 1 } })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(h.writes).toHaveLength(0); expect(db.select).not.toHaveBeenCalled(); expect(effects.send).not.toHaveBeenCalled(); expect(effects.sms).not.toHaveBeenCalled();
  });
  it("nonstaff fails before reads and providers", async () => {
    harness(); await expect(testRouter.createCaller({ ...context(), teamMember: null }).createAndSendMatch({ idA: 7, idB: 8, clickRecommendation: { id, expectedRevision: 1 } })).rejects.toMatchObject({ code: "UNAUTHORIZED" }); expect(db.select).not.toHaveBeenCalled(); expect(effects.prepare).not.toHaveBeenCalled();
  });
  it.each([7, 8])("actual manual reminder resolves recipient %s", async recipient => {
    const match = { id: 44, singleAId: 8, singleBId: 7, status: "proposed", proposedAt: now - 1000, ownerApprovedAt: now - 1000, approvalTokenA: "a".repeat(48), approvalTokenB: "b".repeat(48), approvalExpiresAt: now + 100000 };
    const h = harness(); h.queue.splice(0, h.queue.length, [match], [recipient === 7 ? owner : other], [recipient === 7 ? other : owner]);
    await testRouter.createCaller(context()).sendMatchReminder({ matchId: 44, singleId: recipient }); expect(effects.resolver).toHaveBeenCalledWith(db, match, recipient); expect((effects.send.mock.calls as any)[0][3].textContent).toBe(recipient === 7 ? recommendation.clickNarrative : recommendation.otherNarrative);
  });
  it("reminder resolver error fails closed before provider", async () => {
    const match = { id: 44, singleAId: 7, singleBId: 8, status: "proposed", proposedAt: now - 1000, ownerApprovedAt: now - 1000, approvalTokenA: "a".repeat(48), approvalExpiresAt: now + 100000 };
    const h = harness(); h.queue.splice(0, h.queue.length, [match], [owner], [other]); effects.resolver.mockRejectedValueOnce(new TRPCError({ code: "SERVICE_UNAVAILABLE" }));
    await expect(testRouter.createCaller(context()).sendMatchReminder({ matchId: 44, singleId: 7 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" }); expect(effects.send).not.toHaveBeenCalled(); expect(h.writes).toHaveLength(0);
  });
});
