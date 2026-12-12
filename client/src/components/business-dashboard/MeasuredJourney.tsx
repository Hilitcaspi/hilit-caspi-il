import * as React from "react";
import { useId } from "react";
import type { BusinessDashboardReport } from "@shared/businessDashboard";
import { anonymousPage, count, percent } from "./presentation";
import { formatIsraelDateRange } from "@/lib/dashboardDateRange";

const when = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "numeric",
    month: "numeric",
    year: "numeric",
  });
function safeFunnelLabel(key: string, suppliedLabel: string) {
  if (
    /payment.*success|success.*payment|purchase|paid|confirmed/i.test(key) ||
    /תשלום.*הצל|הצל.*תשלום|רכיש|מאומת/.test(suppliedLabel)
  )
    return "הצלחת תשלום בצד הלקוח";
  return suppliedLabel;
}
function issueText(key: string) {
  if (/repeat|click/i.test(key))
    return {
      label: "לחיצות חוזרות בסשן",
      suggestion:
        "כדאי לבדוק שהפעולה מגיבה באופן ברור. לחיצות חוזרות לבדן אינן מוכיחות תקלה.",
    };
  if (/checkout|payment/i.test(key))
    return {
      label: "אות מדוד במסלול התשלום",
      suggestion:
        "כדאי לבדוק את מסלול התשלום ואת המדידה. אין להסיק נטישה או כשל בתשלום מהאות לבדו.",
    };
  if (/scroll/i.test(key))
    return {
      label: "אות מדוד בגלילה",
      suggestion:
        "כדאי לבדוק את מיקום המידע והפעולה. עומק גלילה אינו מוכיח עניין או חוסר עניין.",
    };
  return {
    label: "אות לבדיקה במסע",
    suggestion:
      "כדאי לבדוק את הפעולה ואת רציפות המדידה לפני שינוי במסלול. זהו אות מתועד, לא הסבר סיבתי.",
  };
}

export function MeasuredJourney({
  report,
}: {
  report: BusinessDashboardReport;
}) {
  const id = useId();
  const behavior = report.behavior;
  const start = behavior.funnel[0]?.sessions ?? 0;
  const largest = Math.max(1, ...behavior.funnel.map(stage => stage.sessions));
  return (
    <section
      aria-labelledby={id}
      className="min-w-0 border-t border-slate-200 pt-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-lg font-semibold text-[#29184c]">
          המסע באתר · מדידה בפועל
        </h3>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">
          סשנים מדודים, לא כלל הקהל
        </span>
      </div>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
        מה נמדד באתר בתקופה שנבחרה. המדידה אינה מזהה אנשים ייחודיים ואינה תחליף
        לרכישות ולהכנסות המאומתות למעלה.
      </p>
      {behavior.status === "unavailable" ? (
        <div
          role="status"
          className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900"
        >
          מקור מדידת ההתנהגות אינו זמין כרגע. אין להציג אפסים כאילו נמדדו ואין
          כאן אומדן חלופי.
        </div>
      ) : behavior.status === "empty" ? (
        <div
          role="status"
          className="mt-4 rounded-xl bg-slate-50 p-4 text-sm leading-6 text-slate-600"
        >
          אין פעילות מדודה באתר בתקופה. זה אינו מוכיח שלא היו ביקורים או רכישות;
          ייתכן שלא נמדדו סשנים.
        </div>
      ) : (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-x-5 gap-y-5 rounded-xl bg-[#f8f7fb] p-4 sm:grid-cols-4">
            {[
              {
                label: "סשנים מדודים",
                value: count(behavior.measuredSessions),
              },
              {
                label: "צפיות מדודות בדפים",
                value: count(behavior.measuredPageViews),
              },
              {
                label: "זמן פעיל ממוצע",
                value:
                  behavior.avgActiveSeconds === null
                    ? "לא זמין"
                    : `${count(behavior.avgActiveSeconds)} שניות`,
              },
              {
                label: "גלילה עמוקה",
                value:
                  behavior.deepScrollPct === null
                    ? "לא זמין"
                    : percent(behavior.deepScrollPct),
              },
            ].map(item => (
              <div key={item.label} className="min-w-0">
                <dt className="text-xs leading-5 text-slate-600">
                  {item.label}
                </dt>
                <dd className="mt-1 break-words text-xl font-semibold tabular-nums text-[#29184c]">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs leading-5 text-slate-500">
            גלילה עמוקה: צפיות מדודות שהגיעו ל־75% מהדף לפחות, מתוך{" "}
            {count(behavior.measuredPageViews)} צפיות מדודות. זמן פעיל ממוצע
            מחושב רק מצפיות עם מדידת זמן פעיל, לא מכל הסשנים.
          </p>
          <div className="mt-5 grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <section aria-label="משפך סשנים מדודים" className="min-w-0">
              <h4 className="text-sm font-semibold text-slate-800">
                משפך המסע המדוד
              </h4>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                כל שלב סופר סשנים לפי הגדרת האירוע. אותו סשן יכול להופיע בכמה
                שלבים; אין לחבר את השלבים או להסיק מהם מסלול רציף של כל אדם.
              </p>
              {behavior.funnel.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">
                  אין שלבי משפך מתועדים בתקופה.
                </p>
              ) : (
                <ol className="mt-4 space-y-4">
                  {behavior.funnel.map((stage, index) => (
                    <li key={stage.key} className="min-w-0">
                      <div className="mb-1.5 flex items-start justify-between gap-3 text-xs">
                        <span className="min-w-0 leading-5">
                          <span className="mr-0 ml-2 text-slate-400">
                            {index + 1}.
                          </span>
                          {safeFunnelLabel(stage.key, stage.label)}
                        </span>
                        <span className="shrink-0 text-slate-700">
                          <strong>{count(stage.sessions)}</strong> סשנים ·{" "}
                          {stage.percentOfStart === null
                            ? "אין בסיס"
                            : percent(stage.percentOfStart)}
                        </span>
                      </div>
                      <div
                        className="h-3 overflow-hidden rounded-full bg-slate-100"
                        aria-hidden="true"
                      >
                        <div
                          className="h-full rounded-full bg-[#8a6ac5]"
                          style={{
                            width: `${Math.min(100, (stage.sessions / largest) * 100)}%`,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              <p className="mt-3 text-xs leading-5 text-slate-500">
                אחוז השלב מחושב מתוך שלב הפתיחה ({count(start)} סשנים), לא מכל
                הלידים או הרכישות. אורך הפס ביחס לשלב הגדול ביותר.
              </p>
              <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                הצלחת תשלום בצד הלקוח היא אירוע באתר בלבד; היא אינה תשלום מאושר.
                תשלומים מאומתים נספרים במדדים העסקיים בנפרד.
              </p>
            </section>
            <section aria-label="אותות לבדיקה" className="min-w-0">
              <h4 className="text-sm font-semibold text-slate-800">
                אותות שכדאי לבדוק
              </h4>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                אין כאן קביעה של סיבת נטישה או המלצה המבוססת על מידע לא מדוד.
              </p>
              {behavior.issues.filter(issue => issue.sessions > 0).length ===
              0 ? (
                <p className="mt-4 text-sm leading-6 text-slate-500">
                  לא תועדו אותות לבדיקה במדידה הזו. אין בכך אישור שהמסלול תקין.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {behavior.issues
                    .filter(issue => issue.sessions > 0)
                    .map(issue => {
                      const text = issueText(issue.key);
                      return (
                        <li key={issue.key} className="py-3">
                          <p className="text-sm font-medium text-slate-800">
                            {text.label}{" "}
                            <span className="font-normal text-slate-500">
                              · {count(issue.sessions)} סשנים
                            </span>
                          </p>
                          <p className="mt-1 text-xs leading-6 text-slate-600">
                            {text.suggestion}
                          </p>
                        </li>
                      );
                    })}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
      <details className="mt-5 rounded-xl border border-slate-200 bg-white">
        <summary className="cursor-pointer rounded-xl p-4 text-sm font-medium text-violet-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500">
          פרטי המדידה ואיכות הנתונים
        </summary>
        <div className="space-y-4 px-4 pb-4 text-xs leading-6 text-slate-600">
          <p>
            המדידה הראשונה באתר:{" "}
            {behavior.firstMeasuredAt === null
              ? "לא ידוע"
              : when(behavior.firstMeasuredAt)}
            . זמן פעיל אינו זמן שהייה כולל; מדידת הגלילה מתייחסת רק לאירועים
            שנקלטו.
          </p>
          <p>
            אירועים היסטוריים בשיטה הישנה:{" "}
            <strong>{count(behavior.legacyEvents)}</strong>. אלה ספירות אירועים,
            לא אנשים או ביקורים ייחודיים; אינם מצורפים לסשנים המדודים.
          </p>
          <p>
            סשנים עם לחיצות חוזרות:{" "}
            <strong>
              {behavior.status === "available"
                ? count(behavior.repeatedClickSessions)
                : "לא זמין"}
            </strong>
            . שיטת המדידה והמכנה עשויים להשתנות בין מקורות; אין להשוות לשיטה
            הישנה כאילו הם זהים.
          </p>
          {behavior.note && <p className="break-words">{behavior.note}</p>}
          <details className="rounded-lg border border-slate-100">
            <summary className="cursor-pointer rounded-lg p-3 font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500">
              ביצועי דפים · נתונים אנונימיים
            </summary>
            {behavior.status !== "available" ? (
              <p className="px-3 pb-3">אין טבלת דפים זמינה בתקופה.</p>
            ) : behavior.pages.length === 0 ? (
              <p className="px-3 pb-3">אין צפיות מדודות לפי דף בתקופה.</p>
            ) : (
              <div
                className="overflow-x-auto px-3 pb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500"
                tabIndex={0}
                role="region"
                aria-label="ביצועי דפים ללא פרטים מזהים"
              >
                <table className="w-full min-w-[680px] text-right">
                  <caption className="py-2 text-right text-slate-500">
                    נתיבי עמודים קבועים בלבד; כתובות פרטיות, שמות ומזהים אינם
                    מוצגים.
                  </caption>
                  <thead>
                    <tr>
                      {[
                        "דף",
                        "צפיות",
                        "זמן פעיל",
                        "גלילה עמוקה",
                        "סשנים עם פעולה",
                        "סשנים בתשלום",
                        "סשנים עם אות חיכוך",
                      ].map(label => (
                        <th
                          key={label}
                          scope="col"
                          className="border-b border-slate-200 p-2 font-medium"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {behavior.pages.map((page, index) => {
                      const safe = anonymousPage(page.path);
                      return (
                        <tr
                          key={index}
                          className="border-b border-slate-100 last:border-0"
                        >
                          <th
                            scope="row"
                            className="p-2 font-medium text-slate-800"
                          >
                            {safe.label}
                            {safe.path && (
                              <span
                                dir="ltr"
                                className="block font-normal text-slate-500"
                              >
                                {safe.path}
                              </span>
                            )}
                          </th>
                          <td className="p-2">{count(page.views)}</td>
                          <td className="p-2">
                            {page.avgActiveSeconds === null
                              ? "לא זמין"
                              : `${count(page.avgActiveSeconds)} שניות`}
                          </td>
                          <td className="p-2">
                            {page.deepScrollPct === null
                              ? "לא זמין"
                              : percent(page.deepScrollPct)}
                          </td>
                          <td className="p-2">{count(page.ctaSessions)}</td>
                          <td className="p-2">
                            {count(page.checkoutSessions)}
                          </td>
                          <td className="p-2">
                            {count(page.frictionSessions)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </details>
          <details className="rounded-lg border border-slate-100">
            <summary className="cursor-pointer rounded-lg p-3 font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500">
              כיסוי המכירות וכללי הכללה
            </summary>
            <div className="space-y-2 px-3 pb-3">
              <p>
                תחילת כיסוי המכירות: {when(report.quality.salesCoverageStart)} ·
                תקופה נוכחית:{" "}
                {formatIsraelDateRange(
                  report.currentRange.startDate,
                  report.currentRange.endDate - 1
                )}{" "}
                · תקופה קודמת:{" "}
                {formatIsraelDateRange(
                  report.previousRange.startDate,
                  report.previousRange.endDate - 1
                )}
                . תחילת הטווח כלולה; רגע הסיום אינו כלול.
              </p>
              <p>
                {report.quality.previousSalesComplete
                  ? "לפי הדוח, כיסוי המכירות הקודם מלא."
                  : "כיסוי המכירות הקודם אינו מלא. אין לחשב ממנו שינוי הכנסות באחוזים."}
              </p>
              <p>
                רשומות בדיקה שהוחרגו: {count(report.quality.excludedTests)} ·
                רשומות אומדן שהוחרגו: {count(report.quality.excludedEstimated)}{" "}
                · תשלומים בבירור: {count(report.quality.reviewPayments)}.
              </p>
              {report.quality.truncated && (
                <p className="text-amber-900">
                  הדוח הגיע למגבלת איסוף; הנתונים חלקיים ולא בהכרח מייצגים את כל
                  הפעילות.
                </p>
              )}
              {report.quality.notes.length > 0 && (
                <ul className="list-inside list-disc space-y-1">
                  {report.quality.notes.map((note, index) => (
                    <li key={index} className="break-words">
                      {note}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        </div>
      </details>
    </section>
  );
}
