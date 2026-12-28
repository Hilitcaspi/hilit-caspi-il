import { safeGrowOpaqueIdentifier } from "./growCredentials";
import { normalizeIsraeliPhone } from "../shared/profileValidation";

export type OriginalGrowCheckout = {
  product: string; email: string; amountAgorot: number; processToken: string;
  processId?: string; fullName?: string; phone?: string; boostRequestId?: number;
  boostCheckoutReference?: string; plusCheckoutReference?: string; verifiedSingleId?: number;
  credentialVersion?: string;
};
const fields = ["product", "email", "amountAgorot", "processToken", "processId", "fullName", "phone", "boostRequestId", "boostCheckoutReference", "plusCheckoutReference", "verifiedSingleId", "credentialVersion"] as const;
function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
function positiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}
/** Whitelist only; even malformed evidence is preserved for review, never SDK auth or credentials. */
export function checkoutHistoryResult(resultJson: string | null): string | null {
  if (!resultJson) return null;
  try {
    const result: unknown = JSON.parse(resultJson);
    if (!object(result)) return null;
    const binding = object(result.checkoutBinding)
      ? Object.fromEntries(fields.filter(key => result.checkoutBinding && (result.checkoutBinding as Record<string, unknown>)[key] !== undefined)
        .map(key => {
          const value = (result.checkoutBinding as Record<string, unknown>)[key];
          return [key, typeof value === "string" && value.length <= 512 || typeof value === "number" ? value : null];
        })) : undefined;
    return JSON.stringify({ processToken: safeGrowOpaqueIdentifier(result.processToken) ? result.processToken : undefined,
      ...(binding ? { checkoutBinding: binding } : {}) });
  } catch { return null; }
}
/** Absence is legacy evidence, not permission to invent newest Boost context. */
export function parseOriginalGrowCheckout(value: unknown, processToken: string): OriginalGrowCheckout | null {
  if (!object(value) || !safeGrowOpaqueIdentifier(processToken)) return null;
  if (typeof value.product !== "string" || !/^[a-z0-9_]{1,50}$/.test(value.product)
    || typeof value.email !== "string" || value.email.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(value.email)
    || !positiveId(value.amountAgorot) || value.processToken !== processToken) return null;
  if (value.processId !== undefined && (typeof value.processId !== "string" || !/^\d{1,30}$/.test(value.processId))) return null;
  if (value.fullName !== undefined && (typeof value.fullName !== "string" || !value.fullName.trim() || value.fullName.length > 200 || /[\r\n\x00]/.test(value.fullName))) return null;
  if (value.phone !== undefined && (typeof value.phone !== "string" || value.phone.length > 30 || !normalizeIsraeliPhone(value.phone))) return null;
  for (const key of ["boostRequestId", "verifiedSingleId"] as const) if (value[key] !== undefined && !positiveId(value[key])) return null;
  if (value.credentialVersion !== undefined && (typeof value.credentialVersion !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.credentialVersion))) return null;
  if (value.boostCheckoutReference !== undefined) {
    if (typeof value.boostCheckoutReference !== "string" || !/^\d{1,10}\.\d{1,10}\.[A-Za-z0-9_-]{43}$/.test(value.boostCheckoutReference)) return null;
    const [request, single] = value.boostCheckoutReference.split(".").map(Number);
    if (!positiveId(request) || !positiveId(single) || value.boostRequestId !== undefined && request !== value.boostRequestId
      || value.verifiedSingleId !== undefined && single !== value.verifiedSingleId) return null;
  }
  if (value.plusCheckoutReference !== undefined && (typeof value.plusCheckoutReference !== "string"
    || !/^v1\.\d{1,12}\.[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/.test(value.plusCheckoutReference))) return null;
  if (value.product !== "match_boost" && (value.boostRequestId !== undefined || value.boostCheckoutReference !== undefined)) return null;
  if (value.product !== "plus" && value.plusCheckoutReference !== undefined) return null;
  return Object.fromEntries(fields.filter(key => value[key] !== undefined).map(key => [key, value[key]])) as OriginalGrowCheckout;
}
