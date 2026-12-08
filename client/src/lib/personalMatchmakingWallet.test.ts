import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import * as helpers from "./personalMatchmakingCheckout";
import * as readiness from "./growSdkReadiness";
import * as safety from "./checkoutSafety";
import * as identity from "../../../shared/checkoutIdentity";
import { normalizeIsraeliPhone } from "../../../shared/profileValidation";

const NOW = Date.UTC(2026, 11, 8, 12);
const ATTEMPT = "11111111-1111-4111-8111-111111111111";
const VALID_QUOTE = { amountAgorot: 202590, baseAgorot: 255000, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510,
  proposalTarget: 6, priorityMeeting: true, launchActive: true, quoteToken: "synthetic-quote", expiresAt: NOW + 60000, requiresIdentityVerification: false };

/** Run the actual TSX with hook, SDK and tRPC mocks. No browser or API process. */
function harness(opts: { quote?: ReturnType<typeof vi.fn>; product?: "personal_matchmaking" | "guide"; coupon?: string; token?: string; launch?: boolean } = {}) {
  let stateIndex = 0, refIndex = 0, effectIndex = 0;
  const states: any[] = [], refs: any[] = [], effectDeps: any[][] = [], cleanups: any[] = [], effects: any[] = [];
  const react = {
    useState(initial: any) { const i = stateIndex++; if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
      return [states[i], (value: any) => { states[i] = typeof value === "function" ? value(states[i]) : value; }]; },
    useRef(initial: any) { return refs[refIndex++] ??= { current: initial }; },
    useCallback(fn: any) { return fn; }, useId: () => "synthetic-wallet",
    useEffect(fn: any, deps: any[] = []) { const i = effectIndex++; const prev = effectDeps[i];
      if (!prev || deps.some((v, j) => !Object.is(v, prev[j]))) { effectDeps[i] = deps;
        effects.push(() => { if (typeof cleanups[i] === "function") cleanups[i](); cleanups[i] = fn(); }); } },
  };
  const jsx = (type: any, props: any) => ({ type, props });
  const storage = new Map<string, string>();
  let events: any = {};
  const root = { style: { display: "", removeProperty: vi.fn() } };
  const windowMock = { location: { origin: "https://synthetic.example.test", search: "", assign: vi.fn() },
    sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) },
    growRuntime: {}, __growServicesLoaded: () => true,
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    growPayment: { init: vi.fn(async (config: any) => { events = config.events; }), renderPaymentOptions: vi.fn(), updateEvents: vi.fn() } };
  vi.stubGlobal("window", windowMock);
  vi.stubGlobal("crypto", { randomUUID: () => ATTEMPT });
  const quote = opts.quote ?? vi.fn().mockResolvedValue(VALID_QUOTE);
  const validateCoupon = vi.fn().mockResolvedValue({ valid: true, code: "OTHER20", discountPercent: 20 });
  const createProcess = vi.fn().mockResolvedValue({ authCode: "synthetic-auth", processToken: "synthetic-process", purchaseTrackingToken: "a".repeat(64) });
  const saveLead = vi.fn().mockResolvedValue({});
  const toast = { error: vi.fn(), success: vi.fn(), message: vi.fn(), dismiss: vi.fn() };
  const mutation = (fn = vi.fn()) => ({ useMutation: () => ({ mutateAsync: fn, mutate: fn }) });
  const modules: Record<string, any> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@/components/ui/checkbox": { Checkbox: "Checkbox" }, "@/components/ui/input": { Input: "Input" }, "@/components/ui/label": { Label: "Label" },
    "lucide-react": { Loader2: "Loader2" }, sonner: { toast },
    "@/lib/trpc": { trpc: { useUtils: () => ({ client: { personalMatchmaking: { quote: { mutate: quote } }, payment: { checkoutStatus: { query: vi.fn().mockResolvedValue({ status: "pending" }) } } } }),
      coupons: { validate: mutation(validateCoupon), saveLead: mutation(saveLead) }, payment: { createProcess: mutation(createProcess), reportFailure: mutation(), logStep: mutation() } } },
    "@/lib/ga": { gaBeginCheckout: vi.fn() }, "@/lib/metaPixel": { trackInitiateCheckout: vi.fn() },
    "@/lib/track": { track: vi.fn(), trackCheckoutStage: vi.fn() },
    "@/lib/personalMatchmakingCheckout": helpers,
    "@/lib/applePaySdk": { preloadApplePaySDKScript: vi.fn().mockResolvedValue(undefined) },
    "@/lib/growSdkReadiness": readiness, "@/lib/checkoutSafety": safety,
    "@shared/checkoutIdentity": identity, "@shared/profileValidation": { normalizeIsraeliPhone },
    "@shared/checkoutFunnel": { classifyCheckoutErrorReason: () => "other" },
    "@shared/paymentFailureClassification": { isExpectedCheckoutRejection: () => false },
    "@/lib/purchaseTracking": { getMetaBrowserIdentifiers: () => ({}), rememberPurchaseTrackingToken: vi.fn() },
    "@/lib/acquisitionTracking": { getFirstTouchAcquisition: () => undefined, getLastUtmAcquisition: () => undefined },
    "@shared/plusWednesdayOffer": { isPlusBonusCouponCode: () => false },
    "@shared/livePostOffer": { LIVE_POST_DATABASE_CODE: "LIVEPOST", LIVE_POST_PLUS_CODE: "LIVEPOSTPLUS" },
    "../../../shared/boostEntryChannel": { boostEntryChannelFromSearch: () => undefined },
    "../../../shared/boostCheckoutRecovery": { BOOST_NEW_CHECKOUT_ATTEMPT_REQUIRED: "synthetic-recovery" },
  };
  const context = createContext({ window: windowMock, document: { cookie: "", getElementById: () => root },
    console: { log: vi.fn(), warn: vi.fn() }, setTimeout, clearTimeout, setInterval, clearInterval, Date,
    module: { exports: {} }, exports: {}, require: (name: string) => {
      if (!(name in modules)) throw new Error(`Unmocked import forbidden: ${name}`); return modules[name]; },
    fetch: () => { throw new Error("Network forbidden"); } });
  runInContext(transformSync(readFileSync(resolve(process.cwd(), "client/src/components/GrowWallet.tsx"), "utf8"), {
    loader: "tsx", format: "cjs", jsx: "automatic", define: { "import.meta.env": "{}" },
  }).code, context);
  const Component = (context as any).module.exports.default;
  const nodes = (node: any): any[] => !node || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
  function render() {
    stateIndex = refIndex = effectIndex = 0;
    const tree = Component({ product: opts.product ?? "personal_matchmaking", prefillName: "Synthetic Buyer", prefillEmail: "synthetic@example.test", prefillPhone: "0500000000",
      prefillCoupon: opts.coupon, personalToken: opts.token, personalMatchmakingLaunchRequested: opts.launch ?? true, keepDetailsVisible: true, showCoupon: true });
    effects.splice(0).forEach(fn => fn());
    const all = nodes(tree);
    return { all, tree,
      pay: all.find(n => n.type === "button" && n.props.className?.includes("bg-[#ffe27c]")),
      age: all.find(n => n.type === "Checkbox"),
      email: all.find(n => n.type === "Input" && n.props.id?.startsWith("gw-email-")),
      coupon: all.find(n => n.type === "Input" && n.props.id?.startsWith("gw-coupon-")),
      quoteButton: all.find(n => n.type === "button" && /בדיקת מחיר|בדיקה מחדש/.test(n.props.children)),
      summary: all.find(n => n.props?.["data-testid"] === "personal-matchmaking-total"),
    };
  }
  render().age.props.onCheckedChange(true);
  const text = (node: any): string => typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join(" ") : node?.props ? text(node.props.children) : "";
  return { render, quote, validateCoupon, createProcess, saveLead, toast, window: windowMock, events: () => events, text,
    unmount: () => cleanups.forEach(fn => { if (typeof fn === "function") fn(); }) };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); safety.resetCheckoutSafetyForTests(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); safety.resetCheckoutSafetyForTests(); });
const quoteReady = async (h: ReturnType<typeof harness>) => { await vi.advanceTimersByTimeAsync(300); h.render(); };

describe("real GrowWallet dedicated Click Personal quote", () => {
  it("uses dedicated server quote, exact display and a single manual code", async () => {
    const h = harness({ coupon: "database10", token: "synthetic-personal-proof" });
    await quoteReady(h);
    expect(h.validateCoupon).not.toHaveBeenCalled();
    expect(h.quote).toHaveBeenCalledWith({ email: "synthetic@example.test", personalToken: "synthetic-personal-proof", couponCode: "DATABASE10", launchRequested: true });
    expect(h.text(h.render().summary)).toContain("2,025.90 ₪");
    expect(h.text(h.render().summary)).toMatch(/לפחות\s+6/);
    expect(h.text(h.render().summary)).toContain(helpers.PERSONAL_MATCHMAKING_PRIORITY_TEXT);
    expect(h.render().pay.props.disabled).toBe(false);
  });
  it("shows a new buyer's exact server 229500 agorot without member benefits", async () => {
    const h = harness({ quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE, amountAgorot: 229500,
      databaseCreditAgorot: 0, launchDiscountAgorot: 25500, proposalTarget: 5, priorityMeeting: false }) });
    await quoteReady(h);
    const text = h.text(h.render().summary);
    expect(text).toContain("2,295.00 ₪");
    expect(text).toMatch(/לפחות\s+5/);
    expect(text).not.toContain(helpers.PERSONAL_MATCHMAKING_PRIORITY_TEXT);
  });
  it("requires an explicit choice to remove expired launch, then a separate payment click", async () => {
    const quote = vi.fn().mockRejectedValueOnce(new Error("הטבת ההשקה הסתיימה"))
      .mockResolvedValue({ ...VALID_QUOTE, amountAgorot: 255000, databaseCreditAgorot: 0,
        launchDiscountAgorot: 0, launchActive: false, proposalTarget: 5, priorityMeeting: false });
    const h = harness({ quote, coupon: "DATABASE10" }); await quoteReady(h);
    expect(h.render().pay.props.disabled).toBe(true);
    expect(h.createProcess).not.toHaveBeenCalled();
    const removeLaunch = h.render().all.find(n => n.type === "button" && String(n.props.children).includes("בחירה בהסרת קוד ההשקה"));
    removeLaunch.props.onClick(); h.render(); await quoteReady(h);
    expect(quote).toHaveBeenLastCalledWith(expect.objectContaining({ launchRequested: false, couponCode: undefined }));
    expect(h.text(h.render().summary)).toContain("2,550.00 ₪");
    expect(h.createProcess).not.toHaveBeenCalled();
  });
  it("sends the exact quote token and deduplicates double click; close reopens same process", async () => {
    const h = harness({ coupon: "DATABASE10", token: "synthetic-personal-proof" });
    await quoteReady(h);
    const p1 = h.render().pay.props.onClick();
    const p2 = h.render().pay.props.onClick();
    await vi.advanceTimersByTimeAsync(1200); await Promise.all([p1, p2]);
    expect(h.createProcess).toHaveBeenCalledTimes(1);
    expect(h.createProcess.mock.calls[0][0]).toMatchObject({ product: "personal_matchmaking", quoteToken: "synthetic-quote", personalToken: "synthetic-personal-proof", couponCode: "DATABASE10", checkoutAttemptId: ATTEMPT });
    expect(h.createProcess.mock.calls[0][0]).not.toHaveProperty("amountAgorot");
    h.events().onClose();
    expect(h.render().email.props.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.text(h.render().summary)).toContain("2,025.90 ₪");
    const reopened = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await reopened;
    expect(h.createProcess).toHaveBeenCalledTimes(1);
  });
  it("cancels an old quote on email change and never applies its delayed reply", async () => {
    let resolveOld!: (quote: unknown) => void;
    const quote = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; })).mockResolvedValue({ ...VALID_QUOTE, quoteToken: "new-identity-quote", proposalTarget: 5, priorityMeeting: false });
    const h = harness({ quote }); await vi.advanceTimersByTimeAsync(300);
    h.render().email.props.onChange({ target: { value: "changed@example.test" } });
    expect(h.render().pay.props.disabled).toBe(true);
    resolveOld(VALID_QUOTE); await Promise.resolve(); h.render();
    expect(h.text(h.render().summary)).not.toContain("2,025.90");
    await quoteReady(h);
    expect(quote).toHaveBeenLastCalledWith(expect.objectContaining({ email: "changed@example.test" }));
    expect(h.text(h.render().summary)).toMatch(/לפחות\s+5/);
  });
  it("blocks an old pay closure synchronously when email changes before React commit", async () => {
    const h = harness(); await quoteReady(h);
    const oldView = h.render();
    oldView.email.props.onChange({ target: { value: "changed@example.test" } });
    await oldView.pay.props.onClick();
    expect(h.createProcess).not.toHaveBeenCalled();
    expect(h.saveLead).not.toHaveBeenCalled();
  });
  it("cancels coupon changes and suppresses automatic launch for a different manual coupon", async () => {
    const h = harness(); await quoteReady(h);
    h.render().coupon.props.onChange({ target: { value: "OTHER20" } }); h.render();
    expect(h.render().pay.props.disabled).toBe(true);
    await quoteReady(h);
    expect(h.quote).toHaveBeenLastCalledWith(expect.objectContaining({ couponCode: "OTHER20", launchRequested: false }));
  });
  it("blocks identity-required quote without a higher-price fallback charge", async () => {
    const h = harness({ coupon: "DATABASE10", quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE, requiresIdentityVerification: true, quoteToken: "" }) });
    await quoteReady(h);
    const view = h.render();
    expect(view.pay.props.disabled).toBe(true);
    expect(h.text(view.summary)).toContain("לא נפתח תשלום במחיר אחר");
    expect(view.all.some(n => n.type === "a" && n.props.href === "/my-profile")).toBe(true);
    await view.pay.props.onClick();
    expect(h.createProcess).not.toHaveBeenCalled();
  });
  it("expires the display and disables checkout before a new verified quote", async () => {
    const h = harness(); await quoteReady(h);
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.render().pay.props.disabled).toBe(true);
    expect(h.text(h.render().summary)).not.toContain("2,025.90");
  });
  it("does not show server fulfillment based on SDK callback alone", async () => {
    const h = harness(); await quoteReady(h);
    const payment = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await payment;
    h.events().onSuccess({ status: 1, data: { confirmation_number: "123" }, proposalTarget: 6 });
    expect(h.text(h.render().pay)).toContain("האישור נבדק מול השרת");
  });
  it("keeps other-product coupon validation on its existing path", async () => {
    const h = harness({ product: "guide", coupon: "OTHER20" });
    await Promise.resolve(); h.render();
    expect(h.validateCoupon).toHaveBeenCalledWith(expect.objectContaining({ product: "guide", code: "OTHER20" }));
    expect(h.quote).not.toHaveBeenCalled();
  });
});
