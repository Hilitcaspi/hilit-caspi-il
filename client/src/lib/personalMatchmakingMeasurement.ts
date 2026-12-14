import { META_RETRY_WINDOW_MS, PERSONAL_MATCHMAKING_META_CONTENT_NAME } from "@shared/metaPurchasePolicy";
import { personalMatchmakingReceiptStatus } from "./personalMatchmakingCheckout";
import { trackPurchase } from "./metaPixel";
import { gaPurchase } from "./ga";

const sent = new Set<string>();
const MARKER_PREFIX = "hilit_verified_click_purchase:";

export function personalMatchmakingMeasurement(receipt: unknown, now = Date.now()) {
  if (personalMatchmakingReceiptStatus(receipt) !== "confirmed") return undefined;
  const data = receipt as Record<string, unknown>;
  if (typeof data.purchaseEventId !== "string" || !/^grow-[a-f0-9]{64}$/.test(data.purchaseEventId) ||
      typeof data.confirmedAt !== "number" || data.confirmedAt > now || now - data.confirmedAt >= META_RETRY_WINDOW_MS ||
      typeof data.amountAgorot !== "number" || data.amountAgorot <= 150) return undefined;
  return {
    eventID: data.purchaseEventId,
    value: data.amountAgorot / 100,
    currency: "ILS" as const,
    content_name: PERSONAL_MATCHMAKING_META_CONTENT_NAME,
    content_ids: ["personal_matchmaking"],
    content_type: "product" as const,
  };
}

function wasSent(key: string) {
  if (sent.has(key)) return true;
  try { return window.localStorage.getItem(MARKER_PREFIX + key) === "1"; }
  catch { return false; }
}
function remember(key: string) {
  sent.add(key);
  try { window.localStorage.setItem(MARKER_PREFIX + key, "1"); }
  catch { /* Storage is optional; the same event ID also deduplicates at Meta. */ }
}

/** Analytics never decides payment state, claims a lead, or creates a checkout. */
export function trackPersonalMatchmakingPurchase(receipt: unknown): boolean {
  const measurement = personalMatchmakingMeasurement(receipt);
  if (!measurement || typeof window === "undefined") return false;
  const metaKey = "meta:" + measurement.eventID;
  const gaKey = "ga:" + measurement.eventID;
  if (!wasSent(metaKey)) {
    try { if (trackPurchase(measurement)) remember(metaKey); }
    catch { /* CAPI is independent and remains the authoritative fallback. */ }
  }
  if (!wasSent(gaKey)) {
    try {
      gaPurchase("personal_matchmaking", measurement.eventID, measurement.value);
      remember(gaKey);
    } catch { /* Never change the verified receipt when analytics is unavailable. */ }
  }
  return wasSent(metaKey);
}
