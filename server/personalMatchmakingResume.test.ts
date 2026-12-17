import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(() => { throw new Error("Real database access forbidden in resume tests"); }),
  provider: vi.fn(() => { throw new Error("Provider access forbidden in resume tests"); }),
  inquiry: vi.fn(() => { throw new Error("Provider inquiry forbidden in resume tests"); }),
  write: vi.fn(() => { throw new Error("Database write forbidden in resume tests"); }),
  service: vi.fn(() => { throw new Error("Unrelated service forbidden in resume tests"); }),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./growPayment", () => ({ createPaymentProcess: mocks.provider }));
vi.mock("./growInquiry", () => ({ verifyGrowTransaction: mocks.inquiry }));
vi.mock("./personalMatchmakingQuote", () => ({ quotePersonalMatchmaking: mocks.service }));
vi.mock("./personalMatchmakingService", () => ({
  activatePersonalMatchmakingProfile: mocks.service, listPersonalMatchmakingPurchases: mocks.service,
  personalMatchmakingReceiptStatus: mocks.service, setPersonalMatchmakingMeeting: mocks.service,
}));
vi.mock("./personalMatchmakingProposals", () => ({ assignPersonalProposal: mocks.service }));

import { resumePersonalMatchmakingCheckout } from "./personalMatchmakingResume";
import { personalMatchmakingRouter } from "./personalMatchmakingRouter";
import { encryptGrowReferences } from "./growPaymentAccounting";
import type { CheckoutStatusInput } from "./checkoutPaymentStatus";
import { PERSONAL_MATCHMAKING_LAUNCH } from "../shared/personalMatchmakingLaunch";

const now = Date.parse("2026-12-10T20:00:00Z");
const day = 24 * 60 * 60 * 1000;
const proof: CheckoutStatusInput = {
  expectedProduct: "personal_matchmaking", processToken: "Synthetic-Personal-Process", trackingToken: "a".repeat(64),
};
const attemptId = "11111111-1111-4111-8111-111111111111";
const orderId = "22222222-2222-4222-8222-222222222222";
const authCode = "synthetic-original-wallet-auth";
type Row = Record<string, any>;
const normalized = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
const confirmed = (lead: Row) => lead.confirmed_at != null || lead.confirmed_transaction_id != null || lead.confirmed_amount_agorot != null;

function harness() {
  const order: Row = {
    id: orderId, email: "synthetic@example.test", full_name: "Synthetic Buyer", phone: "0500000000",
    tracking_token_hash: createHash("sha256").update(proof.trackingToken).digest("hex"), process_token: proof.processToken,
    amount_agorot: 202590, base_agorot: 255000, database_credit_agorot: 29900, launch_discount_agorot: 22510,
    proposal_target: 6, priority_meeting: 1, launch_active: 1, created_at: now - 60_000,
  };
  const original: Row = { authCode, processToken: proof.processToken, purchaseTrackingToken: proof.trackingToken, testCheckout: false };
  const reservation: Row = {
    reservation_key: "b".repeat(64), scope_kind: "personal_matchmaking", attempt_id: attemptId,
    state: "open", result_json: JSON.stringify(original), diagnostic_test: 0, created_at: now - 61_000, updated_at: now - 59_000,
  };
  const data = {
    orders: [order], reservations: [reservation], leads: [] as Row[], receipts: [] as Row[], payments: [] as Row[], purchases: [] as Row[],
    forceOrderRows: false, forceReservationRows: false, reservationReads: 0,
    beforeFinalPaidRead: undefined as undefined | (() => void), beforeReservationRecheck: undefined as undefined | (() => void),
  };
  const execute = vi.fn(async (query: string, values: unknown[] = []) => {
    if (!/^\s*SELECT\b/.test(query) || /\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE|DROP|CALL|LOCK|FOR\s+UPDATE)\b/i.test(query)) {
      throw new Error("Only SELECT allowed");
    }
    if (/FROM personal_matchmaking_orders/.test(query)) return [data.forceOrderRows ? data.orders : data.orders.filter(row => row.process_token === values[0]), []];
    if (/FROM checkout_reservations/.test(query)) {
      data.reservationReads++;
      if (data.reservationReads > 1) data.beforeReservationRecheck?.();
      const rows = data.reservations.filter(row => {
        if (row.scope_kind !== "personal_matchmaking" || (row.diagnostic_test !== 0 && row.diagnostic_test !== false)) return false;
        try { return JSON.parse(row.result_json)?.processToken === values[0]; } catch { return false; }
      });
      return [(data.forceReservationRows ? data.reservations : rows).map(row => ({ ...row })), []];
    }
    if (/FROM completed_payments cp/.test(query)) {
      data.beforeFinalPaidRead?.();
      const paid = data.payments.some(row => row.product === "personal_matchmaking" &&
        (normalized(row.email) === values[0] || data.leads.some(lead => lead.product === "personal_matchmaking" &&
          lead.provider_process_token === values[1] && lead.confirmed_transaction_id === row.transaction_id))) ||
        data.purchases.some(row => normalized(row.email) === values[2] || row.order_id === values[3] || row.process_token === values[4]) ||
        data.leads.some(row => row.product === "personal_matchmaking" && row.provider_process_token === values[5] && confirmed(row));
      return [paid ? [{ paid: 1 }] : [], []];
    }
    if (/FROM payment_leads/.test(query)) return [data.leads.filter(row => row.product === "personal_matchmaking" && row.provider_process_token === values[0]), []];
    if (/FROM grow_payment_receipts/.test(query)) return [data.receipts.filter(row => row.product === "personal_matchmaking" && row.received_at >= Number(values[0])).slice(0, 501), []];
    throw new Error("Unexpected SQL");
  });
  mocks.getDb.mockResolvedValue({ $client: { execute }, insert: mocks.write, update: mocks.write, delete: mocks.write, transaction: mocks.write } as never);
  const saveOriginal = () => { reservation.result_json = JSON.stringify(original); };
  const addLead = (overrides: Row = {}) => {
    const lead = { product: "personal_matchmaking", email: order.email, provider_process_token: proof.processToken,
      tracking_token: proof.trackingToken, coupon_code: "DATABASE10", confirmed_at: null, confirmed_transaction_id: null, confirmed_amount_agorot: null, ...overrides };
    data.leads.push(lead);
    return lead;
  };
  const addReceipt = (state: string, processToken = proof.processToken, overrides: Row = {}) => {
    data.receipts.push({ state, product: "personal_matchmaking", received_at: now,
      references_encrypted: encryptGrowReferences({ transactionId: "123456789", transactionToken: "synthetic-transaction-proof", processToken }), ...overrides });
  };
  return { order, reservation, original, data, execute, saveOriginal, addLead, addReceipt };
}

async function reject(code: "FORBIDDEN" | "CONFLICT", input: CheckoutStatusInput = proof) {
  await expect(resumePersonalMatchmakingCheckout(input)).rejects.toMatchObject({ code });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("JWT_SECRET", "synthetic-resume-tests-only-secret");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden in resume tests"); }));
  mocks.getDb.mockReset().mockImplementation(() => { throw new Error("Real database access forbidden in resume tests"); });
});
afterEach(() => {
  expect(mocks.provider).not.toHaveBeenCalled();
  expect(mocks.inquiry).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.service).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("resumePersonalMatchmakingCheckout: original replay only", () => {
  it("returns the original attempt/auth/process and immutable identity/quote without requiring a client UUID", async () => {
    const h = harness(); h.addLead({ name: "Mutable Wrong Name", phone: "0999999999" });
    expect(await resumePersonalMatchmakingCheckout(proof)).toEqual({
      attemptId, fullName: h.order.full_name, email: h.order.email, phone: h.order.phone, couponCode: "DATABASE10",
      authCode, processToken: proof.processToken, purchaseTrackingToken: proof.trackingToken,
      quote: { amountAgorot: 202590, baseAgorot: 255000, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510,
        proposalTarget: 6, priorityMeeting: true, launchActive: true, quoteToken: "resume-only", expiresAt: now + 15 * 60_000 },
    });
    expect(h.execute.mock.calls.every(([query]) => /^\s*SELECT\b/.test(query))).toBe(true);
    expect(h.execute.mock.calls[0][0]).toContain("BINARY process_token = BINARY ?");
    expect(h.execute.mock.calls.find(([query]) => query.includes("FROM checkout_reservations"))?.[0]).toContain("BINARY (CASE WHEN JSON_VALID(result_json)");
    expect(h.data.reservationReads).toBe(2);
  });

  it("allows two concurrent resumes to replay exactly the same authorization and attempt without mutation", async () => {
    const h = harness(); const before = JSON.stringify(h.data);
    const [first, second] = await Promise.all([resumePersonalMatchmakingCheckout(proof), resumePersonalMatchmakingCheckout(proof)]);
    expect(first).toEqual(second); expect(first.processToken).toBe(proof.processToken); expect(first.attemptId).toBe(attemptId);
    expect(JSON.stringify({ ...h.data, reservationReads: 0 })).toBe(before);
  });

  it("does not depend on a mutable lead or recalculate eligibility, pricing or launch status", async () => {
    const h = harness(); h.order.priority_meeting = false; h.order.proposal_target = 5; h.order.launch_active = false;
    h.order.launch_discount_agorot = 0; h.order.amount_agorot = 225100;
    const result = await resumePersonalMatchmakingCheckout(proof);
    expect(result).not.toHaveProperty("couponCode");
    expect(result.quote).toMatchObject({ amountAgorot: 225100, proposalTarget: 5, priorityMeeting: false, launchActive: false });
  });

  it.each([
    { code: "new MATCH500", credit: 50000, discount: 20500, amount: 184500 },
    { code: "new MATCH800", credit: 80000, discount: 17500, amount: 157500 },
    { code: "legacy MATCH500", credit: 50000, discount: 0, amount: 205000 },
    { code: "legacy MATCH800", credit: 80000, discount: 0, amount: 175000 },
  ].flatMap(tuple => [false, true].map(priorityMeeting => ({ ...tuple, priorityMeeting }))))(
    "replays exact $code tuple after launch cutoff without repricing or changing priority=$priorityMeeting",
    async ({ credit, discount, amount, priorityMeeting }) => {
      const resumeNow = PERSONAL_MATCHMAKING_LAUNCH.endsAt + 60_000;
      vi.setSystemTime(resumeNow);
      const h = harness();
      Object.assign(h.order, { base_agorot: 255000, database_credit_agorot: credit, launch_discount_agorot: discount,
        amount_agorot: amount, launch_active: priorityMeeting ? 0 : false, priority_meeting: priorityMeeting,
        proposal_target: priorityMeeting ? 6 : 5, created_at: resumeNow - 60_000 });
      Object.assign(h.reservation, { created_at: resumeNow - 61_000, updated_at: resumeNow - 59_000 });
      const snapshot = JSON.stringify({ order: h.order, reservation: h.reservation });

      expect(await resumePersonalMatchmakingCheckout(proof)).toEqual({
        attemptId, fullName: h.order.full_name, email: h.order.email, phone: h.order.phone,
        authCode, processToken: proof.processToken, purchaseTrackingToken: proof.trackingToken,
        quote: { amountAgorot: amount, baseAgorot: 255000, databaseCreditAgorot: credit,
          launchDiscountAgorot: discount, proposalTarget: priorityMeeting ? 6 : 5, priorityMeeting,
          launchActive: false, quoteToken: "resume-only", expiresAt: resumeNow + 15 * 60_000 },
      });
      expect(JSON.stringify({ order: h.order, reservation: h.reservation })).toBe(snapshot);
      expect(h.execute).toHaveBeenCalledTimes(6);
      expect(h.execute.mock.calls.every(([query]) => /^\s*SELECT\b/.test(query))).toBe(true);
      expect(h.data.reservationReads).toBe(2);
    },
  );

  it("replays an existing launch tuple after the launch cutoff without changing its persisted discount or flag", async () => {
    const resumeNow = PERSONAL_MATCHMAKING_LAUNCH.endsAt + 60_000;
    vi.setSystemTime(resumeNow);
    const h = harness();
    h.order.created_at = PERSONAL_MATCHMAKING_LAUNCH.endsAt - 60_000;
    h.reservation.created_at = PERSONAL_MATCHMAKING_LAUNCH.endsAt - 61_000;
    h.reservation.updated_at = PERSONAL_MATCHMAKING_LAUNCH.endsAt - 59_000;
    const snapshot = JSON.stringify({ order: h.order, reservation: h.reservation });
    expect(await resumePersonalMatchmakingCheckout(proof)).toMatchObject({ attemptId, authCode,
      processToken: proof.processToken, purchaseTrackingToken: proof.trackingToken,
      quote: { amountAgorot: 202590, baseAgorot: 255000, databaseCreditAgorot: 29900,
        launchDiscountAgorot: 22510, launchActive: true, priorityMeeting: true, proposalTarget: 6 } });
    expect(JSON.stringify({ order: h.order, reservation: h.reservation })).toBe(snapshot);
    expect(h.execute).toHaveBeenCalledTimes(6);
  });

  it.each([
    { kind: "mixed MATCH500 credit / MATCH800 discount", credit: 50000, discount: 17500 },
    { kind: "mixed MATCH800 credit / MATCH500 discount", credit: 80000, discount: 20500 },
    { kind: "MATCH500 base one agora higher", base: 255001, credit: 50000, discount: 20500 },
    { kind: "MATCH500 base one agora lower", base: 254999, credit: 50000, discount: 20500 },
    { kind: "MATCH800 base one agora higher", base: 255001, credit: 80000, discount: 17500 },
    { kind: "MATCH800 base one agora lower", base: 254999, credit: 80000, discount: 17500 },
    { kind: "MATCH500 credit one agora higher", credit: 50001, discount: 20500 },
    { kind: "MATCH500 credit one agora lower", credit: 49999, discount: 20500 },
    { kind: "MATCH800 credit one agora higher", credit: 80001, discount: 17500 },
    { kind: "MATCH800 credit one agora lower", credit: 79999, discount: 17500 },
    { kind: "MATCH500 discount one agora higher", credit: 50000, discount: 20501 },
    { kind: "MATCH500 discount one agora lower", credit: 50000, discount: 20499 },
    { kind: "MATCH800 discount one agora higher", credit: 80000, discount: 17501 },
    { kind: "MATCH800 discount one agora lower", credit: 80000, discount: 17499 },
    { kind: "arbitrary positive discount with MATCH500 credit", credit: 50000, discount: 1 },
    { kind: "arbitrary positive discount with MATCH800 credit", credit: 80000, discount: 1 },
    { kind: "nonlaunch public CLICK discount", credit: 0, discount: 25500 },
    { kind: "nonlaunch public DATABASE10 discount", credit: 29900, discount: 22510 },
    { kind: "unrecognized credit with MATCH500 discount", credit: 29900, discount: 20500 },
    { kind: "unrecognized credit with MATCH800 discount", credit: 100000, discount: 17500 },
  ])("rejects arithmetic-balanced nonlaunch tuple: $kind", async ({ credit, discount, ...tuple }) => {
    const h = harness();
    const base = tuple.base ?? 255000;
    Object.assign(h.order, { base_agorot: base, database_credit_agorot: credit, launch_discount_agorot: discount,
      amount_agorot: base - credit - discount, launch_active: false });
    expect(h.order.base_agorot - h.order.database_credit_agorot - h.order.launch_discount_agorot).toBe(h.order.amount_agorot);
    const snapshot = JSON.stringify({ order: h.order, reservation: h.reservation });
    await reject("CONFLICT");
    expect(h.execute).toHaveBeenCalledTimes(1);
    expect(h.execute.mock.calls[0][0]).toMatch(/^\s*SELECT\b/);
    expect(h.data.reservationReads).toBe(0);
    expect(JSON.stringify({ order: h.order, reservation: h.reservation })).toBe(snapshot);
  });

  it.each([
    { code: "MATCH500", credit: 50000, discount: 20500, amount: 184500 },
    { code: "MATCH800", credit: 80000, discount: 17500, amount: 157500 },
  ].flatMap(tuple => [-1, 1].map(delta => ({ ...tuple, delta }))))(
    "rejects $code amount changed by $delta agora without changing the exact credit/discount",
    async ({ credit, discount, amount, delta }) => {
      const h = harness();
      Object.assign(h.order, { database_credit_agorot: credit, launch_discount_agorot: discount,
        amount_agorot: amount + delta, launch_active: false });
      await reject("CONFLICT");
      expect(h.execute).toHaveBeenCalledTimes(1);
      expect(h.data.reservationReads).toBe(0);
    },
  );

  it.each([
    { expectedProduct: "database" }, { trackingToken: "x".repeat(64) }, { trackingToken: "A".repeat(64) },
    { trackingToken: "a".repeat(63) }, { processToken: "" }, { processToken: "x".repeat(256) },
  ])("invalid schema/product proof returns generic FORBIDDEN before DB: %j", async overrides => {
    await reject("FORBIDDEN", { ...proof, ...overrides } as CheckoutStatusInput);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });

  it.each(["missing", "wrong-token", "wrong-case-process", "null-hash", "corrupt-hash", "case-insensitive-order", "ambiguous-order"])("bad ownership is generic FORBIDDEN: %s", async kind => {
    const h = harness(); let input = proof;
    if (kind === "missing") h.data.orders = [];
    if (kind === "wrong-token") input = { ...proof, trackingToken: "b".repeat(64) };
    if (kind === "wrong-case-process") input = { ...proof, processToken: proof.processToken.toLowerCase() };
    if (kind === "null-hash") h.order.tracking_token_hash = null;
    if (kind === "corrupt-hash") h.order.tracking_token_hash = "not-a-hash";
    if (kind === "case-insensitive-order") { h.order.process_token = proof.processToken.toLowerCase(); h.data.forceOrderRows = true; }
    if (kind === "ambiguous-order") h.data.orders.push({ ...h.order });
    await expect(resumePersonalMatchmakingCheckout(input)).rejects.toMatchObject({ code: "FORBIDDEN", message: "לא ניתן לאמת את הבקשה לחידוש התשלום." });
  });

  it("ignores caller-supplied email/name/attempt instead of falling back to typed identity", async () => {
    harness();
    const result = await resumePersonalMatchmakingCheckout({ ...proof, email: "attacker@example.test", fullName: "Attacker", attemptId: "new" } as CheckoutStatusInput);
    expect(result.email).toBe("synthetic@example.test"); expect(result.attemptId).toBe(attemptId);
  });

  it.each(["creating", "uncertain", "failed", "completed", "invalid"])("never releases auth for reservation state %s", async state => {
    const h = harness(); h.reservation.state = state; await reject("CONFLICT");
  });

  it.each(["missing", "wrong-scope", "diagnostic", "wrong-process", "wrong-token", "corrupt-json", "array", "null", "duplicate", "bad-attempt", "missing-auth", "long-auth", "blank-auth", "control-auth", "test-result"])("fails closed for mismatched/corrupt original reservation: %s", async kind => {
    const h = harness();
    if (kind === "missing") h.data.reservations = [];
    if (kind === "wrong-scope") { h.reservation.scope_kind = "database"; h.data.forceReservationRows = true; }
    if (kind === "diagnostic") { h.reservation.diagnostic_test = 1; h.data.forceReservationRows = true; }
    if (kind === "wrong-process") { h.original.processToken = proof.processToken.toLowerCase(); h.saveOriginal(); h.data.forceReservationRows = true; }
    if (kind === "wrong-token") { h.original.purchaseTrackingToken = "b".repeat(64); h.saveOriginal(); }
    if (kind === "corrupt-json") { h.reservation.result_json = "{"; h.data.forceReservationRows = true; }
    if (kind === "array" || kind === "null") { h.reservation.result_json = kind === "array" ? "[]" : "null"; h.data.forceReservationRows = true; }
    if (kind === "duplicate") h.data.reservations.push({ ...h.reservation });
    if (kind === "bad-attempt") h.reservation.attempt_id = "lost-session";
    if (kind === "missing-auth") { delete h.original.authCode; h.saveOriginal(); }
    if (kind === "long-auth") { h.original.authCode = "x".repeat(4097); h.saveOriginal(); }
    if (kind === "blank-auth") { h.original.authCode = "  "; h.saveOriginal(); }
    if (kind === "control-auth") { h.original.authCode = "secret\n"; h.saveOriginal(); }
    if (kind === "test-result") { h.original.testCheckout = true; h.saveOriginal(); }
    await reject("CONFLICT");
  });

  it("allows the exact maximum auth length without altering the original value", async () => {
    const h = harness(); h.original.authCode = "x".repeat(4096); h.saveOriginal();
    expect((await resumePersonalMatchmakingCheckout(proof)).authCode).toBe(h.original.authCode);
  });

  it.each(["order-stale", "order-future", "order-zero", "order-string", "reservation-stale", "reservation-future", "updated-future", "updated-before-created"])("stale/future/corrupt timestamps require support: %s", async kind => {
    const h = harness();
    if (kind === "order-stale") h.order.created_at = now - day - 1;
    if (kind === "order-future") h.order.created_at = now + 1;
    if (kind === "order-zero") h.order.created_at = 0;
    if (kind === "order-string") h.order.created_at = String(now - 1000);
    if (kind === "reservation-stale") h.reservation.created_at = now - day - 1;
    if (kind === "reservation-future") h.reservation.created_at = now + 1;
    if (kind === "updated-future") h.reservation.updated_at = now + 1;
    if (kind === "updated-before-created") h.reservation.updated_at = h.reservation.created_at - 1;
    await expect(resumePersonalMatchmakingCheckout(proof)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("תמיכה") });
  });

  it("permits the exact 24h boundary, but refreshing display expiry cannot bypass it", async () => {
    const h = harness(); h.order.created_at = now - day; h.reservation.created_at = now - day; h.reservation.updated_at = now - day;
    await expect(resumePersonalMatchmakingCheckout(proof)).resolves.toMatchObject({ processToken: proof.processToken });
    vi.setSystemTime(now + 1); await reject("CONFLICT");
  });

  it.each([
    ["amount_agorot", 0], ["amount_agorot", 202590.5], ["amount_agorot", "202590"], ["base_agorot", -1],
    ["database_credit_agorot", -1], ["launch_discount_agorot", 1], ["amount_agorot", Number.MAX_SAFE_INTEGER],
    ["proposal_target", 7], ["proposal_target", "6"], ["priority_meeting", "1"], ["launch_active", null],
    ["priority_meeting", false], ["launch_active", false], ["full_name", ""], ["full_name", "x".repeat(201)],
    ["email", "not-an-email"], ["phone", ""], ["phone", "telephone"], ["id", "not-an-order-uuid"],
  ])("rejects corrupt immutable field %s=%j", async (key, value) => {
    const h = harness(); h.order[key as string] = value; await reject("CONFLICT");
  });

  it.each(["same-email-ledger", "same-email-purchase", "same-order-purchase", "same-process-purchase", "exact-lead-confirmed-at", "exact-lead-confirmed-id", "exact-lead-confirmed-amount", "completed-reservation"])("paid evidence prevents replay: %s", async kind => {
    const h = harness();
    if (kind === "same-email-ledger") h.data.payments.push({ product: "personal_matchmaking", email: " SYNTHETIC@EXAMPLE.TEST " });
    if (kind === "same-email-purchase") h.data.purchases.push({ email: h.order.email });
    if (kind === "same-order-purchase") h.data.purchases.push({ email: "different@example.test", order_id: orderId });
    if (kind === "same-process-purchase") h.data.purchases.push({ email: "different@example.test", process_token: proof.processToken });
    if (kind === "exact-lead-confirmed-at") h.addLead({ confirmed_at: now });
    if (kind === "exact-lead-confirmed-id") h.addLead({ confirmed_transaction_id: "123456789" });
    if (kind === "exact-lead-confirmed-amount") h.addLead({ confirmed_amount_agorot: 202590 });
    if (kind === "completed-reservation") h.reservation.state = "completed";
    await expect(resumePersonalMatchmakingCheckout(proof)).rejects.toMatchObject({ code: "CONFLICT", message: "התשלום כבר זוהה. אין צורך לשלם שוב." });
  });

  it.each(["notification_only", "review", "verified", "duplicate_existing", "unknown"])("blocks a receipt for the exact process in state %s", async state => {
    const h = harness(); h.addReceipt(state); await reject("CONFLICT");
  });

  it("does not confuse another process or product's payment/receipt with this checkout", async () => {
    const h = harness(); h.addReceipt("notification_only", proof.processToken.toLowerCase());
    h.data.payments.push({ product: "database", email: h.order.email });
    h.data.purchases.push({ email: "other@example.test", order_id: "other-order", process_token: "other-process" });
    h.addLead({ provider_process_token: proof.processToken.toLowerCase(), confirmed_at: now });
    await expect(resumePersonalMatchmakingCheckout(proof)).resolves.toMatchObject({ processToken: proof.processToken });
  });

  it("fails closed for undecryptable receipts or an overflowing receipt window", async () => {
    const h = harness(); h.addReceipt("notification_only", proof.processToken, { references_encrypted: "corrupt" });
    await reject("CONFLICT");
    h.data.receipts = Array.from({ length: 501 }, () => ({ product: "personal_matchmaking", received_at: now }));
    await reject("CONFLICT");
  });

  it("does not copy coupons from an unbound/overwritten lead", async () => {
    const h = harness(); h.addLead({ tracking_token: "b".repeat(64), coupon_code: "CLICK10" });
    expect(await resumePersonalMatchmakingCheckout(proof)).not.toHaveProperty("couponCode");
  });

  it("does not globally lock buyers because of an unbound non-provider SDK audit event", async () => {
    const h = harness();
    h.addReceipt("review", "", { category: "missing_provider_identity", references_encrypted: encryptGrowReferences({
      transactionId: "synthetic-opaque-sdk-only", transactionToken: "", processId: "", processToken: "",
    }) });
    h.addReceipt("verified", "synthetic-other-process");
    await expect(resumePersonalMatchmakingCheckout(proof)).resolves.toMatchObject({ processToken: proof.processToken, authCode });
  });

  it.each([
    ["transactionId", ""], ["transactionId", "12"], ["transactionId", null], ["transactionId", 123],
    ["transactionToken", null], ["transactionToken", undefined], ["transactionToken", 0],
    ["processId", null], ["processId", undefined], ["processToken", null], ["processToken", undefined],
  ])("does not treat malformed audit %s=%j as an ignorable SDK event", async (key, value) => {
    const h = harness();
    const references: any = { transactionId: "synthetic-sdk-audit", transactionToken: "", processId: "", processToken: "", [key]: value };
    h.addReceipt("review", "", { category: "missing_provider_identity", references_encrypted: encryptGrowReferences(references) });
    await reject("CONFLICT");
  });

  it("an ignorable SDK audit never overrides independently confirmed payment", async () => {
    const h = harness();
    h.addReceipt("review", "", { category: "missing_provider_identity", references_encrypted: encryptGrowReferences({
      transactionId: "synthetic-sdk-audit", transactionToken: "", processId: "", processToken: "",
    }) });
    h.data.payments.push({ product: "personal_matchmaking", email: h.order.email, transaction_id: "123456789" });
    await reject("CONFLICT");
  });

  it.each(["numeric-transaction", "provider-token", "process-id", "exact-process", "other-category", "notification-only"])("does not ignore a receipt with potential provider evidence: %s", async kind => {
    const h = harness();
    const references = { transactionId: "synthetic-opaque-sdk-only", transactionToken: "", processId: "", processToken: "" };
    if (kind === "numeric-transaction") references.transactionId = "123456789";
    if (kind === "provider-token") references.transactionToken = "synthetic-provider-token";
    if (kind === "process-id") references.processId = "synthetic-provider-process-id";
    if (kind === "exact-process") references.processToken = proof.processToken;
    h.addReceipt(kind === "notification-only" ? "notification_only" : "review", "", {
      category: kind === "other-category" ? "provider_mismatch" : "missing_provider_identity",
      references_encrypted: encryptGrowReferences(references),
    });
    await reject("CONFLICT");
  });

  it("rejects diagnostic TEST1 rather than replaying it as production", async () => {
    const h = harness(); h.addLead({ coupon_code: "TEST1" }); await reject("CONFLICT");
  });

  it.each(["uncertain", "completed", "rotated-result", "rotated-attempt"])("catches a reservation transition during safety checks: %s", async state => {
    const h = harness(); h.data.beforeReservationRecheck = () => {
      if (state === "rotated-result") h.reservation.result_json += " ";
      else if (state === "rotated-attempt") h.reservation.attempt_id = orderId;
      else h.reservation.state = state;
    };
    await reject("CONFLICT");
  });

  it("checks payment/lead confirmation again immediately before returning auth", async () => {
    const h = harness(); const lead = h.addLead();
    h.data.beforeFinalPaidRead = () => { lead.confirmed_at = now; };
    await reject("CONFLICT");
  });

  it.each(["missing-db", "missing-client", "throwing-db", "sql-error", "invalid-result"])("fails safely without revealing infrastructure errors: %s", async kind => {
    const h = harness();
    if (kind === "missing-db") mocks.getDb.mockResolvedValue(null as never);
    if (kind === "missing-client") mocks.getDb.mockResolvedValue({} as never);
    if (kind === "throwing-db") mocks.getDb.mockRejectedValue(new Error("secret connection string"));
    if (kind === "sql-error") h.execute.mockRejectedValue(new Error("SQL secret token"));
    if (kind === "invalid-result") h.execute.mockResolvedValue([{}, []] as never);
    await expect(resumePersonalMatchmakingCheckout(proof)).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("תמיכה") });
  });

  it("exposes the query publicly, with the existing proof schema and no create-process call", async () => {
    harness(); const caller = personalMatchmakingRouter.createCaller({ user: null, teamMember: null } as any);
    expect(personalMatchmakingRouter._def.procedures.resumeCheckout._def.type).toBe("query");
    await expect(caller.resumeCheckout(proof)).resolves.toMatchObject({ attemptId, processToken: proof.processToken });
    await expect(caller.resumeCheckout({ ...proof, expectedProduct: "database" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("has no provider/create/takeover/rotation/mutation dependency", () => {
    const source = readFileSync(new URL("./personalMatchmakingResume.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\b(createPaymentProcess|withCheckoutReservation|preparePersonalMatchmakingOrder|bindPersonalMatchmakingProcess|takeOver|rotateOpen)\s*\(/);
    expect(source).not.toMatch(/\b(db|client)\.(insert|update|delete|transaction)\s*\(/);
  });
});
