import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOST_NEW_CHECKOUT_ATTEMPT_REQUIRED } from "../shared/boostCheckoutRecovery";
import {
  CHECKOUT_RESERVATION_MESSAGES, setCheckoutReservationStoreForTests,
  withCheckoutReservation,
} from "./checkoutReservation";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
const OLD_ATTEMPT = "11111111-1111-4111-8111-111111111111";
const NEW_ATTEMPT = "22222222-2222-4222-8222-222222222222";
const input = {
  email: " Buyer@Example.test ", product: "match_boost", boostMatchId: 101,
  boostPersonalToken: "exact-synthetic-personal-token", fingerprint: "synthetic-keyed-fingerprint",
  checkoutAttemptId: NEW_ATTEMPT,
};

function harness(proof = true) {
  const execute = vi.fn(async (query: string, values: unknown[] = []) => {
    if (query.startsWith("INSERT IGNORE")) return [{ affectedRows: 0 }, []];
    if (query.startsWith("SELECT reservation_key")) return [[{
      reservation_key: values[0], scope_kind: "match_boost:101", attempt_id: OLD_ATTEMPT,
      binding_hmac: "old-binding", owner_token: "old-owner", state: "completed",
      result_json: JSON.stringify({ processToken: "old-confirmed-process", authCode: "never-replay", boostRequestId: 321 }),
      diagnostic_test: 0, created_at: Date.now(), updated_at: Date.now(),
    }], []];
    if (query.includes("FROM match_boost_requests br")) return [proof ? [{ "1": 1 }] : [], []];
    if (query.startsWith("SELECT")) return [[], []];
    if (query.startsWith("UPDATE checkout_reservations")) return [{ affectedRows: 1 }, []];
    throw new Error("Unexpected synthetic SQL");
  });
  mocks.getDb.mockResolvedValue({ $client: { execute } });
  return execute;
}

beforeEach(() => {
  vi.stubEnv("JWT_SECRET", "synthetic-retarget-recovery-hmac-secret");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External services forbidden"); }));
  setCheckoutReservationStoreForTests();
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("consumed Boost recovery production-store proof (synthetic SQL only)", () => {
  it("queries the saved request, authenticated owner, consumed terminal payment, and different pending owned match before CAS", async () => {
    const execute = harness();
    const create = vi.fn(async () => ({ processToken: "new-process", boostRequestId: 322 }));
    await expect(withCheckoutReservation(input, create)).resolves.toEqual({ processToken: "new-process", boostRequestId: 322 });
    const [query, values] = execute.mock.calls.find(([query]) => query.includes("FROM match_boost_requests br"))!;
    expect(values).toEqual(["101", 321, "buyer@example.test", "exact-synthetic-personal-token"]);
    for (const guard of ["s.id = br.single_id", "LOWER(TRIM(s.email)) = ?", "BINARY s.questionnaireToken = BINARY ?",
      "br.source = 'paid'", "br.paid_at > 0", "br.fulfilled_at > 0", "br.status IN ('approved','rejected')",
      "br.match_id IS NOT NULL", "br.match_id <> m.id", "m.status = 'pending'", "m.returnedToPoolAt IS NULL",
      "m.singleAId = s.id OR m.singleBId = s.id"]) expect(query).toContain(guard);
    const rotation = execute.mock.calls.find(([query]) => query.includes("state IN ('open','completed') AND attempt_id = ?"));
    expect(rotation).toBeDefined();
    expect(rotation![1]?.at(-1)).toBe(OLD_ATTEMPT);
    expect(create).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    // No personal token enters persisted reservation fields.
    expect(execute.mock.calls.filter(([query]) => /^(INSERT|UPDATE)/.test(query)).every(([, values]) => !values?.includes(input.boostPersonalToken))).toBe(true);
  });

  it("keeps the same attempt blocked, offering preparation only after proof and without any reservation update", async () => {
    const execute = harness();
    const create = vi.fn(async () => ({ processToken: "never" }));
    await expect(withCheckoutReservation({ ...input, checkoutAttemptId: OLD_ATTEMPT }, create))
      .rejects.toMatchObject({ state: "completed", safeMessage: BOOST_NEW_CHECKOUT_ATTEMPT_REQUIRED });
    expect(execute.mock.calls.some(([query]) => query.startsWith("UPDATE"))).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it.each(["wrong-token", "wrong-owner", "same-match", "missing-request", "not-consumed", "unresolved", "nonpending-match"])("fails closed when SQL returns no proof for %s", async reason => {
    const execute = harness(false); // SQL's conjunctive predicate rejects each of these cases.
    const create = vi.fn(async () => ({ processToken: "never" }));
    await expect(withCheckoutReservation({ ...input, ...(reason === "wrong-token" ? { boostPersonalToken: "wrong-token" } : {}) }, create))
      .rejects.toMatchObject({ state: "completed", safeMessage: CHECKOUT_RESERVATION_MESSAGES.completed });
    expect(execute.mock.calls.some(([query]) => query.startsWith("UPDATE"))).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it("propagates unavailable proof without creating or rotating a payable checkout", async () => {
    const execute = harness();
    execute.mockImplementation(async query => { throw new Error(`Synthetic store unavailable: ${query.slice(0, 6)}`); });
    const create = vi.fn(async () => ({ processToken: "never" }));
    await expect(withCheckoutReservation(input, create)).rejects.toThrow("Synthetic store unavailable");
    expect(create).not.toHaveBeenCalled();
  });
});
