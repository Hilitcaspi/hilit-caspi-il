import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), link: vi.fn(), watch: vi.fn(), nowTask: vi.fn(), feedback: vi.fn(), background: vi.fn(),
  forbidden: vi.fn(() => { throw new Error("Live side effects forbidden"); }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb, resetDb: vi.fn() }));
vi.mock("./brevo", () => ({ sendEmail: mocks.forbidden, sendEmailBatch: mocks.forbidden, addContactToList: mocks.forbidden }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.forbidden }));
vi.mock("./personalMatchmakingService", () => ({
  linkPersonalMatchmakingAfterQuestionnaire: mocks.link,
  activatePersonalMatchmakingProfile: mocks.forbidden,
  listPersonalMatchmakingPurchases: mocks.forbidden,
  personalMatchmakingReceiptStatus: mocks.forbidden,
  setPersonalMatchmakingMeeting: mocks.forbidden,
}));
vi.mock("./registrationCompletionReminder", () => ({ notifyRegistrationCompletionIfWatched: mocks.watch }));
vi.mock("./databaseNowFulfillment", () => ({ ensureDatabaseNowMatchTask: mocks.nowTask }));
vi.mock("./feedbackAutomation", () => ({ buildFeedbackRequestKey: () => "synthetic-feedback-key", ensurePositiveFeedbackRequest: mocks.feedback }));
import { singles } from "../drizzle/schema";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
const token = "a".repeat(64);
const email = "synthetic@example.test";
function harness(overrides: Record<string, unknown> = {}) {
  const profile = { id: 7, email, firstName: "Synthetic", lastName: "Buyer", phone: "0500000000", questionnaireToken: token,
    isPaid: true, isActive: false, isSeed: false, market: "il", questionnaireCompletedAt: null, age: 30, gender: "female", city: "Synthetic", dnaType: "anchor", photoUrl: "photo", ...overrides };
  const writes: any[] = [];
  const db = {
    select: vi.fn(() => ({ from: () => ({ where: () => ({ limit: () => Object.assign(Promise.resolve([profile]), { for: async () => [profile] }) }) }) })),
    update: vi.fn((table: unknown) => ({ set: (values: any) => ({ where: async () => { writes.push({ table, values }); if (table === singles) Object.assign(profile, values); return [{ affectedRows: 1 }]; } }) })),
    delete: vi.fn(() => ({ where: async () => [{ affectedRows: 1 }] })),
    insert: vi.fn(() => ({ values: async () => [{ insertId: 1 }] })),
    transaction: async (work: (tx: any) => Promise<any>) => work(db),
  };
  mocks.getDb.mockResolvedValue(db);
  const ctx = { user: null, req: { protocol: "https", headers: {} }, res: {} } as TrpcContext;
  return { db, profile, writes, caller: appRouter.createCaller(ctx) };
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("fetch", mocks.forbidden);
  // Keep the application's pre-existing background match-generation callback
  // unexecuted. These tests neither create nor send any match.
  vi.stubGlobal("setImmediate", mocks.background);
  mocks.link.mockResolvedValue({ success: true, profileCompleted: true }); mocks.watch.mockResolvedValue({ notified: false });
  mocks.nowTask.mockResolvedValue(null); mocks.feedback.mockResolvedValue(null);
  vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { expect(mocks.forbidden).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("native questionnaire completion personal purchase hook", () => {
  it("invokes verified linkage after legitimate persisted completion, using stored purchase email and owned token", async () => {
    const h = harness();
    mocks.link.mockImplementationOnce(async (input: unknown) => {
      expect(h.profile.questionnaireCompletedAt).toEqual(expect.any(Number)); expect(h.profile.isActive).toBe(true);
      expect(input).toEqual({ email, personalToken: token }); return { success: true };
    });
    expect(await h.caller.singles.completeQuestionnaire({ token, answers: [] })).toMatchObject({ success: true, alreadyCompleted: false });
    expect(mocks.link).toHaveBeenCalledOnce(); expect(mocks.background).toHaveBeenCalledOnce();
    expect(h.writes.some(w => w.values.questionnaireCompletedAt)).toBe(true);
  });
  it("owned completion retries repair linkage without another background match callback", async () => {
    const h = harness({ questionnaireCompletedAt: 1700000000000, isActive: true });
    expect(await h.caller.singles.completeQuestionnaire({ token, answers: [] })).toMatchObject({ success: true, alreadyCompleted: true });
    expect(mocks.link).toHaveBeenCalledWith({ email, personalToken: token });
    expect(h.db.update).not.toHaveBeenCalled(); expect(mocks.background).not.toHaveBeenCalled();
  });
  it("linkage outage cannot turn successful questionnaire completion into failure", async () => {
    const h = harness(); mocks.link.mockRejectedValueOnce(new Error("private failure"));
    expect(await h.caller.singles.completeQuestionnaire({ token, answers: [] })).toMatchObject({ success: true });
    expect(h.profile.questionnaireCompletedAt).toEqual(expect.any(Number));
    expect(vi.mocked(console.error)).toHaveBeenCalledWith("[completeQuestionnaire] Personal purchase linkage deferred to CRM reconciliation");
  });
  it("does not call the hook before confirmed payment", async () => {
    const h = harness({ isPaid: false });
    await expect(h.caller.singles.completeQuestionnaire({ token, answers: [] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.link).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled(); expect(mocks.background).not.toHaveBeenCalled();
  });
  it("does not call the hook if the questionnaire bearer finds no profile", async () => {
    const h = harness(); h.db.select.mockImplementationOnce(() => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) as any);
    await expect(h.caller.singles.completeQuestionnaire({ token, answers: [] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.link).not.toHaveBeenCalled(); expect(h.db.update).not.toHaveBeenCalled();
  });
});
