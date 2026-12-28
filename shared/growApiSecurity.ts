/**
 * Grow and the owner approved reopening on 28 December 2026 after remediation
 * and server-only credential rotation. Keep the emergency hold source-controlled:
 * neither environment/client flags nor an alternate proxy may override it.
 * Availability means checkout is enabled, never that a payment is confirmed.
 */
export const GROW_API_CHECKOUT_SUSPENDED: boolean = false;
export const GROW_API_SUSPENSION_MESSAGE =
  "התשלום באתר אינו זמין כרגע עקב בדיקת אבטחה של ספק התשלום. אין לנסות לשלם שוב עד לחידוש השירות. אם כבר בוצע ניסיון תשלום, יש לבדוק את מצבו לפני תשלום נוסף.";

export function getGrowApiCheckoutAvailability() {
  return {
    available: !GROW_API_CHECKOUT_SUSPENDED,
    reason: GROW_API_CHECKOUT_SUSPENDED ? "provider_security_review" as const : null,
    message: GROW_API_CHECKOUT_SUSPENDED ? GROW_API_SUSPENSION_MESSAGE : null,
  };
}
