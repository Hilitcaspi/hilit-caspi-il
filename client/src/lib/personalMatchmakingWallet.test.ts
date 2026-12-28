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
import * as launchPolicy from "../../../shared/personalMatchmakingLaunch";

const NOW = Date.UTC(2026, 11, 8, 12);
const ATTEMPT = "11111111-1111-4111-8111-111111111111";
const VALID_QUOTE = { amountAgorot: 202590, baseAgorot: 255000, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510,
  proposalTarget: 6 as const, priorityMeeting: true, launchActive: true, quoteToken: "synthetic-quote", expiresAt: NOW + 60000, requiresIdentityVerification: false };

/** Run the actual TSX with hook, SDK and tRPC mocks. No browser or API process. */
function harness(opts: { quote?: ReturnType<typeof vi.fn>; product?: "personal_matchmaking" | "guide"; coupon?: string; token?: string; launch?: boolean;
  resume?: helpers.PersonalMatchmakingResume; resumeQuery?: ReturnType<typeof vi.fn> } = {}) {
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
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    growPayment: { init: vi.fn(async (config: any) => { events = config.events; }), renderPaymentOptions: vi.fn(), updateEvents: vi.fn() } };
  vi.stubGlobal("window", windowMock);
  vi.stubGlobal("crypto", { randomUUID: () => ATTEMPT });
  const quote = opts.quote ?? vi.fn().mockResolvedValue(VALID_QUOTE);
  const resumeQuery = opts.resumeQuery ?? vi.fn().mockResolvedValue(opts.resume);
  const validateCoupon = vi.fn().mockResolvedValue({ valid: true, code: "OTHER20", discountPercent: 20 });
  const createProcess = vi.fn().mockResolvedValue({ authCode: "synthetic-auth", processToken: "synthetic-process", purchaseTrackingToken: "a".repeat(64) });
  const saveLead = vi.fn().mockResolvedValue({});
  const toast = { error: vi.fn(), success: vi.fn(), message: vi.fn(), dismiss: vi.fn() };
  const mutation = (fn = vi.fn()) => ({ useMutation: () => ({ mutateAsync: fn, mutate: fn }) });
  const modules: Record<string, any> = {
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@/components/ui/checkbox": { Checkbox: "Checkbox" }, "@/components/ui/input": { Input: "Input" }, "@/components/ui/label": { Label: "Label" },
    "@/components/PersonalMatchmakingMemberAccess": { __esModule: true, default: "PersonalMatchmakingMemberAccess" },
    "@/components/OutageInterestForm": { __esModule: true, default: "OutageInterestForm" },
    "@shared/growApiSecurity": { GROW_API_CHECKOUT_SUSPENDED: false, GROW_API_SUSPENSION_MESSAGE: "synthetic hold" },
    "@/lib/outageRecoveryCoupon": { resolveOutageRecoveryPrefill: ({ prefillCoupon }: { prefillCoupon?: string }) => prefillCoupon },
    "lucide-react": { Loader2: "Loader2" }, sonner: { toast },
    "@/lib/trpc": { trpc: { useUtils: () => ({ client: { personalMatchmaking: { quote: { mutate: quote }, resumeCheckout: { query: resumeQuery } }, payment: { issueCheckoutIntent: { mutate: vi.fn().mockResolvedValue({ paymentIntent: "synthetic-hmac-capability" }) }, checkoutStatus: { query: vi.fn().mockResolvedValue({ status: "pending" }) } } } }),
      coupons: { validate: mutation(validateCoupon), saveLead: mutation(saveLead) }, payment: { createProcess: mutation(createProcess), reportFailure: mutation(), logStep: mutation() } } },
    "@/lib/ga": { gaBeginCheckout: vi.fn() }, "@/lib/metaPixel": { trackInitiateCheckout: vi.fn() },
    "@/lib/track": { track: vi.fn(), trackCheckoutStage: vi.fn() },
    "@/lib/personalMatchmakingCheckout": helpers,
    "@/lib/applePaySdk": { preloadApplePaySDKScript: vi.fn().mockResolvedValue(undefined) },
    "@/lib/growSdkReadiness": readiness, "@/lib/checkoutSafety": safety,
    "@shared/checkoutIdentity": identity, "@shared/profileValidation": { normalizeIsraeliPhone },
    "@shared/personalMatchmakingLaunch": launchPolicy,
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
      prefillCoupon: opts.coupon, personalToken: opts.token, personalMatchmakingLaunchRequested: opts.launch ?? true,
      personalMatchmakingResume: opts.resume, keepDetailsVisible: true, showCoupon: !opts.resume });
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
  return { render, quote, resumeQuery, validateCoupon, createProcess, saveLead, toast, window: windowMock, events: () => events, text,
    unmount: () => cleanups.forEach(fn => { if (typeof fn === "function") fn(); }) };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); safety.resetCheckoutSafetyForTests(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); safety.resetCheckoutSafetyForTests(); });
const quoteReady = async (h: ReturnType<typeof harness>) => { await vi.advanceTimersByTimeAsync(300); h.render(); };

describe("real GrowWallet dedicated Click Personal quote", () => {
  it.each(["LOVE299", "love20+love299", "love299 love20"].flatMap(coupon => [undefined, "synthetic-stale-link"].map(token => ({ coupon, token }))))("uses one field, one quote and one process for $coupon / $token", async ({ coupon, token }) => {
    vi.setSystemTime(Date.parse("2026-12-28T14:00:00+02:00"));
    const h = harness({ coupon, token, launch: true, quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE,
      amountAgorot: 180080, databaseCreditAgorot: 29900, launchDiscountAgorot: 45020,
      launchActive: false, proposalTarget: 5, priorityMeeting: false, expiresAt: Date.now() + 60000 }) });
    await quoteReady(h);
    const view = h.render(), full = h.text(view.tree), summary = h.text(view.summary);
    expect(view.all.filter(n => n.type === "Input" && n.props.id?.startsWith("gw-coupon-"))).toHaveLength(1);
    expect(view.coupon.props["aria-describedby"]).toBe("gw-coupon-synthetic-wallet-love-helper");
    expect(full).toContain("אפשר להזין LOVE20 או LOVE299");
    expect(full).toContain("קוד LOVE299 כבר כולל קיזוז של 299 ₪");
    expect(full).toContain("29.12.2026");
    expect(full).toContain("אין צורך בקוד נוסף");
    expect(summary).toContain("2,550.00 ₪"); expect(summary).toContain("299.00 ₪");
    expect(summary).toContain("450.20 ₪"); expect(summary).toContain("1,800.80 ₪");
    expect(summary).toContain("קיזוז LOVE299 במסגרת המחווה");
    expect(summary).toContain("20% בעקבות התקלה על היתרה");
    expect(summary).not.toContain("10%"); expect(summary).not.toContain("קיזוז מאגר במסגרת ההטבה");
    expect(summary).not.toContain(helpers.PERSONAL_MATCHMAKING_PRIORITY_TEXT);
    expect(h.quote).toHaveBeenLastCalledWith({ email: "synthetic@example.test", personalToken: token, couponCode: "LOVE299", launchRequested: false });
    expect(h.validateCoupon).not.toHaveBeenCalled(); expect(view.pay.props.disabled).toBe(false);
    const pay = view.pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await pay;
    expect(h.createProcess).toHaveBeenCalledOnce();
    expect(h.createProcess).toHaveBeenCalledWith(expect.objectContaining({ product: "personal_matchmaking", couponCode: "LOVE299", quoteToken: "synthetic-quote" }));
    h.unmount();
  });
  it.each([{ credit: 0, discount: 51000, amount: 204000, display: "2,040.00 ₪" }, { credit: 80000, discount: 35000, amount: 140000, display: "1,400.00 ₪" }])("retains existing LOVE20 server credit $credit and only one 20%% row", async row => {
    vi.setSystemTime(Date.parse("2026-12-28T14:00:00+02:00"));
    const h = harness({ coupon: "LOVE20", quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE,
      amountAgorot: row.amount, databaseCreditAgorot: row.credit, launchDiscountAgorot: row.discount,
      launchActive: false, proposalTarget: 5, priorityMeeting: false, expiresAt: Date.now() + 60000 }) });
    await quoteReady(h);
    const summary = h.text(h.render().summary);
    expect(summary).toContain(row.display); expect(summary.match(/20%/g)).toHaveLength(1); expect(summary).not.toContain("10%");
    expect(h.quote).toHaveBeenLastCalledWith(expect.objectContaining({ couponCode: "LOVE20", launchRequested: false }));
    h.unmount();
  });
  it.each(["LOVE299", "LOVE20+LOVE299"])("blocks expired %s without silently using base price or another code", async coupon => {
    vi.setSystemTime(Date.parse("2026-12-30T00:00:00+02:00"));
    const h = harness({ coupon, quote: vi.fn().mockRejectedValue(new Error("הטבת LOVE299 הסתיימה")) });
    await quoteReady(h);
    expect(h.render().pay.props.disabled).toBe(true); expect(h.createProcess).not.toHaveBeenCalled();
    expect(h.text(h.render().summary)).toContain("לא ניתן לאמת כרגע");
    expect(h.quote).toHaveBeenLastCalledWith(expect.objectContaining({ couponCode: "LOVE299", launchRequested: false }));
    h.unmount();
  });
  it("uses dedicated server quote, exact display and a single manual code", async () => {
    const h = harness({ coupon: "database10", token: "synthetic-personal-proof" });
    await quoteReady(h);
    expect(h.validateCoupon).not.toHaveBeenCalled();
    expect(h.quote).toHaveBeenCalledWith({ email: "synthetic@example.test", personalToken: "synthetic-personal-proof", couponCode: "DATABASE10", launchRequested: true });
    expect(h.text(h.render().summary)).toContain("2,025.90 ₪");
    expect(h.text(h.render().summary)).toMatch(/לפחות\s+6/);
    expect(h.text(h.render().summary)).toContain(helpers.PERSONAL_MATCHMAKING_PRIORITY_TEXT);
    expect(h.text(h.render().summary)).toContain(launchPolicy.PERSONAL_MATCHMAKING_LAUNCH_END_TEXT);
    expect(h.render().pay.props.disabled).toBe(false);
  });
  it.each([
    { coupon: "MATCH500", credit: 50000, amount: 205000, label: "קיזוז פגישת ההיכרות", display: "2,050.00 ₪" },
    { coupon: "MATCH800", credit: 80000, amount: 175000, label: "קיזוז הפגישה והמאגר יחד", display: "1,750.00 ₪" },
  ])("labels $coupon as the actual session upgrade rather than database-only credit", async row => {
    const h = harness({ coupon: row.coupon, launch: false, quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE,
      amountAgorot: row.amount, databaseCreditAgorot: row.credit, launchDiscountAgorot: 0,
      launchActive: false, proposalTarget: 5, priorityMeeting: false }) });
    await quoteReady(h);
    const summary = h.text(h.render().summary);
    expect(summary).toContain(row.label);
    expect(summary).toContain(row.display);
    expect(summary).not.toContain("קיזוז מאגר במסגרת ההטבה");
    expect(h.quote).toHaveBeenCalledWith(expect.objectContaining({ couponCode: row.coupon, launchRequested: false }));
    expect(h.createProcess).not.toHaveBeenCalled();
  });
  it.each([undefined, "synthetic-stale-link"])("pays DATABASE10 directly without an email request with token %s", async token => {
    const h = harness({ coupon: "DATABASE10", token, quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE, proposalTarget: 5, priorityMeeting: false }) });
    await quoteReady(h);
    const view = h.render();
    expect(h.text(view.summary)).toContain("2,025.90 ₪");
    expect(h.text(view.summary)).toContain("ללא מייל אימות");
    expect(h.text(view.summary)).not.toContain(helpers.PERSONAL_MATCHMAKING_PRIORITY_TEXT);
    expect(view.all.some(n => n.type === "PersonalMatchmakingMemberAccess")).toBe(false);
    expect(view.pay.props.disabled).toBe(false);
    const pay = view.pay.props.onClick();
    await vi.advanceTimersByTimeAsync(1200); await pay;
    expect(h.createProcess).toHaveBeenCalledTimes(1);
    expect(h.createProcess).toHaveBeenCalledWith(expect.objectContaining({ product: "personal_matchmaking", couponCode: "DATABASE10", quoteToken: "synthetic-quote" }));
    expect(h.window.growPayment.renderPaymentOptions).toHaveBeenCalledWith("synthetic-auth");
  });
  it.each([
    { coupon: "DATABASE299", launch: false, amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0, display: "2,251.00 ₪", canonical: "DATABASE299" },
    { coupon: "DATABASE299", launch: true, amountAgorot: 202590, databaseCreditAgorot: 29900, launchDiscountAgorot: 22510, display: "2,025.90 ₪", canonical: "DATABASE299" },
    { coupon: "CLICK10", launch: true, amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500, display: "2,295.00 ₪", canonical: "CLICK10" },
    { coupon: "click", launch: false, amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500, display: "2,295.00 ₪", canonical: "CLICK10" },
  ].flatMap(row => [undefined, "synthetic-stale-link"].map(token => ({ ...row, token }))))("pays $coupon directly with launch=$launch and token=$token", async row => {
    const h = harness({ coupon: row.coupon, launch: row.launch, token: row.token, quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE,
      amountAgorot: row.amountAgorot, databaseCreditAgorot: row.databaseCreditAgorot, launchDiscountAgorot: row.launchDiscountAgorot,
      launchActive: row.launch || row.canonical === "CLICK10", proposalTarget: 5, priorityMeeting: false }) });
    await quoteReady(h);
    const view = h.render();
    expect(h.quote).toHaveBeenLastCalledWith(expect.objectContaining({ couponCode: row.canonical, personalToken: row.token }));
    expect(h.text(view.summary)).toContain(row.display);
    expect(h.text(view.summary)).toContain("ללא מייל אימות");
    expect(h.text(view.summary)).toContain("יישלח למייל קישור להרשמה למאגר ללא תשלום נוסף");
    expect(view.all.some(n => n.type === "PersonalMatchmakingMemberAccess")).toBe(false);
    expect(view.pay.props.disabled).toBe(false);
    const pay = view.pay.props.onClick();
    await vi.advanceTimersByTimeAsync(1200); await pay;
    expect(h.createProcess).toHaveBeenCalledTimes(1);
    expect(h.createProcess).toHaveBeenCalledWith(expect.objectContaining({ product: "personal_matchmaking", couponCode: row.canonical, quoteToken: "synthetic-quote" }));
    expect(h.window.growPayment.renderPaymentOptions).toHaveBeenCalledWith("synthetic-auth");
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
    const removeLaunch = h.render().all.find(n => n.type === "button" && String(n.props.children).includes("בחירה בהסרת ההטבה"));
    removeLaunch.props.onClick(); h.render(); await quoteReady(h);
    expect(quote).toHaveBeenLastCalledWith(expect.objectContaining({ launchRequested: false, couponCode: undefined }));
    expect(h.text(h.render().summary)).toContain("2,550.00 ₪");
    expect(h.createProcess).not.toHaveBeenCalled();
  });
  it.each(["CLICK10", " click "].flatMap(coupon => ["2026-12-18T14:00:00+02:00", "2026-12-31T23:59:00+02:00"].map(date => ({ coupon, date }))))(
    "renders $coupon at $date with the December deadline, not the expired launch or Plus label", async ({ coupon, date }) => {
      vi.setSystemTime(Date.parse(date));
      const h = harness({ coupon, launch: false, quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE,
        amountAgorot: 229500, databaseCreditAgorot: 0, launchDiscountAgorot: 25500,
        launchActive: false, proposalTarget: 5, priorityMeeting: false, expiresAt: Math.min(Date.now() + 60000, launchPolicy.PERSONAL_MATCHMAKING_CLICK_DECEMBER.endsAt) }) });
      await quoteReady(h);
      const view = h.render(), summary = h.text(view.summary), full = h.text(view.tree);
      expect(summary).toContain("2,295.00 ₪");
      expect(summary).toContain("10% הנחת CLICK10");
      expect(summary).toContain(launchPolicy.PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT);
      expect(full).not.toContain(launchPolicy.PERSONAL_MATCHMAKING_LAUNCH_END_TEXT);
      expect(full).not.toMatch(/הנחת השקה|הטבות ההשקה|DATABASE10|6 הצעות/);
      expect(full).toContain("ללא מייל אימות");
      expect(view.pay.props.disabled).toBe(false);
      expect(h.validateCoupon).not.toHaveBeenCalled();
      expect(h.quote).toHaveBeenLastCalledWith(expect.objectContaining({ couponCode: "CLICK10", launchRequested: true }));
      h.unmount();
    }
  );
  it("does not advertise an expired CLICK10 or stale launch deadline at Jan 1", async () => {
    vi.setSystemTime(launchPolicy.PERSONAL_MATCHMAKING_CLICK_DECEMBER.endsAt);
    const h = harness({ coupon: "CLICK10", launch: false, quote: vi.fn().mockRejectedValue(new Error("הטבת CLICK10 אינה בתוקף")) });
    await quoteReady(h);
    const view = h.render(), full = h.text(view.tree);
    expect(full).not.toContain(launchPolicy.PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT);
    expect(full).not.toContain(launchPolicy.PERSONAL_MATCHMAKING_LAUNCH_END_TEXT);
    expect(full).not.toContain("מעניקים 10% הנחה");
    expect(view.pay.props.disabled).toBe(true);
    expect(h.createProcess).not.toHaveBeenCalled(); h.unmount();
  });
  it("shows evergreen DATABASE299 without inheriting the December CLICK deadline or discount", async () => {
    vi.setSystemTime(Date.parse("2026-12-18T14:00:00+02:00"));
    const h = harness({ coupon: "DATABASE299", launch: false, quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE,
      amountAgorot: 225100, databaseCreditAgorot: 29900, launchDiscountAgorot: 0,
      launchActive: false, proposalTarget: 5, priorityMeeting: false, expiresAt: Date.now() + 60000 }) });
    await quoteReady(h);
    const view = h.render(), full = h.text(view.tree);
    expect(h.text(view.summary)).toContain("2,251.00 ₪");
    expect(full).not.toContain(launchPolicy.PERSONAL_MATCHMAKING_CLICK_DECEMBER_END_TEXT);
    expect(full).not.toContain(launchPolicy.PERSONAL_MATCHMAKING_LAUNCH_END_TEXT);
    expect(full).not.toContain("10% הנחת"); h.unmount();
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
    const h = harness({ coupon: "DATABASE299", quote: vi.fn().mockResolvedValue({ ...VALID_QUOTE, requiresIdentityVerification: true, quoteToken: "" }) });
    await quoteReady(h);
    const view = h.render();
    expect(view.pay.props.disabled).toBe(true);
    expect(h.text(view.summary)).toContain("לא התקבלה הצעת מחיר תקפה");
    expect(view.all.some(n => n.type === "a" && n.props.href === "/my-profile")).toBe(false);
    expect(view.all.some(n => n.type === "PersonalMatchmakingMemberAccess")).toBe(false);
    expect(h.text(view.summary)).not.toContain("2,025.90");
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
    expect(h.text(h.render().pay)).toContain("מאמתים את אישור התשלום");
    expect(h.render().all.some(n => n.props?.["data-testid"] === "personal-checkout-retry")).toBe(false);
  });
  it("keeps other-product coupon validation on its existing path", async () => {
    const h = harness({ product: "guide", coupon: "OTHER20" });
    await Promise.resolve(); h.render();
    expect(h.validateCoupon).toHaveBeenCalledWith(expect.objectContaining({ product: "guide", code: "OTHER20" }));
    expect(h.quote).not.toHaveBeenCalled();
  });
  it("does not discard an uncertain reservation rejection for a new UUID", async () => {
    const h = harness({ coupon: "CLICK10" }); await quoteReady(h);
    h.createProcess.mockRejectedValueOnce(Object.assign(new Error("נמצאה בקשת תשלום קודמת שעדיין ממתינה לאישור"), { data: { code: "CONFLICT" } }));
    const first = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await first;
    expect(h.render().pay.props.disabled).toBe(true);
    const retry = h.render().all.find(n => n.type === "button" && n.props.children === "ניסיון תשלום חדש");
    expect(retry).toBeUndefined();
    await h.render().pay.props.onClick();
    expect(h.createProcess).toHaveBeenCalledTimes(1);
    expect(h.render().email.props.disabled).toBe(true);
  });
  it("does not allow a new process during or after bounded unknown-outcome reconciliation", async () => {
    const h = harness({ coupon: "DATABASE299" }); await quoteReady(h);
    const first = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await first;
    const oldEvents = h.events(); oldEvents.onTimeout({}); h.render();
    const retry = h.render().all.find(n => n.type === "button" && n.props.children === "ניסיון תשלום חדש");
    expect(retry).toBeUndefined();
    await vi.advanceTimersByTimeAsync(61000);
    expect(h.render().pay.props.disabled).toBe(true);
    await h.render().pay.props.onClick();
    expect(h.createProcess).toHaveBeenCalledTimes(1);
    oldEvents.onError({ message: "late previous callback" });
    expect(h.text(h.render().pay)).toContain("מצב התשלום דורש בדיקה");
    h.unmount();
  });
  it("retains the original process and quote after an ordinary wallet close", async () => {
    const h = harness(); await quoteReady(h);
    const first = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await first;
    expect(h.render().all.some(n => n.props?.["data-testid"] === "personal-checkout-retry")).toBe(false);
    h.events().onClose(); h.render();
    const retry = h.render().all.find(n => n.type === "button" && n.props.children === "ניסיון תשלום חדש");
    expect(retry).toBeUndefined();
    const reopened = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await reopened;
    expect(h.createProcess).toHaveBeenCalledTimes(1);
    expect(h.render().all.some(n => n.props?.["data-testid"] === "personal-checkout-retry")).toBe(false);
    expect(h.quote).toHaveBeenCalledTimes(1);
    expect(h.window.growPayment.renderPaymentOptions).toHaveBeenCalledTimes(2);
  });
  it("does not offer a fresh production attempt after a completed payment or for another product", async () => {
    const h = harness(); await quoteReady(h);
    const first = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await first;
    h.events().onSuccess({ status: 1, data: { confirmation_number: "123" } });
    expect(h.render().all.some(n => n.props?.["data-testid"] === "personal-checkout-retry")).toBe(false);
    h.unmount(); safety.resetCheckoutSafetyForTests();
    const guide = harness({ product: "guide" });
    const payment = guide.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await payment;
    guide.events().onError({});
    expect(guide.render().all.some(n => n.props?.["data-testid"] === "personal-checkout-retry")).toBe(false);
    guide.unmount();
  });
});

const existingResume = (): helpers.PersonalMatchmakingResume => ({
  attemptId: ATTEMPT, fullName: "Synthetic Buyer", email: "synthetic@example.test", phone: "0500000000",
  authCode: "synthetic-original-auth", processToken: "synthetic-original-process", purchaseTrackingToken: "b".repeat(64),
  quote: { ...VALID_QUOTE, quoteToken: "resume-only" },
});

describe("real GrowWallet authenticated replay-only continuation", () => {
  it("opens original authorization with original price, no new quote, lead or process even on double click", async () => {
    const h = harness({ resume: existingResume() });
    const view = h.render();
    expect(view.email.props.disabled).toBe(true);
    expect(view.pay.props.disabled).toBe(false);
    expect(view.quoteButton).toBeUndefined();
    expect(h.text(view.summary)).toContain("2,025.90 ₪");
    const a = view.pay.props.onClick(), b = view.pay.props.onClick();
    await vi.advanceTimersByTimeAsync(1200); await Promise.all([a, b]);
    expect(h.resumeQuery).toHaveBeenCalledOnce();
    expect(h.resumeQuery).toHaveBeenCalledWith({ trackingToken: "b".repeat(64), processToken: "synthetic-original-process", expectedProduct: "personal_matchmaking" });
    expect(h.window.growPayment.renderPaymentOptions).toHaveBeenCalledWith("synthetic-original-auth");
    expect(h.createProcess).not.toHaveBeenCalled(); expect(h.saveLead).not.toHaveBeenCalled(); expect(h.quote).not.toHaveBeenCalled();
  });
  it("rechecks before reopening after close and blocks a newly detected payment", async () => {
    const resume = existingResume();
    const query = vi.fn().mockResolvedValueOnce(resume).mockRejectedValueOnce(new Error("התשלום עבור מוצר זה כבר זוהה"));
    const h = harness({ resume, resumeQuery: query });
    const first = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await first;
    h.events().onClose(); h.render();
    const second = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await second;
    expect(query).toHaveBeenCalledTimes(2);
    expect(h.window.growPayment.renderPaymentOptions).toHaveBeenCalledTimes(1);
    expect(h.render().pay.props.disabled).toBe(true);
    expect(h.createProcess).not.toHaveBeenCalled();
  });
  it.each(["attemptId", "processToken", "authCode", "email"])("rejects changed %s from a stale or mismatched reply", async key => {
    const resume = existingResume();
    const h = harness({ resume, resumeQuery: vi.fn().mockResolvedValue({ ...resume, [key]: key === "email" ? "other@example.test" : "changed" }) });
    const pay = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await pay;
    expect(h.window.growPayment.renderPaymentOptions).not.toHaveBeenCalled();
    expect(h.createProcess).not.toHaveBeenCalled(); expect(h.saveLead).not.toHaveBeenCalled();
    expect(h.render().pay.props.disabled).toBe(true);
  });
  it("network uncertainty while rechecking never falls back to a new checkout", async () => {
    const h = harness({ resume: existingResume(), resumeQuery: vi.fn().mockRejectedValue(new Error("Failed to fetch")) });
    const pay = h.render().pay.props.onClick(); await vi.advanceTimersByTimeAsync(1200); await pay;
    expect(h.window.growPayment.renderPaymentOptions).not.toHaveBeenCalled();
    expect(h.createProcess).not.toHaveBeenCalled(); expect(h.render().pay.props.disabled).toBe(true);
    expect(h.render().all.some(n => n.props?.["data-testid"] === "personal-checkout-retry")).toBe(false);
    h.unmount();
  });
});
