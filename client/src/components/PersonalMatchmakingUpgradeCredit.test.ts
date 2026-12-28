import { act, createElement, useState, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GrowWallet from "./GrowWallet";
import PersonalMatchmakingUpgradeCredit from "./PersonalMatchmakingUpgradeCredit";
import { isCheckoutAttemptCompleted, resetCheckoutSafetyForTests } from "../lib/checkoutSafety";
import { isGrowPaymentRendererReady } from "../lib/growSdkReadiness";
import type {
  PersonalMatchmakingQuote,
  PersonalMatchmakingResume,
} from "../lib/personalMatchmakingCheckout";
import {
  SESSION_UPGRADE_OFFERS,
  type SessionUpgradeCode,
} from "@shared/sessionUpgradeOffers";

const mocks = vi.hoisted(() => ({
  quote: vi.fn(),
  resume: vi.fn(),
  validateCoupon: vi.fn(),
  createProcess: vi.fn(),
  saveLead: vi.fn(),
  reportFailure: vi.fn(),
  logStep: vi.fn(),
  checkoutStatus: vi.fn(),
  issueCheckoutIntent: vi.fn(),
  track: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.mock("@/lib/trpc", () => {
  const mutation = (fn: ReturnType<typeof vi.fn>) => ({
    useMutation: () => ({ mutateAsync: fn, mutate: fn }),
  });
  return {
    trpc: {
      coupons: {
        validate: mutation(mocks.validateCoupon),
        saveLead: mutation(mocks.saveLead),
      },
      payment: {
        createProcess: mutation(mocks.createProcess),
        reportFailure: mutation(mocks.reportFailure),
        logStep: mutation(mocks.logStep),
      },
      useUtils: () => ({
        client: {
          personalMatchmaking: {
            quote: { mutate: mocks.quote },
            resumeCheckout: { query: mocks.resume },
          },
          payment: {
            checkoutStatus: { query: mocks.checkoutStatus },
            issueCheckoutIntent: { mutate: mocks.issueCheckoutIntent },
          },
        },
      }),
    },
  };
});
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/ga", () => ({ gaBeginCheckout: vi.fn() }));
vi.mock("@/lib/metaPixel", () => ({ trackInitiateCheckout: vi.fn() }));
vi.mock("@/lib/track", () => ({ track: mocks.track, trackCheckoutStage: vi.fn() }));
vi.mock("@/lib/applePaySdk", () => ({
  preloadApplePaySDKScript: () => Promise.resolve(),
}));
vi.mock("@/lib/purchaseTracking", () => ({
  getMetaBrowserIdentifiers: () => ({}),
  rememberPurchaseTrackingToken: vi.fn(),
}));
vi.mock("@/lib/acquisitionTracking", () => ({
  getFirstTouchAcquisition: () => undefined,
  getLastUtmAcquisition: () => undefined,
}));
// Exercise the reopened path synthetically without changing the production hold.
vi.mock("@shared/growApiSecurity", () => ({
  GROW_API_CHECKOUT_SUSPENDED: false,
  GROW_API_SUSPENSION_MESSAGE: "synthetic hold",
}));

const NOW = Date.UTC(2026, 11, 17, 20, 30);
const ATTEMPT = "11111111-1111-4111-8111-111111111111";
const BUYER = {
  prefillName: "Synthetic Buyer",
  prefillEmail: "synthetic@example.test",
  prefillPhone: "0500000000",
};
const UPGRADE_ROWS = [
  {
    code: "MATCH500" as const,
    credit: 50000,
    discount: 20500,
    amount: 184500,
    display: "1,845.00 ₪",
    label: "קיזוז פגישת ההיכרות",
    creditDisplay: "−500.00 ₪",
    discountDisplay: "−205.00 ₪",
  },
  {
    code: "MATCH800" as const,
    credit: 80000,
    discount: 17500,
    amount: 157500,
    display: "1,575.00 ₪",
    label: "קיזוז הפגישה והמאגר יחד",
    creditDisplay: "−800.00 ₪",
    discountDisplay: "−175.00 ₪",
  },
];
function quote(
  overrides: Partial<PersonalMatchmakingQuote> = {}
): PersonalMatchmakingQuote {
  return {
    amountAgorot: 255000,
    baseAgorot: 255000,
    databaseCreditAgorot: 0,
    launchDiscountAgorot: 0,
    proposalTarget: 5,
    priorityMeeting: false,
    launchActive: false,
    quoteToken: "synthetic-server-quote",
    expiresAt: Date.now() + 60000,
    requiresIdentityVerification: false,
    ...overrides,
  };
}
let root: Root;
let host: HTMLDivElement;
let providerRoot: HTMLDivElement;
let forbiddenNetwork: ReturnType<typeof vi.fn>;
let provider: NonNullable<Window["growPayment"]>;
let providerEvents: any;
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  forbiddenNetwork = vi.fn(() => {
    throw new Error("Network forbidden in synthetic rendered checkout tests");
  });
  vi.stubGlobal("fetch", forbiddenNetwork);
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(
    forbiddenNetwork
  );
  window.sessionStorage.clear();
  resetCheckoutSafetyForTests();
  window.history.replaceState(null, "", "/personal-matchmaking");
  providerEvents = undefined;
  provider = {
    init: vi.fn(async config => {
      expect(Object.keys(config).sort()).toEqual(["environment", "events", "version"]);
      expect(config.environment).toBe("PRODUCTION");
      expect(config.version).toBe(1);
      providerEvents = config.events;
    }),
    renderPaymentOptions: vi.fn(auth => {
      expect(auth).toMatch(/^synthetic-(new|original)-auth$/);
    }),
  };
  window.growPayment = provider;
  providerRoot = document.createElement("div");
  providerRoot.id = "Gr0W8-wallet-root";
  document.body.appendChild(providerRoot);
  mocks.quote.mockResolvedValue(quote());
  mocks.saveLead.mockResolvedValue({});
  mocks.checkoutStatus.mockImplementation(async input => {
    expect(input).toEqual({ trackingToken: "a".repeat(64), processToken: "synthetic-new-process", expectedProduct: "personal_matchmaking" });
    return { status: "pending" };
  });
  mocks.issueCheckoutIntent.mockImplementation(async input => {
    expect(input).toMatchObject({ product: "personal_matchmaking", email: BUYER.prefillEmail,
      checkoutAttemptId: expect.any(String), quoteToken: "synthetic-server-quote" });
    return { paymentIntent: "synthetic-hmac-capability" };
  });
  mocks.createProcess.mockResolvedValue({
    authCode: "synthetic-new-auth",
    processToken: "synthetic-new-process",
    purchaseTrackingToken: "a".repeat(64),
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  providerRoot.remove();
  expect(forbiddenNetwork).not.toHaveBeenCalled();
  expect(document.querySelector("script[data-grow-sdk]")).toBeNull();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetCheckoutSafetyForTests();
  delete window.growPayment;
});
async function renderWallet(
  props: Partial<ComponentProps<typeof GrowWallet>> = {}
) {
  await act(async () =>
    root.render(
      createElement(GrowWallet, {
        product: "personal_matchmaking",
        keepDetailsVisible: true,
        ...BUYER,
        ...props,
      })
    )
  );
}
async function quoteReady() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}
const summary = () =>
  host.querySelector<HTMLElement>(
    '[data-testid="personal-matchmaking-total"]'
  )!;
const pay = () =>
  host.querySelector<HTMLButtonElement>(".grow-wallet-container > button")!;
const field = (kind: string) =>
  host.querySelector<HTMLInputElement>(`input[id^="gw-${kind}-"]`)!;
async function click(selector: string) {
  const target = host.querySelector<HTMLElement>(selector);
  expect(target, selector).not.toBeNull();
  await act(async () => target!.click());
}
async function fill(kind: string, value: string) {
  const input = field(kind);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function openPayment() {
  await act(async () => {
    pay().click();
    await vi.advanceTimersByTimeAsync(1200);
  });
}

describe("actual rendered MATCH upgrade quote summary", () => {
  it.each(UPGRADE_ROWS)(
    "shows server-priced $code, exclusive credit then additional 10%, not launch",
    async row => {
      mocks.quote.mockResolvedValue(
        quote({
          amountAgorot: row.amount,
          databaseCreditAgorot: row.credit,
          launchDiscountAgorot: row.discount,
        })
      );
      await renderWallet({
        prefillCoupon: row.code,
        personalMatchmakingLaunchRequested: true,
      });
      await quoteReady();
      expect(summary().textContent).toContain(row.label);
      expect(summary().textContent).toContain(row.creditDisplay);
      const discountLine = Array.from(
        summary().querySelectorAll("dl > div")
      ).find(line => line.textContent!.includes("10% הנחה נוספת על היתרה"))!;
      expect(discountLine).toBeDefined();
      expect(discountLine.textContent).toContain(row.discountDisplay);
      expect(
        summary().querySelector("dl > div:last-child dd")!.textContent
      ).toBe(row.display);
      expect(summary().querySelector("del")!.textContent).toBe("2,550.00 ₪");
      expect(summary().textContent).toContain("הגישה למאגר כלולה במסלול");
      expect(host.textContent).not.toMatch(/השקה|14\.12|CLICK10|DATABASE10/);
      expect(field("coupon").value).toBe(row.code);
      expect(mocks.quote).toHaveBeenCalledOnce();
      expect(mocks.quote).toHaveBeenCalledWith(
        expect.objectContaining({
          couponCode: row.code,
          launchRequested: false,
        })
      );
      expect(mocks.validateCoupon).not.toHaveBeenCalled();
      expect(pay().disabled).toBe(true); // Age consent still required.
      await click('[role="checkbox"][id^="gw-age-"]');
      expect(pay().disabled).toBe(false);
      await openPayment();
      expect(mocks.createProcess).toHaveBeenCalledOnce();
      expect(mocks.createProcess).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentIntent: "synthetic-hmac-capability",
          couponCode: row.code,
          quoteToken: "synthetic-server-quote",
        })
      );
      expect(mocks.createProcess.mock.calls[0][0]).not.toHaveProperty(
        "amountAgorot"
      );
      expect(provider.renderPaymentOptions).toHaveBeenCalledWith(
        "synthetic-new-auth"
      );
    }
  );

  it("uses an immutable server amount rather than deriving it from displayed discounts", async () => {
    mocks.quote.mockResolvedValue(
      quote({
        amountAgorot: 184499,
        databaseCreditAgorot: 50000,
        launchDiscountAgorot: 20500,
      })
    );
    await renderWallet({ prefillCoupon: "MATCH500" });
    await quoteReady();
    expect(summary().querySelector("dl > div:last-child dd")!.textContent).toBe(
      "1,844.99 ₪"
    );
  });

  it.each(UPGRADE_ROWS)(
    "preserves original zero-discount legacy $code resume after the quote display expires",
    async row => {
      const oldAmount = row.code === "MATCH500" ? 205000 : 175000;
      const resume: PersonalMatchmakingResume = {
        attemptId: ATTEMPT,
        fullName: BUYER.prefillName,
        email: BUYER.prefillEmail,
        phone: BUYER.prefillPhone,
        couponCode: row.code,
        authCode: "synthetic-original-auth",
        processToken: "synthetic-original-process",
        purchaseTrackingToken: "b".repeat(64),
        quote: quote({
          quoteToken: "resume-only",
          databaseCreditAgorot: row.credit,
          amountAgorot: oldAmount,
        }),
      };
      mocks.resume.mockResolvedValue(resume);
      await renderWallet({
        prefillCoupon: row.code,
        personalMatchmakingResume: resume,
        showCoupon: false,
      });
      const display = row.code === "MATCH500" ? "2,050.00 ₪" : "1,750.00 ₪";
      expect(
        summary().querySelector("dl > div:last-child dd")!.textContent
      ).toBe(display);
      expect(summary().textContent).toContain(row.creditDisplay);
      expect(host.textContent).not.toMatch(/10%|השקה|CLICK10|DATABASE10/);
      expect(field("email").disabled).toBe(true);
      await click('[role="checkbox"][id^="gw-age-"]');
      await openPayment();
      expect(provider.renderPaymentOptions).toHaveBeenCalledWith(
        "synthetic-original-auth"
      );
      expect(mocks.resume).toHaveBeenCalledOnce();
      expect(mocks.quote).not.toHaveBeenCalled();
      expect(mocks.saveLead).not.toHaveBeenCalled();
      expect(mocks.createProcess).not.toHaveBeenCalled();
      expect(mocks.issueCheckoutIntent).not.toHaveBeenCalled();
      await act(async () => providerEvents.onClose());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(61000);
      });
      expect(
        summary().querySelector("dl > div:last-child dd")!.textContent
      ).toBe(display);
      expect(host.textContent).not.toMatch(/10%|השקה/);
    }
  );

  it("keeps standard DATABASE299 at 2,251 ₪ without claiming the MATCH additional discount", async () => {
    mocks.quote.mockResolvedValue(
      quote({ amountAgorot: 225100, databaseCreditAgorot: 29900 })
    );
    await renderWallet({ prefillCoupon: "DATABASE299" });
    await quoteReady();
    expect(summary().textContent).toContain("קיזוז מאגר במסגרת ההטבה");
    expect(summary().textContent).toContain("−299.00 ₪");
    expect(summary().querySelector("dl > div:last-child dd")!.textContent).toBe(
      "2,251.00 ₪"
    );
    expect(summary().textContent).not.toMatch(/10%|השקה/);
    expect(mocks.quote).toHaveBeenCalledWith(
      expect.objectContaining({
        couponCode: "DATABASE299",
        launchRequested: false,
      })
    );
    expect(mocks.validateCoupon).not.toHaveBeenCalled();
  });

  it("retains launch labels for an actual active non-MATCH quote", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 8, 12));
    mocks.quote.mockResolvedValue(
      quote({
        amountAgorot: 202590,
        databaseCreditAgorot: 29900,
        launchDiscountAgorot: 22510,
        launchActive: true,
      })
    );
    await renderWallet({ prefillCoupon: "DATABASE10" });
    await quoteReady();
    expect(summary().textContent).toContain("10% הנחת השקה על היתרה");
    expect(summary().textContent).toContain("הטבות ההשקה בתוקף עד");
    expect(summary().textContent).not.toContain("10% הנחה נוספת על היתרה");
    expect(summary().querySelector("dl > div:last-child dd")!.textContent).toBe(
      "2,025.90 ₪"
    );
  });
});

describe("actual rendered upgrade credit CTA with the existing mounted wallet", () => {
  it("explains credit then 10%, includes database, and replaces the single code without resetting identity or consent", async () => {
    const onSelect = vi.fn();
    function Checkout() {
      const [selectedCoupon, setSelectedCoupon] =
        useState<string>("DATABASE299");
      return createElement(
        "div",
        null,
        createElement(PersonalMatchmakingUpgradeCredit, {
          selectedCoupon,
          onSelect: (code: SessionUpgradeCode) => {
            onSelect(code);
            setSelectedCoupon(code);
          },
        }),
        createElement(GrowWallet, {
          product: "personal_matchmaking",
          prefillCoupon: selectedCoupon,
          keepDetailsVisible: true,
        })
      );
    }
    mocks.quote.mockImplementation(async input => {
      const offer =
        SESSION_UPGRADE_OFFERS[input.couponCode as SessionUpgradeCode];
      return offer
        ? quote({
            amountAgorot: offer.amountAgorot,
            databaseCreditAgorot: offer.creditAgorot,
            launchDiscountAgorot: offer.discountAgorot,
          })
        : quote();
    });
    await act(async () => root.render(createElement(Checkout)));
    const credit = host.querySelector<HTMLDetailsElement>(
      '[data-testid="pm-upgrade-credit"]'
    )!;
    expect(credit.open).toBe(false);
    await click('[data-testid="pm-upgrade-credit"] summary');
    expect(credit.open).toBe(true);
    expect(credit.textContent).toContain("ואז 10% נוספים על היתרה");
    expect(credit.textContent).toContain(
      "הכניסה למאגר כלולה במסלול ללא תשלום נוסף"
    );
    expect(credit.textContent).toContain("1,845 ₪ במקום 2,550 ₪");
    expect(credit.textContent).toContain("1,575 ₪ במקום 2,550 ₪");
    expect(credit.querySelectorAll("del")).toHaveLength(2);
    expect(credit.textContent).not.toMatch(
      /השקה|CLICK10|DATABASE10|2,050|1,750/
    );
    await fill("name", "Edited Synthetic Buyer");
    await fill("email", "edited@example.test");
    await fill("phone", "0520000000");
    await click('[role="checkbox"][id^="gw-age-"]');
    const existingEmail = field("email");
    for (const row of UPGRADE_ROWS) {
      await click(`[data-testid="pm-upgrade-${row.code.toLowerCase()}"]`);
      expect(onSelect).toHaveBeenLastCalledWith(row.code);
      expect(field("coupon").value).toBe(row.code);
      expect(field("name").value).toBe("Edited Synthetic Buyer");
      expect(field("email")).toBe(existingEmail);
      expect(field("email").value).toBe("edited@example.test");
      expect(field("phone").value).toBe("0520000000");
      expect(
        host
          .querySelector('[role="checkbox"][id^="gw-age-"]')!
          .getAttribute("aria-checked")
      ).toBe("true");
      expect(credit.querySelector('[role="status"]')!.textContent).toContain(
        "הועבר לשדה הקופון"
      );
      await quoteReady();
      expect(mocks.quote).toHaveBeenLastCalledWith(
        expect.objectContaining({
          email: "edited@example.test",
          couponCode: row.code,
          launchRequested: false,
        })
      );
      expect(
        summary().querySelector("dl > div:last-child dd")!.textContent
      ).toBe(row.display);
      expect(host.textContent).not.toMatch(/השקה|CLICK10|DATABASE10/);
    }
    expect(onSelect.mock.calls).toEqual([["MATCH500"], ["MATCH800"]]);
    expect(mocks.createProcess).not.toHaveBeenCalled();
    expect(mocks.validateCoupon).not.toHaveBeenCalled();
  });
});

const SDK_SUCCESS = { status: 1, data: { confirmation_number: "123456" } };
const confirmedPayment = (overrides: Record<string, unknown> = {}) => ({
  status: "confirmed", product: "personal_matchmaking", amountAgorot: 184500,
  currency: "ILS", confirmedAt: Date.now(), ...overrides,
});
const exactPersonalStatusInput = {
  trackingToken: "a".repeat(64), processToken: "synthetic-new-process", expectedProduct: "personal_matchmaking",
};
async function callbackPayment(props: Partial<ComponentProps<typeof GrowWallet>> = {}) {
  await renderWallet(props);
  await quoteReady();
  await click('[role="checkbox"][id^="gw-age-"]');
  await openPayment();
  expect(providerEvents).toBeDefined();
  expect(provider.renderPaymentOptions).toHaveBeenCalledOnce();
}
async function sdkEvent(name: string, response: unknown = SDK_SUCCESS) {
  await act(async () => providerEvents[name](response));
}
async function advancePayment(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
function assertNoDuplicateProcess() {
  expect(pay().disabled).toBe(true);
  expect(host.querySelector('[data-testid="personal-checkout-retry"]')).toBeNull();
  expect(mocks.createProcess).toHaveBeenCalledOnce();
  expect(provider.renderPaymentOptions).toHaveBeenCalledOnce();
}

describe("official SDK public contract", () => {
  it("requires only public init + render, not retired loader globals", () => {
    expect(isGrowPaymentRendererReady({ growPayment: { init: () => {}, renderPaymentOptions: () => {} } })).toBe(true);
    expect(isGrowPaymentRendererReady({})).toBe(false);
    expect(isGrowPaymentRendererReady({ growPayment: { renderPaymentOptions: () => {} } })).toBe(false);
    expect(isGrowPaymentRendererReady({ growPayment: { init: () => {} } })).toBe(false);
    expect(isGrowPaymentRendererReady({ growPayment: { init: 1, renderPaymentOptions: () => {} } })).toBe(false);
    const hostWithBrokenPrivateSignals = { growPayment: provider,
      get growRuntime() { throw new Error("retired private signal must not be read"); },
      get __growServicesLoaded() { throw new Error("retired private signal must not be read"); } };
    expect(isGrowPaymentRendererReady(hostWithBrokenPrivateSignals)).toBe(true);
  });

  it("opens via official void init/render without requiring an old loader DOM root or updateEvents", async () => {
    providerRoot.remove();
    provider.init = vi.fn(config => { providerEvents = config.events; });
    await callbackPayment();
    expect(window).not.toHaveProperty("growRuntime");
    expect(window).not.toHaveProperty("__growServicesLoaded");
    expect(provider).not.toHaveProperty("updateEvents");
    expect(pay().textContent).toContain("התשלום פתוח");
    await advancePayment(45000);
    expect(provider.renderPaymentOptions).toHaveBeenCalledOnce();
    expect(mocks.createProcess).toHaveBeenCalledOnce();
  });

  it("bounds hung init before authorization/provider creation and does not auto retry", async () => {
    provider.init = vi.fn(() => new Promise<void>(() => {}));
    await renderWallet();
    await quoteReady();
    await click('[role="checkbox"][id^="gw-age-"]');
    await openPayment();
    await advancePayment(36000);
    expect(pay().textContent).not.toContain("מכינים תשלום");
    expect(provider.init).toHaveBeenCalledOnce();
    expect(mocks.issueCheckoutIntent).not.toHaveBeenCalled();
    expect(mocks.createProcess).not.toHaveBeenCalled();
    expect(provider.renderPaymentOptions).not.toHaveBeenCalled();
  });

  it("bounds a hung public render, reconciles and never redraws or creates again", async () => {
    provider.renderPaymentOptions = vi.fn(() => new Promise<void>(() => {}));
    await callbackPayment();
    await advancePayment(100000);
    assertNoDuplicateProcess();
    expect(mocks.checkoutStatus).toHaveBeenCalledTimes(30);
    expect(pay().textContent).toContain("מצב התשלום דורש בדיקה");
  });
});

describe("rendered SDK success is a hint, not an authoritative purchase", () => {
  it.each([SDK_SUCCESS, { status: "1", data: { confirmation_number: "123456" } }, {}, undefined])(
    "never calls purchase/fulfillment callbacks from browser success %j", async response => {
      const measurePurchase = vi.fn();
      const paymentOnly = vi.fn();
      await callbackPayment({ onSuccess: measurePurchase, onPaymentConfirmed: paymentOnly });
      await sdkEvent("onSuccess", response);
      assertNoDuplicateProcess();
      expect(mocks.checkoutStatus).toHaveBeenCalledOnce();
      expect(mocks.checkoutStatus).toHaveBeenCalledWith(exactPersonalStatusInput);
      expect(measurePurchase).not.toHaveBeenCalled();
      expect(paymentOnly).not.toHaveBeenCalled();
      const attemptId = mocks.createProcess.mock.calls[0][0].checkoutAttemptId;
      expect(isCheckoutAttemptCompleted(attemptId)).toBe(false);
      await sdkEvent("onClose");
      await sdkEvent("onCancel");
      await sdkEvent("onFailure", { message: "declined" });
      await advancePayment(61000);
      expect(mocks.checkoutStatus).toHaveBeenCalledTimes(30);
      expect(measurePurchase).not.toHaveBeenCalled();
      assertNoDuplicateProcess();
      expect(isCheckoutAttemptCompleted(attemptId)).toBe(false);
      await act(async () => pay().click());
      assertNoDuplicateProcess();
    }
  );

  it("waits for exact server proof then calls the captured callbacks once with server-only amount", async () => {
    const measurePurchase = vi.fn();
    const paymentOnly = vi.fn();
    mocks.checkoutStatus.mockImplementationOnce(async input => {
      expect(input).toEqual(exactPersonalStatusInput);
      return { status: "pending" };
    }).mockImplementation(async input => {
      expect(input).toEqual(exactPersonalStatusInput);
      return confirmedPayment();
    });
    await callbackPayment({ prefillCoupon: "MATCH500", onSuccess: measurePurchase, onPaymentConfirmed: paymentOnly });
    await sdkEvent("onSuccess", { ...SDK_SUCCESS, sum: 1, serverVerified: true });
    expect(measurePurchase).not.toHaveBeenCalled();
    assertNoDuplicateProcess();
    const newerCallback = vi.fn();
    await renderWallet({ prefillCoupon: "MATCH500", onSuccess: newerCallback });
    await advancePayment(2000);
    expect(measurePurchase).toHaveBeenCalledOnce();
    expect(measurePurchase).toHaveBeenCalledWith({ status: 1, serverVerified: true, paymentConfirmed: true,
      product: "personal_matchmaking", amountAgorot: 184500, currency: "ILS", confirmedAt: Date.now() }, "MATCH500");
    expect(paymentOnly).toHaveBeenCalledOnce();
    expect(newerCallback).not.toHaveBeenCalled();
    expect(pay().textContent).toContain("התשלום אושר מול האתר");
    expect(isCheckoutAttemptCompleted(mocks.createProcess.mock.calls[0][0].checkoutAttemptId)).toBe(true);
    await sdkEvent("onSuccess");
    await sdkEvent("onFailure", { message: "late" });
    await sdkEvent("onTimeout");
    await sdkEvent("onClose");
    expect(measurePurchase).toHaveBeenCalledOnce();
    expect(mocks.checkoutStatus).toHaveBeenCalledTimes(2);
  });

  it.each(["review", "invalid", "unavailable"])("keeps %s unknown without a new process or purchase", async status => {
    const purchase = vi.fn();
    mocks.checkoutStatus.mockResolvedValue({ status });
    await callbackPayment({ onSuccess: purchase });
    await sdkEvent("onSuccess");
    await advancePayment(61000);
    expect(mocks.checkoutStatus).toHaveBeenCalledOnce();
    expect(purchase).not.toHaveBeenCalled();
    assertNoDuplicateProcess();
    expect(pay().textContent).toContain("מצב התשלום דורש בדיקה");
  });

  it.each([
    { product: "guide" }, { currency: "USD" }, { amountAgorot: 0 }, { amountAgorot: 1.5 },
    { amountAgorot: "184500" }, { confirmedAt: 0 }, { confirmedAt: NOW + 1000000 }, { confirmedAt: "123" },
  ])("rejects malformed/wrong confirmation %j", async changed => {
    const purchase = vi.fn();
    mocks.checkoutStatus.mockResolvedValue(confirmedPayment(changed));
    await callbackPayment({ onSuccess: purchase });
    await sdkEvent("onSuccess");
    expect(mocks.checkoutStatus).toHaveBeenCalledOnce();
    expect(purchase).not.toHaveBeenCalled();
    assertNoDuplicateProcess();
  });

  it("bounds never-settling status queries and ignores their eventual confirmation", async () => {
    const purchase = vi.fn();
    const replies: Array<(value: unknown) => void> = [];
    mocks.checkoutStatus.mockImplementation(input => {
      expect(input).toEqual(exactPersonalStatusInput);
      return new Promise(resolve => { replies.push(resolve); });
    });
    await callbackPayment({ onSuccess: purchase });
    await sdkEvent("onSuccess");
    await advancePayment(61000);
    expect(mocks.checkoutStatus).toHaveBeenCalledTimes(9);
    expect(pay().textContent).toContain("מצב התשלום דורש בדיקה");
    assertNoDuplicateProcess();
    await act(async () => replies.forEach(resolve => resolve(confirmedPayment())));
    expect(purchase).not.toHaveBeenCalled();
    assertNoDuplicateProcess();
  });

  it("allows only a bounded read-only recheck of the same process after exhaustion", async () => {
    const purchase = vi.fn();
    await callbackPayment({ onSuccess: purchase });
    await sdkEvent("onSuccess");
    await advancePayment(61000);
    mocks.checkoutStatus.mockImplementation(async input => {
      expect(input).toEqual(exactPersonalStatusInput);
      return confirmedPayment();
    });
    const recheck = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "בדיקת אישור התשלום בלבד")!;
    await act(async () => recheck.click());
    expect(purchase).toHaveBeenCalledOnce();
    expect(mocks.checkoutStatus).toHaveBeenCalledTimes(31);
    expect(mocks.createProcess).toHaveBeenCalledOnce();
    expect(mocks.issueCheckoutIntent).toHaveBeenCalledOnce();
  });

  it("ignores delayed server proof after unmount", async () => {
    const purchase = vi.fn();
    let finish!: (value: unknown) => void;
    mocks.checkoutStatus.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await callbackPayment({ onSuccess: purchase });
    await sdkEvent("onSuccess");
    await act(async () => root.unmount());
    await act(async () => finish(confirmedPayment()));
    expect(purchase).not.toHaveBeenCalled();
    expect(isCheckoutAttemptCompleted(mocks.createProcess.mock.calls[0][0].checkoutAttemptId)).toBe(false);
    root = createRoot(host); // Keep common cleanup valid after deliberate unmount.
  });

  it("TEST1 never fulfills, measures, terminalizes or offers another diagnostic charge", async () => {
    const measurePurchase = vi.fn();
    const paymentOnly = vi.fn();
    mocks.validateCoupon.mockResolvedValue({ valid: true, code: "TEST1", fixedPrice: 1 });
    mocks.issueCheckoutIntent.mockResolvedValue({ paymentIntent: "synthetic-test-capability" });
    await callbackPayment({ product: "guide", prefillCoupon: "TEST1", onSuccess: measurePurchase, onPaymentConfirmed: paymentOnly });
    await sdkEvent("onSuccess");
    await advancePayment(61000);
    expect(mocks.checkoutStatus).not.toHaveBeenCalled();
    expect(mocks.saveLead).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(measurePurchase).not.toHaveBeenCalled();
    expect(paymentOnly).not.toHaveBeenCalled();
    expect(isCheckoutAttemptCompleted(mocks.createProcess.mock.calls[0][0].checkoutAttemptId)).toBe(false);
    expect(host.textContent).not.toContain("הכנת בדיקה חדשה");
    expect(mocks.toast.message).toHaveBeenCalledWith(expect.stringContaining("לא הופעל שירות ולא נשלחה התאמה"));
    assertNoDuplicateProcess();
  });

  it("Boost confirmation callbacks carry payment-only proof, not a dispatch or retained-credit promise", async () => {
    const legacyPaymentCallback = vi.fn();
    const paymentOnly = vi.fn();
    mocks.issueCheckoutIntent.mockImplementation(async input => {
      expect(input).toMatchObject({ product: "match_boost", boostMatchId: 123, personalToken: "synthetic-personal-token" });
      return { paymentIntent: "synthetic-boost-capability" };
    });
    mocks.checkoutStatus.mockImplementation(async input => {
      expect(input).toEqual({ ...exactPersonalStatusInput, expectedProduct: "match_boost" });
      return confirmedPayment({ product: "match_boost", amountAgorot: 1990 });
    });
    await callbackPayment({ product: "match_boost", boostMatchId: 123, personalToken: "synthetic-personal-token",
      onSuccess: legacyPaymentCallback, onPaymentConfirmed: paymentOnly });
    await sdkEvent("onSuccess");
    expect(legacyPaymentCallback).toHaveBeenCalledOnce();
    expect(paymentOnly).toHaveBeenCalledOnce();
    expect(paymentOnly).toHaveBeenCalledWith(expect.objectContaining({ paymentConfirmed: true,
      serverVerified: true, product: "match_boost", amountAgorot: 1990, boostFulfillment: "unknown" }), undefined);
    expect(legacyPaymentCallback.mock.calls).toEqual(paymentOnly.mock.calls);
    expect(paymentOnly.mock.calls[0][0]).not.toHaveProperty("boostSent");
    expect(paymentOnly.mock.calls[0][0]).not.toHaveProperty("creditRetained");
    expect(pay().textContent).toContain("מצב ה־Boost נבדק בנפרד");
    expect(mocks.toast.success).toHaveBeenCalledWith(expect.stringContaining("שליחת ה־Boost או שמירת הקרדיט עדיין דורש בדיקה"));
    expect(host.textContent).not.toContain("נשלחה לשני הצדדים");
  });
});

describe("immutable attempt and bounded readiness guards", () => {
  it("late success from the same process during reopen stops the draw and reconciles, without new creation", async () => {
    const purchase = vi.fn();
    await callbackPayment({ onSuccess: purchase });
    const originalEvents = providerEvents;
    await sdkEvent("onClose");
    let finishInit!: () => void;
    provider.init = vi.fn(config => {
      providerEvents = config.events;
      return new Promise<void>(resolve => { finishInit = resolve; });
    });
    await act(async () => pay().click());
    expect(pay().textContent).toContain("מכינים תשלום");
    await act(async () => originalEvents.onSuccess(SDK_SUCCESS));
    await act(async () => finishInit());
    expect(mocks.checkoutStatus).toHaveBeenCalledOnce();
    expect(mocks.checkoutStatus).toHaveBeenCalledWith(exactPersonalStatusInput);
    expect(purchase).not.toHaveBeenCalled();
    assertNoDuplicateProcess();
    await advancePayment(61000);
    assertNoDuplicateProcess();
  });

  it("missing exact tracking proof cannot fall back to SDK data or another checkout", async () => {
    const purchase = vi.fn();
    mocks.createProcess.mockResolvedValue({ authCode: "synthetic-new-auth", processToken: "synthetic-new-process" });
    await callbackPayment({ onSuccess: purchase });
    await sdkEvent("onSuccess", { ...SDK_SUCCESS, purchaseTrackingToken: "b".repeat(64), processToken: "other-process" });
    await advancePayment(61000);
    expect(mocks.checkoutStatus).not.toHaveBeenCalled();
    expect(purchase).not.toHaveBeenCalled();
    assertNoDuplicateProcess();
  });

  it("transport errors exhaust at 30 queries and never become proof of failure or retry permission", async () => {
    const purchase = vi.fn();
    mocks.checkoutStatus.mockImplementation(async input => {
      expect(input).toEqual(exactPersonalStatusInput);
      throw new Error("synthetic transport failure");
    });
    await callbackPayment({ onSuccess: purchase });
    await sdkEvent("onSuccess");
    await advancePayment(61000);
    expect(mocks.checkoutStatus).toHaveBeenCalledTimes(30);
    expect(purchase).not.toHaveBeenCalled();
    assertNoDuplicateProcess();
  });

  it("readiness loss after public init is bounded before issuing HMAC capability or creating a process", async () => {
    provider.init = vi.fn(config => {
      providerEvents = config.events;
      (provider as any).renderPaymentOptions = undefined;
    });
    await renderWallet();
    await quoteReady();
    await click('[role="checkbox"][id^="gw-age-"]');
    await openPayment();
    await advancePayment(36000);
    expect(mocks.issueCheckoutIntent).not.toHaveBeenCalled();
    expect(mocks.createProcess).not.toHaveBeenCalled();
    expect(pay().textContent).not.toContain("מכינים תשלום");
  });

  it("preserves server-only personal 1–5 installment configuration and does not send a client amount or installment override", async () => {
    await callbackPayment();
    expect(summary().textContent).toContain("אפשר לשלם בעד 5 תשלומים");
    expect(mocks.createProcess.mock.calls[0][0]).not.toHaveProperty("amountAgorot");
    expect(mocks.createProcess.mock.calls[0][0]).not.toHaveProperty("paymentNum");
    expect(mocks.createProcess.mock.calls[0][0]).not.toHaveProperty("maxPaymentNum");
    expect(mocks.createProcess.mock.calls[0][0]).toMatchObject({ quoteToken: "synthetic-server-quote", paymentIntent: "synthetic-hmac-capability" });
  });
});
