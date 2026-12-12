import {
  cleanBehaviorMetadata, cleanBehaviorUtm, isBehaviorEventType, isV2BehaviorMetadata,
  publicBehaviorPath, type BehaviorEventType, type BehaviorMetadata,
} from "../shared/businessBehavior";
export type BusinessTrackingPayload = {
  eventType: BehaviorEventType; page: string; metadata: BehaviorMetadata;
  utmSource?: string; utmMedium?: string; utmCampaign?: string; utmContent?: string;
};
/** Detect even malformed/version-mismatched attempts; never fall back to legacy for these. */
export function isV2BusinessTrackingPayload(input: unknown): boolean {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const metadata = (input as Record<string, unknown>).metadata;
  return isV2BehaviorMetadata(metadata) || (typeof metadata === "string" && metadata.includes("behaviorVersion"));
}
/** undefined = legacy (preserve old ingestion); null = invalid v2 (drop); object = sanitized v2. */
export function sanitizeBusinessTrackingPayload(input: unknown): BusinessTrackingPayload | null | undefined {
  if (!isV2BusinessTrackingPayload(input)) return undefined;
  const payload = input as Record<string, unknown>;
  if (!isBehaviorEventType(payload.eventType)) return null;
  const page = publicBehaviorPath(payload.page);
  if (!page) return null;
  const metadata = cleanBehaviorMetadata(payload.metadata, payload.eventType, page);
  if (!metadata) return null;
  // Construct explicitly: email, leadId, raw text, userAgent and unknown fields cannot survive.
  return { eventType: payload.eventType, page, metadata, ...cleanBehaviorUtm(payload) };
}
