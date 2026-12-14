import { singles, type Single } from "../drizzle/schema";
import type { ClickMapProfileContext } from "../shared/clickMap";
import { DNA_PROFILES } from "./emailTemplates";

/** Explicit owner-facing projection: never select staff notes, scores, contact
 * details, questionnaire tokens, or another candidate's information here. */
export const clickMapProfileContextFields = {
  age: singles.age,
  city: singles.city,
  height: singles.height,
  education: singles.education,
  religiosity: singles.religiosity,
  shomerShabbat: singles.shomerShabbat,
  occupation: singles.occupation,
  about: singles.about,
  interests: singles.interests,
  maritalStatus: singles.maritalStatus,
  hasKids: singles.hasKids,
  numKids: singles.numKids,
  wantsKids: singles.wantsKids,
  relationshipPace: singles.relationshipPace,
  locationPreference: singles.locationPreference,
  partnerDescription: singles.partnerDescription,
  openToPartnerWithKids: singles.openToPartnerWithKids,
  dnaType: singles.dnaType,
};
export type ClickMapContextProfile = Partial<
  Pick<Single, keyof typeof clickMapProfileContextFields>
> & { gender: "female" | "male" };

const education = {
  high_school: "תיכונית",
  vocational: "מקצועית",
  technician: "הנדסאי/טכנאי",
  student: "בלימודים",
  bachelor: "תואר ראשון",
  master: "תואר שני",
  phd: "דוקטורט",
  other: "אחרת",
};
const religiosity = {
  secular: "חילוני/ת",
  traditional: "מסורתי/ת",
  religious: "דתי/ה",
  orthodox: "חרדי/ת",
  datlash: "דתי/ה לשעבר",
};
const maritalStatus = {
  single: "רווק/ה",
  divorced: "גרוש/ה",
  widowed: "אלמן/ה",
};
const wantsKids = {
  yes: "רוצה ילדים",
  no: "לא רוצה ילדים",
  open: "פתיחות לנושא ילדים",
};
const pace = { slow: "איטי", medium: "בינוני", fast: "מהיר" };
const distance = { close: "קרוב למקום המגורים", anywhere: "כל מקום" };
const partnerKids = {
  yes: "יש פתיחות לבן/בת זוג עם ילדים",
  no: "אין פתיחות לבן/בת זוג עם ילדים",
  depends_on_age: "פתיחות לבן/בת זוג עם ילדים תלויה בגיל הילדים",
};
function enumText<T extends string>(
  value: T | null | undefined,
  labels: Record<T, string>
) {
  return value != null && Object.hasOwn(labels, value) ? labels[value] : null;
}

/** Labels describe only stored facts and explicit preferences. DNA comes from
 * the stored quiz type, never inferred from text, scores or compatibility. */
export function buildClickMapProfileContext(
  profile: ClickMapContextProfile
): ClickMapProfileContext {
  const facts: ClickMapProfileContext["facts"] = [];
  const add = (
    key: string,
    label: string,
    value: string | number | null | undefined
  ) => {
    if (value == null) return;
    const text = String(value).trim();
    if (text) facts.push({ key, label, value: text });
  };
  add("age", "גיל", profile.age);
  add("city", "עיר מגורים", profile.city);
  add(
    "height",
    "גובה",
    profile.height == null ? null : `${profile.height} ס״מ`
  );
  add("education", "השכלה", enumText(profile.education, education));
  add("religiosity", "זיקה לדת", enumText(profile.religiosity, religiosity));
  add(
    "shomerShabbat",
    "שמירת שבת",
    profile.shomerShabbat == null ? null : profile.shomerShabbat ? "כן" : "לא"
  );
  add("occupation", "עיסוק", profile.occupation);
  add("about", "עליי", profile.about);
  add("interests", "תחומי עניין", profile.interests);
  add(
    "maritalStatus",
    "מצב משפחתי",
    enumText(profile.maritalStatus, maritalStatus)
  );
  add(
    "hasKids",
    "ילדים קיימים",
    profile.hasKids == null ? null : profile.hasKids ? "יש ילדים" : "אין ילדים"
  );
  add("numKids", "מספר ילדים", profile.numKids);
  add("wantsKids", "רצון בילדים", enumText(profile.wantsKids, wantsKids));
  add(
    "relationshipPace",
    "קצב היכרות",
    enumText(profile.relationshipPace, pace)
  );
  add(
    "locationPreference",
    "העדפת מיקום",
    enumText(profile.locationPreference, distance)
  );
  add("partnerDescription", "מה חשוב לי בזוגיות", profile.partnerDescription);
  add(
    "openToPartnerWithKids",
    "פתיחות למשפחה קיימת",
    enumText(profile.openToPartnerWithKids, partnerKids)
  );
  const knownAnswers: ClickMapProfileContext["knownAnswers"] = {};
  const family = facts.filter(fact =>
    ["hasKids", "numKids", "wantsKids", "openToPartnerWithKids"].includes(
      fact.key
    )
  );
  if (family.length)
    knownAnswers.family = family
      .map(fact => `${fact.label}: ${fact.value}`)
      .join("; ");
  const pacing = facts.find(fact => fact.key === "relationshipPace");
  if (pacing) knownAnswers.pace = `${pacing.label}: ${pacing.value}`;
  const location = facts.find(fact => fact.key === "locationPreference");
  if (location) knownAnswers.distance = `${location.label}: ${location.value}`;
  const code = profile.dnaType;
  const dna =
    code && ["leader", "romantic", "free_spirit", "anchor"].includes(code)
      ? DNA_PROFILES[code]
      : null;
  return {
    facts,
    dna:
      dna && code
        ? {
            code,
            label: profile.gender === "female" ? dna.label_f : dna.label_m,
            subtitle: dna.subtitle,
          }
        : null,
    knownAnswers,
  };
}
