import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MeasurementModule = typeof import("../client/src/lib/personalMatchmakingMeasurement");

const FROZEN_DATE = new Date("2026-12-14T16:00:00.000Z");
const NOW = FROZEN_DATE.getTime();
const DAY_MS = 24 * 60 * 60 * 1_000;
const MARKER_PREFIX = "hilit_verified_click_purchase:";
const CONTENT_NAME = "קליק אישי — מסלול שידוכים אישי";
// Synthetic opaque ID, never a real payment/transaction/customer identifier.
const KNOWN_EVENT_ID = "grow-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
let eventSequence = 0;

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  keys(): string[] {
    return [...this.values.keys()];
  }
}

function syntheticEventId(): string {
  return "grow-" + createHash("sha256")
    .update(`personal-matchmaking-measurement-unit-test-${++eventSequence}`)
    .digest("hex");
}

function confirmedReceipt(overrides: Record<string, unknown> = {}) {
  return {
    status: "confirmed",
    product: "personal_matchmaking",
    currency: "ILS",
    amountAgorot: 202590,
    confirmedAt: NOW,
    purchaseEventId: syntheticEventId(),
    ...overrides,
  };
}

function installWindow(localStorage = new MemoryStorage()) {
  const browser = {
    fbq: vi.fn(),
    dataLayer: [] as Record<string, unknown>[],
    localStorage,
    sessionStorage: new MemoryStorage(),
    location: {
      hostname: "hilitcaspi.com",
      pathname: "/thank-you/personal-matchmaking",
      search: "",
    },
  };
  vi.stubGlobal("window", browser);
  return browser;
}

function purchaseEvents(browser: ReturnType<typeof installWindow>) {
  return browser.dataLayer.filter(event => event.event === "purchase");
}

function marker(channel: "meta" | "ga", eventID: string) {
  return `${MARKER_PREFIX}${channel}:${eventID}`;
}

let measurement: MeasurementModule;
let browser: ReturnType<typeof installWindow>;

beforeEach(async () => {
  // Reset the real module's private Set, never replace validation or analytics helpers.
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(FROZEN_DATE);
  browser = installWindow();
  measurement = await import("../client/src/lib/personalMatchmakingMeasurement");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("verified personal matchmaking purchase measurement (real helpers)", () => {
  it("builds the exact confirmed measurement and preserves the opaque CAPI dedupe eventID", () => {
    const receipt = confirmedReceipt({ purchaseEventId: KNOWN_EVENT_ID });
    expect(measurement.personalMatchmakingMeasurement(receipt)).toEqual({
      eventID: KNOWN_EVENT_ID,
      value: 2025.90,
      currency: "ILS",
      content_name: CONTENT_NAME,
      content_ids: ["personal_matchmaking"],
      content_type: "product",
    });
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(browser.dataLayer).toEqual([]);
  });

  it("sends one trackSingle Purchase only to the Israeli pixel with the receipt's CAPI eventID and actual charge in both Meta and GA", () => {
    const receipt = confirmedReceipt({ purchaseEventId: KNOWN_EVENT_ID });
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(browser.fbq).toHaveBeenCalledWith(
      "trackSingle",
      "1404692968091892",
      "Purchase",
      {
        value: 2025.90,
        currency: "ILS",
        content_name: CONTENT_NAME,
        content_ids: ["personal_matchmaking"],
        content_type: "product",
      },
      { eventID: KNOWN_EVENT_ID },
    );
    expect(purchaseEvents(browser)).toEqual([{
      event: "purchase",
      ecommerce: {
        transaction_id: KNOWN_EVENT_ID,
        currency: "ILS",
        value: 2025.90,
        items: [{
          item_id: "personal_matchmaking_2550",
          item_name: CONTENT_NAME,
          item_category: "matchmaking",
          price: 2025.90,
          currency: "ILS",
          quantity: 1,
        }],
      },
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      utm_content: null,
      utm_term: null,
    }]);
    expect(browser.localStorage.getItem(marker("meta", KNOWN_EVENT_ID))).toBe("1");
    expect(browser.localStorage.getItem(marker("ga", KNOWN_EVENT_ID))).toBe("1");
    // No broad `track`, second pixel, regenerated ID, list-price fallback or rounding.
    expect(browser.fbq.mock.calls.map(call => call[0])).toEqual(["trackSingle"]);
  });

  const rejectedReceipts: [string, () => unknown][] = [
    ["pending receipt", () => confirmedReceipt({ status: "pending" })],
    ["review receipt", () => confirmedReceipt({ status: "review" })],
    ["invalid receipt", () => confirmedReceipt({ status: "invalid" })],
    ["checking receipt", () => confirmedReceipt({ status: "checking" })],
    ["needs-help receipt", () => confirmedReceipt({ status: "needs_help" })],
    ["missing confirmation status", () => confirmedReceipt({ status: undefined })],
    ["SDK success callback", () => ({ success: true, status: "success", paymentStatus: "paid", amount: 2025.90 })],
    ["SDK approved callback", () => ({ statusCode: 2, transactionId: "123456789", transactionToken: "synthetic-sdk-token" })],
    ["URL analytics claim", () => ({ purchase: "success", product: "personal_matchmaking", value: "2025.90", eventID: syntheticEventId() })],
    ["wrong product", () => confirmedReceipt({ product: "database" })],
    ["missing product", () => confirmedReceipt({ product: undefined })],
    ["USD currency", () => confirmedReceipt({ currency: "USD" })],
    ["lowercase currency", () => confirmedReceipt({ currency: "ils" })],
    ["missing currency", () => confirmedReceipt({ currency: undefined })],
    ["zero amount", () => confirmedReceipt({ amountAgorot: 0 })],
    ["negative amount", () => confirmedReceipt({ amountAgorot: -1 })],
    ["amount below production minimum", () => confirmedReceipt({ amountAgorot: 149 })],
    ["amount exactly 150 agorot", () => confirmedReceipt({ amountAgorot: 150 })],
    ["fractional agorot", () => confirmedReceipt({ amountAgorot: 202590.5 })],
    ["numeric string amount", () => confirmedReceipt({ amountAgorot: "202590" })],
    ["missing amount", () => confirmedReceipt({ amountAgorot: undefined })],
    ["null amount", () => confirmedReceipt({ amountAgorot: null })],
    ["NaN amount", () => confirmedReceipt({ amountAgorot: Number.NaN })],
    ["positive infinite amount", () => confirmedReceipt({ amountAgorot: Number.POSITIVE_INFINITY })],
    ["negative infinite amount", () => confirmedReceipt({ amountAgorot: Number.NEGATIVE_INFINITY })],
    ["unsafe integer amount", () => confirmedReceipt({ amountAgorot: Number.MAX_SAFE_INTEGER + 1 })],
    ["missing event ID", () => confirmedReceipt({ purchaseEventId: undefined })],
    ["null event ID", () => confirmedReceipt({ purchaseEventId: null })],
    ["empty event ID", () => confirmedReceipt({ purchaseEventId: "" })],
    ["numeric event ID", () => confirmedReceipt({ purchaseEventId: 123456789 })],
    ["raw transaction identity", () => confirmedReceipt({ purchaseEventId: "grow-123456789" })],
    ["bare SHA without grow prefix", () => confirmedReceipt({ purchaseEventId: "a".repeat(64) })],
    ["wrong event ID prefix", () => confirmedReceipt({ purchaseEventId: "meta-" + "a".repeat(64) })],
    ["short event ID hash", () => confirmedReceipt({ purchaseEventId: "grow-" + "a".repeat(63) })],
    ["long event ID hash", () => confirmedReceipt({ purchaseEventId: "grow-" + "a".repeat(65) })],
    ["uppercase event ID hash", () => confirmedReceipt({ purchaseEventId: "grow-" + "A".repeat(64) })],
    ["non-hex event ID hash", () => confirmedReceipt({ purchaseEventId: "grow-" + "g".repeat(64) })],
    ["whitespace-padded event ID", () => confirmedReceipt({ purchaseEventId: " " + syntheticEventId() })],
    ["missing confirmation time", () => confirmedReceipt({ confirmedAt: undefined })],
    ["null confirmation time", () => confirmedReceipt({ confirmedAt: null })],
    ["zero confirmation time", () => confirmedReceipt({ confirmedAt: 0 })],
    ["negative confirmation time", () => confirmedReceipt({ confirmedAt: -1 })],
    ["string confirmation time", () => confirmedReceipt({ confirmedAt: FROZEN_DATE.toISOString() })],
    ["fractional confirmation time", () => confirmedReceipt({ confirmedAt: NOW - 0.5 })],
    ["NaN confirmation time", () => confirmedReceipt({ confirmedAt: Number.NaN })],
    ["infinite confirmation time", () => confirmedReceipt({ confirmedAt: Number.POSITIVE_INFINITY })],
    ["receipt exactly 24 hours old", () => confirmedReceipt({ confirmedAt: NOW - DAY_MS })],
    ["receipt older than 24 hours", () => confirmedReceipt({ confirmedAt: NOW - DAY_MS - 1 })],
    ["receipt one millisecond in future", () => confirmedReceipt({ confirmedAt: NOW + 1 })],
    ["receipt one minute in future", () => confirmedReceipt({ confirmedAt: NOW + 60_000 })],
    ["undefined receipt", () => undefined],
    ["null receipt", () => null],
    ["primitive receipt", () => "confirmed"],
    ["empty receipt", () => ({})],
    ["array receipt", () => []],
  ];

  it.each(rejectedReceipts)("does not count %s in either Meta or GA", (_name, makeReceipt) => {
    const receipt = makeReceipt();
    expect(measurement.personalMatchmakingMeasurement(receipt)).toBeUndefined();
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(browser.dataLayer).toEqual([]);
    expect(browser.localStorage.keys()).toEqual([]);
  });

  it("does not turn a thank-you URL claim into purchase proof", () => {
    browser.location.search = `?status=confirmed&product=personal_matchmaking&currency=ILS&amountAgorot=202590&purchaseEventId=${syntheticEventId()}&confirmedAt=${NOW}`;
    expect(measurement.trackPersonalMatchmakingPurchase(undefined)).toBe(false);
    expect(measurement.trackPersonalMatchmakingPurchase({ success: true })).toBe(false);
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(browser.dataLayer).toEqual([]);
  });

  it("accepts 151 agorot without rounding or using the catalogue price", () => {
    const receipt = confirmedReceipt({ amountAgorot: 151 });
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(browser.fbq.mock.calls[0][3]).toMatchObject({ value: 1.51, currency: "ILS" });
    expect(purchaseEvents(browser)[0]).toMatchObject({ ecommerce: { value: 1.51, items: [{ price: 1.51 }] } });
  });

  it("accepts a confirmed receipt one millisecond inside the 24-hour window", () => {
    expect(measurement.trackPersonalMatchmakingPurchase(confirmedReceipt({ confirmedAt: NOW - DAY_MS + 1 }))).toBe(true);
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it("re-evaluates freshness at tracking time rather than counting an expired receipt", () => {
    const receipt = confirmedReceipt();
    expect(measurement.personalMatchmakingMeasurement(receipt)).toBeDefined();
    vi.setSystemTime(NOW + DAY_MS);
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(browser.dataLayer).toEqual([]);
  });

  it("honours the measurement function's explicit now argument", () => {
    const receipt = confirmedReceipt({ confirmedAt: NOW - 10 });
    expect(measurement.personalMatchmakingMeasurement(receipt, NOW - 11)).toBeUndefined();
    expect(measurement.personalMatchmakingMeasurement(receipt, NOW - 10)).toBeDefined();
    expect(measurement.personalMatchmakingMeasurement(receipt, NOW - 10 + DAY_MS)).toBeUndefined();
  });

  it("deduplicates repeated calls and effect-style rerenders with newly allocated receipt objects", () => {
    const receipt = confirmedReceipt();
    for (let render = 0; render < 5; render++) {
      expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    }
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it("deduplicates by eventID, not receipt object identity or changed display values", () => {
    const receipt = confirmedReceipt();
    measurement.trackPersonalMatchmakingPurchase(receipt);
    measurement.trackPersonalMatchmakingPurchase({ ...receipt, amountAgorot: 199990 });
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(purchaseEvents(browser)).toHaveLength(1);
    expect(browser.fbq.mock.calls[0][3]).toMatchObject({ value: 2025.90 });
  });

  it("does not suppress a different verified synthetic eventID", () => {
    const first = confirmedReceipt();
    const second = confirmedReceipt();
    expect(first.purchaseEventId).not.toBe(second.purchaseEventId);
    measurement.trackPersonalMatchmakingPurchase(first);
    measurement.trackPersonalMatchmakingPurchase(second);
    expect(browser.fbq).toHaveBeenCalledTimes(2);
    expect(purchaseEvents(browser)).toHaveLength(2);
    expect(browser.fbq.mock.calls.map(call => call[4])).toEqual([
      { eventID: first.purchaseEventId },
      { eventID: second.purchaseEventId },
    ]);
  });

  it("persists durable channel markers and suppresses both events after a module/browser reload", async () => {
    const receipt = confirmedReceipt();
    measurement.trackPersonalMatchmakingPurchase(receipt);
    const durableStorage = browser.localStorage;
    expect(durableStorage.getItem(marker("meta", receipt.purchaseEventId))).toBe("1");
    expect(durableStorage.getItem(marker("ga", receipt.purchaseEventId))).toBe("1");

    vi.resetModules();
    measurement = await import("../client/src/lib/personalMatchmakingMeasurement");
    browser = installWindow(durableStorage);
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(browser.dataLayer).toEqual([]);
  });

  it("respects pre-existing durable markers even without an in-memory history", () => {
    const receipt = confirmedReceipt();
    browser.localStorage.setItem(marker("meta", receipt.purchaseEventId), "1");
    browser.localStorage.setItem(marker("ga", receipt.purchaseEventId), "1");
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(browser.dataLayer).toEqual([]);
  });

  it("keeps Meta and GA deduplication separate when only the Meta marker exists", () => {
    const receipt = confirmedReceipt();
    browser.localStorage.setItem(marker("meta", receipt.purchaseEventId), "1");
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it("keeps Meta and GA deduplication separate when only the GA marker exists", () => {
    const receipt = confirmedReceipt();
    browser.localStorage.setItem(marker("ga", receipt.purchaseEventId), "1");
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(browser.dataLayer).toEqual([]);
  });

  it("counts GA once while fbq is blocked, then sends Meta once with the same CAPI ID when fbq loads", () => {
    const receipt = confirmedReceipt();
    const loadedFbq = browser.fbq;
    Object.defineProperty(browser, "fbq", { configurable: true, writable: true, value: undefined });
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(false);
    expect(purchaseEvents(browser)).toHaveLength(1);
    expect(browser.localStorage.getItem(marker("ga", receipt.purchaseEventId))).toBe("1");
    expect(browser.localStorage.getItem(marker("meta", receipt.purchaseEventId))).toBeNull();
    expect(loadedFbq).not.toHaveBeenCalled();

    browser.fbq = loadedFbq;
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    expect(loadedFbq).toHaveBeenCalledTimes(1);
    expect(loadedFbq.mock.calls[0][4]).toEqual({ eventID: receipt.purchaseEventId });
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it("retains GA dedupe across reload while a previously blocked pixel becomes available", async () => {
    const receipt = confirmedReceipt();
    Object.defineProperty(browser, "fbq", { configurable: true, writable: true, value: undefined });
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(purchaseEvents(browser)).toHaveLength(1);
    const durableStorage = browser.localStorage;

    vi.resetModules();
    measurement = await import("../client/src/lib/personalMatchmakingMeasurement");
    browser = installWindow(durableStorage);
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(browser.fbq.mock.calls[0][4]).toEqual({ eventID: receipt.purchaseEventId });
    expect(browser.dataLayer).toEqual([]);
  });

  it("treats a non-function fbq as unavailable rather than breaking checkout", () => {
    Object.defineProperty(browser, "fbq", { configurable: true, value: {} });
    const receipt = confirmedReceipt();
    expect(() => measurement.trackPersonalMatchmakingPurchase(receipt)).not.toThrow();
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it.each(["property", "methods", "quota"] as const)("storage blocked at %s never breaks checkout and still deduplicates in memory", mode => {
    if (mode === "property") {
      Object.defineProperty(browser, "localStorage", {
        configurable: true,
        get() { throw new Error("Synthetic storage SecurityError"); },
      });
    } else if (mode === "methods") {
      Object.defineProperty(browser, "localStorage", {
        configurable: true,
        value: {
          getItem() { throw new Error("Synthetic read denied"); },
          setItem() { throw new Error("Synthetic write denied"); },
        },
      });
    } else {
      Object.defineProperty(browser, "localStorage", {
        configurable: true,
        value: {
          getItem() { return null; },
          setItem() { throw new Error("Synthetic quota exceeded"); },
        },
      });
    }
    const receipt = confirmedReceipt();
    const originalReceipt = { ...receipt };
    expect(() => measurement.trackPersonalMatchmakingPurchase(receipt)).not.toThrow();
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(purchaseEvents(browser)).toHaveLength(1);
    expect(receipt).toEqual(originalReceipt);
  });

  it("blocked storage plus delayed fbq still results in GA once and Meta once in the same runtime", () => {
    const receipt = confirmedReceipt();
    const loadedFbq = browser.fbq;
    Object.defineProperty(browser, "localStorage", {
      configurable: true,
      get() { throw new Error("Synthetic storage denied"); },
    });
    Object.defineProperty(browser, "fbq", { configurable: true, writable: true, value: undefined });
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(false);
    browser.fbq = loadedFbq;
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    expect(loadedFbq).toHaveBeenCalledTimes(1);
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it("a throwing pixel never escapes, does not mark Meta sent, and still counts GA once", () => {
    const receipt = confirmedReceipt();
    const originalReceipt = { ...receipt };
    browser.fbq.mockImplementation(() => { throw new Error("Synthetic pixel blocked"); });
    expect(() => measurement.trackPersonalMatchmakingPurchase(receipt)).not.toThrow();
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(false);
    expect(browser.localStorage.getItem(marker("meta", receipt.purchaseEventId))).toBeNull();
    expect(browser.localStorage.getItem(marker("ga", receipt.purchaseEventId))).toBe("1");
    expect(purchaseEvents(browser)).toHaveLength(1);
    expect(receipt).toEqual(originalReceipt);

    const recoveredFbq = vi.fn();
    browser.fbq = recoveredFbq;
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(true);
    expect(measurement.trackPersonalMatchmakingPurchase({ ...receipt })).toBe(true);
    expect(recoveredFbq).toHaveBeenCalledTimes(1);
    expect(recoveredFbq.mock.calls[0][4]).toEqual({ eventID: receipt.purchaseEventId });
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it("analytics never mutates the verified receipt or creates another checkout", () => {
    const receipt = Object.freeze(confirmedReceipt());
    const originalReceipt = { ...receipt };
    expect(() => measurement.trackPersonalMatchmakingPurchase(receipt)).not.toThrow();
    expect(receipt).toEqual(originalReceipt);
    expect(browser.fbq).toHaveBeenCalledTimes(1);
    expect(purchaseEvents(browser)).toHaveLength(1);
  });

  it("works safely without window and does not count a server-side render", () => {
    vi.stubGlobal("window", undefined);
    const receipt = confirmedReceipt();
    expect(measurement.personalMatchmakingMeasurement(receipt)).toBeDefined();
    expect(() => measurement.trackPersonalMatchmakingPurchase(receipt)).not.toThrow();
    expect(measurement.trackPersonalMatchmakingPurchase(receipt)).toBe(false);
    expect(browser.fbq).not.toHaveBeenCalled();
    expect(browser.dataLayer).toEqual([]);
  });
});
