import { z } from "zod";
import type { InsertSingle } from "../drizzle/schema";

export const PROFILE_RELIGIOSITIES = ["secular", "traditional", "religious", "orthodox", "datlash"] as const;
export const PROFILE_UPDATE_LABELS: Record<string, string> = {
  height: 'גובה (ס"מ)', education: "השכלה", religiosity: "זהות דתית",
  occupation: "עיסוק", aboutMe: "ספר/י על עצמך", partnerDescription: "מה אני מחפש/ת בבן/בת זוג",
  city: "עיר מגורים", maritalStatus: "מצב משפחתי", wantsChildren: "רצון בילדים",
  hasChildren: "יש לי ילדים", numberOfChildren: "מספר ילדים", hasPets: "יש לי חיית מחמד",
  petType: "איזה חיית מחמד?", acceptsPets: "פתיחות לבן/בת זוג עם חיית מחמד",
  locationFlexibility: "העדפת אזור מגורים", partnerReligiosity: "זהות דתית מבוקשת",
  minAgePreference: "גיל מינימלי", maxAgePreference: "גיל מקסימלי",
  minHeightPreference: 'גובה מינימלי (ס"מ)', maxHeightPreference: 'גובה מקסימלי (ס"מ)',
  stepParentOpenness: "פתיחות להיות הורה חורג", relationshipPace: "קצב הזוגיות", photoUrl: "תמונה",
};

const blankToUndefined = (value: unknown) => typeof value === "string" && !value.trim() ? undefined : value;
const optionalEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(blankToUndefined, z.enum(values, { error: "יש לבחור אפשרות מהרשימה" }).optional()).optional();
const optionalText = (max: number) => z.preprocess(blankToUndefined,
  z.string({ error: "יש להזין טקסט" }).trim().max(max, `ניתן להזין עד ${max} תווים`).optional()).optional();
const optionalInteger = (min: number, max: number) => z.preprocess(value => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  // Never coerce whitespace to zero, or accept exponents/hex/fractional input.
  return /^\d+$/.test(trimmed) ? Number(trimmed) : value;
}, z.number({ error: "יש להזין מספר שלם" }).int("יש להזין מספר שלם")
  .min(min, `יש להזין מספר בין ${min} ל־${max}`).max(max, `יש להזין מספר בין ${min} ל־${max}`).optional()).optional();
const partnerReligiosity = z.preprocess(blankToUndefined,
  z.string({ error: "יש לבחור אפשרות מהרשימה" }).trim().max(100, "ניתן להזין עד 100 תווים")
    .refine(value => value.split(",").every(part => PROFILE_RELIGIOSITIES.includes(part.trim() as typeof PROFILE_RELIGIOSITIES[number])),
      "יש לבחור זהות דתית מהרשימה")
    .transform(value => Array.from(new Set(value.split(",").map(part => part.trim()))).join(",")).optional()).optional();

/** Public request contract only; consents, payments and questionnaire data are not editable here. */
export const profileUpdateChangesSchema = z.object({
  height: optionalInteger(100, 250),
  education: optionalEnum(["high_school", "vocational", "technician", "student", "bachelor", "master", "phd", "other"]),
  religiosity: optionalEnum(PROFILE_RELIGIOSITIES),
  occupation: optionalText(150), aboutMe: optionalText(2000), partnerDescription: optionalText(2000), city: optionalText(100),
  maritalStatus: optionalEnum(["single", "divorced", "widowed"]), wantsChildren: optionalEnum(["yes", "no", "open"]),
  hasChildren: z.boolean({ error: "יש לבחור כן או לא" }).optional(), numberOfChildren: optionalInteger(0, 10),
  hasPets: z.boolean({ error: "יש לבחור כן או לא" }).optional(), petType: optionalText(100),
  acceptsPets: z.boolean({ error: "יש לבחור כן או לא" }).optional(),
  locationFlexibility: optionalEnum(["close", "anywhere"]),
  minAgePreference: optionalInteger(18, 120), maxAgePreference: optionalInteger(18, 120),
  minHeightPreference: optionalInteger(140, 220), maxHeightPreference: optionalInteger(140, 220),
  partnerReligiosity,
  stepParentOpenness: optionalEnum(["yes", "open", "no"]), relationshipPace: optionalEnum(["slow", "medium", "fast"]),
  // Keep the existing photo path; upload behavior and URL policy are unchanged.
  photoUrl: optionalText(2000),
}).strict().superRefine((changes, ctx) => {
  for (const [min, max, message] of [
    ["minAgePreference", "maxAgePreference", "הגיל המקסימלי צריך להיות גדול או שווה לגיל המינימלי"],
    ["minHeightPreference", "maxHeightPreference", "הגובה המקסימלי צריך להיות גדול או שווה לגובה המינימלי"],
  ] as const) {
    if (changes[min] !== undefined && changes[max] !== undefined && changes[min]! > changes[max]!) {
      ctx.addIssue({ code: "custom", path: [max], message });
    }
  }
});
export const profileUpdateInputSchema = z.object({
  token: z.string().trim().min(1, "הקישור לפרופיל חסר. יש לפתוח מחדש את הקישור האישי").max(64),
  changes: profileUpdateChangesSchema,
  expectedPending: z.object({ id: z.number().int().positive(), createdAt: z.number().int().nonnegative() }).nullish(),
});
export type ProfileUpdateChanges = z.output<typeof profileUpdateChangesSchema>;
export type ProfileUpdateFieldErrors = Record<string, string>;

export function profileUpdateFieldErrors(error: z.ZodError): ProfileUpdateFieldErrors {
  const result: ProfileUpdateFieldErrors = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] === "changes" ? issue.path[1] ?? "form" : issue.path[0] ?? "form");
    if (!result[field]) result[field] = issue.message;
  }
  return result;
}

const numericFields = ["height", "numberOfChildren", "minAgePreference", "maxAgePreference", "minHeightPreference", "maxHeightPreference"] as const;
const textFields = ["education", "religiosity", "occupation", "aboutMe", "partnerDescription", "city", "maritalStatus", "wantsChildren", "petType", "locationFlexibility", "partnerReligiosity", "stepParentOpenness", "relationshipPace"] as const;
export type ProfileUpdateDraft = Record<typeof numericFields[number] | typeof textFields[number] | "acceptsPets", string> & {
  hasChildren: boolean; hasPets: boolean;
};
export interface PendingProfileUpdateDraft {
  id?: number;
  createdAt?: number;
  changesJson?: string | null;
  pendingPhotoUrl?: string | null;
}

/** Malformed older drafts must not crash the editor or silently reset false/zero values. */
export function createProfileUpdateDraft(profile: Record<string, unknown>, pending?: PendingProfileUpdateDraft | null,
  initialChanges?: Record<string, unknown>): ProfileUpdateDraft {
  let pendingChanges: Record<string, unknown> = {};
  if (pending?.changesJson) {
    try {
      const parsed = JSON.parse(pending.changesJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) pendingChanges = parsed;
    } catch { /* Fall back to current profile; server must not replace malformed pending storage. */ }
  }
  const aliases: Record<string, unknown> = {
    ...profile, aboutMe: profile.about ?? profile.aboutMe, wantsChildren: profile.wantsKids ?? profile.wantsChildren,
    hasChildren: profile.hasKids ?? profile.hasChildren, numberOfChildren: profile.numKids ?? profile.numberOfChildren,
    locationFlexibility: profile.locationPreference ?? profile.locationFlexibility,
    partnerReligiosity: profile.religiosityPreference ?? profile.partnerReligiosity,
  };
  const source = { ...aliases, ...pendingChanges, ...initialChanges };
  const draft = {} as ProfileUpdateDraft;
  for (const field of [...numericFields, ...textFields]) draft[field] = source[field] == null ? "" : String(source[field]);
  draft.hasChildren = source.hasChildren === true || source.hasChildren === 1;
  draft.hasPets = source.hasPets === true || source.hasPets === 1;
  draft.acceptsPets = source.acceptsPets == null ? "" : String(source.acceptsPets === true || source.acceptsPets === 1);
  return draft;
}

export function validateProfileUpdateDraft(draft: ProfileUpdateDraft) {
  return profileUpdateChangesSchema.safeParse({
    ...draft,
    numberOfChildren: draft.hasChildren ? draft.numberOfChildren : undefined,
    petType: draft.hasPets ? draft.petType : undefined,
    acceptsPets: draft.acceptsPets === "" ? undefined : draft.acceptsPets === "true",
  });
}

/** Explicit allowlist for approval; legacy API aliases map to real Drizzle columns. */
export function profileUpdateApprovalData(input: unknown, pendingPhotoUrl?: string | null): Partial<InsertSingle> {
  const changes = profileUpdateChangesSchema.parse(input);
  const { aboutMe, wantsChildren, hasChildren, numberOfChildren, locationFlexibility, partnerReligiosity, photoUrl: _photoUrl, ...direct } = changes;
  const data: Partial<InsertSingle> = {};
  for (const [key, value] of Object.entries(direct)) if (value !== undefined) Object.assign(data, { [key]: value });
  if (aboutMe !== undefined) data.about = aboutMe;
  if (wantsChildren !== undefined) data.wantsKids = wantsChildren;
  if (hasChildren !== undefined) data.hasKids = hasChildren;
  if (hasChildren === false) data.numKids = 0; // Explicit "no children", not a blank numeric field.
  else if (numberOfChildren !== undefined) data.numKids = numberOfChildren;
  if (changes.hasPets === false) data.petType = null;
  if (locationFlexibility !== undefined) data.locationPreference = locationFlexibility;
  if (partnerReligiosity !== undefined) data.religiosityPreference = partnerReligiosity;
  if (pendingPhotoUrl) data.photoUrl = pendingPhotoUrl;
  return data;
}
