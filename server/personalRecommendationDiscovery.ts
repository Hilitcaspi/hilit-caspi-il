import { createHash } from "node:crypto";
import type { Single } from "../drizzle/schema";
import { clickMapDocumentSchema, CLICK_MAP_SOURCES, type ClickMapDocument } from "../shared/clickMap";
import type { MatchAnswer } from "../shared/matchmakingTypes";
import type { PersonalRecommendationView } from "../shared/personalMatchmakingRecommendations";
import { hasRegularMatchingAccess } from "./regularMatchingEligibility";

export const DISCOVERY_LIMIT = 15;
export function validDiscoverySingleId(id: number) {
  return Number.isInteger(id) && id > 0 && id <= 2147483647;
}
export function eligibleDiscoveryProfile(profile: Single) {
  return validDiscoverySingleId(profile.id) && !profile.isSeed
    && (profile.market === "il" || profile.market == null)
    && Boolean(profile.photoUrl?.trim()) && Boolean(profile.questionnaireCompletedAt)
    && hasRegularMatchingAccess(profile);
}

/** Stable UUID-shaped view identity, not a persisted recommendation or send context. */
export function discoveryViewId(ownerId: number, candidateId: number) {
  const bytes = createHash("sha1").update(`hilit-click-current-corpus:v1:${ownerId}:${candidateId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export type DiscoveryMap = { revision: number; document: ClickMapDocument | null; phase: "before" | "after" | "unavailable" };
export function decodeDiscoveryMap(row?: { revision: number; draftJson: string }): DiscoveryMap {
  if (!row) return { revision: 0, document: null, phase: "unavailable" };
  try {
    const document = clickMapDocumentSchema.parse(JSON.parse(row.draftJson));
    return { revision: row.revision, document, phase: document.phase ?? "after" };
  } catch {
    return { revision: row.revision, document: null, phase: "unavailable" };
  }
}

/** A bad current answer row must not reuse an older row or poison the entire corpus. */
export function decodeDiscoveryAnswers(value: unknown): MatchAnswer[] {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((answer): answer is MatchAnswer => {
      if (!answer || typeof answer !== "object" || typeof answer.qId !== "string" || !answer.qId.trim()) return false;
      const numeric = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;
      return (numeric(answer.myAnswer) || Array.isArray(answer.myAnswer) && answer.myAnswer.length > 0 && answer.myAnswer.every(numeric))
        && [0, 1, 2].includes(answer.importance);
    });
  } catch { return []; }
}

const short = (value: string, max = 180) => value.trim().replace(/\s+/g, " ").slice(0, max);
const name = (profile: Single) => [profile.firstName, profile.lastName].filter(Boolean).join(" ");
const labels: Record<string, string> = {
  single: "רווקות", divorced: "לאחר גירושין", widowed: "לאחר התאלמנות",
  secular: "חילוני", traditional: "מסורתי", religious: "דתי", orthodox: "חרדי", datlash: "דתי לשעבר",
  high_school: "תיכון", vocational: "הכשרה מקצועית", technician: "הנדסאות", student: "לימודים נוכחיים",
  bachelor: "תואר ראשון", master: "תואר שני", phd: "דוקטורט", other: "אחר",
  yes: "כן", no: "לא", open: "פתיחות לבירור", occasionally: "לעיתים",
};
function facts(profile: Single) {
  const items = [`${name(profile)}: גיל ${profile.age}, עיר ${short(profile.city) || "לא צוינה"}`];
  if (profile.height) items.push(`גובה ${profile.height} ס״מ`);
  if (profile.occupation?.trim()) items.push(`עיסוק מדווח: ${short(profile.occupation)}`);
  if (profile.education) items.push(`השכלה מדווחת: ${labels[profile.education] || profile.education}`);
  if (profile.maritalStatus) items.push(`מצב משפחתי: ${labels[profile.maritalStatus] || profile.maritalStatus}`);
  if (profile.hasKids != null) items.push(profile.hasKids ? `יש ילדים${profile.numKids ? ` (${profile.numKids})` : ""}` : "ללא ילדים לפי הפרופיל");
  if (profile.wantsKids) items.push(`רצון בילדים: ${labels[profile.wantsKids] || profile.wantsKids}`);
  if (profile.religiosity) items.push(`אורח חיים דתי מדווח: ${labels[profile.religiosity] || profile.religiosity}`);
  if (profile.smokingStatus) items.push(`עישון מדווח: ${labels[profile.smokingStatus] || profile.smokingStatus}`);
  return items.join("; ") + ".";
}
function profileQuotes(profile: Single) {
  return [
    ...(profile.about?.trim() ? [`התיאור העצמי שנכתב בפרופיל של ${name(profile)}: ״${short(profile.about, 300)}״`] : []),
    ...(profile.partnerDescription?.trim() ? [`תיאור הקשר או האדם המבוקש שנכתב בפרופיל של ${name(profile)}: ״${short(profile.partnerDescription, 300)}״`] : []),
    ...(profile.interests?.trim() ? [`תחומי עניין שנכתבו בפרופיל של ${name(profile)}: ״${short(profile.interests, 180)}״`] : []),
  ];
}
/** Exact shared words only. A sought trait, negation or self-report never proves a candidate trait. */
export function discoveryThematicOverlap(map: DiscoveryMap, candidate: Single) {
  const doc = map.document;
  if (!doc) return [];
  const ownText = [doc.relationship, ...(doc.lookingFor ?? []).flatMap(item => [item.title, item.detail]),
    ...(doc.notForMe ?? []).flatMap(item => [item.title, item.detail]), ...doc.priorities.flatMap(item => [item.title, item.detail]),
    ...doc.flexibility.flatMap(item => [item.title, item.detail]), ...doc.watchFor.flatMap(item => [item.title, item.detail]),
    ...doc.compass.map(item => item.summary), ...doc.openQuestions].join(" ");
  const ignored = new Set(["חשוב", "חשובה", "חשובים", "מחפש", "מחפשת", "רוצה", "רוצים", "צריך", "צריכה", "מאוד", "יותר", "פחות", "אפשר", "שיהיה", "שיהיו", "להיות", "מישהו", "מישהי", "אוהב", "אוהבת", "looking", "with", "that", "have", "want"]);
  const words = (text: string) => text.toLowerCase().match(/[a-zא-ת]+/g)?.filter(word => word.length >= 4 && !ignored.has(word)) ?? [];
  const ownWords = new Set(words(ownText));
  return [
    { source: "התיאור העצמי", text: candidate.about },
    { source: "תיאור הקשר או האדם המבוקש", text: candidate.partnerDescription },
    { source: "תחומי העניין", text: candidate.interests },
  ].flatMap(({ source, text }) => Array.from(new Set(words(text ?? "").filter(word => ownWords.has(word))))
    .slice(0, 3).map(word => ({ source, word }))).slice(0, 6);
}
function mapEvidence(map: DiscoveryMap) {
  const doc = map.document;
  if (!doc) return ["מפת הקליק אינה זמינה לקריאה; אין כאן מידע מאומת ממפה או מפגישה."];
  const phase = map.phase === "before" ? "מפת הכנה לפני פגישה; אין בכך אישור שנערכה פגישה." : "מפת קליק נוכחית בשלב סיכום; השלב לבדו אינו מוכיח שנערכה פגישה.";
  // Quote only this owner's map. Free text is evidence of a stated need, never proof about the candidate.
  const entries = [
    ...(doc.relationship.trim() ? [`כיוון הקשר שנכתב במפה: ״${short(doc.relationship)}״`] : []),
    ...(doc.lookingFor ?? []).map(item => `מה כן (${item.kind === "boundary" ? "גבול" : item.kind === "flexible" ? "גמישות" : "חשוב"}, ${CLICK_MAP_SOURCES[item.source]}): ״${short(item.title)}${item.detail.trim() ? `: ${short(item.detail)}` : ""}״`),
    ...(doc.notForMe ?? []).map(item => `מה לא (${CLICK_MAP_SOURCES[item.source]}): ״${short(item.title)}${item.detail.trim() ? `: ${short(item.detail)}` : ""}״`),
    ...doc.priorities.map(item => `חשוב לך (${CLICK_MAP_SOURCES[item.source]}): ״${short(item.title)}${item.detail.trim() ? `: ${short(item.detail)}` : ""}״`),
    ...doc.flexibility.map(item => `גמישות שלך (${CLICK_MAP_SOURCES[item.source]}): ״${short(item.title)}${item.detail.trim() ? `: ${short(item.detail)}` : ""}״`),
    ...doc.watchFor.map(item => `לבדיקה שלך (${CLICK_MAP_SOURCES[item.source]}): ״${short(item.title)}${item.detail.trim() ? `: ${short(item.detail)}` : ""}״`),
    ...doc.compass.filter(item => item.summary.trim()).map(item => `מצפן שלך (${CLICK_MAP_SOURCES[item.source]}): ״${short(item.summary)}״`),
    ...doc.openQuestions.map(item => `שאלה פתוחה שלך: ״${short(item)}״`),
  ];
  return [phase, ...(entries.length ? entries.slice(0, 6) : ["אין במפה פירוט העדפות שניתן לבסס עליו התאמה אישית."])];
}

/** No narrative generator/LLM: current facts, explicitly attributed own-map evidence and limits only. */
export function explainDiscoveryPair(owner: Single, candidate: Single, ownerAnswers: MatchAnswer[], candidateAnswers: MatchAnswer[], map: DiscoveryMap, score: number): Pick<PersonalRecommendationView, "staffRationale" | "clickNarrative" | "otherNarrative" | "concerns" | "sources"> {
  const shared = new Set(ownerAnswers.map(answer => answer.qId));
  const commonCount = new Set(candidateAnswers.filter(answer => shared.has(answer.qId)).map(answer => answer.qId)).size;
  const matchingCount = new Set(candidateAnswers.filter(answer => ownerAnswers.some(own => own.qId === answer.qId && JSON.stringify(own.myAnswer) === JSON.stringify(answer.myAnswer))).map(answer => answer.qId)).size;
  const evidence = mapEvidence(map);
  const factualPair = `${facts(owner)}\n${facts(candidate)}`;
  const quotations = [...profileQuotes(owner), ...profileQuotes(candidate)].join("\n");
  const overlaps = discoveryThematicOverlap(map, candidate);
  const themes = overlaps.length ? `אותו נושא מופיע במפה שלך ובטקסט הנוכחי של ${name(candidate)}: ${overlaps.map(item => `״${item.word}״ (${item.source})`).join(", ")}. זהו חיתוך מילולי בלבד, גם ניסוח שלילי או העדפה עשויים לכלול אותה מילה. אין בכך אימות תכונה או מילוי העדפה.` : "לא נמצא חיתוך מילולי מדויק בין המפה לטקסט הנוכחי של הצד השני; אין להסיק מכך שאין התאמה.";
  const questionnaire = commonCount ? `בשאלונים הנוכחיים יש ${commonCount} שאלות משותפות, וב-${matchingCount} מהן תשובות זהות. זו השוואת תשובות, לא הוכחה לאופי או להתנהגות בקשר.` : "לא נמצאו תשובות משותפות בשאלונים הנוכחיים. הציון משתמש גם ברכיבי ברירת המחדל של האלגוריתם, ולא מעיד על התאמת שאלונים מאומתת.";
  const limit = "מעבר המסננים אינו הוכחה למילוי כל העדפה. דרישות חופשיות מהמפה, משיכה, סגנון תקשורת ופניות למפגשים לא אומתו אצל הצד השני; יש לברר אותן בבדיקת הזוג. אין כאן מסקנה על אישיות או הבטחה לחיבור.";
  return {
    staffRationale: `אפשרות לבדיקה מתוך המאגר הנוכחי, לא המלצה שמורה ולא אישור שליחה.\n${factualPair}\n${quotations}\nהזוג עבר את מסנני המגדר המבוקש והקריטריונים ההדדיים הקשיחים הקיימים. ציון המאגר חושב כעת באמצעות computeFullScore: ${score}.\n${questionnaire}\nראיות ממפת האדם שבקליק בלבד:\n${evidence.join("\n")}\n${themes}\n${limit}`,
    clickNarrative: `טיוטת הסבר לעיון בלבד, לפני בדיקת הזוג ואישור מפורש.\nאפשר לבדוק היכרות עם ${name(candidate)}. ${facts(candidate)}\n${profileQuotes(candidate).join("\n")}\nמתוך המפה שלך בלבד:\n${evidence.join("\n")}\n${themes}\nאלה צרכים שנכתבו במפה שלך, לא תכונות שאומתו אצל ${name(candidate)}. ${limit}`,
    // Deliberately independent of the map, including phase, quotations, concerns and revision.
    otherNarrative: `טיוטת הסבר רגילה לעיון בלבד, לפני בדיקת הזוג ואישור מפורש.\nאפשר לבדוק היכרות עם ${name(owner)}. ${facts(owner)}\n${profileQuotes(owner).join("\n")}\nהנתונים הקיימים עברו את המסננים ההדדיים הקשיחים. לפני הצעה יש לברר רצון הדדי, פניות למפגשים והעדפות שלא אומתו. אין בכך הבטחה לחיבור או מסקנה על אישיות.`,
    concerns: [limit, ...(!commonCount ? ["חסרה השוואה של תשובות משותפות בשאלונים הנוכחיים."] : []), ...(map.phase === "after" && map.document ? [] : [evidence[0]])],
    sources: ["פרופילי שני הצדדים במאגר הישראלי הנוכחי, כולל ציטוטי התיאור העצמי, התיאור המבוקש ותחומי העניין כאשר נכתבו", "השאלונים הנוכחיים לפי עדכון אחרון; ללא שימוש בציון מטמון", "מסננים הדדיים קיימים ו-computeFullScore", map.document ? `מפת האדם שבקליק בלבד, גרסה ${map.revision}, שלב ${map.phase === "before" ? "לפני פגישה" : "סיכום"}` : "מפת הקליק חסרה או לא תקינה; לא נעשה שימוש במידע ממנה"],
  };
}
