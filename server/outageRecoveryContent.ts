// Draft content only. No database, provider, delivery, activation or scheduling operations.
import { addEmailContactNotice } from "./emailContactNotice";

export const OUTAGE_RECOVERY_SLOGAN = "חשוב לי שלא נוותר על הצעד שרציתם לעשות בגלל תקלה טכנית";
export const OUTAGE_RECOVERY_HERO_URL = "https://hilitcaspi.com/manus-storage/database-now-hilit-hero_cde5a6ed.jpg";

export type OutageRecoveryContentInput = {
  firstName?: string;
  code: "LOVE20";
  /** Exclusive absolute expiry from the approved, server-owned campaign window. */
  endsAt: number | string | Date;
  offerUrl: string;
  unsubscribeUrl: string;
  /** Approved product eligibility, Click-credit and stacking details, when finalized. */
  eligibilityFootnote?: string;
};

const SITE = "https://hilitcaspi.com";
const PUBLIC_OFFER_PATHS = new Set(["/", "/join", "/guide", "/course", "/single-session", "/personal-matchmaking"]);
const OFFER_QUERY_KEYS = new Set(["coupon", "utm_source", "utm_medium", "utm_campaign", "utm_content", "source"]);
const DEFAULT_ELIGIBILITY = "ההטבה חלה על המוצרים הזכאים הפתוחים לרכישה באתר, בהתאם לתנאים המוצגים בקופה. בקליק האישי, 20% ההנחה מחושבים לאחר הקיזוז הקיים שאומת. ללא כפל קופונים.";
const INTRO = "בימים האחרונים הייתה תקלה טכנית בתשלום באתר. אני מצטערת על אי הנוחות ועל ההמתנה. אני יודעת שלפעמים עצם הבחירה לעשות צעד היא משמעותית, וחשוב לי לתת לה מקום.";
const OFFER = "כמחווה חדפעמית בעקבות התקלה, הכנתי לכם 20% הנחה עם הקוד LOVE20. ההטבה זמינה עד סוף יום שלישי, 29.12 בלבד.";
const EXAMPLES = "בין אם רציתם להצטרף למאגר ההיכרויות, לבחור מדריך או קורס, לקבוע פגישה אישית או להתעניין בקליק האישי, אפשר לחזור ולבדוק מה מתאים לכם עכשיו.";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function singleLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
}

export function formatOutageRecoveryExpiry(endsAt: OutageRecoveryContentInput["endsAt"]): string {
  // Reject date-only and timezone-less strings instead of using the machine timezone.
  if (typeof endsAt === "string" && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(endsAt)) {
    throw new Error("outage_expiry_must_be_absolute");
  }
  const epoch = endsAt instanceof Date ? endsAt.getTime() : typeof endsAt === "number" ? endsAt : Date.parse(endsAt);
  if (!Number.isSafeInteger(epoch) || epoch <= 0 || !Number.isFinite(new Date(epoch).getTime())) {
    throw new Error("outage_invalid_expiry");
  }
  const displayEpoch = epoch - 1; // endsAt is exclusive; midnight means the end of the preceding day.
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(displayEpoch);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)!.value;
  return `${get("day")}.${get("month")}.${get("year")} בשעה ${get("hour")}:${get("minute")}, שעון ישראל`;
}

function checkedUrl(value: string, unsubscribe: boolean): string {
  if (!/^https:\/\//i.test(value) || /[\u0000-\u0020\u007f]/.test(value)) throw new Error("outage_invalid_url");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("outage_invalid_url"); }
  if (url.origin !== SITE || url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("outage_invalid_url");
  const entries = Array.from(url.searchParams.entries());
  if (unsubscribe) {
    const signed = entries.length === 1 && ["token", "sig", "signature"].includes(entries[0][0]) && Boolean(entries[0][1]);
    const preview = entries.length === 1 && entries[0][0] === "preview" && entries[0][1] === "1";
    if (!["/unsubscribe", "/u"].includes(url.pathname) || (!signed && !preview)) throw new Error("outage_invalid_unsubscribe_url");
  } else {
    if (!PUBLIC_OFFER_PATHS.has(url.pathname) || entries.some(([key, val]) => !OFFER_QUERY_KEYS.has(key) || !val || url.searchParams.getAll(key).length !== 1)
      || (url.searchParams.has("coupon") && url.searchParams.get("coupon") !== "LOVE20")) throw new Error("outage_invalid_offer_url");
  }
  return url.href;
}

function prepared(input: OutageRecoveryContentInput) {
  if (input.code !== "LOVE20") throw new Error("outage_invalid_code");
  const epoch = input.endsAt instanceof Date ? input.endsAt.getTime() : typeof input.endsAt === "number" ? input.endsAt : Date.parse(input.endsAt);
  if (epoch !== Date.parse("2026-12-30T00:00:00+02:00")) throw new Error("outage_unapproved_deadline");
  const name = singleLine(input.firstName || "").split(/\s+/)[0].slice(0, 80);
  const note = singleLine(input.eligibilityFootnote || DEFAULT_ELIGIBILITY);
  if (note.length > 1200) throw new Error("outage_eligibility_note_too_long");
  return {
    greeting: name ? `היי ${name},` : "היי,",
    expiry: formatOutageRecoveryExpiry(input.endsAt),
    offerUrl: checkedUrl(input.offerUrl, false),
    unsubscribeUrl: checkedUrl(input.unsubscribeUrl, true),
    note: note.includes("ללא כפל קופונים") ? note : `${note} ללא כפל קופונים.`,
  };
}

function button(href: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:22px 0 4px"><a class="cta" href="${escapeHtml(href)}" style="display:inline-block;background:#6b2946;color:#ffffff;padding:16px 25px;border-radius:5px;text-decoration:none;font-size:17px;line-height:1.55;font-weight:700">לבחירת הצעד שמתאים לכם</a></td></tr></table>`;
}

/** Render only after launch approval. Rendering itself never asserts or changes live payment state. */
export function buildOutageRecoveryNewsletter(input: OutageRecoveryContentInput) {
  const copy = prepared(input);
  const subject = "לא נוותר על הצעד בגלל תקלה טכנית";
  const preheader = `מחווה ממני בעקבות התקלה: 20% הנחה עם LOVE20, עד ${copy.expiry}.`;
  const htmlContent = `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>${subject}</title><style>body,table,td,p,a,h1,h2{font-family:Arial,'Rubik',sans-serif}table{border-collapse:collapse}@media(max-width:640px){.shell{width:100%!important}.pad{padding-left:24px!important;padding-right:24px!important}.title{font-size:31px!important}.cta{display:block!important}}@media(prefers-color-scheme:dark){.shell{color-scheme:light}}</style></head>
<body style="margin:0;background:#e8e0dd;color:#301c2c;direction:rtl"><div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 8px"><table role="presentation" class="shell" width="640" style="width:640px;max-width:640px;background:#fbf5f1" cellpadding="0" cellspacing="0">
<tr><td align="center" style="padding:21px 18px;background:#251724;color:#f4d7df;font-size:13px;letter-spacing:2px;font-weight:700">HILIT CASPI · הילית כספי</td></tr>
<tr><td><img src="${OUTAGE_RECOVERY_HERO_URL}" width="640" alt="הילית כספי" style="display:block;width:100%;height:auto;border:0"></td></tr>
<tr><td class="pad" align="center" style="padding:30px 42px;background:#eecfd8"><p style="margin:0 0 12px;color:#803b59;font-size:13px;font-weight:700">מחווה חדפעמית בעקבות התקלה</p><h1 class="title" style="margin:0;color:#301c2c;font-size:38px;line-height:1.3">${OUTAGE_RECOVERY_SLOGAN}</h1></td></tr>
<tr><td class="pad" style="padding:30px 42px;background:#fbf5f1"><p style="margin:0 0 15px;font-size:18px;font-weight:700">${escapeHtml(copy.greeting)}</p><p style="margin:0;color:#66565e;font-size:17px;line-height:1.85">${INTRO}</p><p style="margin:20px 0 0;color:#66565e;font-size:17px;line-height:1.85">${OFFER}</p><p style="margin:20px 0 0;color:#66565e;font-size:17px;line-height:1.85">${EXAMPLES}</p></td></tr>
<tr><td class="pad" align="center" style="padding:30px 42px;background:#251724"><p style="margin:0 0 12px;color:#f4d7df;font-size:18px;font-weight:700">20% הנחה עם הקוד</p><p dir="ltr" style="margin:0;color:#f4d7df;font-size:36px;line-height:1.2;font-weight:800;letter-spacing:1px">LOVE20</p><p style="margin:18px 0 0;color:#ead5dd;font-size:15px;line-height:1.8">אפשר להזין את הקוד בקופה. ההטבה בתוקף עד ${escapeHtml(copy.expiry)}.</p>${button(copy.offerUrl)}<p style="margin:20px 0 0;color:#dbc8d1;font-size:12px;line-height:1.8">${escapeHtml(copy.note)}</p></td></tr>
<tr><td class="pad" style="padding:28px 42px;background:#fbf5f1"><p style="margin:0;color:#66565e;font-size:17px;line-height:1.85">אפשר לבחור את הצעד ואת הקצב שמתאימים לכם. אני כאן כדי לעזור לעשות סדר.</p><p style="margin:22px 0 0;color:#66565e;font-size:17px;line-height:1.8">באהבה,<br><strong style="color:#6b2946">הילית כספי</strong></p></td></tr>
<tr><td align="center" style="padding:20px 24px;background:#d9c9cf;color:#64515c;font-size:12px;line-height:1.8">הילית כספי<br><a href="${escapeHtml(copy.unsubscribeUrl)}" style="color:#49283b;text-decoration:underline">הסרה מרשימת הדיוור</a></td></tr>
</table></td></tr></table></body></html>`;
  const textContent = `${copy.greeting}\n\n${INTRO}\n\n${OUTAGE_RECOVERY_SLOGAN}.\n\n${OFFER}\n\n${EXAMPLES}\n\nאפשר להזין את הקוד LOVE20 בקופה. ההטבה בתוקף עד ${copy.expiry}.\n\nלבחירת הצעד שמתאים לכם:\n${copy.offerUrl}\n\n${copy.note}\n\nאפשר לבחור את הצעד ואת הקצב שמתאימים לכם. אני כאן כדי לעזור לעשות סדר.\n\nבאהבה,\nהילית כספי\n\nלהסרה מרשימת הדיוור: ${copy.unsubscribeUrl}`;
  // The actual shared customer-contact shell is addEmailContactNotice. It is pure and idempotent.
  const decorated = addEmailContactNotice({ htmlContent, textContent });
  return { subject, preheader, htmlContent: decorated.htmlContent, textContent: decorated.textContent! };
}

export function buildOutageRecoverySms(input: OutageRecoveryContentInput): string {
  const copy = prepared(input);
  return `הילית כספי: ${copy.greeting}\nאני מצטערת על התקלה הטכנית בתשלום באתר ועל אי הנוחות. ${OUTAGE_RECOVERY_SLOGAN}.\nמחווה חדפעמית בעקבות התקלה: 20% הנחה עם הקוד LOVE20, עד סוף יום שלישי, 29.12 בלבד. בתוקף עד ${copy.expiry}.\nלבחירת הצעד שמתאים לכם: ${copy.offerUrl}\n${copy.note}\nבאהבה, הילית\nלהסרה מסמס שיווקי: ${copy.unsubscribeUrl}`;
}
