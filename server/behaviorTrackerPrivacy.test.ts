import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicBehaviorPath } from "../shared/businessBehavior";
import { isV2BusinessTrackingPayload, sanitizeBusinessTrackingPayload } from "./businessTrackingPayload";
const identity = { behaviorVersion: 2, behaviorSessionId: "b2s_" + "a".repeat(32), behaviorPageId: "b2p_" + "b".repeat(32) };
const valid = (eventType = "button_click", metadata: Record<string, unknown> = {}) => ({ eventType, page: "/database", metadata: { ...identity, ...metadata } });

describe("v2 ingestion privacy", () => {
  it("returns undefined for legacy, null for malformed/version-mismatched v2", () => {
    expect(sanitizeBusinessTrackingPayload({ eventType: "page_view", metadata: { label: "legacy" } })).toBeUndefined();
    expect(isV2BusinessTrackingPayload(valid())).toBe(true);
    for (const behaviorVersion of [1, "2", null, 3]) expect(sanitizeBusinessTrackingPayload(valid("page_view", { behaviorVersion }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("page_view", { behaviorSessionId: "a@b.co" }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("page_view", { behaviorPageId: "token" }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload({ ...valid(), metadata: JSON.stringify(identity) })).toBeNull();
  });
  it("drops identity, free DOM content, answers, coupon and token fields via an exact allowlist", () => {
    const payload = {
      ...valid("button_click", { action: "interaction", category: "button", label: "Alice 0501234567", email: "a@b.co", name: "Alice", phone: "0501234567", coupon: "SECRET", token: "SECRET", leadId: 55, answer: "SECRET", result: "SECRET", gender: "SECRET", path: "#Alice", href: "/join/SECRET", form: "SECRET", value: "SECRET", destination: "SECRET", placement: "SECRET" }),
      email: "a@b.co", leadId: 55, emailJourney: "SECRET", emailIndex: 4, userAgent: "SECRET", ip: "SECRET",
    };
    const output = sanitizeBusinessTrackingPayload(payload);
    expect(output).toEqual({ eventType: "button_click", page: "/database", metadata: { ...identity, product: "database", action: "interaction", category: "button" } });
    expect(JSON.stringify(output)).not.toMatch(/Alice|0501234567|a@b.co|SECRET/);
  });
  it("only accepts exact known public paths; removes query and hash", () => {
    for (const page of ["/crm", "/team/login", "/match/respond", "/matches", "/my-profile", "/join", "/join/token", "/thank-you/database", "/course/view", "/guide/access", "/unknown/email", "/database/secret", "//database", "/%64atabase"]) {
      expect(publicBehaviorPath(page)).toBeUndefined();
      expect(sanitizeBusinessTrackingPayload({ ...valid(), page })).toBeNull();
    }
    expect(sanitizeBusinessTrackingPayload({ ...valid("page_view"), page: "/database/?email=a@b.co#token" })?.page).toBe("/database");
  });
  it("uses schema enum event types only, with valid fixed checkout codes", () => {
    expect(sanitizeBusinessTrackingPayload(valid("purchase"))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("arbitrary"))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("button_click", { action: "checkout_stage", product: "database", stage: "sdk_failure", reason: "connectivity", landing: "/join/secret" }))?.metadata).toMatchObject({ stage: "sdk_failure", reason: "connectivity", landing: "/" });
    expect(sanitizeBusinessTrackingPayload(valid("button_click", { action: "checkout_stage", stage: "sdk_failure", reason: "a@b.co" }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("button_click", { action: "checkout_stage", stage: "raw error" }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("button_click", { product: "unknown_product" }))).toBeNull();
  });
  it("engagement must be cumulative numeric section_view, not page_view or string data", () => {
    expect(sanitizeBusinessTrackingPayload(valid("page_view", { action: "engagement", activeSeconds: 10, maxScroll: 20 }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("page_view", { timeOnPage: "30", maxScroll: "75" }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("section_view", { action: "engagement", activeSeconds: "10", maxScroll: 20 }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("section_view", { action: "engagement", activeSeconds: -5, maxScroll: 20 }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("section_view", { action: "engagement", activeSeconds: Infinity, maxScroll: 20 }))).toBeNull();
    expect(sanitizeBusinessTrackingPayload(valid("section_view", { action: "engagement", activeSeconds: 1e8, maxScroll: 1e8 }))?.metadata).toMatchObject({ activeSeconds: 14400, maxScroll: 100 });
  });
  it("retains bounded campaign codes and strips email, phone, URL and token-like UTM values", () => {
    const safe = sanitizeBusinessTrackingPayload({ ...valid(), utmSource: "meta", utmMedium: "paid_social", utmCampaign: "winter_2026", utmContent: "variant-a", utmTerm: "SECRET" });
    expect(safe).toMatchObject({ utmSource: "meta", utmMedium: "paid_social", utmCampaign: "winter_2026", utmContent: "variant-a" });
    const stripped = sanitizeBusinessTrackingPayload({ ...valid(), utmSource: "alice@example.com", utmMedium: "0501234567", utmCampaign: "token_SECRET", utmContent: "https://x.test?name=Alice" });
    expect(stripped).toEqual(sanitizeBusinessTrackingPayload(valid()));
    expect(sanitizeBusinessTrackingPayload({ ...valid(), utmCampaign: "a".repeat(101) })).toEqual(sanitizeBusinessTrackingPayload(valid()));
  });
  it("DNA/compass accepts pure explicit stages, never quiz answers, results or automatic DOM signals", () => {
    for (const page of ["/dna", "/dna-quiz", "/compass"]) {
      const out = sanitizeBusinessTrackingPayload({ ...valid("button_click", { action: "step_complete", step: 4, answer: "SECRET", result: "SECRET", gender: "SECRET", label: "button", category: "button" }), page });
      expect(out?.metadata).toEqual({ ...identity, action: "step_complete" });
      for (const action of ["engagement", "repeated_click", "form_invalid", "interaction", "result_accuracy"]) {
        expect(sanitizeBusinessTrackingPayload({ ...valid(action === "engagement" ? "section_view" : "button_click", { action, activeSeconds: 20, maxScroll: 50 }), page })).toBeNull();
      }
    }
  });
});

class Hub {
  listeners = new Map<string, Array<(e: any) => void>>();
  addEventListener(type: string, fn: (e: any) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  emit(type: string, target?: unknown) { for (const fn of this.listeners.get(type) ?? []) fn({ type, target }); }
}
class Node {
  constructor(public tagName: string, public form?: Node, public type = "text") {}
  closest(selector: string): Node | null {
    if (selector === "[data-behavior-private]") return null;
    if (selector === "form") return this.tagName === "FORM" ? this : this.form ?? null;
    return ["BUTTON", "A", "INPUT"].includes(this.tagName) ? this : null;
  }
  get textContent(): never { throw new Error("private DOM text read"); }
  get id(): never { throw new Error("private DOM ID read"); }
  get value(): never { throw new Error("private form value read"); }
  get action(): never { throw new Error("private action URL read"); }
  getAttribute(): never { throw new Error("private DOM attribute read"); }
}
let win: Hub & { location: any; sessionStorage: any; localStorage?: any; innerHeight: number; scrollY: number };
let doc: Hub & { visibilityState: string; hasFocus: () => boolean; documentElement: any; referrer: string };
let focus = true;
let requests: Array<any> = [];
let memory: Map<string, string>;
let tracker: typeof import("../client/src/lib/behaviorTracker");
let tracking: typeof import("../client/src/lib/track");
async function setup(path = "/database", denied = false, initialize = true) {
  memory = new Map();
  const storage = { getItem: (key: string) => { if (denied) throw new Error("denied"); return memory.get(key) ?? null; }, setItem: (key: string, value: string) => { if (denied) throw new Error("denied"); memory.set(key, value); } };
  win = Object.assign(new Hub(), { location: { pathname: path, search: "", hostname: "hilitcaspi.co.il" }, sessionStorage: storage, innerHeight: 100, scrollY: 0 });
  Object.defineProperty(win, "localStorage", { get() { throw new Error("no permanent identity storage allowed"); } });
  doc = Object.assign(new Hub(), { visibilityState: "visible", hasFocus: () => focus, documentElement: { scrollHeight: 1100 }, referrer: "" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => { requests.push(JSON.parse(options.body)); return {}; }));
  vi.stubGlobal("performance", { now: () => Date.now() });
  tracking = await import("../client/src/lib/track");
  tracker = await import("../client/src/lib/behaviorTracker");
  if (initialize) tracker.initBehaviorTracker();
}
function navigate(path: string) {
  win.location.pathname = path;
  tracker.resetBehaviorTracker(path);
  tracking.trackPageView(path);
}
function engagement() { return requests.filter(e => e.metadata?.action === "engagement"); }
function actions(action: string) { return requests.filter(e => e.metadata?.action === action); }
beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(0); focus = true; requests = []; });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("real anonymous client tracker with deterministic DOM and timers", () => {
  it("supports reset-only initialization exactly once", async () => {
    await setup("/database", false, false);
    tracker.resetBehaviorTracker("/database");
    tracker.resetBehaviorTracker("/database");
    tracker.initBehaviorTracker();
    expect(doc.listeners.get("click")).toHaveLength(1);
    doc.emit("click", new Node("BUTTON"));
    expect(actions("interaction")).toHaveLength(1);
  });
  it("produces one page_view per visit even with explicit mount and navigation duplicates", async () => {
    await setup();
    tracking.trackPageView("/database");
    tracking.track({ eventType: "page_view", page: "/database", metadata: { product: "database", value: 299 } });
    tracker.resetBehaviorTracker("/database");
    tracking.trackPageView("/database");
    expect(requests.filter(e => e.eventType === "page_view")).toHaveLength(1);
    const first = requests[0].metadata;
    navigate("/course");
    navigate("/database");
    const entries = requests.filter(e => e.eventType === "page_view");
    expect(entries).toHaveLength(3);
    expect(entries[2].metadata.behaviorPageId).not.toBe(first.behaviorPageId);
    expect(entries[2].metadata.behaviorSessionId).toBe(first.behaviorSessionId);
  });
  it("supports existing track-first/reset-second hook ordering", async () => {
    await setup();
    tracking.trackPageView("/database");
    vi.advanceTimersByTime(5000);
    win.location.pathname = "/course";
    tracking.trackPageView("/course");
    tracker.resetBehaviorTracker("/course");
    expect(engagement()[0].page).toBe("/database");
    expect(engagement()[0].metadata.behaviorPageId).toBe(requests[0].metadata.behaviorPageId);
    vi.advanceTimersByTime(1000);
    win.emit("pagehide");
    const course = requests.find(e => e.eventType === "page_view" && e.page === "/course");
    expect(engagement()[1].metadata.behaviorPageId).toBe(course.metadata.behaviorPageId);
  });
  it("uses only visible focused time, cumulative heartbeats and no duplicate hidden/pagehide flushes", async () => {
    await setup();
    tracking.trackPageView();
    vi.advanceTimersByTime(10000);
    doc.visibilityState = "hidden";
    doc.emit("visibilitychange");
    expect(engagement().map(e => e.metadata.activeSeconds)).toEqual([10]);
    doc.emit("visibilitychange"); win.emit("pagehide");
    vi.advanceTimersByTime(120000);
    expect(engagement()).toHaveLength(1);
    doc.visibilityState = "visible"; doc.emit("visibilitychange");
    vi.advanceTimersByTime(5000);
    focus = false; win.emit("blur");
    expect(engagement().map(e => e.metadata.activeSeconds)).toEqual([10, 15]);
    vi.advanceTimersByTime(30000);
    focus = true; win.emit("focus");
    vi.advanceTimersByTime(3000);
    win.emit("pagehide"); win.emit("pagehide");
    expect(engagement().map(e => e.metadata.activeSeconds)).toEqual([10, 15, 18]);
    expect(requests.filter(e => e.eventType === "page_view")).toHaveLength(1);
    expect(engagement().every(e => e.eventType === "section_view")).toBe(true);
  });
  it("pauses an initially hidden tab and resumes safely with bfcache pageshow", async () => {
    await setup("/database", false, false);
    doc.visibilityState = "hidden";
    tracker.initBehaviorTracker();
    vi.advanceTimersByTime(45000);
    expect(engagement()).toHaveLength(0);
    doc.visibilityState = "visible"; win.emit("pageshow");
    vi.advanceTimersByTime(4000); win.emit("pagehide");
    expect(engagement()[0].metadata.activeSeconds).toBe(4);
  });
  it("blocked sessionStorage keeps random IDs stable in memory without touching permanent storage", async () => {
    await setup("/database", true);
    tracking.trackPageView();
    doc.emit("click", new Node("BUTTON"));
    navigate("/course");
    tracking.trackCheckoutStage("course", "sdk_success");
    const sessions = requests.map(e => e.metadata.behaviorSessionId);
    expect(new Set(sessions).size).toBe(1);
    expect(sessions[0]).toMatch(/^b2s_[a-f0-9]{32}$/);
    expect(new Set(requests.map(e => e.metadata.behaviorPageId)).size).toBe(2);
    expect(memory.size).toBe(0);
  });
  it("handles denied storage-property access and insecure-context random generation", async () => {
    await setup("/database", false, false);
    Object.defineProperty(win, "sessionStorage", { get() { throw new Error("property blocked"); } });
    vi.stubGlobal("crypto", undefined);
    tracker.initBehaviorTracker();
    tracking.trackPageView();
    doc.emit("click", new Node("BUTTON"));
    expect(requests).toHaveLength(2);
    expect(requests[0].metadata.behaviorSessionId).toMatch(/^b2s_[a-f0-9]{32}$/);
    expect(requests[1].metadata.behaviorSessionId).toBe(requests[0].metadata.behaviorSessionId);
  });
  it("reload reuses tab sessionStorage session but makes a fresh page visit ID", async () => {
    await setup();
    tracking.trackPageView();
    const first = requests[0].metadata;
    vi.resetModules();
    const reloaded = await import("../client/src/lib/track");
    reloaded.trackPageView();
    expect(requests[1].metadata.behaviorSessionId).toBe(first.behaviorSessionId);
    expect(requests[1].metadata.behaviorPageId).not.toBe(first.behaviorPageId);
    expect(Array.from(memory.keys()).sort()).toEqual(["hc_behavior_v2_session", "hc_landing_path"]);
  });
  it("never reads private DOM on excluded paths, even if SPA reset has not happened", async () => {
    await setup();
    const poison = { closest: () => { throw new Error("private DOM touched"); } };
    for (const path of ["/crm", "/team/login", "/match/respond", "/matches", "/my-profile", "/join/token", "/thank-you/database", "/unexpected/route"]) {
      win.location.pathname = path;
      expect(() => { doc.emit("click", poison); doc.emit("focusin", poison); doc.emit("submit", poison); doc.emit("invalid", poison); win.emit("scroll", poison); }).not.toThrow();
    }
    expect(requests).toHaveLength(0);
  });
  it("never auto-captures DNA/compass DOM, but preserves explicit stage-only events", async () => {
    await setup("/compass");
    const poison = { closest: () => { throw new Error("quiz answer DOM read"); } };
    doc.emit("click", poison); doc.emit("focusin", poison); win.emit("scroll");
    vi.advanceTimersByTime(60000); win.emit("pagehide");
    expect(requests).toHaveLength(0);
    tracking.track({ eventType: "button_click", metadata: { action: "step_complete", step: 3, gender: "female", result: "private", answer: "private" } });
    expect(requests[0].metadata.action).toBe("step_complete");
    expect(JSON.stringify(requests)).not.toMatch(/female|private|answer|result|step":3/);
  });
  it("reports repeated clicks on the SAME target, not three clicks elsewhere, without DOM reads", async () => {
    await setup();
    const a = new Node("BUTTON"), b = new Node("BUTTON"), c = new Node("A");
    doc.emit("click", a); vi.advanceTimersByTime(100); doc.emit("click", b); vi.advanceTimersByTime(100); doc.emit("click", c);
    expect(actions("repeated_click")).toHaveLength(0);
    doc.emit("click", a); vi.advanceTimersByTime(100); doc.emit("click", a); vi.advanceTimersByTime(100); doc.emit("click", a); doc.emit("click", a);
    expect(actions("repeated_click")).toHaveLength(1);
    expect(actions("repeated_click")[0].metadata).toMatchObject({ label: "button", category: "button" });
    vi.advanceTimersByTime(1300);
    doc.emit("click", a); doc.emit("click", a); doc.emit("click", a);
    expect(actions("repeated_click")).toHaveLength(2);
  });
  it("tracks fixed form categories and native invalid codes, never values/action/name/IDs", async () => {
    await setup();
    const form = new Node("FORM"), field = new Node("INPUT", form, "email");
    doc.emit("focusin", field); doc.emit("focusin", field);
    doc.emit("invalid", field); doc.emit("invalid", field);
    doc.emit("submit", form);
    expect(requests.filter(e => e.eventType === "form_start")).toHaveLength(1);
    expect(requests.filter(e => e.eventType === "form_submit")).toHaveLength(1);
    expect(actions("form_invalid")).toHaveLength(1);
    expect(actions("form_invalid")[0].metadata.reason).toBe("email");
    expect(requests.every(e => !Object.hasOwn(e.metadata, "form") && !Object.hasOwn(e.metadata, "value"))).toBe(true);
  });
  it("serializes scroll thresholds once and maxScroll in a separate engagement event", async () => {
    await setup();
    tracking.trackPageView();
    win.scrollY = 800; win.emit("scroll"); vi.advanceTimersByTime(250);
    win.emit("scroll"); vi.advanceTimersByTime(250);
    expect(requests.filter(e => e.eventType === "scroll_depth").map(e => e.metadata.depth)).toEqual([25, 50, 75]);
    win.emit("pagehide");
    expect(engagement()[0].metadata.maxScroll).toBe(80);
    expect(requests.filter(e => e.eventType === "page_view")).toHaveLength(1);
  });
  it("strips explicit public identity/metadata and links checkout stages to page/session context", async () => {
    await setup();
    tracking.trackPageView("/database?email=alice@example.com#token");
    tracking.track({ eventType: "form_submit", metadata: { email: "alice@example.com", name: "Alice", phone: "0501234567", coupon: "SECRET", token: "SECRET" } });
    tracking.trackCheckoutStage("database", "sdk_failure", "connectivity");
    expect(requests[2].metadata).toMatchObject({ ...requests[0].metadata, action: "checkout_stage", stage: "sdk_failure", reason: "connectivity", landing: "/database" });
    expect(JSON.stringify(requests)).not.toMatch(/Alice|alice@example|0501234567|SECRET|leadId|coupon|token/);
    expect(requests.every(e => e.page === "/database")).toBe(true);
  });
  it("preserves explicit identity-bearing DNA completion as legacy without anonymous IDs or double sending", async () => {
    await setup("/dna-quiz");
    tracking.track({ eventType: "dna_quiz_complete", email: "test@example.com", leadId: 42, emailJourney: "dna", emailIndex: 1, metadata: { feature: "dna_quiz", ...identity } });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ eventType: "dna_quiz_complete", email: "test@example.com", leadId: 42, emailJourney: "dna", emailIndex: 1, metadata: { feature: "dna_quiz" } });
    expect(JSON.stringify(requests)).not.toMatch(/behaviorVersion|behaviorSessionId|behaviorPageId/);
  });
  it("preserves legacy sanitized landing path but serializes only aggregate blog labels in v2", async () => {
    await setup("/blog/article-one");
    expect(tracking.getLandingPath()).toBe("/blog/article-one");
    tracking.trackPageView();
    navigate("/blog/article-two");
    tracking.trackCheckoutStage("database", "wallet_opened");
    expect(requests.filter(e => e.eventType === "page_view")).toHaveLength(2);
    expect(requests.every(e => e.page === "/blog")).toBe(true);
    expect(requests[2].metadata.landing).toBe("/blog");
    expect(JSON.stringify(requests)).not.toMatch(/article-one|article-two/);
    expect(requests[0].metadata.behaviorPageId).not.toBe(requests[1].metadata.behaviorPageId);
  });
  it("does not convert legacy timeOnPage to a v2 entry", async () => {
    await setup();
    tracking.track({ eventType: "page_view", metadata: { timeOnPage: "30" } });
    expect(requests).toHaveLength(0);
    tracking.trackPageView();
    expect(requests).toHaveLength(1);
  });
});
