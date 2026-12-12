/** Anonymous v2 behavior schema. No arbitrary DOM, identity or answer fields. */
import { isCheckoutReason, isCheckoutStage } from "./checkoutFunnel";
import { sanitizeMarketingAttributionValue } from "./marketingAttributionStorage";

export const BEHAVIOR_VERSION = 2 as const;
export const MAX_ACTIVE_SECONDS = 4 * 60 * 60;
export const BEHAVIOR_PAGES: Record<string, { label: string; product?: string; stageOnly?: boolean }> = {
  "/": { label: "עמוד הבית" },
  "/about": { label: "אודות" },
  "/products": { label: "מוצרים" },
  "/speaking": { label: "הרצאות" },
  "/blog": { label: "תוכן ובלוג" },
  "/database": { label: "מאגר", product: "database" },
  "/maagar": { label: "מאגר", product: "database" },
  "/november": { label: "מבצע מאגר", product: "database" },
  "/live/database": { label: "מאגר — הצעה", product: "database" },
  "/personal-matchmaking": { label: "קליק אישי", product: "personal_matchmaking" },
  "/database-plus": { label: "Plus", product: "plus" },
  "/match-boost": { label: "Boost", product: "match_boost" },
  "/boost-now": { label: "Boost — הצעה", product: "match_boost" },
  "/single-session": { label: "פגישת היכרות", product: "session" },
  "/session": { label: "פגישת היכרות", product: "session" },
  "/coaching": { label: "ליווי אישי", product: "coaching" },
  "/course": { label: "קורס", product: "course" },
  "/course-sales": { label: "קורס", product: "course" },
  "/guide": { label: "מדריך", product: "guide" },
  "/guide-free": { label: "מדריך חינמי", product: "guide" },
  "/signs": { label: "מדריך סימנים", product: "guide" },
  "/attraction": { label: "מדריך משיכה", product: "guide" },
  "/tu-bav": { label: "חבילת טו באב", product: "bundle_tubav" },
  "/new-year-love": { label: "חבילת שנה חדשה", product: "bundle_new_year" },
  "/november-love": { label: "חבילת נובמבר", product: "bundle_november" },
  "/september": { label: "הצעות עונתיות" },
  "/live": { label: "אירוע לייב", product: "live_october" },
  "/dna": { label: "DNA — שלבים בלבד", stageOnly: true },
  "/dna-quiz": { label: "DNA — שלבים בלבד", stageOnly: true },
  "/compass": { label: "מצפן — שלבים בלבד", stageOnly: true },
};

/** Exact route catalogue, never a prefix match or a reflected URL. */
export function publicBehaviorPath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return;
  const path = value.split(/[?#]/, 1)[0].replace(/\/$/, "") || "/";
  // Public article routes share one fixed label. Slugs, tokens and queries never leave the browser.
  if (/^\/blog\/[^/]+$/.test(path)) return "/blog";
  return Object.prototype.hasOwnProperty.call(BEHAVIOR_PAGES, path) ? path : undefined;
}

export const BEHAVIOR_EVENT_TYPES = [
  "guide_view", "guide_download", "database_view", "database_cta", "course_view", "course_cta",
  "coaching_view", "coaching_cta", "dna_quiz_start", "dna_quiz_complete", "calendly_click",
  "whatsapp_click", "podcast_click", "page_view", "button_click", "section_view", "scroll_depth",
  "form_start", "form_submit", "product_click", "intro_meeting_click", "free_guide_cta",
] as const;
export type BehaviorEventType = typeof BEHAVIOR_EVENT_TYPES[number];
const EVENTS = new Set<string>(BEHAVIOR_EVENT_TYPES);
export function isBehaviorEventType(value: unknown): value is BehaviorEventType {
  return typeof value === "string" && EVENTS.has(value);
}
const PRODUCTS = new Set([
  "database", "personal_matchmaking", "plus", "match_boost", "session", "coaching", "coaching_mas",
  "course", "guide", "bundle_tubav", "bundle_new_year", "bundle_november", "live_october",
]);
export function behaviorProduct(value: unknown): string | undefined {
  return typeof value === "string" && PRODUCTS.has(value) ? value : undefined;
}
export const CTA_ACTIONS = new Set([
  "cta", "checkout_scroll", "scroll_to_checkout", "scroll_to_payment", "scroll_to_form",
  "scroll_to_register", "primary_click", "secondary_click", "open_personal_area", "open_dna_quiz",
  "course_launch_interest", "database_cta", "buy", "register", "learn_more",
]);
const ACTIONS = new Set([
  ...Array.from(CTA_ACTIONS), "interaction", "engagement", "repeated_click", "form_invalid", "checkout_stage",
  "initiate_checkout", "start", "step_complete", "complete", "view", "dismiss", "result_accuracy",
]);
const CATEGORIES = new Set(["button", "link", "submit", "form", "section", "page", "quiz"]);
const SECTIONS = new Set(["hero", "benefits", "pricing", "faq", "testimonials", "checkout", "products", "result"]);
export type BehaviorMetadata = Record<string, string | number | boolean> & {
  behaviorVersion: 2; behaviorSessionId: string; behaviorPageId: string;
};
export function isBehaviorSessionId(value: unknown): value is string {
  return typeof value === "string" && /^b2s_[a-f0-9]{32}$/.test(value);
}
export function isBehaviorPageId(value: unknown): value is string {
  return typeof value === "string" && /^b2p_[a-f0-9]{32}$/.test(value);
}
export function isV2BehaviorMetadata(value: unknown): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.prototype.hasOwnProperty.call(value, "behaviorVersion");
}
function bounded(value: unknown, max: number): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(value, max) : undefined;
}

/** Exact metadata allowlist, shared by the browser and server. Invalid required data is rejected. */
export function cleanBehaviorMetadata(value: unknown, eventType: BehaviorEventType, page: string): BehaviorMetadata | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const m = value as Record<string, unknown>;
  if (eventType === "page_view" && Object.prototype.hasOwnProperty.call(m, "timeOnPage")) return null;
  if (m.behaviorVersion !== 2 || !isBehaviorSessionId(m.behaviorSessionId) || !isBehaviorPageId(m.behaviorPageId)) return null;
  const out: BehaviorMetadata = { behaviorVersion: 2, behaviorSessionId: m.behaviorSessionId, behaviorPageId: m.behaviorPageId };
  if (m.product !== undefined && !behaviorProduct(m.product)) return null;
  const product = behaviorProduct(m.product) ?? BEHAVIOR_PAGES[page]?.product;
  if (product) out.product = product;
  if (typeof m.action === "string" && ACTIONS.has(m.action)) out.action = m.action;
  if (typeof m.category === "string" && CATEGORIES.has(m.category)) out.category = m.category;
  // Labels are codes, not textContent, element IDs, attributes, or selectors.
  if (typeof m.label === "string" && CATEGORIES.has(m.label)) out.label = m.label;
  if (m.action === "checkout_stage") {
    if (eventType !== "button_click" || !isCheckoutStage(m.stage) || !product) return null;
    if (m.reason !== undefined && m.reason !== "-" && !isCheckoutReason(m.reason)) return null;
    out.stage = m.stage;
    out.reason = isCheckoutReason(m.reason) ? m.reason : "-";
    out.landing = publicBehaviorPath(m.landing) ?? "/";
  } else if (m.action === "form_invalid") {
    if (eventType !== "button_click") return null;
    out.reason = isCheckoutReason(m.reason) ? m.reason : "required_field";
  }
  if (m.action === "engagement") {
    const active = bounded(m.activeSeconds, MAX_ACTIVE_SECONDS);
    const scroll = bounded(m.maxScroll, 100);
    if (eventType !== "section_view" || active === undefined || scroll === undefined) return null;
    out.activeSeconds = Math.round(active * 1000) / 1000;
    out.maxScroll = scroll;
  }
  if (eventType === "scroll_depth") {
    const depth = bounded(typeof m.depth === "string" && /^\d{1,3}$/.test(m.depth) ? Number(m.depth) : m.depth, 100);
    if (depth === undefined) return null;
    out.depth = depth;
  }
  if (eventType === "section_view" && typeof m.section === "string" && SECTIONS.has(m.section)) out.section = m.section;
  if (BEHAVIOR_PAGES[page]?.stageOnly) {
    // DNA/compass send explicit stages only. No DOM behavior, gender, result, answer, accuracy or question index.
    if (!["page_view", "dna_quiz_start", "dna_quiz_complete", "button_click", "form_submit", "section_view", "database_cta", "intro_meeting_click", "whatsapp_click"].includes(eventType)) return null;
    if (["engagement", "repeated_click", "form_invalid", "interaction"].includes(String(out.action))) return null;
    if (out.action === "result_accuracy") return null;
    if (eventType === "button_click" && !out.action) return null;
    delete out.category;
    delete out.label;
    delete out.section;
  }
  return out;
}

export function cleanBehaviorUtm(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object") return out;
  for (const field of ["utmSource", "utmMedium", "utmCampaign", "utmContent"] as const) {
    const raw = (input as Record<string, unknown>)[field];
    const safe = sanitizeMarketingAttributionValue(raw, field);
    // V2 tags are bounded campaign codes, never prose, URLs or identity assignments.
    if (safe && safe.length <= (field === "utmContent" ? 200 : 100) && /^[a-z0-9][a-z0-9_.-]*$/i.test(safe) && !/(?:email|phone|token|coupon|answer)[_.-]/i.test(safe)) out[field] = safe;
  }
  return out;
}
