// Meta Pixel event tracking helpers
// Purchases are isolated to the verified Israeli campaign pixel.
import { getUtmParams } from "./utils";
import { ISRAEL_META_PIXEL_ID } from "@shared/metaPurchasePolicy";

declare global {
  interface Window {
    fbq: (...args: unknown[]) => void;
  }
}

/**
 * Hidden UTM fields attached to every tracked event.
 * These are NEVER rendered in the UI — they are read from the URL / stored
 * campaign data and sent only inside the pixel event payload, so leads and
 * purchases can be attributed to their traffic source (utm_source /
 * utm_medium / utm_campaign).
 */
function hiddenUtmFields(): Record<string, string> {
  const u = getUtmParams();
  const out: Record<string, string> = {};
  if (u.utmSource) out.utm_source = u.utmSource;
  if (u.utmMedium) out.utm_medium = u.utmMedium;
  if (u.utmCampaign) out.utm_campaign = u.utmCampaign;
  if (u.utmContent) out.utm_content = u.utmContent;
  if (u.utmTerm) out.utm_term = u.utmTerm;
  return out;
}

export function trackLead(params?: { content_name?: string; value?: number; currency?: string }) {
  if (typeof window !== "undefined" && window.fbq) {
    window.fbq("track", "Lead", { ...(params || {}), currency: params?.currency || "ILS", ...hiddenUtmFields() });
  }
}

export function trackPurchase(params: { value: number; currency?: string; content_name?: string; content_ids?: string[]; content_type?: "product"; eventID?: string }): boolean {
  if (!params.eventID || !Number.isFinite(params.value) || params.value <= 0) return false;
  if (typeof window !== "undefined" && typeof window.fbq === "function") {
    const eventData = {
      value: params.value,
      currency: params.currency || "ILS",
      content_name: params.content_name,
      ...(params.content_ids ? { content_ids: params.content_ids, content_type: params.content_type || "product" } : {}),
      ...hiddenUtmFields(),
    };
    window.fbq("trackSingle", ISRAEL_META_PIXEL_ID, "Purchase", eventData, { eventID: params.eventID });
    return true;
  }
  return false;
}

export function trackViewContent(params?: { content_name?: string; content_category?: string }) {
  if (typeof window !== "undefined" && window.fbq) {
    window.fbq("track", "ViewContent", { ...(params || {}), ...hiddenUtmFields() });
  }
}

export function trackCompleteRegistration(params?: { content_name?: string }) {
  if (typeof window !== "undefined" && window.fbq) {
    window.fbq("track", "CompleteRegistration", { ...(params || {}), ...hiddenUtmFields() });
  }
}

export function trackInitiateCheckout(params?: { value?: number; currency?: string; content_name?: string }) {
  if (typeof window !== "undefined" && window.fbq) {
    window.fbq("track", "InitiateCheckout", { ...(params || {}), ...hiddenUtmFields() });
  }
}
