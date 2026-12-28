// @vitest-environment jsdom
/**
 * Mount the actual GrowWallet with React 19's real hooks/effects and the actual
 * interest form under an explicitly injected true TEST policy, independently
 * of authorized production reopening. Only tRPC/analytics boundaries are
 * synthetic; SDK loaders, identity, resume validators and storage remain real.
 * No application server, database, provider or customer messaging is contacted.
 * Layout is verified separately in isolated Chromium; jsdom cannot prove pixels.
 */
import * as React from "react";
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; input: unknown }>,
  network: vi.fn(() => { throw new Error("External networking forbidden in isolated wallet QA"); }),
  analytics: vi.fn(),
}));
vi.mock("../shared/growApiSecurity", async importOriginal => {
  const actual = await importOriginal<typeof import("../shared/growApiSecurity")>();
  return {
    ...actual,
    GROW_API_CHECKOUT_SUSPENDED: true,
    // Override the function as well: its original closure captures production policy.
    getGrowApiCheckoutAvailability: () => ({ available: false, reason: "provider_security_review", message: actual.GROW_API_SUSPENSION_MESSAGE }),
  };
});
vi.mock("../client/src/lib/trpc", () => {
  const call = (path: string) => (input: unknown) => {
    boundary.calls.push({ path, input });
    // Synthetic results keep a regression observable without any live backend.
    if (path === "coupons.validate") return Promise.resolve({ valid: true, code: "TEST1", fixedPrice: 1 });
    if (path === "personalMatchmaking.quote") return Promise.resolve({
      amountAgorot: 229500, baseAgorot: 255000, databaseCreditAgorot: 0,
      launchDiscountAgorot: 25500, proposalTarget: 6, priorityMeeting: true,
      launchActive: false, quoteToken: "synthetic-only", expiresAt: Date.now() + 60000,
    });
    return Promise.resolve({ status: "pending" });
  };
  const mutation = (path: string) => ({ useMutation: () => ({
    mutate: call(path), mutateAsync: call(path), isPending: false,
  }) });
  return { trpc: {
    coupons: { validate: mutation("coupons.validate"), saveLead: mutation("coupons.saveLead") },
    outageRecovery: { saveInterest: mutation("outageRecovery.saveInterest") },
    payment: {
      createProcess: mutation("payment.createProcess"), reportFailure: mutation("payment.reportFailure"),
      logStep: mutation("payment.logStep"),
    },
    useUtils: () => ({ client: {
      personalMatchmaking: { quote: { mutate: call("personalMatchmaking.quote") } },
      payment: { checkoutStatus: { query: call("payment.checkoutStatus") } },
    } }),
  } };
});
vi.mock("../client/src/lib/ga", () => ({ gaBeginCheckout: boundary.analytics }));
vi.mock("../client/src/lib/metaPixel", () => ({ trackInitiateCheckout: boundary.analytics }));
vi.mock("../client/src/lib/track", () => ({ track: boundary.analytics, trackCheckoutStage: boundary.analytics }));

import GrowWallet from "../client/src/components/GrowWallet";
import { GROW_API_CHECKOUT_SUSPENDED, GROW_API_SUSPENSION_MESSAGE, getGrowApiCheckoutAvailability } from "../shared/growApiSecurity";
import { readPersonalMatchmakingResume, type PersonalMatchmakingResume } from "../client/src/lib/personalMatchmakingCheckout";
import * as apple from "../client/src/lib/applePaySdk";
import { toast } from "sonner";

type Props = React.ComponentProps<typeof GrowWallet>;
const products = ["database", "guide", "plus", "match_boost", "personal_matchmaking"] as const;
const identity = { prefillName: "Synthetic Buyer", prefillEmail: "synthetic@example.test", prefillPhone: "0500000000" };
const resume: PersonalMatchmakingResume = {
  attemptId: "11111111-1111-4111-8111-111111111111", fullName: identity.prefillName,
  email: identity.prefillEmail, phone: identity.prefillPhone, couponCode: "CLICK10",
  authCode: "synthetic-existing-auth", processToken: "synthetic-existing-process",
  purchaseTrackingToken: "a".repeat(64),
  quote: { amountAgorot: 229500, baseAgorot: 255000, databaseCreditAgorot: 0,
    launchDiscountAgorot: 25500, proposalTarget: 6, priorityMeeting: true,
    launchActive: false, quoteToken: "resume-only", expiresAt: Date.UTC(2026, 11, 25) },
};
let host: HTMLDivElement;
let root: Root;
let providerScripts: string[];
let errors: ReturnType<typeof vi.spyOn>;
let warnings: ReturnType<typeof vi.spyOn>;
let applePreload: ReturnType<typeof vi.spyOn>;
let storageWrite: ReturnType<typeof vi.spyOn>;
let storageRemove: ReturnType<typeof vi.spyOn>;
let init: ReturnType<typeof vi.fn>;
let render: ReturnType<typeof vi.fn>;
let events: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  boundary.calls.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 24, 12, 20));
  vi.stubGlobal("React", React); // Existing project Vitest config uses classic JSX.
  vi.stubEnv("DATABASE_URL", "");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", boundary.network);
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(boundary.network as any);
  vi.stubGlobal("WebSocket", boundary.network);
  vi.stubGlobal("EventSource", boundary.network);
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: boundary.network });
  window.history.replaceState(null, "", "/wallet-synthetic-qa?offer=CLICK10&tab=boost&boostMatch=101");
  localStorage.clear(); sessionStorage.clear();
  // Preserve existing payment evidence: the hold must neither delete nor replace it.
  localStorage.setItem("pending_purchase_tracking_token", "b".repeat(64));
  sessionStorage.setItem("personal_matchmaking_checkout_proof", JSON.stringify({
    trackingToken: resume.purchaseTrackingToken, processToken: resume.processToken,
    expectedProduct: "personal_matchmaking", storedAt: Date.now(),
  }));
  storageWrite = vi.spyOn(Storage.prototype, "setItem");
  storageRemove = vi.spyOn(Storage.prototype, "removeItem");
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
  warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  applePreload = vi.spyOn(apple, "preloadApplePaySDKScript"); // Call-through, not a loader mock.
  init = vi.fn(); render = vi.fn(); events = vi.fn();
  delete window.growPayment;
  Reflect.deleteProperty(window, "growRuntime");
  providerScripts = [];
  const record = (node: Node) => {
    if (node instanceof HTMLScriptElement && /grow|meshulam|apple.pay/i.test(node.src + node.outerHTML))
      providerScripts.push(node.outerHTML);
  };
  const append = Node.prototype.appendChild;
  const insert = Node.prototype.insertBefore;
  vi.spyOn(Node.prototype, "appendChild").mockImplementation(function<T extends Node>(this: Node, node: T): T {
    record(node); return append.call(this, node) as T;
  });
  vi.spyOn(Node.prototype, "insertBefore").mockImplementation(function<T extends Node>(this: Node, node: T, child: Node | null): T {
    record(node); return insert.call(this, node, child) as T;
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  expect(boundary.calls, "No quote, coupon, lead, creation, status, failure or log calls").toEqual([]);
  expect(boundary.network).not.toHaveBeenCalled();
  expect(boundary.analytics).not.toHaveBeenCalled();
  expect(applePreload).not.toHaveBeenCalled();
  expect(providerScripts).toEqual([]);
  expect(init).not.toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();
  expect(events).not.toHaveBeenCalled();
  expect(storageWrite).not.toHaveBeenCalled();
  expect(storageRemove).not.toHaveBeenCalled();
  expect(localStorage.getItem("pending_purchase_tracking_token")).toBe("b".repeat(64));
  expect(sessionStorage.getItem("personal_matchmaking_checkout_proof")).toContain(resume.processToken);
  expect(errors.mock.calls).toEqual([]);
  expect(warnings.mock.calls).toEqual([]);
  delete window.growPayment;
  Reflect.deleteProperty(window, "growRuntime");
  Reflect.deleteProperty(navigator, "sendBeacon");
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function mount(props: Props, strict = false) {
  const element = createElement(GrowWallet, props);
  await act(async () => root.render(strict ? createElement(StrictMode, null, element) : element));
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
}
function assertHeld() {
  expect(GROW_API_CHECKOUT_SUSPENDED, "Explicit held TEST variant, not production policy").toBe(true);
  expect(getGrowApiCheckoutAvailability()).toEqual({ available: false, reason: "provider_security_review", message: GROW_API_SUSPENSION_MESSAGE });
  const section = host.querySelector('section[data-testid="outage-interest"]')!;
  expect(section).not.toBeNull();
  expect(section.getAttribute("dir")).toBe("rtl");
  expect(section.querySelector("h3")?.textContent).toBe("רגע קטן לפני שממשיכים");
  expect(section.textContent).toContain("זהו טופס עדכון בלבד, לא הזמנה או תשלום.");
  const button = section.querySelector("button")!;
  // Interest submission needs explicit consent; it is never a pay button.
  expect(button.disabled).toBe(true);
  expect(button.type).toBe("submit");
  expect(button.textContent).toBe("אשמח לעדכון ולהטבה");
  expect(section.querySelectorAll("button")).toHaveLength(1);
  expect(section.querySelectorAll("input")).toHaveLength(5);
  expect(section.querySelectorAll("iframe,a,[role=checkbox]")).toHaveLength(0);
  expect(section.querySelectorAll("form")).toHaveLength(1);
  expect(document.querySelectorAll("script[data-grow-sdk],script[data-apple-pay-sdk],#Gr0W8-wallet-root")).toHaveLength(0);
  expect(host.textContent).not.toContain(identity.prefillEmail);
  expect(host.textContent).not.toContain(identity.prefillPhone);
}
const matrix = products.flatMap(product => ["empty", "prefilled", "TEST1", "CLICK10", "late-prefill"].map(mode => ({ product, mode })));
describe("Grow security suspension: actual mounted component and effects", () => {
  it.each(matrix)("holds $product / $mode without any side effects", async ({ product, mode }) => {
    const callbacks = { onSuccess: vi.fn(), onFailure: vi.fn(), onFreeAccessCode: vi.fn() };
    const base: Props = { product, ...callbacks, keepDetailsVisible: true, showCoupon: true,
      termsPath: "/terms/synthetic", boostMatchId: 101, personalToken: "synthetic-only-token",
      plusConsents: { renewalAccepted: true, termsAccepted: true, boostAccepted: true } };
    if (mode !== "empty" && mode !== "late-prefill") Object.assign(base, identity);
    if (mode === "TEST1" || mode === "CLICK10") base.prefillCoupon = mode;
    if (mode === "CLICK10") base.personalMatchmakingLaunchRequested = true;
    await mount(base, true);
    assertHeld();
    if (mode === "late-prefill") {
      await mount({ ...base, ...identity, prefillCoupon: "TEST1", registrationResumeToken: "synthetic-registration-resume" }, true);
      assertHeld();
      await mount({ ...base, ...identity, prefillCoupon: "CLICK10", personalMatchmakingLaunchRequested: true }, true);
      assertHeld();
    }
    await act(async () => {
      host.querySelector("button")!.click();
      host.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await vi.advanceTimersByTimeAsync(10000);
    });
    assertHeld();
    expect(callbacks.onSuccess).not.toHaveBeenCalled();
    expect(callbacks.onFailure).not.toHaveBeenCalled();
    expect(callbacks.onFreeAccessCode).not.toHaveBeenCalled();
  });
  it.each(["ordinary", "TEST1", "late-resume"])("holds an authenticated existing personal process: %s", async mode => {
    expect(readPersonalMatchmakingResume(resume)).toEqual(resume);
    const props: Props = { product: "personal_matchmaking", ...identity,
      prefillCoupon: mode === "TEST1" ? "TEST1" : "CLICK10", personalMatchmakingLaunchRequested: true,
      personalMatchmakingResume: mode === "late-resume" ? undefined : resume };
    await mount(props, true); assertHeld();
    await mount({ ...props, personalMatchmakingResume: resume }, true); assertHeld();
  });
  it.each(products)("ignores a pre-existing ready provider runtime for %s", async product => {
    window.growPayment = { init, renderPaymentOptions: render, updateEvents: events };
    await mount({ product, ...identity, prefillCoupon: "TEST1" });
    assertHeld();
  });
  it("keeps hook ordering stable when switching scoped products and arriving resume data", async () => {
    for (const product of products) {
      await mount({ product, ...identity, prefillCoupon: "TEST1",
        personalMatchmakingResume: product === "personal_matchmaking" ? resume : undefined }, true);
      assertHeld();
    }
  });
  it.each(products)("server-renders only the held notice for %s (supplementary SSR)", product => {
    const html = renderToString(createElement(GrowWallet, { product, ...identity, prefillCoupon: "TEST1" }));
    expect(html).toContain('data-testid="outage-interest"');
    expect(html).toContain("זהו טופס עדכון בלבד, לא הזמנה או תשלום.");
    expect(html).toContain("disabled=\"\"");
    expect(html).not.toMatch(/<(iframe|script)\b/);
    expect(html).not.toContain("gw-coupon-");
  });
  it("the real memoized pay callback also stops immediately if invoked without the disabled UI", async () => {
    const message = vi.spyOn(toast, "message").mockReturnValue("synthetic-toast");
    await mount({ product: "plus", ...identity, prefillCoupon: "TEST1" });
    assertHeld();
    // Read React's mounted fiber only to invoke the actual useCallback value.
    // React/useState/useEffect/useCallback are not mocked or replaced.
    const section = host.querySelector("section")! as any;
    const key = Object.keys(section).find(key => key.startsWith("__reactFiber$"))!;
    let fiber = section[key];
    while (fiber && fiber.type !== GrowWallet) fiber = fiber.return;
    expect(fiber).toBeTruthy();
    let hook = fiber.memoizedState;
    let pay: (() => Promise<void>) | undefined;
    while (hook) {
      const value = hook.memoizedState;
      if (Array.isArray(value) && typeof value[0] === "function" && /toast\.message|toast\)\.message/.test(String(value[0])) && /checkoutLockRef/.test(String(value[0]))) pay = value[0];
      hook = hook.next;
    }
    expect(pay, "Actual mounted handlePay callback").toBeTypeOf("function");
    await act(async () => { await pay!(); await pay!(); });
    expect(message).toHaveBeenCalledTimes(2);
    expect(message).toHaveBeenCalledWith(GROW_API_SUSPENSION_MESSAGE);
    assertHeld();
  });
});
