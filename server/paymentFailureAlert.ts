/**
 * Payment Failure Alert System
 * 
 * Sends email for payment failures and a throttled operational SMS for technical
 * failures that can block the checkout flow before a customer reaches Grow.
 * This covers:
 * - createPaymentProcess failures (server-side API call to Meshulam fails)
 * - Client-side payment failures reported back from the Grow SDK
 */
import { sendEmail } from "./brevo";
import { sendSMS } from "./vibrate";
import { isExpectedCheckoutRejection } from "../shared/paymentFailureClassification";

const HILIT_EMAIL = "hilit@hilitcaspi.com";
const HILIT_PHONE = "0544530975";

// Throttle: don't send more than 1 alert per email+product+stage per 1 minute
// (keeps alerts frequent enough to catch every real attempt while avoiding exact duplicates from retries)
const recentAlerts = new Map<string, number>();
const THROTTLE_MS = 60 * 1000;
const CRITICAL_SMS_COOLDOWN_MS = 15 * 60 * 1000;
let lastCriticalSmsAt = 0;

function shouldAlert(key: string): boolean {
  const now = Date.now();
  const last = recentAlerts.get(key);
  if (last && now - last < THROTTLE_MS) return false;
  recentAlerts.set(key, now);
  // Clean old entries
  if (recentAlerts.size > 200) {
    const toDelete: string[] = [];
    recentAlerts.forEach((v, k) => {
      if (now - v > THROTTLE_MS) toDelete.push(k);
    });
    toDelete.forEach(k => recentAlerts.delete(k));
  }
  return true;
}

export interface PaymentFailureInfo {
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  product: string;
  amount?: number;
  errorMessage?: string;
  stage: "profile_save" | "createProcess" | "doPayment" | "sdk_failure";
  processToken?: string;
}

export function shouldSendCriticalPaymentSms(
  stage: PaymentFailureInfo["stage"],
  now = Date.now(),
): boolean {
  if (stage !== "profile_save" && stage !== "createProcess") return false;
  if (lastCriticalSmsAt && now - lastCriticalSmsAt < CRITICAL_SMS_COOLDOWN_MS) return false;
  lastCriticalSmsAt = now;
  return true;
}

export function resetPaymentFailureAlertStateForTests(): void {
  recentAlerts.clear();
  lastCriticalSmsAt = 0;
}

const PRODUCT_LABELS: Record<string, string> = {
  database: "מאגר הרווקים (299 ₪)",
  plus: "Database Plus (99 ₪ לחודש)",
  guide: "מדריך לבחור נכון (149 ₪)",
  course: "קורס המסע (249 ₪)",
  coaching: "ליווי אישי (3 חודשים)",
  coaching_mas: "ליווי מסע מלא (5 חודשים)",
  session: "פגישה אישית (500 ₪)",
};

export async function notifyPaymentFailure(info: PaymentFailureInfo): Promise<void> {
  // A server-side eligibility or duplicate-payment guard is working as designed.
  // Never turn that expected rejection into an operational payment alarm, even
  // when an older cached client reports it as a createProcess failure.
  if (isExpectedCheckoutRejection(info.errorMessage)) return;

  const key = `${info.customerEmail}:${info.product}:${info.stage}`;
  if (!shouldAlert(key)) return;

  const productLabel = PRODUCT_LABELS[info.product] || info.product;
  const stageLabel = info.stage === "profile_save" ? "שמירת פרופיל לפני תשלום"
    : info.stage === "createProcess" ? "יצירת תהליך תשלום"
    : info.stage === "doPayment" ? "סליקת כרטיס"
    : "כשל ב-SDK";
  const isPreliminarySdkReport = info.stage === "sdk_failure";
  const isProfileSaveFailure = info.stage === "profile_save";
  const emailHeading = isPreliminarySdkReport
    ? "⚠️ דיווח ראשוני ממסך התשלום"
    : isProfileSaveFailure ? "שמירת ההרשמה נעצרה לפני התשלום" : "🚨 התראת תשלום נכשל";
  const emailSubject = isPreliminarySdkReport
    ? `⚠️ דיווח ראשוני ממסך התשלום - ${info.customerName} (${productLabel})`
    : isProfileSaveFailure ? `שמירת הרשמה נעצרה - ${info.customerName} (${productLabel})` : `🚨 תשלום נכשל - ${info.customerName} (${productLabel})`;
  const guidance = isPreliminarySdkReport
    ? "זהו דיווח מהמסך בלבד ולא קביעה סופית. Grow הוא מקור האמת, ולעיתים Bit מאשר את העסקה זמן קצר לאחר הדיווח. יש לבדוק שוב ב-Grow לפני פנייה ללקוח."
    : isProfileSaveFailure ? "שמירת הפרופיל נעצרה לפני פתיחת התשלום. זו אינה הודעה על כרטיס שנדחה. יש לבדוק את שמירת ההרשמה ואת מסלול ההמשך, ולהצליב אם התשלום הושלם בניסיון אחר."
    : "ייתכן שמדובר בכרטיס שנדחה או בעיה זמנית ב-Meshulam. אם זה חוזר על עצמו, כדאי לבדוק בלוח הבקרה של Grow.";

  const now = new Date().toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" });

  // Email
  const htmlContent = `
    <div dir="rtl" style="font-family: Arial, sans-serif; padding: 20px;">
      <h2 style="color: #e53e3e;">${emailHeading}</h2>
      <table style="border-collapse: collapse; width: 100%; max-width: 500px;">
        <tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">שם</td><td style="padding: 8px; border-bottom: 1px solid #eee;">${info.customerName}</td></tr>
        <tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">מייל</td><td style="padding: 8px; border-bottom: 1px solid #eee;">${info.customerEmail}</td></tr>
        ${info.customerPhone ? `<tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">טלפון</td><td style="padding: 8px; border-bottom: 1px solid #eee;">${info.customerPhone}</td></tr>` : ""}
        <tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">מוצר</td><td style="padding: 8px; border-bottom: 1px solid #eee;">${productLabel}</td></tr>
        <tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">שלב הכשל</td><td style="padding: 8px; border-bottom: 1px solid #eee;">${stageLabel}</td></tr>
        ${info.errorMessage ? `<tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">שגיאה</td><td style="padding: 8px; border-bottom: 1px solid #eee;">${info.errorMessage.slice(0, 200)}</td></tr>` : ""}
        ${info.processToken ? `<tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">טוקן תהליך</td><td style="padding: 8px; border-bottom: 1px solid #eee; font-family: monospace; font-size: 12px;">${info.processToken}</td></tr>` : ""}
        <tr><td style="padding: 8px; border-bottom: 1px solid #eee; font-weight: bold;">זמן</td><td style="padding: 8px; border-bottom: 1px solid #eee;">${now}</td></tr>
      </table>
      <p style="margin-top: 16px; color: #666;">${guidance}</p>
    </div>
  `;

  const alertTasks: Promise<unknown>[] = [
    sendEmail({
      customerContactNotice: false,
      to: { email: HILIT_EMAIL, name: "הילית כספי" },
      subject: emailSubject,
      htmlContent,
    }),
  ];

  if (shouldSendCriticalPaymentSms(info.stage)) {
    alertTasks.push(sendSMS(HILIT_PHONE, [
      isProfileSaveFailure ? `שמירת הרשמה נעצרה לפני התשלום: ${productLabel}` : `🚨 תקלה זמנית ביצירת תשלום: ${productLabel}`,
      `שלב: ${stageLabel}`,
      "בניסיון הזה לא בוצע חיוב.",
      "ייתכן שהלקוח ינסה שוב ויצליח; מייל עם הפרטים נשלח לבדיקה.",
      `זמן: ${now}`,
    ].join("\n")));
  }

  // Send alerts in parallel, never throw or block the customer flow.
  try {
    await Promise.allSettled(alertTasks);
  } catch (err) {
    console.error("[PaymentFailureAlert] Failed to send notification:", err);
  }
}
