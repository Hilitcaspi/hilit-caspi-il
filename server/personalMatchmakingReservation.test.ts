import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ getDb: vi.fn(() => { throw new Error("Live DB forbidden"); }) }));
import { createCheckoutReservationFingerprint, setCheckoutReservationStoreForTests, withCheckoutReservation, type CheckoutReservationRecord, type CheckoutReservationStore } from "./checkoutReservation";
const rows = new Map<string, CheckoutReservationRecord>();
const evidence = { paidForProductFamily: false, exactProviderProcessConfirmed: false, databaseProfilePaid: false };
const store: CheckoutReservationStore = {
  get: async k => rows.get(k) || null,
  insert: async row => { if (rows.has(row.reservationKey)) return false; rows.set(row.reservationKey, { ...row }); return true; },
  updateOwned: async (k, owner, state, patch) => { const r = rows.get(k); if (!r || r.ownerToken !== owner || r.state !== state) return false; rows.set(k, { ...r, ...patch }); return true; },
  claimFailed: async row => { const r = rows.get(row.reservationKey); if (r?.state !== "failed") return false; rows.set(row.reservationKey, { ...row }); return true; },
  rotateOpen: vi.fn(async () => false), takeOver: vi.fn(async () => false), findPaidEvidence: async () => evidence, hasRecentLegacyPending: async () => false,
};
const input = (binding = "202590-6-priority") => ({ email: "synthetic@example.test", product: "personal_matchmaking", checkoutAttemptId: "11111111-1111-4111-8111-111111111111", fingerprint: createCheckoutReservationFingerprint({ email: "synthetic@example.test", product: "personal_matchmaking", identity: "Synthetic", personalQuoteBinding: binding }) });
beforeEach(() => { rows.clear(); vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", "synthetic-reservation-secret-only"); setCheckoutReservationStoreForTests(store); });
afterEach(() => { setCheckoutReservationStoreForTests(); vi.unstubAllEnvs(); });
describe("personal checkout never duplicates unknown outcomes", () => {
  it("uses deterministic benefit binding and not random quote UUID", () => { expect(input().fingerprint).toBe(input().fingerprint); expect(input().fingerprint).not.toBe(input("229500-5-no-priority").fingerprint); });
  it("replays original price and auth after expiry without another provider call", async () => {
    const create = vi.fn(async () => ({ processToken: "original-process", amountAgorot: 202590 }));
    const first = await withCheckoutReservation(input(), create);
    rows.forEach(r => { r.updatedAt -= 10 * 86400000; });
    expect(await withCheckoutReservation(input(), create)).toEqual(first);
    expect(create).toHaveBeenCalledOnce(); expect(store.takeOver).not.toHaveBeenCalled();
  });
  it("different quote terms never steal cached auth or reopen an old process", async () => {
    await withCheckoutReservation(input(), async () => ({ processToken: "original-process" }));
    rows.forEach(r => { r.updatedAt -= 10 * 86400000; });
    const create = vi.fn();
    await expect(withCheckoutReservation(input("229500-5"), create)).rejects.toMatchObject({ state: "open" });
    expect(create).not.toHaveBeenCalled(); expect(store.takeOver).not.toHaveBeenCalled();
  });
  it("unknown provider outcome remains locked despite elapsed days and new quote", async () => {
    const create = vi.fn(async () => { throw new Error("synthetic transport timeout"); });
    await expect(withCheckoutReservation(input(), create)).rejects.toMatchObject({ state: "uncertain" });
    rows.forEach(r => { r.updatedAt -= 10 * 86400000; });
    await expect(withCheckoutReservation(input("refreshed-benefits"), create)).rejects.toMatchObject({ state: "uncertain" });
    expect(create).toHaveBeenCalledOnce(); expect(store.takeOver).not.toHaveBeenCalled();
  });
});
