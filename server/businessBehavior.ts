import type { BusinessBehaviorSummary, BusinessRange } from "../shared/businessDashboard";
import { BEHAVIOR_PAGES, CTA_ACTIONS } from "../shared/businessBehavior";
import { sanitizeBusinessTrackingPayload, type BusinessTrackingPayload } from "./businessTrackingPayload";

type Row = { eventType: string; page: string | null; metadata: string | null; createdAt: number };
type Event = BusinessTrackingPayload & { at: number; order: number };
type PageVisit = {
  id: string; session: string; path: string; at: number; active: number | null; scroll: number;
  cta: boolean; checkout: boolean; friction: boolean;
};
const FUNNEL = [
  { key: "page", label: "כניסה מדודה לעמוד" },
  { key: "cta", label: "קריאה לפעולה מפורשת" },
  { key: "form", label: "תחילת טופס (אם קיים)" },
  { key: "checkout_started", label: "התחלת תשלום בצד הלקוח" },
  { key: "client_success", label: "הצלחת SDK בצד הלקוח — לא אישור תשלום" },
];
const ISSUE_CODES: Record<string, { label: string; suggestion: string }> = {
  repeated_click: { label: "לחיצות חוזרות על אותו יעד", suggestion: "לבדוק ידנית את תגובת היעד ואת המשוב לאחר לחיצה; האות לבדו אינו מוכיח תקלה." },
  form_invalid: { label: "אי־תקינות בטופס", suggestion: "לבדוק את סימוני שדות החובה ואת ההנחיות לתיקון; לא נאספו ערכי שדות." },
  validation_error: { label: "תיקון נדרש לפני תשלום", suggestion: "לבדוק שהדרישות מוצגות לפני התחלת התשלום." },
  profile_invalid: { label: "פרטים נדרשים לפני תשלום", suggestion: "לבדוק את הנחיות השלמת הפרטים, בלי להסיק אילו ערכים הוזנו." },
  sdk_failure: { label: "אות כשל מארנק התשלום", suggestion: "לבדוק את תצוגת השגיאה ואת נתיב הניסיון החוזר; זהו אות לקוח בלבד." },
  sdk_timeout: { label: "המתנה ממושכת לארנק התשלום", suggestion: "לבדוק תקשורת ומשוב המתנה, ולאמת מצב תשלום בשרת לפני ניסיון נוסף." },
  sdk_closed: { label: "ארנק התשלום נסגר", suggestion: "לבדוק אם המשך התשלום ברור; סגירה אינה הוכחה לתקלה או לסיבת נטישה." },
  rejected: { label: "אות דחייה בתשלום", suggestion: "לבדוק את ההסבר ואת אפשרויות ההמשך; אין להסיק סיבת דחייה מהאות בלבד." },
  error: { label: "אות שגיאה לפני השלמת תשלום", suggestion: "לבדוק את קוד הסיבה ואת מסלול ההתאוששות, ללא פרטי לקוח או שגיאה גולמית." },
};
function parse(raw: string | null): Record<string, unknown> | undefined {
  if (typeof raw !== "string" || raw.length > 8000) return;
  try { const m = JSON.parse(raw); return m && typeof m === "object" && !Array.isArray(m) ? m : undefined; }
  catch { return; }
}
function pct(n: number, d: number): number | null { return d ? Math.round(n / d * 1000) / 10 : null; }
function meanActive(pages: PageVisit[]): number | null {
  const measured = pages.filter(p => p.active !== null);
  return measured.length ? Math.round(measured.reduce((n, p) => n + p.active!, 0) / measured.length * 10) / 10 : null;
}
function isCta(e: Event): boolean {
  if (e.metadata.action === "initiate_checkout" || e.metadata.action === "checkout_stage") return false;
  if (typeof e.metadata.action === "string" && CTA_ACTIONS.has(e.metadata.action)) return true;
  // A product_view-like product_click emitted on mount is not proof of a CTA.
  return ["database_cta", "course_cta", "coaching_cta", "intro_meeting_click", "free_guide_cta", "calendly_click"].includes(e.eventType);
}
function isCheckout(e: Event): boolean {
  return e.eventType === "button_click" && e.metadata.action === "initiate_checkout";
}
function isSuccess(e: Event): boolean {
  return e.eventType === "button_click" && e.metadata.action === "checkout_stage" && e.metadata.stage === "sdk_success";
}

/** Pure: no DB, no external calls, no inferred visitors or confirmed paid conversions. */
export function summarizeBusinessBehavior(rows: Row[], range: BusinessRange): BusinessBehaviorSummary {
  const summary: BusinessBehaviorSummary = {
    status: "empty", measuredSessions: 0, measuredPageViews: 0, legacyEvents: 0, firstMeasuredAt: null,
    avgActiveSeconds: null, deepScrollPct: null, repeatedClickSessions: 0,
    funnel: FUNNEL.map(stage => ({ ...stage, sessions: 0, percentOfStart: null })), pages: [], issues: [],
    note: "מדידה אנונימית v2 בטווח שנבחר בלבד. מזהי לשונית אינם אנשים; אין שחזור היסטוריה. זמן פעיל מחושב רק לעמודים עם אות זמן, בחזית ובנראות. המשפך מסודר לפי זמן ובנפרד לכל מוצר באותה לשונית; טופס הוא שלב אופציונלי. הצלחת לקוח אינה אישור תשלום.",
  };
  if (!Number.isFinite(range.startDate) || !Number.isFinite(range.endDate) || range.startDate < 0 || range.endDate < range.startDate) return summary;
  const events: Event[] = [];
  for (const [order, row] of Array.from(rows.entries())) {
    if (!Number.isFinite(row.createdAt) || row.createdAt < range.startDate || row.createdAt > range.endDate) continue;
    const metadata = parse(row.metadata);
    if (!metadata || !Object.prototype.hasOwnProperty.call(metadata, "behaviorVersion")) { summary.legacyEvents++; continue; }
    const clean = sanitizeBusinessTrackingPayload({ eventType: row.eventType, page: row.page, metadata });
    if (!clean) continue;
    // Historical page_view time records are never page-entry evidence, even if mislabeled v2.
    if (row.eventType === "page_view" && Object.prototype.hasOwnProperty.call(metadata, "timeOnPage")) continue;
    events.push({ ...clean, at: row.createdAt, order });
    summary.firstMeasuredAt = summary.firstMeasuredAt === null ? row.createdAt : Math.min(summary.firstMeasuredAt, row.createdAt);
  }
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  const pages = new Map<string, PageVisit>();
  const sessionEntry = new Map<string, number>();
  for (const e of events) {
    if (e.eventType !== "page_view" || pages.has(e.metadata.behaviorPageId)) continue;
    const p: PageVisit = { id: e.metadata.behaviorPageId, session: e.metadata.behaviorSessionId, path: e.page,
      at: e.at, active: null, scroll: 0, cta: false, checkout: false, friction: false };
    pages.set(p.id, p);
    sessionEntry.set(p.session, Math.min(sessionEntry.get(p.session) ?? Infinity, p.at));
  }
  const eligible = events.filter(e => {
    const page = pages.get(e.metadata.behaviorPageId);
    return page && page.session === e.metadata.behaviorSessionId && page.path === e.page && e.at >= page.at &&
      e.at >= (sessionEntry.get(page.session) ?? Infinity);
  });
  const issues = new Map<string, Set<string>>();
  const repeated = new Set<string>();
  for (const e of eligible) {
    const p = pages.get(e.metadata.behaviorPageId)!;
    if (e.eventType === "section_view" && e.metadata.action === "engagement") {
      p.active = Math.max(p.active ?? 0, Number(e.metadata.activeSeconds));
      p.scroll = Math.max(p.scroll, Number(e.metadata.maxScroll));
    }
    if (e.eventType === "scroll_depth") p.scroll = Math.max(p.scroll, Number(e.metadata.depth));
    if (isCta(e)) p.cta = true;
    if (isCheckout(e)) p.checkout = true;
    const issue = e.metadata.action === "repeated_click" && e.eventType === "button_click" ? "repeated_click"
      : e.metadata.action === "form_invalid" && e.eventType === "button_click" ? "form_invalid"
      : e.metadata.action === "checkout_stage" && e.eventType === "button_click" && ISSUE_CODES[String(e.metadata.stage)] ? String(e.metadata.stage) : undefined;
    if (issue) {
      p.friction = true;
      if (!issues.has(issue)) issues.set(issue, new Set());
      issues.get(issue)!.add(p.session);
      if (issue === "repeated_click") repeated.add(p.session);
    }
  }
  const funnelSets = FUNNEL.map(() => new Set<string>());
  sessionEntry.forEach((_, session) => funnelSets[0].add(session));
  // Product chains NEVER borrow a CTA or checkout from another product in the same session.
  const chains = new Map<string, { session: string; events: Event[] }>();
  for (const e of eligible) {
    const product = e.metadata.product;
    if (typeof product !== "string") continue;
    const key = `${e.metadata.behaviorSessionId}:${product}`;
    if (!chains.has(key)) chains.set(key, { session: e.metadata.behaviorSessionId, events: [] });
    chains.get(key)!.events.push(e);
  }
  for (const chain of Array.from(chains.values())) {
    // A neutral entry (home/content/quiz) may precede an explicitly product-coded CTA.
    // An entry belonging to another product never substitutes for this product's entry.
    const neutralEntry = eligible.filter(e => e.metadata.behaviorSessionId === chain.session && e.eventType === "page_view" && !e.metadata.product)
      .reduce((at, e) => Math.min(at, e.at), Infinity);
    let entered = false, cta = false, started = false;
    for (const e of chain.events) {
      if (e.eventType === "page_view" || neutralEntry <= e.at) entered = true;
      if (!entered) continue;
      if (isCta(e)) { cta = true; funnelSets[1].add(chain.session); }
      if (cta && !started && e.eventType === "form_start") funnelSets[2].add(chain.session);
      if (cta && isCheckout(e)) { started = true; funnelSets[3].add(chain.session); }
      if (started && isSuccess(e)) funnelSets[4].add(chain.session);
    }
  }
  const allPages = Array.from(pages.values());
  summary.measuredPageViews = allPages.length;
  summary.measuredSessions = sessionEntry.size;
  summary.status = allPages.length ? "available" : "empty";
  summary.avgActiveSeconds = meanActive(allPages);
  summary.deepScrollPct = pct(allPages.filter(p => p.scroll >= 75).length, allPages.length);
  summary.repeatedClickSessions = repeated.size;
  summary.funnel = FUNNEL.map((stage, i) => ({ ...stage, sessions: funnelSets[i].size, percentOfStart: pct(funnelSets[i].size, sessionEntry.size) }));
  const byPath = new Map<string, PageVisit[]>();
  for (const p of allPages) { if (!byPath.has(p.path)) byPath.set(p.path, []); byPath.get(p.path)!.push(p); }
  summary.pages = Array.from(byPath.entries()).map(([path, list]) => ({
    path, label: BEHAVIOR_PAGES[path].label, views: list.length, avgActiveSeconds: meanActive(list),
    deepScrollPct: pct(list.filter(p => p.scroll >= 75).length, list.length),
    ctaSessions: new Set(list.filter(p => p.cta).map(p => p.session)).size,
    checkoutSessions: new Set(list.filter(p => p.checkout).map(p => p.session)).size,
    frictionSessions: new Set(list.filter(p => p.friction).map(p => p.session)).size,
  })).sort((a, b) => b.views - a.views || a.path.localeCompare(b.path));
  summary.issues = Array.from(issues.entries()).map(([key, sessions]) => ({ key, ...ISSUE_CODES[key], sessions: sessions.size }))
    .sort((a, b) => b.sessions - a.sessions || a.key.localeCompare(b.key));
  if (summary.legacyEvents) summary.note += " אירועים ישנים נספרים בנפרד ואינם מבקרים, סשנים או כניסות מדודות.";
  return summary;
}
