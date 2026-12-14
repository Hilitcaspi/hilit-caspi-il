import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import * as launch from "../shared/personalMatchmakingLaunch";

const source = readFileSync(resolve(process.cwd(), "client/src/pages/ThankYouPersonalMatchmaking.tsx"), "utf8");
const helperSource = readFileSync(resolve(process.cwd(), "client/src/lib/personalMatchmakingCheckout.ts"), "utf8");
const appSource = readFileSync(resolve(process.cwd(), "client/src/App.tsx"), "utf8");
const PROOF_KEY = "personal_matchmaking_checkout_proof";
const now = 1_800_000_000_000;
const proof = () => ({ trackingToken: "a".repeat(64), processToken: "Synthetic-Exact-Process", expectedProduct: "personal_matchmaking", storedAt: now });
const confirmed = (overrides: Record<string, unknown> = {}) => ({ status: "confirmed", product: "personal_matchmaking", amountAgorot: 255000, currency: "ILS", confirmedAt: now, proposalTarget: 5, priorityMeeting: false, serviceStatus: "pending_profile", ...overrides });

type Node = { type: unknown; props: { children?: unknown; onClick?: () => void; [key: string]: unknown } };
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Node;
  return [node, ...nodes(node.props.children)];
}
function text(tree: unknown): string {
  if (Array.isArray(tree)) return tree.map(text).join(" ");
  if (tree === null || tree === undefined || typeof tree === "boolean") return "";
  if (typeof tree !== "object") return String(tree);
  return text((tree as Node).props?.children);
}

/** Execute the actual page with synthetic hooks and a SELECT-only RPC mock.
 * No application server, DB, provider, browser, or network is started.
 */
function harness(opts: { stored?: unknown; blockedStorage?: boolean; response?: unknown; search?: string } = {}) {
  const storage = new Map<string, string>();
  if (opts.stored !== undefined) storage.set(PROOF_KEY, typeof opts.stored === "string" ? opts.stored : JSON.stringify(opts.stored));
  const checkoutStatus = vi.fn().mockResolvedValue(opts.response ?? { status: "pending" });
  const sessionStorage = {
    getItem: vi.fn((key: string) => { if (opts.blockedStorage) throw new Error("Storage blocked"); return storage.get(key) ?? null; }),
    setItem: vi.fn((key: string, value: string) => { if (opts.blockedStorage) throw new Error("Storage blocked"); storage.set(key, value); }),
    removeItem: vi.fn((key: string) => { if (opts.blockedStorage) throw new Error("Storage blocked"); storage.delete(key); }),
  };
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const effectDeps: Array<unknown[] | undefined> = [];
  const cleanups: Array<unknown> = [];
  let stateIndex = 0, refIndex = 0, effectIndex = 0;
  const effects: Array<() => void> = [];
  const react = {
    useState(initial: unknown) {
      const index = stateIndex++;
      if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
      return [states[index], (value: unknown) => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
    },
    useRef(initial: unknown) { return refs[refIndex++] ??= { current: initial }; },
    useEffect(effect: () => unknown, deps?: unknown[]) {
      const index = effectIndex++;
      const previous = effectDeps[index];
      if (!deps || !previous || deps.some((value, i) => !Object.is(value, previous[i]))) {
        effectDeps[index] = deps;
        effects.push(() => {
          if (typeof cleanups[index] === "function") cleanups[index]();
          cleanups[index] = effect();
        });
      }
    },
  };
  const jsx = (type: unknown, props: Node["props"]) => ({ type, props });
  const utils = { client: { personalMatchmaking: { receiptStatus: { query: checkoutStatus } } } };
  const measurePurchase = vi.fn().mockReturnValue(true);
  const modules: Record<string, unknown> = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "lucide-react": { CheckCircle2: "CheckCircle2", CircleAlert: "CircleAlert", Clock3: "Clock3", ShieldCheck: "ShieldCheck" },
    "@shared/personalMatchmakingLaunch": launch,
    "@/lib/personalMatchmakingMeasurement": { trackPersonalMatchmakingPurchase: measurePurchase },
    "@/lib/trpc": { trpc: { useUtils: () => utils } },
  };
  const document = { title: "" };
  const context = createContext({
    window: { sessionStorage, location: { search: opts.search ?? "", origin: "https://hilitcaspi.com" } }, document,
    localStorage: { getItem: () => { throw new Error("Shared analytics storage forbidden"); } },
    exports: {}, module: { exports: {} }, setTimeout, clearTimeout, Date, URL,
    require: (name: string) => { if (!(name in modules)) throw new Error(`Unmocked import forbidden: ${name}`); return modules[name]; },
    fetch: () => { throw new Error("Network forbidden"); },
  });
  // Evaluate the dependency-free production helper against this tab's storage
  // and fake clock, rather than substituting a permissive storage mock.
  runInContext(transformSync(helperSource, { loader: "ts", format: "cjs" }).code, context);
  const helpers = (context as any).module.exports;
  modules["@/lib/personalMatchmakingCheckout"] = helpers;
  (context as any).module = { exports: {} };
  (context as any).exports = {};
  runInContext(transformSync(source, { loader: "tsx", format: "cjs", jsx: "automatic" }).code, context);
  const api = (context as any).module.exports as {
    default: () => Node;
    rememberPersonalMatchmakingCheckoutProof: (value: unknown) => boolean;
    readPersonalMatchmakingCheckoutProof: () => unknown;
    personalMatchmakingReceiptStatus: (value: unknown) => string;
  };
  function render() {
    stateIndex = refIndex = effectIndex = 0;
    const tree = api.default();
    effects.splice(0).forEach(effect => effect());
    return tree;
  }
  return { api, render, checkoutStatus, sessionStorage, storage, document, measurePurchase,
    unmount: () => cleanups.forEach(cleanup => { if (typeof cleanup === "function") cleanup(); }),
  };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { vi.useRealTimers(); });

const flush = () => vi.advanceTimersByTimeAsync(0);

describe("personal-matchmaking receipt proof handoff", () => {
  it("stores exact product/process proof in tab storage, without treating it as paid", () => {
    const h = harness();
    expect(h.api.rememberPersonalMatchmakingCheckoutProof(proof())).toBe(true);
    expect(h.api.readPersonalMatchmakingCheckoutProof()).toEqual(proof());
    expect(text(h.render())).not.toContain("התשלום אומת בהצלחה");
    expect(h.checkoutStatus).toHaveBeenCalledWith({ trackingToken: proof().trackingToken, processToken: proof().processToken, expectedProduct: "personal_matchmaking" });
    expect(h.checkoutStatus).toHaveBeenCalledOnce();
  });

  it("stores only exact bearer references and product/time, never response flags or personal data", () => {
    const h = harness();
    expect(h.api.rememberPersonalMatchmakingCheckoutProof({ ...proof(), status: 1, serverVerified: true, email: "synthetic@example.test" })).toBe(true);
    expect(JSON.parse(h.storage.get(PROOF_KEY)!)).toEqual(proof());
  });

  it.each([
    undefined, "malformed-json", { ...proof(), expectedProduct: "session" },
    { ...proof(), trackingToken: "A".repeat(64) }, { ...proof(), trackingToken: "a".repeat(63) },
    { ...proof(), processToken: "" }, { ...proof(), processToken: "   " }, { ...proof(), processToken: "x".repeat(256) },
    { ...proof(), storedAt: now + 1 }, { ...proof(), storedAt: now - 86_400_000 }, { ...proof(), storedAt: 0 },
  ])("fails closed on absent, malformed, wrong-product or stale proof: %j", stored => {
    const h = harness({ stored, search: "?paid=1&status=confirmed&serverVerified=true&processToken=Synthetic-Exact-Process" });
    const htmlText = text(h.render());
    expect(htmlText).toContain("עדיין אין אישור תשלום מאומת");
    expect(htmlText).not.toContain("הצוות ייצור קשר בתוך יום עסקים אחד");
    expect(htmlText).not.toContain("מה קורה עכשיו?");
    expect(h.checkoutStatus).not.toHaveBeenCalled();
  });

  it("tolerates blocked storage and clears stale proof before a malformed replacement", () => {
    const blocked = harness({ blockedStorage: true });
    expect(blocked.api.rememberPersonalMatchmakingCheckoutProof(proof())).toBe(false);
    expect(blocked.api.readPersonalMatchmakingCheckoutProof()).toBeUndefined();
    expect(text(blocked.render())).toContain("עדיין אין אישור תשלום מאומת");
    const stale = harness({ stored: proof() });
    expect(stale.api.rememberPersonalMatchmakingCheckoutProof({ trackingToken: "invalid" })).toBe(false);
    expect(stale.storage.has(PROOF_KEY)).toBe(false);
  });
});

describe("actual personal-matchmaking thank-you page, offline", () => {
  it("shows full fulfillment copy only after exact server-confirmed product proof", async () => {
    const h = harness({ stored: proof(), response: confirmed() });
    const initial = h.render();
    expect(text(initial)).toContain("בודקים את אישור התשלום");
    expect(text(initial)).not.toContain("מה קורה עכשיו?");
    expect(nodes(initial).some(node => node.type === "CheckCircle2")).toBe(false);
    await flush();
    const verified = h.render();
    const copy = text(verified);
    for (const phrase of ["התשלום אומת בהצלחה", "הצוות ייצור קשר בתוך יום עסקים אחד", "פגישה אישית של 60 דקות עם הילית", "לאחר הפגישה מתחיל החיפוש האישי", "לפחות 5 הצעות התאמה", "במהלך 3 חודשים ממועד הפגישה בפועל", "עד להשלמת כל 5 ההצעות ללא תוספת תשלום", "ללקוחות חדשים, הגישה למאגר כלולה במחיר", "פרטי קשר נמסרים רק אחרי אישור הדדי של שני הצדדים", "העמוד מאמת את התשלום ואת פרטי השירות הזמינים במערכת"]) expect(copy).toContain(phrase);
    expect(copy).not.toMatch(/[–—]|[א-ת]\/[א-ת]/);
    expect(nodes(verified).some(node => node.type === "CheckCircle2")).toBe(true);
    expect(nodes(verified).find(node => node.type === "header")?.props).toMatchObject({ role: "status", "aria-live": "polite" });
    expect(copy).not.toContain("קיבלת אישור רכישה במייל");
    expect(h.checkoutStatus).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(h.checkoutStatus).toHaveBeenCalledOnce();
  });

  it.each([
    { status: 1, serverVerified: true }, { status: "already_tracked" }, { status: "invalid" }, { status: "review" },
    { status: "unavailable" }, null, confirmed({ product: "session" }), confirmed({ currency: "USD" }),
    confirmed({ amountAgorot: 0 }), confirmed({ amountAgorot: -1 }), confirmed({ amountAgorot: 1.5 }),
    confirmed({ amountAgorot: "255000" }), confirmed({ confirmedAt: 0 }), confirmed({ confirmedAt: now + 1 }),
    confirmed({ confirmedAt: "1800000000000" }), confirmed({ confirmedAt: 1.5 }),
  ])("never claims paid from invalid or incomplete result: %j", async response => {
    const h = harness({ stored: proof(), response });
    h.checkoutStatus.mockResolvedValue(response);
    h.render(); await flush();
    const tree = h.render();
    expect(text(tree)).toContain("עדיין אין אישור תשלום מאומת");
    expect(text(tree)).toContain("אין לשלם שוב לפני בירור");
    expect(text(tree)).not.toContain("הצוות ייצור קשר בתוך יום עסקים אחד");
    expect(nodes(tree).some(node => node.type === "CheckCircle2")).toBe(false);
  });

  it("accepts a legitimate discounted positive amount without hardcoding the list price", () => {
    expect(harness().api.personalMatchmakingReceiptStatus(confirmed({ amountAgorot: 225100 }))).toBe("confirmed");
  });

  it("bounds pending polling at 30 and a manual cycle at 5, blocking double click and keeping the exact proof", async () => {
    const h = harness({ stored: proof() });
    h.render(); await flush();
    await vi.advanceTimersByTimeAsync(58_000);
    let tree = h.render();
    expect(h.checkoutStatus).toHaveBeenCalledTimes(30);
    expect(text(tree)).toContain("הבדיקה נעצרה ללא אישור");
    expect(text(tree)).not.toContain("מה קורה עכשיו?");
    const retry = nodes(tree).find(node => node.type === "button")!;
    retry.props.onClick!(); retry.props.onClick!();
    tree = h.render(); await flush();
    expect(text(tree)).toContain("בודקים את אישור התשלום");
    await vi.advanceTimersByTimeAsync(8_000);
    expect(text(h.render())).toContain("הבדיקה נעצרה ללא אישור");
    expect(h.checkoutStatus).toHaveBeenCalledTimes(35);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.checkoutStatus).toHaveBeenCalledTimes(35);
    for (const [input] of h.checkoutStatus.mock.calls) expect(input).toEqual({ trackingToken: proof().trackingToken, processToken: proof().processToken, expectedProduct: "personal_matchmaking" });
    expect(h.sessionStorage.setItem).not.toHaveBeenCalled();
    expect(h.sessionStorage.removeItem).not.toHaveBeenCalled();
  });

  it("allows a later verified result on manual check, without opening payment or sending", async () => {
    const h = harness({ stored: proof(), response: { status: "review" } });
    h.render(); await flush();
    const retry = nodes(h.render()).find(node => node.type === "button")!;
    h.checkoutStatus.mockResolvedValue(confirmed());
    retry.props.onClick!(); h.render(); await flush();
    expect(text(h.render())).toContain("התשלום אומת בהצלחה");
    expect(h.checkoutStatus).toHaveBeenCalledTimes(2);
  });

  it("stops on network failure and on request timeout, and ignores a late success", async () => {
    const failed = harness({ stored: proof() });
    failed.checkoutStatus.mockRejectedValue(new Error("synthetic network failure"));
    failed.render(); await flush();
    expect(text(failed.render())).toContain("הבדיקה נעצרה ללא אישור");
    await vi.advanceTimersByTimeAsync(100_000);
    expect(failed.checkoutStatus).toHaveBeenCalledOnce();

    const timed = harness({ stored: { ...proof(), storedAt: Date.now() } });
    let finish!: (value: unknown) => void;
    timed.checkoutStatus.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    timed.render(); await vi.advanceTimersByTimeAsync(10_000);
    expect(text(timed.render())).toContain("הבדיקה נעצרה ללא אישור");
    finish(confirmed()); await flush();
    expect(text(timed.render())).not.toContain("התשלום אומת בהצלחה");
    expect(timed.checkoutStatus).toHaveBeenCalledOnce();
  });

  it("cancels scheduled polling and ignores in-flight results on unmount", async () => {
    const h = harness({ stored: proof() });
    h.render(); await flush(); h.unmount();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(h.checkoutStatus).toHaveBeenCalledOnce();
    const late = harness({ stored: { ...proof(), storedAt: Date.now() } });
    let finish!: (value: unknown) => void;
    late.checkoutStatus.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    late.render(); late.unmount(); finish(confirmed()); await flush();
    expect(text(late.render())).not.toContain("התשלום אומת בהצלחה");
  });
});

describe("routing and no-side-effect boundaries", () => {
  it("adds only the product-specific receipt route, preserving Hebrew and English session routes", () => {
    expect(appSource).toContain('path={"/thank-you/personal-matchmaking"} component={ThankYouPersonalMatchmaking}');
    expect(appSource).toContain('path={"/terms/personal-matchmaking"} component={TermsPersonalMatchmaking}');
    expect(appSource).toContain('path={"/thank-you/session"} component={ThankYouSession}');
    expect(appSource).toContain('path={"/thank-you/session"} component={EnThankYouSession}');
    expect(appSource).toContain('path={"/en/thank-you/session"} component={EnThankYouSession}');
    expect(appSource).toContain('location.replace(/\\/+$/, "") === "/thank-you/personal-matchmaking"');
    const heRouter = appSource.slice(appSource.indexOf("function HeRouter()"));
    expect(heRouter).toContain("<HePurchaseTracker />");
    expect(appSource.slice(appSource.indexOf("function UsRouter()"), appSource.indexOf("function HePurchaseTracker()"))).toContain("<VerifiedPurchaseTracker />");
  });

  it("keeps receipt verification read-only and isolates verified analytics from payment decisions", () => {
    expect(source).toContain("utils.client.personalMatchmaking.receiptStatus.query");
    expect(source).toContain('if (status === "confirmed") measureReceipt(result)');
    expect(source).not.toMatch(/useMutation|mutateAsync|confirmPurchaseTracking|createProcess\s*\(|fetch\s*\(|sendEmail|sendSms|gaPurchase|trackPurchase|location\.search|readPurchaseTrackingToken/);
    expect(helperSource).not.toMatch(/useMutation|mutateAsync|fetch\s*\(|sendEmail|sendSms|location\.search|readPurchaseTrackingToken/m);
    expect(source).not.toMatch(/[–—]/);
    expect(source).toContain('rel="noopener noreferrer"');
    expect(source).not.toContain("https://hilitcaspi.com/api/wa/thankyou");
  });
});
