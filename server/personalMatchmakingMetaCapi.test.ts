import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb }));

import {
  buildCapiPurchasePayload,
  capiPurchase,
  resolvePurchaseEventId,
  type CapiPurchaseParams,
} from "./_core/metaCapi";
import { decryptMetaPayload, metaEventKey } from "./metaPurchaseDelivery";

const paidAt = 1_800_000_000_000;
const params: CapiPurchaseParams = {
  email: " Synthetic.Buyer@example.test ",
  name: "Synthetic Buyer",
  phone: "050-123-4567",
  product: "personal_matchmaking",
  sum: 2550,
  transactionId: "987654321012345",
  paidAt,
};
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

beforeEach(() => {
  getDb.mockReset();
  // Any accidental real DB path or network send must fail, not contact production.
  getDb.mockRejectedValue(new Error("Unexpected database access"));
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network disabled in test")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("personal matchmaking verified Meta Purchase payload", () => {
  it.each([2550, 2295, 2251, 2025.90, 2050])(
    "preserves the actual confirmed charge of %s ILS, including discounts",
    sum => {
      const payload = buildCapiPurchasePayload({ ...params, sum });
      expect(payload).not.toBeNull();
      expect(payload!.data).toHaveLength(1);
      expect(payload!.data[0]).toMatchObject({
        event_name: "Purchase",
        event_time: paidAt / 1000,
        event_source_url: "https://hilitcaspi.com",
        action_source: "website",
        custom_data: {
          value: sum,
          currency: "ILS",
          content_name: "קליק אישי — מסלול שידוכים אישי",
          content_ids: ["personal_matchmaking"],
          content_type: "product",
        },
      });
      expect(payload!.data[0].custom_data.content_ids).toEqual(["personal_matchmaking"]);
      expect(getDb).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("keeps the full confirmed charge when payment is spread over installments", () => {
    // sum is the verified full charge; provider installment metadata must not replace it.
    const installmentPurchase = { ...params, sum: 2550, paymentNum: 5, firstPayment: 510 };
    const event = buildCapiPurchasePayload(installmentPurchase)!.data[0];
    expect(event.custom_data.value).toBe(2550);
    expect(event.custom_data.value).not.toBe(installmentPurchase.firstPayment);
    expect(event.custom_data).not.toHaveProperty("paymentNum");
    expect(event.custom_data).not.toHaveProperty("firstPayment");
  });

  it("uses the same SHA-256 event identity for retries of the same product and transaction", () => {
    const expected = `grow-${sha256(`israeli-purchase:${params.product}:${params.transactionId}`)}`;
    const first = buildCapiPurchasePayload(params)!.data[0];
    const retry = buildCapiPurchasePayload({ ...params, paidAt: paidAt + 1000, sum: 2295 })!.data[0];
    expect(first.event_id).toBe(expected);
    expect(first.event_id).toMatch(/^grow-[a-f0-9]{64}$/);
    expect(retry.event_id).toBe(expected);
    expect(first.custom_data.order_id).toBe(expected);
    expect(retry.custom_data.order_id).toBe(expected);
    expect(resolvePurchaseEventId(params, 123)).toBe(expected);
    expect(resolvePurchaseEventId(params, 456)).toBe(expected);
    expect(resolvePurchaseEventId({ ...params, product: "database" })).not.toBe(expected);
    expect(resolvePurchaseEventId({ ...params, transactionId: "987654321012346" })).not.toBe(expected);
  });

  it("keeps the transaction-derived personal event id even when the lead eventId changes", () => {
    const expected = buildCapiPurchasePayload(params)!.data[0].event_id;
    for (const eventId of ["checkout-synthetic-lead-first", "checkout-synthetic-lead-rewritten"]) {
      const explicit = { ...params, eventId };
      expect(resolvePurchaseEventId(explicit)).toBe(expected);
      const event = buildCapiPurchasePayload(explicit)!.data[0];
      expect(event.event_id).toBe(expected);
      expect(event.custom_data.order_id).toBe(expected);
      expect(JSON.stringify(event)).not.toContain(eventId);
    }
  });

  it.each(["database", "guide", "course", "coaching", "coaching_mas", "session",
    "live_event", "live_october", "bundle_tubav", "bundle_new_year", "bundle_november",
    "match_boost", "plus"])("preserves explicit eventId precedence for existing product %s", product => {
    const explicit = { ...params, product, eventId: "checkout-synthetic-shared-event" };
    expect(resolvePurchaseEventId(explicit)).toBe(explicit.eventId);
    const event = buildCapiPurchasePayload(explicit)!.data[0];
    expect(event.event_id).toBe(explicit.eventId);
    expect(event.custom_data.order_id).toBe(explicit.eventId);
    expect(buildCapiPurchasePayload({ ...explicit, transactionId: undefined })!.data[0].event_id)
      .toBe(explicit.eventId);
  });

  it("does not leak raw transaction identities, email, phone or buyer names", () => {
    const payload = buildCapiPurchasePayload(params)!;
    const serialized = JSON.stringify(payload);
    for (const raw of [params.transactionId!, params.email!, params.email.trim(),
      params.email.trim().toLowerCase(), params.phone!, "0501234567", "972501234567",
      params.name!, "Synthetic", "Buyer"]) {
      expect(serialized).not.toContain(raw);
    }
    expect(payload.data[0].user_data).toEqual({
      em: sha256("synthetic.buyer@example.test"),
      ph: sha256("972501234567"),
      fn: sha256("synthetic"),
      ln: sha256("buyer"),
    });
    expect(payload.data[0].custom_data).not.toHaveProperty("transactionId");
  });

  it.each([undefined, 0, -1, NaN, Infinity, -Infinity])(
    "still rejects missing or invalid confirmed charge %s without a list-price fallback",
    sum => {
      expect(buildCapiPurchasePayload({ ...params, sum })).toBeNull();
    },
  );

  it("rejects a runtime string charge rather than coercing it", () => {
    expect(buildCapiPurchasePayload({ ...params, sum: "2550" as unknown as number })).toBeNull();
  });

  it("still rejects an unknown product even with an otherwise valid charge", () => {
    expect(buildCapiPurchasePayload({ ...params, product: "unknown_product" })).toBeNull();
  });

  it("still requires a stable identity and a valid confirmed payment timestamp", () => {
    expect(buildCapiPurchasePayload({ ...params, eventId: undefined, transactionId: undefined })).toBeNull();
    for (const invalidPaidAt of [0, -1, NaN, Infinity]) {
      expect(buildCapiPurchasePayload({ ...params, paidAt: invalidPaidAt })).toBeNull();
    }
  });

  it.each([undefined, "", "12", "1".repeat(31), "transaction-123", " 123456", "123456 ", "123.456"])(
    "requires a canonical personal transactionId (%s), even when a lead eventId is supplied",
    transactionId => {
      expect(buildCapiPurchasePayload({ ...params, transactionId, eventId: "checkout-synthetic-lead" })).toBeNull();
    },
  );

  it.each(["123", "1".repeat(30)])("accepts canonical personal transactionId boundary %s", transactionId => {
    expect(buildCapiPurchasePayload({ ...params, transactionId })).not.toBeNull();
  });
});

describe("personal matchmaking real capiPurchase and delivery queue with mock DB only", () => {
  it.each([2550, 2295, 2251, 2025.90, 2050])(
    "enqueues one encrypted full-charge Purchase of %s in production without contacting Meta",
    async sum => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("JWT_SECRET", "synthetic-personal-matchmaking-capi-test-secret");
      vi.spyOn(Date, "now").mockReturnValue(paidAt);
      const onDuplicateKeyUpdate = vi.fn().mockResolvedValue([{ affectedRows: 1 }]);
      const values = vi.fn().mockReturnValue({ onDuplicateKeyUpdate });
      const pendingLimit = vi.fn().mockResolvedValue([]);
      const selection = {
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ id: 1, enabled: true, enabledAt: paidAt - 60_000 }]),
        orderBy: vi.fn().mockReturnValue({ limit: pendingLimit }),
      };
      const db = { select: vi.fn().mockReturnValue(selection), insert: vi.fn().mockReturnValue({ values }) };
      getDb.mockResolvedValue(db);

      await capiPurchase({ ...params, sum });

      expect(db.insert).toHaveBeenCalledTimes(1);
      expect(values).toHaveBeenCalledTimes(1);
      const row = values.mock.calls[0][0];
      const expectedPayload = buildCapiPurchasePayload({ ...params, sum })!;
      expect(row).toMatchObject({
        product: "personal_matchmaking",
        amountAgorot: Math.round(sum * 100),
        state: "pending",
        eventTime: paidAt,
        eventKey: metaEventKey(expectedPayload.data[0].event_id),
      });
      expect(row.payloadEncrypted).not.toContain(params.transactionId!);
      expect(row.payloadEncrypted).not.toContain(params.email.trim());
      expect(decryptMetaPayload(row.payloadEncrypted)).toEqual(expectedPayload);
      expect(onDuplicateKeyUpdate).toHaveBeenCalledWith({ set: { eventKey: row.eventKey } });
      expect(pendingLimit).toHaveBeenCalledWith(1);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(["development", "test"])("does not queue or send outside production (%s)", async env => {
    vi.stubEnv("NODE_ENV", env);
    await capiPurchase(params);
    expect(getDb).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not queue or send invalid amounts or unknown products in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    await capiPurchase({ ...params, sum: undefined });
    await capiPurchase({ ...params, sum: 0 });
    await capiPurchase({ ...params, product: "unknown_product" });
    await capiPurchase({ ...params, transactionId: undefined, eventId: "checkout-synthetic-lead" });
    await capiPurchase({ ...params, transactionId: "noncanonical-transaction" });
    expect(warning).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(warning.mock.calls)).not.toContain(params.transactionId!);
    expect(JSON.stringify(warning.mock.calls)).not.toContain(params.email.trim());
    expect(getDb).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
