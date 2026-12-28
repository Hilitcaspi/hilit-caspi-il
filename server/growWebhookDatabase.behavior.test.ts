import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
  notifyOwner: vi.fn().mockResolvedValue(true),
}));

vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./brevo", () => ({ sendEmail: mocks.sendEmail }));
vi.mock("./_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
vi.mock("./feedbackAutomation", () => ({ queueProductFeedbackAfterPurchase: vi.fn() }));
vi.mock("./automation", () => ({ startJourney: vi.fn() }));
vi.mock("./_core/ga4", () => ({ ga4Purchase: vi.fn(), clientIdFromEmail: vi.fn() }));
vi.mock("./_core/metaCapi", () => ({ capiPurchase: vi.fn() }));
vi.mock("./plusFulfillment", () => ({ activatePendingPlusAfterRegistration: vi.fn(), activatePlusForSingle: vi.fn() }));

import { crmLeads, leads, singles } from "../drizzle/schema";
import { createGrowTestDb } from "./growFulfillmentTestDb";
import { GrowReconciliationError } from "./growFulfillment";
import { completedPaymentDedupeKey, handleDatabase, shouldApplyTemporalWebhookDedupe } from "./growWebhook";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External providers forbidden"); }));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Grow database payment activation", () => {
  it("activates an existing full draft without overwriting its profile fields", async () => {
    const harness = createGrowTestDb();
    harness.seed(crmLeads, [{ id: 91, email: "draft.user@example.test", gender: "female", quizSessionId: "synthetic-session" }]);
    harness.seed(singles, [{ id: 42, email: "draft.user@example.test", questionnaireToken: "questionnaire-token", questionnaireCompletedAt: null,
      gender: "female", city: "Synthetic City", age: 37, isPaid: false, isActive: false }]);
    mocks.getDb.mockResolvedValue(harness.db);

    await handleDatabase("Draft.User@Example.test", "בדיקה סינתטית", "050-123 4567", "tx-synthetic-1");

    const profileUpdates = harness.operations.filter(entry => entry.kind === "update" && entry.table === "singles");
    expect(profileUpdates).toHaveLength(1);
    expect(profileUpdates[0]?.values).toMatchObject({
      isPaid: true,
      isActive: true,
      paymentRef: "tx-synthetic-1",
    });
    expect(profileUpdates[0]?.values).not.toHaveProperty("gender");
    expect(profileUpdates[0]?.values).not.toHaveProperty("city");
    expect(profileUpdates[0]?.values).not.toHaveProperty("age");
    expect(harness.operations.some(entry => entry.kind === "insert" && entry.table === "singles")).toBe(false);
    expect(harness.rows(singles)[0]).toMatchObject({
      id: 42, email: "draft.user@example.test", questionnaireToken: "questionnaire-token",
      gender: "female", city: "Synthetic City", age: 37, isPaid: true, isActive: true,
    });
    expect(harness.rows(crmLeads)[0]).toMatchObject({ status: "client_database", singleId: 42 });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({ to: { email: "draft.user@example.test" } });
    expect(mocks.sendEmail.mock.calls[0][0].htmlContent).toContain("token=questionnaire-token");
  });

  it("uses verified CRM gender when a rare paid fallback profile is unavoidable", async () => {
    const harness = createGrowTestDb();
    harness.seed(crmLeads, [{ id: 91, email: "fallback@example.test", gender: "female", quizSessionId: null }]);
    mocks.getDb.mockResolvedValue(harness.db);

    await handleDatabase("fallback@example.test", "בדיקה סינתטית", "0501234567", "tx-synthetic-2");

    const profiles = harness.rows(singles);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({
      gender: "female",
      seekingGender: null,
      isPaid: true,
      isActive: true,
      email: "fallback@example.test",
      paymentRef: "tx-synthetic-2",
    });
    expect(profiles[0].questionnaireToken).toMatch(/^[a-f0-9]{64}$/);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail.mock.calls[0][0]).toMatchObject({ to: { email: "fallback@example.test" } });
    expect(mocks.sendEmail.mock.calls[0][0].htmlContent).toContain(`token=${profiles[0].questionnaireToken}`);
  });

  it("refuses an unknown owner with a propagated reconciliation error, without inventing gender or emailing a join link", async () => {
    const harness = createGrowTestDb();
    // A different-email CRM profile is not authority for this paid owner.
    harness.seed(crmLeads, [{ id: 91, email: "different-owner@example.test", gender: "female", quizSessionId: null }]);
    mocks.getDb.mockResolvedValue(harness.db);

    const activation = handleDatabase("unknown@example.test", "בדיקה סינתטית", "0501234567", "tx-synthetic-3");
    await expect(activation).rejects.toBeInstanceOf(GrowReconciliationError);
    await expect(activation).rejects.toThrow("grow_database_verified_profile_missing");

    expect(harness.rows(singles)).toHaveLength(0);
    expect(harness.rows(leads)).toHaveLength(0);
    expect(harness.operations.some(entry => entry.kind !== "select")).toBe(false);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.notifyOwner).toHaveBeenCalledOnce();
    expect(mocks.notifyOwner).toHaveBeenCalledWith(expect.objectContaining({
      title: "נדרש שחזור פרופיל לאחר תשלום",
      content: expect.stringContaining("unknown@example.test"),
    }));
  });
});

describe("Grow Boost payment idempotency", () => {
  it("does not collapse separate Boost checkouts that happen within ten minutes", () => {
    expect(shouldApplyTemporalWebhookDedupe("match_boost", true)).toBe(false);
    expect(shouldApplyTemporalWebhookDedupe("match_boost", false)).toBe(true);
    expect(shouldApplyTemporalWebhookDedupe("database", true)).toBe(true);
  });

  it("deduplicates Grow's two callbacks by the signed Boost checkout reference", () => {
    const firstCallback = completedPaymentDedupeKey({
      email: "boost@example.test",
      product: "match_boost",
      transactionId: "numeric-callback-id",
      verifiedBoostReference: "123.456.signed-reference",
    });
    const secondCallback = completedPaymentDedupeKey({
      email: "boost@example.test",
      product: "match_boost",
      transactionId: "base64-callback-id",
      verifiedBoostReference: "123.456.signed-reference",
    });
    const nextPurchase = completedPaymentDedupeKey({
      email: "boost@example.test",
      product: "match_boost",
      transactionId: "next-callback-id",
      verifiedBoostReference: "124.456.other-signed-reference",
    });

    expect(firstCallback).toBe(secondCallback);
    expect(nextPurchase).not.toBe(firstCallback);
  });
});
