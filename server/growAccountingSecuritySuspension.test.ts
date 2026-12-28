import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { completedPayments, growPaymentReceipts } from "../drizzle/schema";

// Retain emergency-hold accounting coverage after the authorized reopening.
// The implementation is real; only this test's policy branch is explicitly held.
vi.mock("../shared/growApiSecurity", async original => ({
  ...await original<typeof import("../shared/growApiSecurity")>(),
  GROW_API_CHECKOUT_SUSPENDED: true,
}));

const effects = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: effects.getDb }));
// Accounting and inquiry are real under the injected hold. Only storage and
// external transport are isolated. This never touches the shared production DB.
import { recordGrowPaymentOnce, growReceiptKey, decryptGrowReferences, type AccountingInput } from "./growPaymentAccounting";
import { GROW_API_CHECKOUT_SUSPENDED } from "../shared/growApiSecurity";

const input: AccountingInput = {
  product: "database", email: "synthetic-security@example.test", amountAgorot: 29900,
  transactionId: "123456789", transactionToken: "SyntheticTransactionToken123",
  processToken: "synthetic-original-process", statusCode: 2,
  paymentDate: "24/12/26", receivedAt: Date.parse("2026-12-24T12:00:00Z"),
};
function harness() {
  const receipts: any[] = [], ledger: any[] = [];
  const insert = vi.fn((table: unknown) => ({ values: vi.fn(async (row: any) => {
    if (table === growPaymentReceipts) receipts.push({ ...row });
    else if (table === completedPayments) ledger.push({ ...row });
    else throw new Error("Unexpected synthetic table");
  }) }));
  const update = vi.fn(() => ({ set: vi.fn((patch: any) => ({ where: vi.fn(async () => {
    Object.assign(receipts[0], patch); return [{ affectedRows: 1 }];
  }) })) }));
  const db = {
    select: vi.fn(() => ({ from: vi.fn((table: unknown) => ({ where: vi.fn(() => ({
      limit: vi.fn(async () => table === growPaymentReceipts ? receipts : ledger),
    })) })) })),
    insert, update,
    transaction: vi.fn(async (fn: any) => fn({ insert, update })),
  };
  return { receipts, ledger, db };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("JWT_SECRET", "synthetic-security-accounting-test-key-only");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Provider transport forbidden during suspension"); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("actual receipt accounting under Grow security suspension", () => {
  it("retains a valid notification as encrypted notification_only, not paid revenue", async () => {
    expect(GROW_API_CHECKOUT_SUSPENDED).toBe(true);
    const h = harness(); effects.getDb.mockResolvedValue(h.db);
    await expect(recordGrowPaymentOnce(input)).resolves.toBe("pending");
    expect(h.receipts).toHaveLength(1);
    expect(h.receipts[0]).toMatchObject({
      receiptKey: growReceiptKey(input.transactionId), state: "notification_only",
      category: "provider_inquiry_unavailable", amountAgorot: 29900,
    });
    expect(decryptGrowReferences(h.receipts[0].referencesEncrypted)).toEqual({
      transactionId: input.transactionId, transactionToken: input.transactionToken,
      processToken: input.processToken,
    });
    expect(h.ledger).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    await expect(recordGrowPaymentOnce({ ...input, receivedAt: input.receivedAt + 60000 })).resolves.toBe("pending");
    expect(h.receipts).toHaveLength(1);
    expect(h.receipts[0].state).toBe("notification_only");
    expect(h.ledger).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps an already verified receipt and its original ledger exactly unchanged", async () => {
    const h = harness();
    h.receipts.push({ receiptKey: growReceiptKey(input.transactionId), product: input.product,
      amountAgorot: input.amountAgorot, state: "verified", category: "provider_confirmed",
      referencesEncrypted: "synthetic-original-encrypted-reference", receivedAt: 123, updatedAt: 123 });
    h.ledger.push({ transactionId: input.transactionId, product: input.product,
      amountAgorot: input.amountAgorot, paidAt: 123 });
    const original = structuredClone({ receipts: h.receipts, ledger: h.ledger });
    effects.getDb.mockResolvedValue(h.db);
    await expect(recordGrowPaymentOnce({ ...input, receivedAt: input.receivedAt + 60000 })).resolves.toBe("duplicate");
    expect({ receipts: h.receipts, ledger: h.ledger }).toEqual(original);
    expect(h.db.insert).not.toHaveBeenCalled();
    expect(h.db.update).not.toHaveBeenCalled();
    expect(h.db.transaction).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
