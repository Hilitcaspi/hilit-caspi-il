import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ getDb: vi.fn(() => { throw new Error("Live DB forbidden"); }) }));
import {
  createCheckoutReservationFingerprint,
  setCheckoutReservationStoreForTests,
  withCheckoutReservation,
  type CheckoutReservationInput,
  type CheckoutReservationRecord,
  type CheckoutReservationStore,
} from "./checkoutReservation";

const SECRET = "synthetic-reservation-secret-only";
const ATTEMPT_A = "11111111-1111-4111-8111-111111111111";
const ATTEMPT_B = "22222222-2222-4222-8222-222222222222";
const email = "synthetic@example.test";
const rows = new Map<string, CheckoutReservationRecord>();
const paidTokens = new Set<string>();
const store: CheckoutReservationStore = {
  get: async key => rows.get(key) || null,
  insert: async row => {
    if (rows.has(row.reservationKey)) return false;
    rows.set(row.reservationKey, { ...row });
    return true;
  },
  updateOwned: async (key, owner, state, patch) => {
    const row = rows.get(key);
    if (!row || row.ownerToken !== owner || row.state !== state) return false;
    rows.set(key, { ...row, ...patch });
    return true;
  },
  claimFailed: async row => {
    const old = rows.get(row.reservationKey);
    if (old?.state !== "failed") return false;
    rows.set(row.reservationKey, { ...row, createdAt: old.createdAt });
    return true;
  },
  rotateOpen: vi.fn(async () => false),
  takeOver: vi.fn(async () => false),
  findPaidEvidence: vi.fn(async context => ({
    paidForProductFamily: paidTokens.size > 0,
    exactProviderProcessConfirmed: Boolean(context.providerProcessToken && paidTokens.has(context.providerProcessToken)),
    databaseProfilePaid: false,
  })),
  hasRecentLegacyPending: vi.fn(async () => false),
};

function input(binding = "202590-6-priority", overrides: Partial<CheckoutReservationInput> = {}): CheckoutReservationInput {
  return {
    email, product: "personal_matchmaking", checkoutAttemptId: ATTEMPT_A,
    fingerprint: createCheckoutReservationFingerprint({ email, product: "personal_matchmaking", identity: "Synthetic", personalQuoteBinding: binding }),
    ...overrides,
  };
}

/** Reproduce the pre-change global key; scope_kind stays compatible with native resume SELECT. */
function legacyRow(state: CheckoutReservationRecord["state"]): CheckoutReservationRecord {
  const request = input();
  const hmac = (value: string) => createHmac("sha256", SECRET).update(value).digest("hex");
  return {
    reservationKey: hmac(["checkout-reservation-v1", email, "personal_matchmaking"].join("\u0000")),
    scopeKind: "personal_matchmaking", attemptId: ATTEMPT_A,
    bindingHmac: hmac(["checkout-result-binding-v1", email, "personal_matchmaking", request.fingerprint].join("\u0000")),
    ownerToken: "synthetic-old-owner", state,
    resultJson: state === "creating" ? null : JSON.stringify({ processToken: "old-process", authCode: "old-private-auth" }),
    diagnosticTest: false, createdAt: Date.now(), updatedAt: Date.now(),
  };
}

beforeEach(() => {
  rows.clear(); paidTokens.clear(); vi.clearAllMocks();
  vi.mocked(store.hasRecentLegacyPending).mockResolvedValue(false);
  vi.stubEnv("JWT_SECRET", SECRET);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live provider forbidden"); }));
  setCheckoutReservationStoreForTests(store);
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  setCheckoutReservationStoreForTests(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("production personal checkout is scoped to a deliberate attempt", () => {
  it("uses deterministic benefit binding and not random quote UUID", () => {
    expect(input().fingerprint).toBe(input().fingerprint);
    expect(input().fingerprint).not.toBe(input("229500-5-no-priority").fingerprint);
  });

  it("replays the same unpaid attempt after quote expiry without another provider call", async () => {
    const create = vi.fn(async () => ({ processToken: "original-process", amountAgorot: 202590 }));
    const first = await withCheckoutReservation(input(), create);
    rows.forEach(row => { row.updatedAt -= 10 * 86400000; });
    expect(await withCheckoutReservation(input(), create)).toEqual(first);
    expect(create).toHaveBeenCalledOnce(); expect(store.takeOver).not.toHaveBeenCalled();
  });

  it("different quote terms on the same UUID never steal cached authorization", async () => {
    await withCheckoutReservation(input(), async () => ({ processToken: "original-process", authCode: "private-auth" }));
    rows.forEach(row => { row.updatedAt -= 10 * 86400000; });
    const create = vi.fn();
    await expect(withCheckoutReservation(input("229500-5"), create)).rejects.toMatchObject({ state: "open" });
    expect(create).not.toHaveBeenCalled(); expect(store.takeOver).not.toHaveBeenCalled();
  });

  it("unknown provider outcome keeps the same UUID deduped but permits an immediate explicit retry", async () => {
    const failed = vi.fn(async () => { throw new Error("synthetic transport timeout"); });
    await expect(withCheckoutReservation(input(), failed)).rejects.toMatchObject({ state: "uncertain" });
    const previous = { ...[...rows.values()][0] };
    const create = vi.fn(async () => ({ processToken: "retry-process" }));
    await expect(withCheckoutReservation(input("refreshed-benefits"), create)).rejects.toMatchObject({ state: "uncertain" });
    await expect(withCheckoutReservation(input("refreshed-benefits", { checkoutAttemptId: ATTEMPT_B }), create))
      .resolves.toEqual({ processToken: "retry-process" });
    expect(failed).toHaveBeenCalledOnce(); expect(create).toHaveBeenCalledOnce();
    expect(rows.get(previous.reservationKey)).toEqual(previous);
  });

  for (const format of ["legacy-global", "attempt-scoped"] as const) {
    it.each(["open", "uncertain", "creating"] as const)(`allows a new UUID immediately after ${format} %s without waiting or old-link proof`, async state => {
      let previous: CheckoutReservationRecord;
      if (format === "legacy-global") {
        previous = legacyRow(state); rows.set(previous.reservationKey, { ...previous });
      } else {
        await withCheckoutReservation(input(), async () => ({ processToken: "old-process", authCode: "old-private-auth" }));
        const row = [...rows.values()][0]; row.state = state;
        if (state === "creating") row.resultJson = null;
        previous = { ...row };
      }
      vi.mocked(store.hasRecentLegacyPending).mockResolvedValue(true);
      const create = vi.fn(async () => ({ processToken: "new-process", authCode: "new-private-auth" }));
      await expect(withCheckoutReservation(input("229500-5-no-priority", {
        checkoutAttemptId: ATTEMPT_B,
        fingerprint: createCheckoutReservationFingerprint({ email, product: "personal_matchmaking", couponCode: "CLICK10", phone: "0520000000", identity: "Changed name and browser" }),
      }), create)).resolves.toEqual({ processToken: "new-process", authCode: "new-private-auth" });
      expect(create).toHaveBeenCalledOnce(); expect(rows.size).toBe(2);
      expect(rows.get(previous.reservationKey)).toEqual(previous);
      expect(store.hasRecentLegacyPending).not.toHaveBeenCalled();
      expect(store.takeOver).not.toHaveBeenCalled(); expect(store.rotateOpen).not.toHaveBeenCalled();
      expect([...rows.values()].every(row => row.scopeKind === "personal_matchmaking")).toBe(true);
    });
  }

  it("ignores an email-wide unpaid legacy lead even on the first attempt", async () => {
    vi.mocked(store.hasRecentLegacyPending).mockResolvedValue(true);
    const create = vi.fn(async () => ({ processToken: "first-process" }));
    await expect(withCheckoutReservation(input(), create)).resolves.toEqual({ processToken: "first-process" });
    expect(store.hasRecentLegacyPending).not.toHaveBeenCalled(); expect(create).toHaveBeenCalledOnce();
  });

  it("a new UUID with identical details is a fresh attempt, not a replay of the old credentials", async () => {
    await withCheckoutReservation(input(), async () => ({ processToken: "old-process", authCode: "old-private-auth" }));
    const create = vi.fn(async () => ({ processToken: "new-process", authCode: "new-private-auth" }));
    await expect(withCheckoutReservation(input(undefined, { checkoutAttemptId: ATTEMPT_B }), create))
      .resolves.toEqual({ processToken: "new-process", authCode: "new-private-auth" });
    expect(create).toHaveBeenCalledOnce(); expect(rows.size).toBe(2);
  });

  it("elects one owner for concurrent identical UUIDs, then replays once without credentials crossing identity", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const create = vi.fn(async () => { await gate; return { processToken: "one-process", authCode: "one-private-auth" }; });
    const winner = withCheckoutReservation(input(), create);
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    await expect(withCheckoutReservation(input(), create)).rejects.toMatchObject({ state: "creating" });
    release(); const result = await winner;
    await expect(withCheckoutReservation(input(), create)).resolves.toEqual(result);
    await expect(withCheckoutReservation(input(undefined, { fingerprint: "another-server-keyed-identity" }), create)).rejects.toMatchObject({ state: "open" });
    expect(create).toHaveBeenCalledOnce(); expect(rows.size).toBe(1);
  });

  it("a new attempt can finish while the old provider call is still running without losing either history", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const oldCreate = vi.fn(async () => { await gate; return { processToken: "old-inflight-process" }; });
    const oldRequest = withCheckoutReservation(input(), oldCreate);
    await vi.waitFor(() => expect(oldCreate).toHaveBeenCalledOnce());
    const create = vi.fn(async () => ({ processToken: "new-deliberate-process" }));
    const next = input(undefined, { checkoutAttemptId: ATTEMPT_B });
    await expect(withCheckoutReservation(next, create)).resolves.toEqual({ processToken: "new-deliberate-process" });
    release(); await expect(oldRequest).resolves.toEqual({ processToken: "old-inflight-process" });
    await expect(withCheckoutReservation(next, create)).resolves.toEqual({ processToken: "new-deliberate-process" });
    expect(create).toHaveBeenCalledOnce(); expect(oldCreate).toHaveBeenCalledOnce(); expect(rows.size).toBe(2);
    expect([...rows.values()].every(row => row.state === "open")).toBe(true);
  });

  for (const format of ["legacy-global", "attempt-scoped"] as const) {
    it.each(["receipt", "completed-marker"] as const)(`${format} same UUID cannot replay or bypass actual paid %s`, async proof => {
      let previous: CheckoutReservationRecord;
      if (format === "legacy-global") {
        previous = legacyRow("open"); rows.set(previous.reservationKey, previous);
      } else {
        await withCheckoutReservation(input(), async () => ({ processToken: "old-process", authCode: "old-private-auth" }));
        previous = [...rows.values()][0];
      }
      if (proof === "receipt") paidTokens.add("old-process");
      else previous.state = "completed";
      const snapshot = { ...previous };
      const create = vi.fn(async () => ({ processToken: "must-not-create" }));
      await expect(withCheckoutReservation(input(), create)).rejects.toMatchObject({ state: "completed" });
      await expect(withCheckoutReservation(input("changed-quote"), create)).rejects.toMatchObject({ state: "completed" });
      expect(create).not.toHaveBeenCalled(); expect(rows.get(previous.reservationKey)).toEqual(snapshot);
      expect(store.takeOver).not.toHaveBeenCalled(); expect(store.rotateOpen).not.toHaveBeenCalled();
    });
  }

  it("a paid previous purchase does not block a separate explicit repeatable purchase or erase its history", async () => {
    const previous = legacyRow("completed"); rows.set(previous.reservationKey, { ...previous }); paidTokens.add("old-process");
    const create = vi.fn(async () => ({ processToken: "new-repeatable-process" }));
    await expect(withCheckoutReservation(input(undefined, { checkoutAttemptId: ATTEMPT_B }), create))
      .resolves.toEqual({ processToken: "new-repeatable-process" });
    expect(rows.get(previous.reservationKey)).toEqual(previous); expect(rows.size).toBe(2);
  });

  it("legacy same UUID still replays its own unpaid process rather than migrating around its state", async () => {
    const previous = legacyRow("open"); rows.set(previous.reservationKey, { ...previous });
    const create = vi.fn();
    await expect(withCheckoutReservation(input(), create)).resolves.toEqual({ processToken: "old-process", authCode: "old-private-auth" });
    expect(create).not.toHaveBeenCalled(); expect(rows.size).toBe(1);
  });

  it.each(["creating", "uncertain"] as const)("legacy %s same UUID is still deduped without resetting paid history", async state => {
    const previous = legacyRow(state); rows.set(previous.reservationKey, { ...previous });
    const create = vi.fn();
    await expect(withCheckoutReservation(input(), create)).rejects.toMatchObject({ state });
    expect(create).not.toHaveBeenCalled(); expect(rows.get(previous.reservationKey)).toEqual(previous);
  });

  it("keeps requests without an explicit UUID on the existing dedupe boundary", async () => {
    const request = input(undefined, { checkoutAttemptId: undefined });
    const create = vi.fn(async () => ({ processToken: "implicit-process" }));
    const first = await withCheckoutReservation(request, create);
    await expect(withCheckoutReservation(request, create)).resolves.toEqual(first);
    expect(create).toHaveBeenCalledOnce(); expect(rows.size).toBe(1);
  });

  it.each(["open", "uncertain", "creating"] as const)("TEST1 personal diagnostic %s cannot be bypassed with a new UUID", async state => {
    const request = input(undefined, { diagnosticTest: true });
    await withCheckoutReservation(request, async () => ({ processToken: "diagnostic-process" }));
    [...rows.values()][0].state = state;
    const create = vi.fn();
    await expect(withCheckoutReservation({ ...request, checkoutAttemptId: ATTEMPT_B }, create)).rejects.toMatchObject({ state });
    expect(create).not.toHaveBeenCalled(); expect(rows.size).toBe(1);
  });

  it.each(["guide", "database", "session", "coaching", "plus"])("other product %s retains legacy-pending blocking", async product => {
    vi.mocked(store.hasRecentLegacyPending).mockResolvedValue(true);
    const create = vi.fn();
    await expect(withCheckoutReservation(input(undefined, { product }), create)).rejects.toMatchObject({ state: "legacy_pending" });
    expect(create).not.toHaveBeenCalled(); expect(store.hasRecentLegacyPending).toHaveBeenCalledOnce();
    expect([...rows.values()][0].state).toBe("uncertain");
  });
});
