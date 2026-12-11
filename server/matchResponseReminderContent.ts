type ReminderParams = {
  firstName: string;
  matchFirstName: string;
  responseUrl: string;
};

const SUBJECT = "יש אישור להתאמה שלך. מה איתך?";
const CTA = "לצפייה בהתאמה ולמתן תשובה";
const DETAILS = "הפרטים מחכים בקישור, ואפשר לבחור אם להמשיך להיכרות.";
const SIGNATURE = "הילית כספי";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

/** First token only: never infer a name from contact details or HTML. */
function firstNameOnly(value: string): string {
  if (typeof value !== "string") return "";
  const first = value.trim().split(/\s+/)[0] || "";
  // Permit ordinary names (including niqqud and internal name punctuation),
  // but not digits, addresses, URLs, markup, entities or bidi/control tricks.
  return first.length <= 40
    && new RegExp("^[\\p{L}][\\p{L}\\p{M}]*(?:[-־'’\"״׳][\\p{L}][\\p{L}\\p{M}]*)*$", "u").test(first)
    ? first
    : "";
}

/** Fail closed and keep the caller's original token/encoding, without renewal. */
function safeResponseUrl(value: string): string {
  const invalid = () => new Error("Invalid match response URL");
  if (typeof value !== "string"
      || /\s/.test(value)
      || !/^https:\/\/hilitcaspi\.com\/match\/respond\?token=(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})+$/.test(value)) {
    throw invalid();
  }
  let url: URL;
  try {
    url = new URL(value);
    // Accept opaque URL-safe/base64 tokens, not embedded URLs or instructions.
    const token = decodeURIComponent(value.slice(value.indexOf("?token=") + 7));
    if (!/^[A-Za-z0-9._~+\/=\-]+$/.test(token)) throw invalid();
  } catch {
    throw invalid();
  }
  const params = Array.from(url.searchParams.entries());
  if (url.origin !== "https://hilitcaspi.com" || url.pathname !== "/match/respond"
      || url.username || url.password || url.hash
      || params.length !== 1 || params[0][0] !== "token" || !params[0][1]) {
    throw invalid();
  }
  return value;
}

function reminderContent(params: ReminderParams) {
  const firstName = firstNameOnly(params.firstName);
  const matchFirstName = firstNameOnly(params.matchFirstName);
  return {
    greeting: firstName ? `היי ${firstName},` : "היי,",
    confirmation: matchFirstName
      ? `התקבל אישור מ־${matchFirstName} להצעת ההתאמה ביניכם.`
      : "התקבל אישור להצעת ההתאמה ביניכם.",
    responseUrl: safeResponseUrl(params.responseUrl),
  };
}

/** Content only. The caller owns eligibility, the original recipient token and delivery. */
export function buildMatchResponseReminderEmail(params: ReminderParams): {
  subject: string;
  htmlBody: string;
  textBody: string;
} {
  const { greeting, confirmation, responseUrl } = reminderContent(params);
  const request = `${confirmation} נשמח לקבל גם את התשובה שלך.`;
  return {
    subject: SUBJECT,
    htmlBody: `<!DOCTYPE html>
<html dir="rtl" lang="he">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body dir="rtl" style="margin:0;padding:0;direction:rtl;background-color:#f5f3ff;color:#191265;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;background-color:#f5f3ff;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:520px;border-collapse:separate;border-spacing:0;background-color:#ffffff;border:1px solid #e8e2f4;border-radius:16px;overflow:hidden;">
<tr><td aria-hidden="true" height="6" style="height:6px;line-height:6px;background-color:#6d28d9;border-radius:16px 16px 0 0;font-size:0;">&nbsp;</td></tr>
<tr><td dir="rtl" style="padding:28px 24px;text-align:right;direction:rtl;font-size:16px;line-height:1.8;overflow-wrap:break-word;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.5;font-weight:700;color:#191265;">${escapeHtml(greeting)}</h1>
<p style="margin:0 0 12px;">${escapeHtml(request)}</p>
<p style="margin:0 0 24px;">${DETAILS}</p>
<a href="${escapeHtml(responseUrl)}" style="display:block;box-sizing:border-box;min-height:44px;padding:14px 12px;background-color:#191265;color:#ffffff;font-size:16px;font-weight:700;line-height:24px;text-align:center;text-decoration:none;border-radius:12px;">${CTA}</a>
<p style="margin:26px 0 0;padding-top:18px;border-top:1px solid #e8e2f4;font-size:16px;font-weight:700;color:#191265;">${SIGNATURE}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`,
    textBody: `${greeting}\n${request}\n${DETAILS}\n\n${CTA}\n${responseUrl}\n\n${SIGNATURE}`,
  };
}

export function buildMatchResponseReminderSms(params: ReminderParams): string {
  const { greeting, confirmation, responseUrl } = reminderContent(params);
  return `${greeting} ${confirmation} מה איתך? לצפייה בפרטים ולמתן תשובה: ${responseUrl}. ${SIGNATURE}`;
}
