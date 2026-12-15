import {
  CLICK_MAP_QUESTIONS,
  CLICK_MAP_PROFILE_PENDING_NOTE,
  type ClickMapDocument,
  type ClickMapPreparation,
  type ClickMapProfileContext,
} from "./clickMap";

export type ClickMapMessagesInput = {
  firstName: string;
  url: string;
  document: ClickMapDocument | null;
  preparation: ClickMapPreparation | null;
  profileContext?: ClickMapProfileContext;
};

/** Keep bearer links on the private route, with no query or tracking params. */
function privateLink(value: string): string {
  if (!/^https:\/\/hilitcaspi\.com\/click-map#[a-f0-9]{64}$/.test(value)) {
    throw new Error("לא נמצא קישור אישי תקף לשיתוף");
  }
  return value;
}
function greeting(firstName: string): string {
  return (
    firstName
      .trim()
      .replace(/[\r\n]/g, " ")
      .slice(0, 100) || "לך"
  );
}
export function buildClickMapMessages(input: ClickMapMessagesInput) {
  const url = privateLink(input.url);
  const name = greeting(input.firstName);
  const unanswered = CLICK_MAP_QUESTIONS.filter(
    q => q.phase === "before" && !input.preparation?.[q.id]?.trim()
  );
  const beforeQuestions = unanswered
    .map((q, index) => `${index + 1}. ${q.title}`)
    .join("\n");
  const known = input.profileContext?.dna
    ? `גם סגנון ה־DNA שלך, ${input.profileContext.dna.label}, נמצא שם יחד עם הפרטים שכבר מילאת.`
    : "הפרטים שכבר מילאת בפרופיל נמצאים שם, כדי שלא נתחיל מאפס.";
  const beforeWhatsApp = [
    `היי ${name}, זו הילית. לקראת הפגישה שלנו הכנתי לך את העמוד האישי של מפת הקליק שלך, עם המידע שכבר ידוע והשאלות להכנה.`,
    known,
    CLICK_MAP_PROFILE_PENDING_NOTE,
    unanswered.length
      ? `אלה השאלות שעוד נשארו להכנה:\n${beforeQuestions}`
      : "תשובות ההכנה כבר נשמרו. אפשר לעדכן אותן או להוסיף נקודה שחשוב לך שנדבר עליה.",
    "אפשר לענות ולשמור ישירות בתוך המפה. אם נוח לך יותר, יש גם דף Word למילוי. שאר הנקודות מיועדות לפגישה שנקבעה.",
    url,
    "אם מילאת בקובץ, יש להעתיק את התשובות לעמוד וללחוץ על שמירה כדי שיגיעו אליי. הקישור אישי, ואפשר לחזור לאותו עמוד גם אחרי הפגישה.",
  ].join("\n\n");
  const openQuestions =
    input.document?.openQuestions.filter(question =>
      Boolean(question.trim())
    ) ?? [];
  // A published preparation map is still before the meeting. Keep both buttons safe.
  const afterWhatsApp =
    input.document?.phase === "before"
      ? beforeWhatsApp
      : [
          `היי ${name}, זה הסיכום מהפגישה שלנו. ריכזתי את מה שסיפרת במפת הקליק האישית שלך.`,
          openQuestions.length
            ? `פרטים להשלמה שלך:\n${openQuestions.map((question, index) => `${index + 1}. ${question}`).join("\n")}`
            : "אפשר לבדוק שהסיכום מדויק לך.",
          "אפשר לערוך את הסיכום בעצמך ולהשלים את הפרטים החסרים ישירות במפה. לאחר בדיקת הסיכום ושמירת העדכונים, יש לתת אישור סופי שהמפה מדויקת לך. אפשר גם להוריד ולהדפיס את המפה.",
          url,
        ].join("\n\n");
  const beforeSms = `היי ${name}, זו הילית. לפני הפגישה שלנו אפשר לענות ולשמור ישירות בעמוד האישי שלך, או להוריד דף Word למילוי. פרטי הפרופיל מופיעים שם; אם עוד אין פרופיל במאגר, הם יתמלאו לאחר פתיחתו, אל דאגה. באותו עמוד תהיה גם מפת הקליק שלך: ${url}`;
  return { beforeWhatsApp, afterWhatsApp, beforeSms };
}

/** Reject ambiguous/multiple numbers rather than address the wrong person. */
export function clickMapWhatsAppPhone(
  phone: string | null | undefined
): string | null {
  const raw = phone?.trim();
  if (
    !raw ||
    !/^[+\d\s().-]+$/.test(raw) ||
    (raw.match(/\+/g)?.length ?? 0) > 1 ||
    (raw.includes("+") && !raw.startsWith("+"))
  )
    return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^0[2-9]\d{7,8}$/.test(digits)) digits = `972${digits.slice(1)}`;
  else if (/^5\d{8}$/.test(digits)) digits = `972${digits}`;
  else if (
    !raw.startsWith("+") &&
    !raw.startsWith("00") &&
    !digits.startsWith("972")
  )
    return null;
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  if (digits.startsWith("972") && !/^972[2-9]\d{7,8}$/.test(digits))
    return null;
  return digits;
}
export function clickMapWhatsAppUrl(
  phone: string | null | undefined,
  text: string
): string {
  const recipient = clickMapWhatsAppPhone(phone);
  return `https://wa.me/${recipient ?? ""}?text=${encodeURIComponent(text)}`;
}
