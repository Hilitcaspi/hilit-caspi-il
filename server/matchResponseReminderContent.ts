import { buildMatchProposalEmail } from "./emailTemplates";

type ProposalParams = Parameters<typeof buildMatchProposalEmail>[0];
export type ReminderParams = Partial<Omit<ProposalParams, "yesUrl" | "noUrl" | "reminder" | "trackingPixelUrl">> & {
  firstName: string;
  matchFirstName: string;
  responseUrl: string;
  responseDeadline: number;
  recipientEmail: string;
  singleId: number;
};

const MESSAGE = "התקבלה כבר תשובה מהצד השני, והוא ממתין לתשובתך.";
const SIGNATURE = "הילית כספי";

/** First token only: never infer a name from contact details or HTML. */
function firstNameOnly(value: string): string {
  if (typeof value !== "string") return "";
  const first = value.trim().split(/\s+/)[0] || "";
  // Ordinary names only, including niqqud and internal name punctuation.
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

const israelDeadlineFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function formatMatchReminderDeadline(deadline: number): string {
  if (!Number.isSafeInteger(deadline) || deadline <= 0 || deadline > 8640000000000000) {
    throw new Error("Invalid match reminder deadline");
  }
  return israelDeadlineFormat.format(new Date(deadline));
}

/** Same public profile renderer, privacy redaction, Hilit photo and service footer as the original email. */
export function buildMatchResponseReminderEmail(params: ReminderParams) {
  const responseUrl = safeResponseUrl(params.responseUrl);
  const deadlineLabel = formatMatchReminderDeadline(params.responseDeadline);
  return buildMatchProposalEmail({
    ...params,
    firstName: firstNameOnly(params.firstName),
    matchFirstName: firstNameOnly(params.matchFirstName),
    matchAge: params.matchAge ?? 0,
    matchCity: params.matchCity ?? "",
    compatibilityScore: params.compatibilityScore ?? Number.NaN,
    hilitsNote: params.hilitsNote ?? "",
    // These are intent links. GET never saves an answer; the page requires explicit confirmation.
    yesUrl: `${responseUrl}&response=yes`,
    noUrl: `${responseUrl}&response=no`,
    reminder: { message: MESSAGE, deadlineLabel },
  });
}

export function buildMatchResponseReminderSms(params: ReminderParams): string {
  const responseUrl = safeResponseUrl(params.responseUrl);
  const deadlineLabel = formatMatchReminderDeadline(params.responseDeadline);
  const firstName = firstNameOnly(params.firstName);
  const matchFirstName = firstNameOnly(params.matchFirstName);
  const greeting = firstName ? `היי ${firstName},` : "היי,";
  const proposal = matchFirstName ? ` ההצעה עם ${matchFirstName} מחכה לך.` : "";
  return `${greeting} ${MESSAGE}${proposal} אפשר להשיב עד ${deadlineLabel} (שעון ישראל). לפרטים ולמתן תשובה: ${responseUrl}. ${SIGNATURE}`;
}
