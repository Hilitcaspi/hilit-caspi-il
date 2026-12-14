/** Fire-and-forget tracking. Public behavior is anonymous v2; legacy callers remain supported. */
import { isClickMapPath } from "@shared/clickMapPrivacy";
import { CHECKOUT_FUNNEL_ACTION, sanitizeLandingPath, type CheckoutReason, type CheckoutStage } from "@shared/checkoutFunnel";
import { marketingUtmParams, sanitizeMarketingPagePath } from "@shared/marketingAttributionStorage";
import {
  cleanBehaviorMetadata, cleanBehaviorUtm, isBehaviorEventType, isBehaviorPageId,
  isBehaviorSessionId, publicBehaviorPath, type BehaviorMetadata,
} from "@shared/businessBehavior";
import { getMarketingUtmParams } from "./acquisitionTracking";

type TrackEventType =
  | "email_open" | "email_click" | "guide_view" | "guide_download" | "database_view" | "database_cta"
  | "course_view" | "course_cta" | "coaching_view" | "coaching_cta" | "dna_quiz_start" | "dna_quiz_complete"
  | "calendly_click" | "whatsapp_click" | "podcast_click" | "page_view" | "button_click" | "section_view"
  | "scroll_depth" | "form_start" | "form_submit" | "product_click" | "intro_meeting_click" | "free_guide_cta" | "purchase";
interface TrackPayload {
  eventType: TrackEventType;
  email?: string; leadId?: number; page?: string; emailJourney?: string; emailIndex?: number;
  utmSource?: string; utmMedium?: string; utmCampaign?: string; utmContent?: string;
  metadata?: Record<string, string | number | boolean>;
}
const SESSION_KEY = "hc_behavior_v2_session";
let memorySession: string | undefined;
let pageVisit: { route: string; path: string; id: string; viewed: boolean } | undefined;
let memoryLanding: string | undefined;
let browserContext: Window | undefined;
function syncBrowser(): void {
  if (typeof window === "undefined" || browserContext === window) return;
  browserContext = window;
  memorySession = undefined;
  pageVisit = undefined;
  memoryLanding = undefined;
}

/** Random only: no timestamps, device attributes, cookies or permanent fingerprint. */
function randomId(prefix: "b2s_" | "b2p_"): string {
  const bytes = new Uint8Array(16);
  try { globalThis.crypto.getRandomValues(bytes); }
  catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
  return prefix + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}
function sessionId(): string {
  if (memorySession) return memorySession;
  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY);
    if (isBehaviorSessionId(stored)) memorySession = stored;
  } catch { /* denied storage: retain this tab's memory identity */ }
  if (!memorySession) memorySession = randomId("b2s_");
  try { window.sessionStorage.setItem(SESSION_KEY, memorySession); } catch { /* optional */ }
  return memorySession;
}

/** Called by the navigation hook and tracker; same route is one visit, revisits get new IDs. */
export function getBehaviorContext(page?: string): BehaviorMetadata | undefined {
  if (typeof window === "undefined") return;
  syncBrowser();
  const raw = page ?? window.location.pathname;
  const path = publicBehaviorPath(raw);
  if (!path) { pageVisit = undefined; return; }
  // Route key lives in memory only; a public blog slug is never transmitted or persisted.
  const route = raw.split(/[?#]/, 1)[0].replace(/\/$/, "") || "/";
  if (!pageVisit || pageVisit.route !== route) pageVisit = { route, path, id: randomId("b2p_"), viewed: false };
  return { behaviorVersion: 2, behaviorSessionId: sessionId(), behaviorPageId: pageVisit.id };
}

export function track(payload: TrackPayload): void {
  try {
    if (isClickMapPath(payload.page || "") || (typeof window !== "undefined" && isClickMapPath(window.location.pathname))) return;
    const { utmSource, utmMedium, utmCampaign, utmContent, page, ...event } = payload;
    const explicitBundle = ["utmSource", "utmMedium", "utmCampaign", "utmContent"].some(field => Object.prototype.hasOwnProperty.call(payload, field));
    const utm = explicitBundle ? marketingUtmParams({ utmSource, utmMedium, utmCampaign, utmContent }) : getMarketingUtmParams();
    const rawPage = page ?? (typeof window !== "undefined" ? window.location.pathname : undefined);
    const publicPage = publicBehaviorPath(rawPage);
    let enriched: Record<string, unknown>;
    // Identity/transactional callers keep their legacy contract, NEVER joined to anonymous IDs.
    const identityBearing = ["email", "leadId", "emailJourney", "emailIndex"].some(field => Object.prototype.hasOwnProperty.call(payload, field));
    if (publicPage && isBehaviorEventType(event.eventType) && !identityBearing) {
      // A departure heartbeat carries the previous visit IDs, even if the next route already rendered.
      const supplied = event.metadata;
      const hasContext = supplied?.behaviorVersion === 2 && isBehaviorSessionId(supplied.behaviorSessionId) && isBehaviorPageId(supplied.behaviorPageId);
      const context = hasContext ? supplied : getBehaviorContext(rawPage);
      if (!context) return;
      const metadata = cleanBehaviorMetadata({ ...event.metadata, ...context }, event.eventType, publicPage);
      if (!metadata) return;
      if (event.eventType === "page_view") {
        // Legacy time-on-page records are not entries. Never reintroduce their double count.
        if (event.metadata && Object.prototype.hasOwnProperty.call(event.metadata, "timeOnPage")) return;
        if (pageVisit?.id === metadata.behaviorPageId) {
          if (pageVisit.viewed) return;
          pageVisit.viewed = true;
        }
      }
      enriched = { eventType: event.eventType, page: publicPage, metadata, ...cleanBehaviorUtm(utm) };
    } else {
      // No new anonymous behavior on private/unknown routes. Explicit legacy events keep their existing contract.
      if (!identityBearing && event.metadata && Object.prototype.hasOwnProperty.call(event.metadata, "behaviorVersion")) return;
      if (!publicPage) pageVisit = undefined;
      enriched = { ...event, ...utm, page: sanitizeMarketingPagePath(rawPage) };
      if (identityBearing && event.metadata) {
        const { behaviorVersion, behaviorSessionId, behaviorPageId, ...legacyMetadata } = event.metadata;
        enriched.metadata = legacyMetadata;
      }
    }
    fetch("/api/track", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(enriched), keepalive: true,
    }).catch(() => {});
  } catch { /* analytics never blocks checkout or navigation */ }
}

export function trackPageView(page?: string): void {
  track({ eventType: "page_view", page: page ?? (typeof window !== "undefined" ? window.location.pathname : undefined) });
}
const LANDING_PATH_KEY = "hc_landing_path";
export function rememberLandingPath(): void {
  if (typeof window === "undefined") return;
  syncBrowser();
  try {
    const stored = window.sessionStorage.getItem(LANDING_PATH_KEY);
    memoryLanding = sanitizeLandingPath(sanitizeMarketingPagePath(stored || memoryLanding || window.location.pathname) ?? "/");
    if (!stored) window.sessionStorage.setItem(LANDING_PATH_KEY, memoryLanding);
  } catch { memoryLanding ??= sanitizeLandingPath(sanitizeMarketingPagePath(window.location.pathname) ?? "/"); }
}
export function getLandingPath(): string {
  rememberLandingPath();
  return sanitizeLandingPath(memoryLanding ?? "/");
}
export function trackCheckoutStage(product: string, stage: CheckoutStage, reason: CheckoutReason | "-" = "-"): void {
  track({ eventType: "button_click", metadata: { action: CHECKOUT_FUNNEL_ACTION, product, stage, reason, landing: getLandingPath() } });
}
