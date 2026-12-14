import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import * as launch from "../../../shared/personalMatchmakingLaunch";

const NOW = Date.UTC(2026, 11, 8, 12);
const PROOF = { trackingToken: "a".repeat(64), processToken: "synthetic-exact-process", expectedProduct: "personal_matchmaking", storedAt: NOW };
const CONFIRMED = { status: "confirmed", product: "personal_matchmaking", currency: "ILS", amountAgorot: 202590,
  confirmedAt: NOW, proposalTarget: 6, priorityMeeting: true, serviceStatus: "awaiting_meeting" };

function harness(response: unknown, hasProof = true) {
  const states: any[] = [], deps: any[][] = [], cleanups: any[] = [], effects: any[] = [], refs: any[] = [];
  let si = 0, ei = 0, ri = 0;
  const storage = new Map<string, string>();
  if (hasProof) storage.set("personal_matchmaking_checkout_proof", JSON.stringify(PROOF));
  const receiptStatus = vi.fn().mockResolvedValue(response);
  const legacyPaymentStatus = vi.fn(() => { throw new Error("Wrong receipt endpoint"); });
  const measurePurchase = vi.fn().mockReturnValue(true);
  const react = {
    useState(initial: any) { const i = si++; if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
      return [states[i], (value: any) => { states[i] = typeof value === "function" ? value(states[i]) : value; }]; },
    useRef(initial: any) { return refs[ri++] ??= { current: initial }; },
    useEffect(fn: any, next: any[] = []) { const i = ei++; const prev = deps[i];
      if (!prev || next.some((v, j) => !Object.is(v, prev[j]))) { deps[i] = next; effects.push(() => { if (typeof cleanups[i] === "function") cleanups[i](); cleanups[i] = fn(); }); } },
  };
  const jsx = (type: any, props: any) => ({ type, props });
  const utils = { client: { personalMatchmaking: { receiptStatus: { query: receiptStatus } }, payment: { checkoutStatus: { query: legacyPaymentStatus } } } };
  const modules: Record<string, any> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "lucide-react": { CheckCircle2: "CheckCircle2", CircleAlert: "CircleAlert", Clock3: "Clock3", ShieldCheck: "ShieldCheck" },
    "@shared/personalMatchmakingLaunch": launch,
    "@/lib/personalMatchmakingMeasurement": { trackPersonalMatchmakingPurchase: measurePurchase },
    "@/lib/trpc": { trpc: { useUtils: () => utils } } };
  const context = createContext({ window: { location: { origin: "https://synthetic.example.test", search: "?paid=1&audience=isPlus" }, sessionStorage: {
    getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key),
  } }, document: { title: "" }, Date, URL, setTimeout, clearTimeout, exports: {}, module: { exports: {} },
    require: (name: string) => { if (!(name in modules)) throw new Error(`Unmocked import forbidden: ${name}`); return modules[name]; },
    fetch: () => { throw new Error("Network forbidden"); } });
  runInContext(transformSync(readFileSync(resolve(process.cwd(), "client/src/lib/personalMatchmakingCheckout.ts"), "utf8"), { loader: "ts", format: "cjs" }).code, context);
  modules["@/lib/personalMatchmakingCheckout"] = (context as any).module.exports;
  (context as any).module = { exports: {} }; (context as any).exports = {};
  runInContext(transformSync(readFileSync(resolve(process.cwd(), "client/src/pages/ThankYouPersonalMatchmaking.tsx"), "utf8"), { loader: "tsx", format: "cjs", jsx: "automatic" }).code, context);
  const Component = (context as any).module.exports.default;
  function render() { si = ei = ri = 0; const tree = Component(); effects.splice(0).forEach(fn => fn()); return tree; }
  const text = (node: any): string => node === undefined || node === null || typeof node === "boolean" ? "" : Array.isArray(node) ? node.map(text).join(" ") : typeof node === "object" ? text(node.props?.children) : String(node);
  return { render, text, receiptStatus, legacyPaymentStatus, measurePurchase, unmount: () => cleanups.forEach(fn => { if (typeof fn === "function") fn(); }) };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe("actual thank-you page with exact original payment proof", () => {
  it("shows verified target and exact priority only after dedicated server receipt", async () => {
    const h = harness(CONFIRMED);
    expect(h.text(h.render())).not.toContain("6 הצעות");
    await vi.advanceTimersByTimeAsync(0);
    const text = h.text(h.render());
    expect(h.receiptStatus).toHaveBeenCalledWith({ trackingToken: PROOF.trackingToken, processToken: PROOF.processToken, expectedProduct: "personal_matchmaking" });
    expect(h.legacyPaymentStatus).not.toHaveBeenCalled();
    expect(h.measurePurchase).toHaveBeenCalledWith(CONFIRMED);
    expect(text).toContain("התשלום אומת בהצלחה");
    expect(text).toContain("6 הצעות");
    expect(text).toContain("קדימות בקבלת תאריך לפגישה עם הילית, בהתאם לזמינות. מספר שעות הפגישה מוגבל.");
    expect(text).toContain("אין התחייבות לדייט או לזוגיות");
  });
  it("shows paid registration CTA only from a confirmed server-provided invite", async () => {
    const h = harness({ ...CONFIRMED, registrationUrl: "https://hilitcaspi.com/join?free_token=synthetic-invite" });
    h.render(); await vi.advanceTimersByTimeAsync(0);
    const text = h.text(h.render());
    expect(text).toContain("להשלמת ההרשמה למאגר, ללא תשלום נוסף");
    expect(text).toContain("יישלח למייל קישור להרשמה למאגר");
    expect(text).not.toContain("תיקיות הספאם");
    const pending = harness({ status: "pending", registrationUrl: "/join?free_token=synthetic-invite" });
    pending.render(); await vi.advanceTimersByTimeAsync(0);
    expect(pending.text(pending.render())).not.toContain("להשלמת ההרשמה למאגר, ללא תשלום נוסף");
    expect(pending.text(pending.render())).not.toContain("יישלח למייל קישור להרשמה למאגר");
    pending.unmount();
  });
  it("does not infer benefits from SDK success, URL claims or absent stored proof", async () => {
    const h = harness({ status: 1, data: { confirmation_number: "123" }, proposalTarget: 6, priorityMeeting: true });
    h.render(); await vi.advanceTimersByTimeAsync(0);
    expect(h.measurePurchase).not.toHaveBeenCalled();
    expect(h.text(h.render())).not.toContain("6 הצעות");
    expect(h.text(h.render())).not.toContain("קדימות בקבלת תאריך");
    const noProof = harness(CONFIRMED, false);
    expect(noProof.text(noProof.render())).not.toContain("מה קורה עכשיו");
    expect(noProof.receiptStatus).not.toHaveBeenCalled();
  });
  it("suppresses target and priority for requires_review and incomplete receipt metadata", async () => {
    for (const response of [{ ...CONFIRMED, serviceStatus: "requires_review" }, { ...CONFIRMED, proposalTarget: undefined }]) {
      const h = harness(response); h.render(); await vi.advanceTimersByTimeAsync(0);
      const text = h.text(h.render());
      expect(text).not.toContain("6 הצעות");
      expect(text).not.toContain("5 הצעות");
      expect(text).not.toContain("קדימות בקבלת תאריך");
    }
  });
  it("keeps pending proof retry read-only and bounded", async () => {
    const h = harness({ status: "pending" }); h.render();
    await vi.advanceTimersByTimeAsync(62000);
    expect(h.receiptStatus).toHaveBeenCalledTimes(30);
    expect(h.measurePurchase).not.toHaveBeenCalled();
    expect(h.text(h.render())).toContain("בדיקת סטטוס שוב ללא חיוב");
    expect(h.text(h.render())).not.toContain("מה קורה עכשיו");
    h.unmount();
  });
  it("retries an unavailable pixel without querying or changing the confirmed receipt", async () => {
    const h = harness(CONFIRMED); h.measurePurchase.mockReturnValue(false);
    h.render(); await vi.advanceTimersByTimeAsync(12000);
    expect(h.receiptStatus).toHaveBeenCalledOnce();
    expect(h.measurePurchase).toHaveBeenCalledTimes(10);
    expect(h.text(h.render())).toContain("התשלום אומת בהצלחה");
    h.unmount();
  });
  it("cancels pending measurement retries when the receipt page unmounts", async () => {
    const h = harness(CONFIRMED); h.measurePurchase.mockReturnValue(false);
    h.render(); await vi.advanceTimersByTimeAsync(0); h.unmount();
    await vi.advanceTimersByTimeAsync(12000);
    expect(h.measurePurchase).toHaveBeenCalledOnce();
    expect(h.legacyPaymentStatus).not.toHaveBeenCalled();
  });
});
