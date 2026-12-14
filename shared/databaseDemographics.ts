import { z } from "zod";
import { ISRAELI_SEARCH_REGIONS } from "./israeliSearchRegions";

export const DEMOGRAPHICS_UNKNOWN = "unknown";
export const DEMOGRAPHICS_UNKNOWN_LABEL = "לא ידוע או לא תקין";
// Reuse the persisted singles enums and the labels shown in the profile editor.
export const DEMOGRAPHICS_GENDERS = [
  { key: "female", label: "נשים" },
  { key: "male", label: "גברים" },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL },
] as const;
export const DEMOGRAPHICS_REGIONS = [
  ...ISRAELI_SEARCH_REGIONS.map(region => ({
    key: region.id,
    label: region.label,
  })),
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL },
] as const;
export const DEMOGRAPHICS_EDUCATION = [
  { key: "high_school", label: "תיכון" },
  { key: "vocational", label: "הכשרה מקצועית או תעודה" },
  { key: "technician", label: "הנדסאי" },
  { key: "student", label: "בלימודים" },
  { key: "bachelor", label: "תואר ראשון" },
  { key: "master", label: "תואר שני" },
  { key: "phd", label: "דוקטורט" },
  { key: "other", label: "אחר" },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL },
] as const;
export const DEMOGRAPHICS_RELIGIOSITY = [
  { key: "secular", label: "חילוניות וחילונים" },
  { key: "traditional", label: "מסורת" },
  { key: "religious", label: "דתיים ודתיות" },
  { key: "orthodox", label: "חרדים וחרדיות" },
  { key: "datlash", label: "רקע דתי בעבר" },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL },
] as const;
export const DEMOGRAPHICS_MARITAL_STATUS = [
  { key: "single", label: "ללא נישואים קודמים" },
  { key: "divorced", label: "לאחר גירושים" },
  { key: "widowed", label: "לאחר התאלמנות" },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL },
] as const;
export const DEMOGRAPHICS_DNA = [
  { key: "leader", label: "המנהיג המגנטי" },
  { key: "romantic", label: "הרומנטיקן העמוק" },
  { key: "free_spirit", label: "רוח חופשית" },
  { key: "anchor", label: "העוגן היציב" },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL },
] as const;
export const DEMOGRAPHICS_SHABBAT = [
  { key: "yes", label: "שומרי שבת" },
  { key: "no", label: "לא שומרי שבת" },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL },
] as const;
export const DEMOGRAPHICS_AGE_BANDS = [
  { key: "18-29", label: "18–29", min: 18, max: 29 },
  { key: "30-39", label: "30–39", min: 30, max: 39 },
  { key: "40-49", label: "40–49", min: 40, max: 49 },
  { key: "50-59", label: "50–59", min: 50, max: 59 },
  { key: "60-69", label: "60–69", min: 60, max: 69 },
  { key: "70-120", label: "70–120", min: 70, max: 120 },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL, min: 0, max: 0 },
] as const;
export const DEMOGRAPHICS_HEIGHT_BANDS = [
  { key: "120-159", label: "120–159 ס״מ", min: 120, max: 159 },
  { key: "160-169", label: "160–169 ס״מ", min: 160, max: 169 },
  { key: "170-179", label: "170–179 ס״מ", min: 170, max: 179 },
  { key: "180-189", label: "180–189 ס״מ", min: 180, max: 189 },
  { key: "190-250", label: "190–250 ס״מ", min: 190, max: 250 },
  { key: "unknown", label: DEMOGRAPHICS_UNKNOWN_LABEL, min: 0, max: 0 },
] as const;
export const DEMOGRAPHICS_POPULATION =
  "חברי מאגר פעילים ששילמו, ללא פרופילי דמה";
export const DEMOGRAPHICS_VALUE_POLICY =
  "גיל תקין: מספר שלם 18–120; גובה תקין: מספר שלם 120–250 ס״מ. חסר או לא תקין מוצג בנפרד ולא נכלל בטווח מספרי. האזור נקבע לפי יישוב המגורים במיפוי האזורים הקיים; לא מנחשים נתונים חסרים.";

const blankIsUnrestricted = (value: unknown) =>
  typeof value === "string" && !value.trim() ? undefined : value;
const optionalNumber = (min: number, max: number, label: string) =>
  z
    .preprocess(
      blankIsUnrestricted,
      z
        .number({ error: `${label} חייב להיות מספר` })
        .int(`${label} חייב להיות מספר שלם`)
        .min(min, `${label} מינימלי: ${min}`)
        .max(max, `${label} מקסימלי: ${max}`)
        .optional()
    )
    .optional();
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(blankIsUnrestricted, z.enum(values).optional()).optional();

export const databaseDemographicsFiltersSchema = z
  .object({
    gender: optionalEnum(["female", "male", "unknown"]),
    minAge: optionalNumber(18, 120, "גיל"),
    maxAge: optionalNumber(18, 120, "גיל"),
    minHeight: optionalNumber(120, 250, "גובה"),
    maxHeight: optionalNumber(120, 250, "גובה"),
    regions: z
      .array(z.enum(["north", "center", "south", "unknown"]))
      .max(4)
      .default([])
      .transform(values => Array.from(new Set(values)).sort()),
    religiosity: optionalEnum([
      "secular",
      "traditional",
      "religious",
      "orthodox",
      "datlash",
      "unknown",
    ]),
    education: optionalEnum([
      "high_school",
      "vocational",
      "technician",
      "student",
      "bachelor",
      "master",
      "phd",
      "other",
      "unknown",
    ]),
    shomerShabbat: optionalEnum(["yes", "no", "unknown"]),
  })
  .strict()
  .superRefine((filters, ctx) => {
    if (
      filters.minAge !== undefined &&
      filters.maxAge !== undefined &&
      filters.minAge > filters.maxAge
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["maxAge"],
        message: "גיל מינימלי לא יכול להיות גבוה מגיל מקסימלי",
      });
    }
    if (
      filters.minHeight !== undefined &&
      filters.maxHeight !== undefined &&
      filters.minHeight > filters.maxHeight
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["maxHeight"],
        message: "גובה מינימלי לא יכול להיות גבוה מגובה מקסימלי",
      });
    }
  });
export type DatabaseDemographicsFilters = z.output<
  typeof databaseDemographicsFiltersSchema
>;
export type DemographicsCount = { count: number; percent: number };
export type DemographicsBucket = DemographicsCount & {
  key: string;
  label: string;
};
export type DemographicsAgeRow = DemographicsBucket & {
  female: DemographicsCount;
  male: DemographicsCount;
  unknown: DemographicsCount;
};
export type DatabaseDemographicsSummary = {
  population: string;
  calculatedAt: number;
  baseCount: number;
  filteredCount: number;
  percentOfBase: number;
  filters: DatabaseDemographicsFilters;
  gender: DemographicsBucket[];
  ageByGender: DemographicsAgeRow[];
  height: DemographicsBucket[];
  regions: DemographicsBucket[];
  maritalStatus: DemographicsBucket[];
  dnaStyle: DemographicsBucket[];
  education: DemographicsBucket[];
  religiosity: DemographicsBucket[];
  shomerShabbat: DemographicsBucket[];
};
export function demographicsPercent(count: number, base: number): number {
  return base > 0 ? Math.round((count / base) * 1000) / 10 : 0;
}
const labelOf = (
  options: readonly { key: string; label: string }[],
  key: string
) =>
  options.find(option => option.key === key)?.label ??
  DEMOGRAPHICS_UNKNOWN_LABEL;
export function describeDemographicsFilters(
  filters: DatabaseDemographicsFilters
): string {
  const parts: string[] = [];
  if (filters.gender)
    parts.push(`מגדר: ${labelOf(DEMOGRAPHICS_GENDERS, filters.gender)}`);
  if (filters.minAge !== undefined || filters.maxAge !== undefined)
    parts.push(`גיל: ${filters.minAge ?? 18}–${filters.maxAge ?? 120}`);
  if (filters.minHeight !== undefined || filters.maxHeight !== undefined)
    parts.push(
      `גובה: ${filters.minHeight ?? 120}–${filters.maxHeight ?? 250} ס״מ`
    );
  if (filters.regions.length)
    parts.push(
      `אזורים: ${filters.regions.map(region => labelOf(DEMOGRAPHICS_REGIONS, region)).join(" / ")}`
    );
  if (filters.religiosity)
    parts.push(
      `דתיות: ${labelOf(DEMOGRAPHICS_RELIGIOSITY, filters.religiosity)}`
    );
  if (filters.education)
    parts.push(`השכלה: ${labelOf(DEMOGRAPHICS_EDUCATION, filters.education)}`);
  if (filters.shomerShabbat)
    parts.push(`שבת: ${labelOf(DEMOGRAPHICS_SHABBAT, filters.shomerShabbat)}`);
  return parts.join(" · ") || "ללא מסננים — כל אוכלוסיית הבסיס";
}

/** Quote every cell and neutralize spreadsheet formulas, including leading whitespace/control characters. */
export function escapeDemographicsCsvCell(value: string | number): string {
  let text = String(value);
  if (/^[\s\u0000-\u001f\u007f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))
    text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
/** An explicit projection of summary data only; never serialize arbitrary response properties. */
export function databaseDemographicsCsv(
  summary: DatabaseDemographicsSummary
): string {
  const rows: (string | number)[][] = [
    ["חתך", "קבוצה", "מספר", "אחוז מתוך האוכלוסייה המסוננת"],
    ["מידע", "אוכלוסייה", summary.population, ""],
    [
      "מידע",
      "זמן חישוב (UTC)",
      new Date(summary.calculatedAt).toISOString(),
      "",
    ],
    ["מידע", "אוכלוסיית בסיס לפני מסננים", summary.baseCount, ""],
    ["מידע", "אוכלוסייה מסוננת", summary.filteredCount, ""],
    ["מידע", "אחוז האוכלוסייה המסוננת מתוך הבסיס", "", summary.percentOfBase],
    ["מידע", "מסננים שהוחלו", describeDemographicsFilters(summary.filters), ""],
    ["מידע", "מדיניות נתונים חסרים", DEMOGRAPHICS_VALUE_POLICY, ""],
    ["מידע", "מכנה לאחוזי החתכים", summary.filteredCount, ""],
  ];
  const groups: [string, DemographicsBucket[]][] = [
    ["מגדר", summary.gender],
    ["גובה", summary.height],
    ["אזור מגורים", summary.regions],
    ["מצב משפחתי", summary.maritalStatus],
    ["סגנון DNA", summary.dnaStyle],
    ["השכלה", summary.education],
    ["דתיות", summary.religiosity],
    ["שמירת שבת", summary.shomerShabbat],
  ];
  for (const [dimension, buckets] of groups)
    for (const bucket of buckets)
      rows.push([dimension, bucket.label, bucket.count, bucket.percent]);
  for (const age of summary.ageByGender) {
    rows.push(["גיל — סך הכל", age.label, age.count, age.percent]);
    for (const gender of DEMOGRAPHICS_GENDERS)
      rows.push([
        `גיל — ${gender.label}`,
        age.label,
        age[gender.key].count,
        age[gender.key].percent,
      ]);
  }
  return (
    "\uFEFF" +
    rows.map(row => row.map(escapeDemographicsCsvCell).join(",")).join("\r\n") +
    "\r\n"
  );
}
