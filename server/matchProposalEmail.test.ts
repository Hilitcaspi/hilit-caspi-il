import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getMatchSmsOnlyPreference, isSmsOnlyForProposal, matchSmsOnlyPreferenceKey, MATCH_SMS_ONLY, sendMatchProposalEmail } from "./matchProposalEmail";
import { recordProposalEmailResults } from "./matchDeliveryLog";
import { sendInitialMatchSmsOnce } from "./matchSms";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
vi.mock("./vibrate", () => ({ sendSMS: vi.fn() }));
vi.mock("./brevo", () => ({ sendEmail: vi.fn() }));
const NOW = 2_000_000_000_000;
const email = { to: { email: "synthetic@example.invalid", name: "Synthetic" }, subject: "Proposal", htmlContent: "<p>Synthetic</p>" };
function fakeDb(row: unknown[] = []) {
  const where = vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue(row) });
  const select = vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where }) });
  const values = vi.fn().mockReturnValue({ onDuplicateKeyUpdate: vi.fn().mockResolvedValue(undefined) });
  const db = { select, insert: vi.fn().mockReturnValue({ values }) } as any;
  return { db, where, select, values };
}
beforeEach(() => vi.clearAllMocks());
describe("future per-profile SMS-only proposals", () => {
  it("uses a separate positive-profile key", () => {
    expect(matchSmsOnlyPreferenceKey(101)).toBe("match-sms-only:single:101");
    for (const id of [0, -1, 1.5, NaN]) expect(() => matchSmsOnlyPreferenceKey(id)).toThrow();
  });
  it.each([undefined, {}, { isEnabled: false, launchedAt: NOW }, { isEnabled: "true", launchedAt: NOW }, { isEnabled: true, launchedAt: "2000000000000" }, { isEnabled: true, launchedAt: 0 }])("preserves email for an absent/malformed preference %j", async row => {
    const { db } = fakeDb(row ? [row] : []);
    const sender = vi.fn().mockResolvedValue({ success: true, messageId: "synthetic" });
    expect((await sendMatchProposalEmail(db, 101, NOW, email, sender)).success).toBe(true);
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender).toHaveBeenCalledWith(email);
  });
  it("binds SELECT to the requested ID and keeps the recipient provider payload unchanged", async () => {
    const { db, where } = fakeDb([{ isEnabled: true, launchedAt: NOW }]);
    expect(await getMatchSmsOnlyPreference(db, 101)).toEqual({ enabled: true, effectiveFrom: NOW });
    expect(new MySqlDialect().sqlToQuery(where.mock.calls[0][0]).params).toEqual([matchSmsOnlyPreferenceKey(101)]);
  });
  it.each([NOW, NOW + 1])("skips the provider inclusively for a future proposal %s", async proposedAt => {
    const { db } = fakeDb([{ isEnabled: true, launchedAt: NOW }]); const sender = vi.fn();
    expect(await sendMatchProposalEmail(db, 101, proposedAt, email, sender)).toEqual({ success: false, skipped: true, error: MATCH_SMS_ONLY });
    expect(sender).not.toHaveBeenCalled();
  });
  it.each([NOW - 1, null, undefined, NaN, 1.5])("does not reclassify a pre-cutoff/invalid proposal %s", async proposedAt => {
    const { db } = fakeDb([{ isEnabled: true, launchedAt: NOW }]); const sender = vi.fn().mockResolvedValue({ success: true });
    await sendMatchProposalEmail(db, 101, proposedAt, email, sender); expect(sender).toHaveBeenCalledOnce();
  });
  it("does not query invalid profile IDs", async () => {
    const { db, select } = fakeDb(); expect((await getMatchSmsOnlyPreference(db, 0)).enabled).toBe(false); expect(select).not.toHaveBeenCalled();
  });
  it("preserves default email if lookup fails", async () => {
    const sender = vi.fn().mockResolvedValue({ success: true });
    await sendMatchProposalEmail({ select: () => { throw new Error("synthetic offline"); } } as any, 101, NOW, email, sender);
    expect(sender).toHaveBeenCalledOnce();
  });
  it("suppresses only one side while the other still reaches the sender", async () => {
    const sender = vi.fn().mockResolvedValue({ success: true, messageId: "synthetic" });
    const a = await sendMatchProposalEmail(fakeDb([{ isEnabled: true, launchedAt: NOW }]).db, 101, NOW, email, sender);
    const b = await sendMatchProposalEmail(fakeDb().db, 202, NOW, email, sender);
    expect(a.skipped).toBe(true); expect(b.success).toBe(true); expect(sender).toHaveBeenCalledOnce();
  });
  it("never treats disabled or invalid cutoffs as SMS-only", () => {
    expect(isSmsOnlyForProposal({ enabled: false, effectiveFrom: NOW }, NOW)).toBe(false);
    expect(isSmsOnlyForProposal({ enabled: true, effectiveFrom: null }, NOW)).toBe(false);
  });
  it("records intentional suppression as skipped, never accepted", async () => {
    const { db, values } = fakeDb();
    await recordProposalEmailResults(db, { matchId: 303, recipientA: { singleId: 101, result: { success: false, skipped: true, error: MATCH_SMS_ONLY } }, recipientB: { singleId: 202, result: { success: true, messageId: "synthetic" } } });
    expect(values.mock.calls[0][0]).toMatchObject({ singleId: 101, channel: "email", status: "skipped", acceptedAt: null, providerMessageId: null, failureReason: MATCH_SMS_ONLY });
    expect(values.mock.calls[1][0]).toMatchObject({ singleId: 202, channel: "email", status: "accepted" });
  });
});


describe("production proposal integrations", () => {
  it("connects all three regular dispatch routes to per-side suppression and shared SMS", () => {
    const source = readFileSync(resolve(process.cwd(), "server/routers.ts"), "utf8");
    for (const side of ["A", "B"]) {
      expect(source.split(`sendMatchProposalEmail(db, single${side}.id, now,`).length - 1).toBe(3);
      expect(source).not.toContain(`sendEmail({ to: { email: single${side}.email!, name: single${side}.firstName }, subject: email${side}.subject`);
    }
    expect(source.split("proposalEmailResults: { A: emailResultA, B: emailResultB }").length - 1).toBe(3);
    expect(source).toContain("sendMatchProposalEmail(db, single.id, match.proposedAt,");
    expect(source).toContain('if (result.skipped) return { success: true, skipped: true as const, channel: "sms" as const }');
  });
  it("connects Boost to its actual SMS acceptance, never fabricated email success", () => {
    const source = readFileSync(resolve(process.cwd(), "server/matchBoostRouter.ts"), "utf8");
    expect(source).toContain("sendMatchProposalEmail(db, partyA.id, now,");
    expect(source).toContain("sendMatchProposalEmail(db, partyB.id, now,");
    expect(source).toContain("boostEmailResults: { A: emailAResult, B: emailBResult }");
    expect(source).toContain("Boolean(emailAResult.success || smsResult.sentA)");
    expect(source).toContain("Boolean(emailBResult.success || smsResult.sentB)");
  });
  it("runs the email/SMS/audit chain for an opted-in future side without a live provider", async () => {
    const tokenA = "a".repeat(48); const tokenB = "b".repeat(48);
    const persisted = { id: 303, singleAId: 101, singleBId: 202, proposedAt: NOW, ownerApprovedAt: NOW, status: "proposed", approvalTokenA: tokenA, approvalTokenB: tokenB, approvalExpiresAt: NOW + 1000, tokenAUsedAt: null, tokenBUsedAt: null, approvedByA: false, approvedByB: false, returnedToPoolAt: null };
    const values = vi.fn().mockReturnValue({ onDuplicateKeyUpdate: vi.fn().mockResolvedValue(undefined) });
    const db = { select: () => ({ from: () => ({ where: (condition: any) => ({ limit: async () => {
      const params = new MySqlDialect().sqlToQuery(condition).params;
      if (params[0] === 303) return [persisted];
      if (String(params[0]).endsWith(":101")) return [{ isEnabled: true, launchedAt: NOW }];
      return [];
    } }) }) }), update: () => ({ set: () => ({ where: async () => [{ affectedRows: 1 }] }) }), insert: () => ({ values }) } as any;
    const emailSender = vi.fn().mockResolvedValue({ success: true, messageId: "synthetic-provider" });
    const resultA = await sendMatchProposalEmail(db, 101, NOW, email, emailSender);
    const resultB = await sendMatchProposalEmail(db, 202, NOW, email, emailSender);
    await recordProposalEmailResults(db, { matchId: 303, recipientA: { singleId: 101, result: resultA }, recipientB: { singleId: 202, result: resultB } });
    const smsSender = vi.fn().mockResolvedValue(true); vi.spyOn(Date, "now").mockReturnValue(NOW);
    const sms = await sendInitialMatchSmsOnce(db, { matchId: 303, score: 80, recipientA: { singleId: 101, phone: "synthetic-a", firstName: "A", matchFirstName: "B" }, recipientB: { singleId: 202, phone: "synthetic-b", firstName: "B", matchFirstName: "A" }, proposalEmailResults: { A: resultA, B: resultB } }, smsSender);
    expect(emailSender).toHaveBeenCalledTimes(1); expect(sms.sentA).toBe(true);
    expect(smsSender.mock.calls[0][1]).toContain(`?token=${tokenA}`); expect(smsSender.mock.calls[0][1]).not.toContain(tokenB); expect(smsSender.mock.calls[0][1]).not.toContain("במייל");
    expect(values.mock.calls[0][0]).toMatchObject({ status: "skipped", acceptedAt: null });
    expect(values.mock.calls[2][0]).toMatchObject({ singleId: 101, channel: "sms", status: "accepted" });
    vi.restoreAllMocks();
  });
});
