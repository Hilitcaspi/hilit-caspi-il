import { createHash } from "node:crypto";
import { OUTAGE_RECOVERY_ENDS_AT } from "../shared/outageRecovery";
import { addEmailContactNotice } from "./emailContactNotice";
import { formatOutageRecoveryExpiry, OUTAGE_RECOVERY_HERO_URL, type OutageRecoveryContentInput } from "./outageRecoveryContent";

export const OUTAGE_WEEK_CAMPAIGN = "outage-recovery-dec2026-week-v1" as const;
export const OUTAGE_WEEK_ELIGIBILITY = "20% הנחה על חמשת המוצרים הפתוחים: מאגר ההיכרויות, המדריך, הקורס, פגישה אישית והקליק האישי. Plus אינו כלול. בקליק LOVE299 מקזז 299₪ ואז 20% על היתרה. LOVE20 מחושב לאחר קיזוז קודם מאומת בהתאם לתנאי הקופה. ללא כפל קופונים.";
export const outageRecoveryWeekOfferUrl = (channel: "email" | "sms") =>
  `https://hilitcaspi.com/?coupon=LOVE20&utm_source=outage_recovery&utm_medium=${channel}&utm_campaign=${OUTAGE_WEEK_CAMPAIGN}`;
const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const INTRO = "רציתי להחזיר לכם קצת אהבה. בימים האחרונים הייתה תקלה טכנית בתשלום באתר, ואני מצטערת באופן אישי על אי הנוחות ועל ההמתנה. גם אם רק הצטרפתם או מילאתם את שאלון ה-DNA, המחווה הזו היא בשבילכם.";
const CLAIM = "הטבה כזו עוד לא הייתה, והיא לא תחזור";
function prepare(input: OutageRecoveryContentInput) {
  const expiry = input.endsAt instanceof Date ? input.endsAt.getTime() : typeof input.endsAt === "number" ? input.endsAt : Date.parse(input.endsAt);
  if (input.code !== "LOVE20" || expiry !== OUTAGE_RECOVERY_ENDS_AT) throw new Error("outage_week_unapproved_offer");
  const offer = new URL(input.offerUrl), unsubscribe = new URL(input.unsubscribeUrl);
  if (offer.href !== outageRecoveryWeekOfferUrl("email") && offer.href !== outageRecoveryWeekOfferUrl("sms")) throw new Error("outage_week_invalid_offer_url");
  const entries = Array.from(unsubscribe.searchParams.entries());
  if (unsubscribe.origin !== "https://hilitcaspi.com" || !["/unsubscribe", "/u"].includes(unsubscribe.pathname)
      || unsubscribe.username || unsubscribe.password || unsubscribe.hash || entries.length !== 1
      || !["token", "sig", "signature"].includes(entries[0][0]) || !entries[0][1]
      || /[\u0000-\u0020\u007f]/.test(input.unsubscribeUrl)) throw new Error("outage_week_signed_unsubscribe_required");
  const name = (input.firstName || "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim().split(/\s+/)[0].slice(0, 80);
  return { greeting: name ? `היי ${name},` : "היי,", expiry: formatOutageRecoveryExpiry(expiry), offer: offer.href, unsubscribe: unsubscribe.href };
}
export function buildOutageRecoveryWeekNewsletter(input: OutageRecoveryContentInput) {
  const c = prepare(input), subject = "רציתי להחזיר לכם קצת אהבה, 20% ממני", preheader = "מחווה אישית עם LOVE20, עד 29.12 בשעה 23:59. Plus אינו כלול.";
  const textContent = `${c.greeting}\n\n${INTRO}\n\n${CLAIM}.\n\n20% הנחה עם הקוד LOVE20. העתיקו את הקוד והזינו אותו בקופה. בתוקף עד ${c.expiry}.\n\n${OUTAGE_WEEK_ELIGIBILITY}\n\nלבחירת הצעד שמתאים לכם: ${c.offer}\n\nבאהבה,\nהילית כספי\n\nהסרה מרשימת הדיוור: ${c.unsubscribe}`;
  const htmlContent = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(subject)}</title></head><body style="margin:0;background:#ece4e5;direction:rtl;color:#301c2c;font-family:Arial,sans-serif"><div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escape(preheader)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 8px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fbf5f1"><tr><td align="center" style="background:#251724;color:#f4d7df;padding:20px">הילית כספי · HILIT CASPI</td></tr><tr><td><img src="${OUTAGE_RECOVERY_HERO_URL}" width="600" alt="הילית כספי" style="display:block;width:100%;height:auto;border:0"></td></tr><tr><td style="padding:28px 24px;background:#eecfd8;text-align:center"><h1 style="font-size:30px;line-height:1.4;margin:0">רציתי להחזיר לכם קצת אהבה</h1></td></tr><tr><td style="padding:28px 24px;font-size:17px;line-height:1.85"><p>${escape(c.greeting)}</p><p>${INTRO}</p><p style="font-weight:bold;color:#6b2946">${CLAIM}.</p></td></tr><tr><td align="center" style="padding:28px 24px;background:#251724;color:#f4d7df"><p style="font-size:48px;font-weight:bold;margin:0">20%</p><p style="font-size:20px">הנחה עם הקוד</p><p dir="ltr" style="font-size:36px;font-weight:bold;letter-spacing:2px">LOVE20</p><p style="line-height:1.8">העתיקו את הקוד והזינו אותו בקופה.<br>עד ${escape(c.expiry)} בלבד.</p><a href="${escape(c.offer)}" style="display:inline-block;background:#eecfd8;color:#301c2c;padding:16px 20px;text-decoration:none;font-size:17px;font-weight:bold;border-radius:6px">לבחירת הצעד שמתאים לכם</a><p style="font-size:12px;line-height:1.8;margin-top:24px">${OUTAGE_WEEK_ELIGIBILITY}</p></td></tr><tr><td style="padding:28px 24px;font-size:17px;line-height:1.8">באהבה,<br><strong style="color:#6b2946">הילית כספי</strong></td></tr><tr><td align="center" style="padding:20px;font-size:12px;background:#d9c9cf"><a href="${escape(c.unsubscribe)}" style="color:#49283b">הסרה מרשימת הדיוור</a></td></tr></table></td></tr></table></body></html>`;
  const decorated = addEmailContactNotice({ htmlContent, textContent });
  return { subject, preheader, htmlContent: decorated.htmlContent, textContent: decorated.textContent! };
}
export function buildOutageRecoveryWeekSms(input: OutageRecoveryContentInput) {
  const c = prepare(input);
  return `הילית כספי: רציתי להחזיר לכם קצת אהבה. אני מצטערת אישית על התקלה בתשלום ועל אי הנוחות. ${CLAIM}.\n20% הנחה: העתיקו והזינו LOVE20 בקופה עד 29.12 ב-23:59, שעון ישראל.\nמאגר, מדריך, קורס, פגישה אישית וקליק; Plus לא כלול. בקליק LOVE299 מקזז 299₪ ואז 20% על היתרה. ללא כפל קופונים.\n${c.offer}\nבאהבה, הילית\nלהסרה מסמס שיווקי: ${c.unsubscribe}`;
}
export function outageRecoveryWeekNativeContentHash() {
  const input = (channel: "email" | "sms") => ({ code: "LOVE20" as const, endsAt: OUTAGE_RECOVERY_ENDS_AT,
    offerUrl: outageRecoveryWeekOfferUrl(channel), unsubscribeUrl: "https://hilitcaspi.com/unsubscribe?token=outage-template-token-v1" });
  return createHash("sha256").update(JSON.stringify({ version: 1, campaign: OUTAGE_WEEK_CAMPAIGN,
    email: buildOutageRecoveryWeekNewsletter(input("email")), sms: buildOutageRecoveryWeekSms(input("sms")),
    tracking: "native-email-log-click-open-hmac-v1", providerAcceptance: "single-real-id-only" })).digest("hex");
}
