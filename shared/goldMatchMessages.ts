import { normalizeIsraeliPhone } from "./profileValidation";

/** Only public profile facts belong here; no DNA or private questionnaire data. */
export type GoldMatchProfile = {
  id: number;
  firstName?: string | null;
  lastName?: string | null;
  gender?: string | null;
  age?: number | null;
  city?: string | null;
  height?: number | null;
  religiosity?: string | null;
  shomerShabbat?: boolean | null;
  hasKids?: boolean | null;
  wantsKids?: string | null;
  smokingStatus?: string | null;
  education?: string | null;
  occupation?: string | null;
  about?: string | null;
  partnerDescription?: string | null;
  isPersonalMatchmaking?: boolean | null;
  phone?: string | null;
  minAgePreference?: number | null;
  maxAgePreference?: number | null;
};

/** A map is associated exclusively with its corresponding input profile. */
export type GoldMatchPersonalContext = {
  relationship?: string;
  priorities?: Array<{ title: string; detail: string }>;
  phase?: "before" | "after";
};

export type GoldMatchDraft = {
  recipientId: number;
  message: string;
  /** True when this message references any verified personal meeting. */
  usesPersonalMeeting: boolean;
};

export type GoldMatchDrafts = {
  personA: GoldMatchDraft;
  personB: GoldMatchDraft;
  publicReasons: string[];
  warnings: string[];
};

export type GoldMatchDraftInput = {
  personA: GoldMatchProfile | null | undefined;
  personB: GoldMatchProfile | null | undefined;
  mapA?: GoldMatchPersonalContext | null;
  mapB?: GoldMatchPersonalContext | null;
};

const RELIGIOSITY_LABELS: Record<string, string> = {
  secular: "חילוניות",
  traditional: "מסורתיות",
  religious: "דתיות",
  orthodox: "חרדיות",
  datlash: "יציאה מהדת",
};

const EDUCATION_LABELS: Record<string, string> = {
  high_school: "תיכונית",
  vocational: "מקצועית",
  technician: "טכנאות",
  student: "לימודים בהווה",
  bachelor: "תואר ראשון",
  master: "תואר שני",
  phd: "דוקטורט",
};

/** Single-line, bounded plain text, never contact details or active formatting. */
function plainText(value: unknown, limit: number): string {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/<[^>]*>/g, " ")
    .replace(/[\t\n\r]/g, " ")
    .replace(/[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")
    .replace(/(?:[a-z][a-z\d+.-]*:\/\/|(?:mailto|tel|javascript|data):|www\.)\S+/gi, " ")
    .replace(/\b(?:[a-z\d-]+\.)+(?:[a-z]{2,})(?:\/\S*)?/gi, " ")
    .replace(/\b\d{1,4}[./-]\d{1,2}[./-]\d{2,4}\b/g, " ")
    .replace(/\+?\d[\d ()+-]{7,}\d/g, match =>
      match.replace(/\D/g, "").length >= 9 ? " " : match,
    )
    .replace(/[*`~<>]/g, "")
    .replace(/(^|\s)_+|_+(?=\s|$)/g, "$1")
    .replace(/[\/—–]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= limit) return text;
  const head = text.slice(0, limit - 1);
  const boundary = head.lastIndexOf(" ");
  return `${(boundary > 0 ? head.slice(0, boundary) : head).trimEnd()}…`;
}

function nameOf(profile: GoldMatchProfile): string {
  return plainText(profile.firstName, 60) || "הפרופיל המוצע";
}

function validAge(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 18 && value <= 120;
}

function hasMeeting(profile: GoldMatchProfile, map?: GoldMatchPersonalContext | null): boolean {
  return profile.isPersonalMatchmaking === true && map?.phase === "after";
}

function descriptions(profile: GoldMatchProfile): string[] {
  const name = nameOf(profile);
  const about = plainText(profile.about, 400);
  const partner = plainText(profile.partnerDescription, 400);
  return [
    about ? `בתיאור העצמי בפרופיל של ${name} כתוב: ״${about}״.` : "",
    partner ? `בתיאור הקשר הרצוי בפרופיל של ${name} כתוב: ״${partner}״.` : "",
  ].filter(Boolean);
}

function sharedFacts(a: GoldMatchProfile, b: GoldMatchProfile): string[] {
  const facts: string[] = [];
  const religion = a.religiosity;
  if (typeof religion === "string" && religion === b.religiosity &&
      Object.prototype.hasOwnProperty.call(RELIGIOSITY_LABELS, religion)) {
    facts.push(`בשני הפרופילים מצוינת ${RELIGIOSITY_LABELS[religion]}; זו חפיפה בסיסית בלבד.`);
  }
  if (a.shomerShabbat === true && b.shomerShabbat === true) {
    facts.push("בשני הפרופילים מצוינת שמירת שבת.");
  }
  if (a.wantsKids === "yes" && b.wantsKids === "yes") {
    facts.push("בשני הפרופילים מצוין רצון בילדים.");
  }
  if (a.smokingStatus === "no" && b.smokingStatus === "no") {
    facts.push("בשני הפרופילים מצוין שאין עישון.");
  }
  const city = plainText(a.city, 80);
  if (city && city === plainText(b.city, 80)) {
    facts.push(`העיר הרשומה בשני הפרופילים היא ${city}.`);
  }
  if (validAge(a.age) && validAge(b.age)) {
    facts.push(`הגילים הרשומים: ${nameOf(a)} ${a.age}, ${nameOf(b)} ${b.age}.`);
  }
  return facts;
}

function ageWarnings(owner: GoldMatchProfile, candidate: GoldMatchProfile): string[] {
  if (!validAge(candidate.age)) return [];
  const prefix = `גיל ${nameOf(candidate)} (${candidate.age})`;
  const warnings: string[] = [];
  if (validAge(owner.minAgePreference) && candidate.age < owner.minAgePreference) {
    warnings.push(`${prefix} נמוך מהעדפת הגיל המינימלי של ${nameOf(owner)} (${owner.minAgePreference}).`);
  }
  if (validAge(owner.maxAgePreference) && candidate.age > owner.maxAgePreference) {
    warnings.push(`${prefix} גבוה מהעדפת הגיל המקסימלי של ${nameOf(owner)} (${owner.maxAgePreference}).`);
  }
  return warnings;
}

function ownContext(profile: GoldMatchProfile, map?: GoldMatchPersonalContext | null): string[] {
  if (profile.isPersonalMatchmaking !== true || !map) return [];
  const relationship = plainText(map.relationship, 500);
  const priorities = Array.isArray(map.priorities)
    ? map.priorities.slice(0, 2).map(priority => {
        const title = plainText(priority?.title, 80);
        const detail = plainText(priority?.detail, 160);
        return [title, detail].filter(Boolean).join(": ");
      }).filter(Boolean)
    : [];
  return [
    relationship ? `במפת הקליק שלך כתבת על הזוגיות הרצויה: ״${relationship}״.` : "",
    priorities.length ? `במפת הקליק שלך הודגשו: ${priorities.join("; ")}.` : "",
  ].filter(Boolean);
}

function makeDraft(
  recipient: GoldMatchProfile,
  other: GoldMatchProfile,
  ownMap: GoldMatchPersonalContext | null | undefined,
  otherMet: boolean,
  facts: string[],
): GoldMatchDraft {
  const ownMet = hasMeeting(recipient, ownMap);
  const otherName = nameOf(other);
  const details = [
    validAge(other.age) ? `גיל ${other.age}` : "",
    plainText(other.city, 80),
    typeof other.height === "number" && Number.isInteger(other.height) && other.height >= 100 && other.height <= 250
      ? `גובה ${other.height} ס״מ` : "",
    plainText(other.occupation, 120),
    typeof other.education === "string" && Object.prototype.hasOwnProperty.call(EDUCATION_LABELS, other.education)
      ? `השכלה: ${EDUCATION_LABELS[other.education]}` : "",
  ].filter(Boolean);
  const paragraphs = [
    `היי ${nameOf(recipient)}, זו הילית.`,
    "חשבתי להציע לך התאמת זהב. זו בחירה אישית שלי בהיכרות שכדאי לבדוק, לא שדרוג של ציון מספרי.",
    ownMet ? "מתוך ההיכרות האישית שלנו בפגישה שקיימנו, בחרתי להציע לך את ההיכרות הזו."
      : "זו הצעה במסגרת קליק אישי, על בסיס המידע הקיים בפרופילים.",
    otherMet ? `את ${otherName} אני מכירה באופן אישי מפגישה שקיימנו.` : "",
    `ההצעה היא להיכרות עם ${otherName}${details.length ? ` (${details.join(", ")})` : ""}.`,
    facts.length ? `כמה נקודות מהפרופילים: ${facts.join(" ")}` : "",
    ...descriptions(other),
    ...ownContext(recipient, ownMap),
    "בעיניי, הרצונות שמופיעים בפרופילים נותנים לנו נקודת פתיחה לשיחה על הקשר שחשוב לך לבנות. זו הסיבה שאני מבקשת להסתכל על ההצעה בסקרנות ולבדוק את החיבור ביניכם, מעבר לפרטים היבשים.",
    "אם ההצעה מעניינת אותך, אשמח שההיכרות תקבל הזדמנות אמיתית, בלי לחץ. ההיכרות ביניכם היא שתראה אם זה מתאים. רק כשההצעה תגיע במערכת ההצעות, אפשר יהיה לאשר אותה שם בלבד.",
    "בחום, הילית",
  ].filter(Boolean);
  return {
    recipientId: recipient.id,
    message: paragraphs.join("\n\n"),
    usesPersonalMeeting: ownMet || otherMet,
  };
}

/** No sending, scoring, persistence, or inference from private data. */
export function buildGoldMatchDrafts({ personA, personB, mapA, mapB }: GoldMatchDraftInput): GoldMatchDrafts | null {
  if (!personA || !personB || !Number.isSafeInteger(personA.id) || !Number.isSafeInteger(personB.id) ||
      personA.id <= 0 || personB.id <= 0 || personA.id === personB.id ||
      (personA.isPersonalMatchmaking !== true && personB.isPersonalMatchmaking !== true)) return null;

  // Stable public ordering also makes reversing A/B preserve each recipient's draft.
  const ordered = [personA, personB].sort((a, b) => a.id - b.id);
  const facts = sharedFacts(ordered[0], ordered[1]);
  const warnings = ordered.flatMap(profile => {
    const other = profile.id === personA.id ? personB : personA;
    return [
      ...ageWarnings(profile, other),
      ...(profile.isPersonalMatchmaking === true && !hasMeeting(profile, profile.id === personA.id ? mapA : mapB)
        ? [`אין אימות לפגישה אישית עם ${nameOf(profile)}; הנוסח אינו טוען שהתקיימה פגישה עם הפרופיל הזה.`]
        : []),
    ];
  });
  return {
    personA: makeDraft(personA, personB, mapA, hasMeeting(personB, mapB), facts),
    personB: makeDraft(personB, personA, mapB, hasMeeting(personA, mapA), facts),
    publicReasons: [...facts, ...ordered.flatMap(descriptions)],
    warnings,
  };
}

/** Accept exactly one Israeli phone; do not accept schemes or multi-number lists. */
export function goldMatchWhatsAppUrl(phone: string | null | undefined, message: string): string | null {
  if (typeof phone !== "string" || typeof message !== "string" || !message.trim()) return null;
  const trimmed = phone.trim();
  if (!trimmed || !/^\+?[\d ()-]+$/.test(trimmed)) return null;
  const groups = trimmed.match(/\(\d{1,5}\)/g) || [];
  if (groups.length > 1) return null;
  const withoutParentheses = trimmed.replace(/\((\d{1,5})\)/g, "$1");
  if (!/^\+?\d(?:[\d -]*\d)?$/.test(withoutParentheses)) return null;
  const normalized = normalizeIsraeliPhone(trimmed);
  if (!normalized) return null;
  try {
    return `https://wa.me/972${normalized.slice(1)}?text=${encodeURIComponent(message)}`;
  } catch {
    return null;
  }
}
