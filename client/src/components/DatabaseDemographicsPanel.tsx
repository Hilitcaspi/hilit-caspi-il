import React, { useState } from "react";
import {
  Download,
  SlidersHorizontal,
  RotateCcw,
  RefreshCw,
  Users,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  databaseDemographicsFiltersSchema,
  databaseDemographicsCsv,
  describeDemographicsFilters,
  DEMOGRAPHICS_POPULATION,
  DEMOGRAPHICS_VALUE_POLICY,
  DEMOGRAPHICS_GENDERS,
  DEMOGRAPHICS_REGIONS,
  DEMOGRAPHICS_RELIGIOSITY,
  DEMOGRAPHICS_EDUCATION,
  DEMOGRAPHICS_SHABBAT,
  type DatabaseDemographicsFilters,
  type DemographicsBucket,
  type DemographicsCount,
} from "@shared/databaseDemographics";

type FilterDraft = {
  gender: string;
  minAge: string;
  maxAge: string;
  minHeight: string;
  maxHeight: string;
  regions: DatabaseDemographicsFilters["regions"];
  religiosity: string;
  education: string;
  shomerShabbat: string;
};
const emptyDraft = (): FilterDraft => ({
  gender: "",
  minAge: "",
  maxAge: "",
  minHeight: "",
  maxHeight: "",
  regions: [],
  religiosity: "",
  education: "",
  shomerShabbat: "",
});
const draftInput = (draft: FilterDraft) => ({
  ...draft,
  minAge: draft.minAge.trim() ? Number(draft.minAge) : undefined,
  maxAge: draft.maxAge.trim() ? Number(draft.maxAge) : undefined,
  minHeight: draft.minHeight.trim() ? Number(draft.minHeight) : undefined,
  maxHeight: draft.maxHeight.trim() ? Number(draft.maxHeight) : undefined,
});
const number = (value: number) => value.toLocaleString("he-IL");
const inputClass =
  "w-full min-h-11 rounded-xl border border-[#ddd9ee] bg-white px-3 text-sm text-[#191265] focus:outline-none focus:ring-2 focus:ring-[#8b5cf6]";
const buttonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8b5cf6]";

function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly { key: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="block space-y-1.5 text-xs font-bold text-[#191265]">
      <span>{label}</span>
      <select
        aria-label={label}
        className={inputClass}
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        <option value="">ללא הגבלה</option>
        {options.map(option => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
function CountCell({ value }: { value: DemographicsCount }) {
  return (
    <>
      <strong className="text-[#191265]">{number(value.count)}</strong>
      <span className="mt-0.5 block text-[11px] text-[#666]">
        {value.percent}%
      </span>
    </>
  );
}
function Distribution({
  title,
  buckets,
}: {
  title: string;
  buckets: DemographicsBucket[];
}) {
  return (
    <article className="rounded-2xl border border-[#ebe7f4] bg-white p-4 md:p-5">
      <h4 className="mb-4 text-sm font-black text-[#191265]">{title}</h4>
      <div className="space-y-3.5">
        {buckets.map(bucket => (
          <div key={bucket.key}>
            <div className="mb-1.5 flex items-start justify-between gap-3 text-xs">
              <span
                className={
                  bucket.key === "unknown"
                    ? "text-[#666]"
                    : "font-semibold text-[#333]"
                }
                dir={/^\d/.test(bucket.key) ? "ltr" : undefined}
              >
                {bucket.label}
              </span>
              <span className="shrink-0 tabular-nums">
                <strong className="text-[#191265]">
                  {number(bucket.count)}
                </strong>
                <span className="mr-1.5 text-[#666]">({bucket.percent}%)</span>
              </span>
            </div>
            <div
              role="img"
              aria-label={`${bucket.label}: ${bucket.count}, ${bucket.percent}% מהאוכלוסייה המסוננת`}
              className="h-2.5 overflow-hidden rounded-full bg-[#f0edf7]"
            >
              <div
                className={`h-full rounded-full ${bucket.key === "unknown" ? "bg-[#a19bb8]" : "bg-gradient-to-l from-[#191265] to-[#8b5cf6]"}`}
                style={{ width: `${bucket.percent}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </article>
  );
}

export default function DatabaseDemographicsPanel() {
  const [draft, setDraft] = useState<FilterDraft>(emptyDraft);
  const [appliedDraft, setAppliedDraft] = useState<FilterDraft>(emptyDraft);
  const [applied, setApplied] = useState<DatabaseDemographicsFilters>({
    regions: [],
  });
  const [validationError, setValidationError] = useState("");
  const query = trpc.matchmaking.getDatabaseDemographics.useQuery(applied, {
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    placeholderData: undefined,
  });
  const dirty = JSON.stringify(draft) !== JSON.stringify(appliedDraft);
  const busy = query.isFetching || query.isLoading;
  // Never label old/cached results as a new filter result while fetching or after a failure.
  const data = !busy && !query.error ? query.data : undefined;
  const update = <K extends keyof FilterDraft>(
    key: K,
    value: FilterDraft[K]
  ) => {
    setDraft(current => ({ ...current, [key]: value }));
    setValidationError("");
  };
  const apply = () => {
    const result = databaseDemographicsFiltersSchema.safeParse(
      draftInput(draft)
    );
    if (!result.success) {
      setValidationError(
        result.error.issues.map(issue => issue.message).join(" · ")
      );
      return;
    }
    setValidationError("");
    setAppliedDraft({ ...draft, regions: [...draft.regions] });
    setApplied(result.data);
  };
  const reset = () => {
    setDraft(emptyDraft());
    setAppliedDraft(emptyDraft());
    setApplied({ regions: [] });
    setValidationError("");
  };
  const download = () => {
    if (!data || dirty) return;
    const url = URL.createObjectURL(
      new Blob([databaseDemographicsCsv(data)], {
        type: "text/csv;charset=utf-8;",
      })
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `database-demographics-${new Date(data.calculatedAt).toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section
      dir="rtl"
      aria-labelledby="database-demographics-heading"
      className="overflow-hidden rounded-3xl border border-[#e4def3] bg-[#faf8ff] shadow-sm"
    >
      <div className="border-b border-[#e4def3] bg-gradient-to-l from-[#fff9e6] to-[#f5f0ff] p-5 md:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-black text-[#6d28d9]">
              <Users className="h-4 w-4" /> תמונת מצב נוכחית של המאגר
            </div>
            <h3
              id="database-demographics-heading"
              className="text-xl font-black text-[#191265] md:text-2xl"
            >
              דמוגרפיה והרכב חברי המאגר
            </h3>
            <p className="mt-2 text-sm leading-6 text-[#555]">
              אוכלוסיית הבסיס: {DEMOGRAPHICS_POPULATION}.
            </p>
            <p className="mt-1 text-xs leading-5 text-[#666]">
              הנתונים מתארים את המלאי הנוכחי, ולא מושפעים ממסנני התאריכים של
              מדדי ההתאמות למעלה.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void query.refetch()}
              disabled={busy || dirty}
              className={`${buttonClass} border border-[#ddd9ee] bg-white text-[#191265]`}
            >
              <RefreshCw className="h-4 w-4" />
              רענון
            </button>
            <button
              type="button"
              onClick={download}
              disabled={!data || dirty}
              className={`${buttonClass} bg-[#191265] text-white`}
            >
              <Download className="h-4 w-4" />
              ייצוא סיכום CSV
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-5 p-4 md:p-6">
        <details className="rounded-2xl border border-[#e4def3] bg-white p-4">
          <summary className="min-h-8 cursor-pointer text-sm font-black text-[#191265]">
            <SlidersHorizontal className="ml-2 inline h-4 w-4" />
            מסננים משולבים{" "}
            {dirty && (
              <span className="mr-2 text-xs text-amber-700">
                יש שינויים שטרם הוחלו
              </span>
            )}
          </summary>
          <form
            className="mt-4 space-y-4"
            onSubmit={event => {
              event.preventDefault();
              apply();
            }}
          >
            <p className="text-xs leading-5 text-[#666]">
              כל התנאים מצטברים (וגם). בתוך אזורי המגורים מספיק אחד מהאזורים
              שנבחרו (או). שדה ריק או ללא אזורים = ללא הגבלה. השינויים נשלחים רק
              בלחיצה על החלה.
            </p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <FilterSelect
                label="מגדר"
                value={draft.gender}
                options={DEMOGRAPHICS_GENDERS}
                onChange={value => update("gender", value)}
              />
              <FilterSelect
                label="דתיות"
                value={draft.religiosity}
                options={DEMOGRAPHICS_RELIGIOSITY}
                onChange={value => update("religiosity", value)}
              />
              <FilterSelect
                label="השכלה"
                value={draft.education}
                options={DEMOGRAPHICS_EDUCATION}
                onChange={value => update("education", value)}
              />
              <FilterSelect
                label="שמירת שבת (דיווח מפורש)"
                value={draft.shomerShabbat}
                options={DEMOGRAPHICS_SHABBAT}
                onChange={value => update("shomerShabbat", value)}
              />
              {(
                [
                  ["minAge", "גיל מינימלי", 18, 120],
                  ["maxAge", "גיל מקסימלי", 18, 120],
                  ["minHeight", "גובה מינימלי (ס״מ)", 120, 250],
                  ["maxHeight", "גובה מקסימלי (ס״מ)", 120, 250],
                ] as const
              ).map(([key, label, min, max]) => (
                <label
                  key={key}
                  className="space-y-1.5 text-xs font-bold text-[#191265]"
                >
                  <span className="block">{label}</span>
                  <input
                    className={inputClass}
                    type="number"
                    inputMode="numeric"
                    min={min}
                    max={max}
                    step={1}
                    placeholder="ללא הגבלה"
                    value={draft[key]}
                    onChange={event => update(key, event.target.value)}
                  />
                </label>
              ))}
            </div>
            <fieldset>
              <legend className="mb-2 text-xs font-bold text-[#191265]">
                אזורי מגורים — בחירה מרובה
              </legend>
              <div className="flex flex-wrap gap-2">
                {DEMOGRAPHICS_REGIONS.map(region => (
                  <label
                    key={region.key}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[#e4def3] px-3 py-2 text-sm text-[#191265]"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[#6d28d9]"
                      checked={draft.regions.includes(region.key)}
                      onChange={event =>
                        update(
                          "regions",
                          event.target.checked
                            ? [...draft.regions, region.key].sort()
                            : draft.regions.filter(key => key !== region.key)
                        )
                      }
                    />
                    {region.label}
                  </label>
                ))}
              </div>
            </fieldset>
            {validationError && (
              <p
                role="alert"
                className="rounded-xl bg-red-50 p-3 text-sm text-red-800"
              >
                {validationError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={busy || !dirty}
                className={`${buttonClass} bg-[#6d28d9] text-white`}
              >
                החלת מסננים
              </button>
              <button
                type="button"
                onClick={reset}
                disabled={busy}
                className={`${buttonClass} border border-[#ddd9ee] text-[#191265]`}
              >
                <RotateCcw className="h-4 w-4" />
                איפוס מסננים
              </button>
            </div>
          </form>
        </details>

        <div className="rounded-xl bg-[#efebfa] p-3 text-xs leading-5 text-[#191265]">
          <strong>מסננים שהוחלו: </strong>
          {describeDemographicsFilters(applied)}
          {dirty && (
            <p className="mt-1 font-semibold text-amber-800">
              הערכים בטופס טרם הוחלו. התוצאות מתייחסות למסננים המפורטים כאן;
              הייצוא ייפתח לאחר החלה או איפוס.
            </p>
          )}
        </div>
        <div aria-live="polite" aria-busy={busy}>
          {busy && (
            <div
              role="status"
              className="rounded-2xl bg-white p-8 text-center text-sm text-[#191265]"
            >
              מחשב תמונת מצב מלאה של המאגר…
            </div>
          )}
          {!busy && query.error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            >
              לא ניתן לטעון את נתוני הדמוגרפיה כרגע. לא מוצגים אפסים או נתונים
              קודמים. נסו לרענן.
            </div>
          )}
          {data && (
            <div className="space-y-5">
              <p className="text-xs text-[#666]">
                תמונת מצב חושבה ב־
                {new Date(data.calculatedAt).toLocaleString("he-IL", {
                  timeZone: "Asia/Jerusalem",
                })}{" "}
                (שעון ישראל). כל אחוזי החתכים והטבלה מחושבים מתוך{" "}
                {number(data.filteredCount)} חברים באוכלוסייה המסוננת; אחוז
                הבסיס מסומן בנפרד. ייתכנו הפרשי עיגול.
              </p>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <article className="rounded-2xl bg-[#191265] p-4 text-white">
                  <div className="text-2xl font-black">
                    {number(data.baseCount)}
                  </div>
                  <div className="mt-1 text-xs font-bold">אוכלוסיית הבסיס</div>
                  <div className="mt-1 text-[11px] text-white/75">
                    לפני המסננים
                  </div>
                </article>
                <article className="rounded-2xl border border-[#eadca7] bg-[#fff9e6] p-4 text-[#191265]">
                  <div className="text-2xl font-black">
                    {number(data.filteredCount)}
                  </div>
                  <div className="mt-1 text-xs font-bold">לאחר המסננים</div>
                  <div className="mt-1 text-[11px]">
                    {data.percentOfBase}% מאוכלוסיית הבסיס
                  </div>
                </article>
                {data.gender.map(bucket => (
                  <article
                    key={bucket.key}
                    className="rounded-2xl border border-[#e4def3] bg-white p-4 text-[#191265]"
                  >
                    <div className="text-2xl font-black">
                      {number(bucket.count)}
                    </div>
                    <div className="mt-1 text-xs font-bold">{bucket.label}</div>
                    <div className="mt-1 text-[11px] text-[#666]">
                      {bucket.percent}% מהמסוננים
                    </div>
                  </article>
                ))}
              </div>
              {data.filteredCount === 0 && (
                <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  {data.baseCount === 0
                    ? "אין כרגע חברים באוכלוסיית הבסיס."
                    : "אין חברים שעומדים בשילוב התנאים שנבחר. אפשר להרחיב את המסננים או לאפס אותם."}
                </p>
              )}
              <article className="rounded-2xl border border-[#ebe7f4] bg-white p-4 md:p-5">
                <h4 className="text-sm font-black text-[#191265]">
                  קבוצות גיל לפי מגדר
                </h4>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[480px] text-xs">
                    <caption className="pb-3 text-right text-[11px] text-[#666]">
                      בכל תא: מספר חברים ואחוז מכל האוכלוסייה המסוננת (לא אחוז
                      מתוך המגדר).
                    </caption>
                    <thead>
                      <tr className="border-b border-[#e4def3] text-[#555]">
                        <th scope="col" className="py-3 text-right">
                          קבוצת גיל
                        </th>
                        <th scope="col">נשים</th>
                        <th scope="col">גברים</th>
                        <th scope="col">מגדר לא ידוע</th>
                        <th scope="col">סך הכל</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.ageByGender.map(age => (
                        <tr
                          key={age.key}
                          className="border-b border-[#f0edf7] last:border-0"
                        >
                          <th
                            scope="row"
                            className="py-3 text-right font-semibold text-[#555]"
                          >
                          <bdi dir={age.key === "unknown" ? "auto" : "ltr"}>{age.label}</bdi>
                          </th>
                          <td className="text-center">
                            <CountCell value={age.female} />
                          </td>
                          <td className="text-center">
                            <CountCell value={age.male} />
                          </td>
                          <td className="text-center">
                            <CountCell value={age.unknown} />
                          </td>
                          <td className="text-center">
                            <CountCell value={age} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
                <Distribution title="אזורי מגורים" buckets={data.regions} />
                <Distribution title="מצב משפחתי" buckets={data.maritalStatus} />
                <Distribution title="סגנון DNA" buckets={data.dnaStyle} />
                <Distribution title="השכלה" buckets={data.education} />
                <Distribution title="דתיות" buckets={data.religiosity} />
                <Distribution title="שמירת שבת" buckets={data.shomerShabbat} />
                <Distribution title="גובה" buckets={data.height} />
              </div>
              <p className="rounded-xl border border-[#e4def3] bg-white p-3 text-xs leading-5 text-[#666]">
                {DEMOGRAPHICS_VALUE_POLICY} הנתונים והקובץ כוללים סיכומים בלבד,
                ללא פרטי קשר או פרופילים אישיים. המסננים אינם משנים את המאגר
                ואינם יוצרים התאמות או רשימות שיווק.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
