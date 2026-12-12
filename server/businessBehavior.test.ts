import { describe, expect, it } from "vitest";
import { summarizeBusinessBehavior } from "./businessBehavior";
const range = { startDate: 1000, endDate: 10000 };
const sid = (n = 1) => "b2s_" + n.toString(16).padStart(32, "0");
const pid = (n = 1) => "b2p_" + n.toString(16).padStart(32, "0");
function row(eventType: string, at = 2000, metadata: Record<string, unknown> = {}, page: string | null = "/database", session = 1, visit = 1) {
  return { eventType, page, createdAt: at, metadata: JSON.stringify({ behaviorVersion: 2, behaviorSessionId: sid(session), behaviorPageId: pid(visit), ...metadata }) };
}
const stage = (at: number, name: string, product = "database", session = 1, visit = 1, page = "/database") =>
  row("button_click", at, { action: "checkout_stage", stage: name, product, reason: "-" }, page, session, visit);
function counts(report: ReturnType<typeof summarizeBusinessBehavior>) { return report.funnel.map(s => s.sessions); }

describe("summarizeBusinessBehavior", () => {
  it("returns honest empty metrics without synthetic history", () => {
    const s = summarizeBusinessBehavior([], range);
    expect(s).toMatchObject({ status: "empty", measuredSessions: 0, measuredPageViews: 0, firstMeasuredAt: null, avgActiveSeconds: null, deepScrollPct: null });
    expect(counts(s)).toEqual([0, 0, 0, 0, 0]);
    expect(s.funnel.every(f => f.percentOfStart === null)).toBe(true);
  });
  it("counts legacy events, but neither sessions nor legacy time-on-page as entries", () => {
    const rows = [
      { eventType: "page_view", page: "/database", createdAt: 2000, metadata: null },
      { eventType: "page_view", page: "/database", createdAt: 2001, metadata: JSON.stringify({ timeOnPage: "90" }) },
      { eventType: "button_click", page: "/join", createdAt: 2002, metadata: "broken" },
      row("page_view", 2200, { timeOnPage: "90" }),
    ];
    expect(summarizeBusinessBehavior(rows, range)).toMatchObject({ legacyEvents: 3, measuredSessions: 0, measuredPageViews: 0, firstMeasuredAt: null, avgActiveSeconds: null });
  });
  it("deduplicates entries by visit ID, sessions by session ID and engagement by maxima", () => {
    const rows = [row("page_view"), row("page_view", 2001), row("page_view", 2200, {}, "/database", 1, 2),
      row("section_view", 2300, { action: "engagement", activeSeconds: 10, maxScroll: 25 }),
      row("section_view", 2400, { action: "engagement", activeSeconds: 40, maxScroll: 75 }),
      row("section_view", 2400, { action: "engagement", activeSeconds: 40, maxScroll: 75 }),
      row("section_view", 2450, { action: "engagement", activeSeconds: 5, maxScroll: 10 }),
      row("section_view", 2500, { action: "engagement", activeSeconds: 20, maxScroll: 50 }, "/database", 1, 2),
    ];
    expect(summarizeBusinessBehavior(rows.reverse(), range)).toMatchObject({ measuredSessions: 1, measuredPageViews: 2, avgActiveSeconds: 30, deepScrollPct: 50, firstMeasuredAt: 2000 });
  });
  it("never associates reused IDs with another page/session or pre-entry measurements", () => {
    const rows = [row("page_view", 3000), row("section_view", 2000, { action: "engagement", activeSeconds: 999, maxScroll: 99 }),
      row("section_view", 4000, { action: "engagement", activeSeconds: 999, maxScroll: 99 }, "/course"),
      row("section_view", 4000, { action: "engagement", activeSeconds: 999, maxScroll: 99 }, "/database", 2),
    ];
    expect(summarizeBusinessBehavior(rows, range)).toMatchObject({ measuredPageViews: 1, measuredSessions: 1, avgActiveSeconds: null, deepScrollPct: 0 });
  });
  it("only includes selected range and sessions with a page entry in that range", () => {
    const rows = [row("page_view", 999), row("button_click", 2500, { action: "checkout_scroll" }), row("page_view", 10001, {}, "/course", 2, 2)];
    expect(summarizeBusinessBehavior(rows, range)).toMatchObject({ measuredSessions: 0, measuredPageViews: 0, firstMeasuredAt: 2500 });
    expect(summarizeBusinessBehavior([row("page_view", 1000), row("page_view", 10000, {}, "/course", 2, 2)], range).measuredSessions).toBe(2);
  });
  it("supports ordered same-product checkout without a form and labels success as client only", () => {
    const rows = [stage(5000, "sdk_success"), row("button_click", 4000, { action: "initiate_checkout" }),
      row("button_click", 3000, { action: "checkout_scroll" }), row("page_view", 2000)];
    const s = summarizeBusinessBehavior(rows, range);
    expect(counts(s)).toEqual([1, 1, 0, 1, 1]);
    expect(s.funnel[4].key).toBe("client_success");
    expect(s.funnel[4].label).toContain("לא אישור תשלום");
  });
  it("does not infer a CTA from checkout, generic button clicks or product_click on mount", () => {
    const rows = [row("page_view"), row("product_click", 2200, { product: "database" }),
      row("button_click", 2300, { action: "interaction" }), row("button_click", 2400, { action: "initiate_checkout" }), stage(2500, "sdk_success")];
    expect(counts(summarizeBusinessBehavior(rows, range))).toEqual([1, 0, 0, 0, 0]);
  });
  it("rejects reverse stage order even when the input is not sorted", () => {
    const rows = [row("page_view"), stage(2100, "sdk_success"), row("button_click", 2200, { action: "initiate_checkout" }), row("button_click", 2300, { action: "checkout_scroll" })];
    expect(counts(summarizeBusinessBehavior(rows, range))).toEqual([1, 1, 0, 0, 0]);
  });
  it("does not borrow checkout/success from another product within the same session", () => {
    const rows = [row("page_view"), row("button_click", 2500, { action: "checkout_scroll" }),
      row("page_view", 3000, {}, "/course", 1, 2), row("button_click", 4000, { action: "initiate_checkout" }, "/course", 1, 2), stage(5000, "sdk_success", "course", 1, 2, "/course")];
    expect(counts(summarizeBusinessBehavior(rows, range))).toEqual([1, 1, 0, 0, 0]);
  });
  it("tracks form stage only after CTA while keeping the form optional", () => {
    const rows = [row("page_view"), row("form_start", 2100), row("button_click", 2200, { action: "checkout_scroll" }), row("form_start", 2300), row("button_click", 2400, { action: "initiate_checkout" })];
    expect(counts(summarizeBusinessBehavior(rows, range))).toEqual([1, 1, 1, 1, 0]);
  });
  it("supports explicit product CTA from a neutral entry without inventing a product", () => {
    const rows = [row("page_view", 2000, {}, "/"), row("database_cta", 2100, { product: "database" }, "/"),
      row("button_click", 2200, { action: "initiate_checkout", product: "database" }, "/"), stage(2300, "sdk_success", "database", 1, 1, "/")];
    expect(counts(summarizeBusinessBehavior(rows, range))).toEqual([1, 1, 0, 1, 1]);
  });
  it("does not mix CTA and checkout across anonymous sessions", () => {
    const rows = [row("page_view"), row("button_click", 2100, { action: "checkout_scroll" }),
      row("page_view", 2000, {}, "/database", 2, 2), row("button_click", 2200, { action: "initiate_checkout" }, "/database", 2, 2), stage(2300, "sdk_success", "database", 2, 2)];
    expect(counts(summarizeBusinessBehavior(rows, range))).toEqual([2, 1, 0, 0, 0]);
  });
  it("does not count a late form event after the checkout stage", () => {
    const rows = [row("page_view"), row("button_click", 2100, { action: "checkout_scroll" }), row("button_click", 2200, { action: "initiate_checkout" }), row("form_start", 2300)];
    expect(counts(summarizeBusinessBehavior(rows, range))).toEqual([1, 1, 0, 1, 0]);
  });
  it("caps sane measurements and ignores malformed IDs, routes, timestamps, stages and products", () => {
    const rows = [row("page_view"), row("section_view", 2500, { action: "engagement", activeSeconds: 1e9, maxScroll: 999 }),
      row("page_view", 3000, { behaviorSessionId: "email@example.com" }, "/course", 2, 2),
      row("page_view", 3000, {}, "/crm", 2, 3), row("page_view", NaN, {}, "/course", 2, 4),
      row("page_view", 3000, { product: "email@example.com" }, "/course", 2, 5),
      stage(3000, "raw error email@example.com"),
    ];
    const s = summarizeBusinessBehavior(rows, range);
    expect(s).toMatchObject({ measuredPageViews: 1, measuredSessions: 1, avgActiveSeconds: 14400, deepScrollPct: 100 });
    expect(JSON.stringify(s)).not.toContain("email@example.com");
  });
  it("counts repeated-click and friction sessions once and gives signal-only suggestions", () => {
    const rows = [row("page_view"), row("button_click", 2100, { action: "repeated_click" }), row("button_click", 2200, { action: "repeated_click" }),
      row("button_click", 2300, { action: "form_invalid", reason: "email" }), stage(2500, "sdk_closed")];
    const s = summarizeBusinessBehavior(rows, range);
    expect(s.repeatedClickSessions).toBe(1);
    expect(s.pages[0].frictionSessions).toBe(1);
    expect(s.issues).toHaveLength(3);
    expect(s.issues.every(i => i.sessions === 1)).toBe(true);
    expect(s.issues.find(i => i.key === "repeated_click")!.suggestion).toContain("אינו מוכיח תקלה");
  });
  it("does not average nonexistent engagement for pages without an engagement record", () => {
    const rows = [row("page_view"), row("page_view", 2100, {}, "/course", 2, 2), row("section_view", 2200, { action: "engagement", activeSeconds: 20, maxScroll: 0 })];
    expect(summarizeBusinessBehavior(rows, range).avgActiveSeconds).toBe(20);
  });
  it("uses fixed page labels and does not reflect query, labels or private text", () => {
    const rows = [row("page_view", 2000, { label: "Secret user@example.com", answer: "private" }, "/database?email=user@example.com#token")];
    const s = summarizeBusinessBehavior(rows, range);
    expect(s.pages[0]).toMatchObject({ path: "/database", label: "מאגר", views: 1 });
    expect(JSON.stringify(s)).not.toMatch(/Secret|private|user@example/);
  });
});
