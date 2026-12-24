/**
 * Grow suspended API checkout pending its security review and approval.
 * This is deliberately source-controlled, not an environment/client override.
 * Reopening requires an authorized change after remediation, credential rotation
 * and Grow's explicit approval. Never use an alternate proxy to evade the hold.
 */
export const GROW_API_CHECKOUT_SUSPENDED: boolean = true;
export const GROW_API_SUSPENSION_MESSAGE =
  "התשלום באתר אינו זמין כרגע עקב בדיקת אבטחה של ספק התשלום. אין לנסות לשלם שוב עד לחידוש השירות. אם כבר בוצע ניסיון תשלום, יש לבדוק את מצבו לפני תשלום נוסף.";

export function getGrowApiCheckoutAvailability() {
  return {
    available: !GROW_API_CHECKOUT_SUSPENDED,
    reason: GROW_API_CHECKOUT_SUSPENDED ? "provider_security_review" as const : null,
    message: GROW_API_CHECKOUT_SUSPENDED ? GROW_API_SUSPENSION_MESSAGE : null,
  };
}
