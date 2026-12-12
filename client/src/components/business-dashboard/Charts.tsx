import * as React from "react";
import { useId } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BusinessDashboardReport } from "@shared/businessDashboard";
import {
  alignTimeline,
  comparison,
  count,
  money,
  productRows,
  share,
  type ChartMetric,
  type ComparisonMode,
  type ProductFilter,
} from "./presentation";

const PURPLE = "#7452b8";
const GREY = "#94a3b8";
const axisStyle = { fontSize: 11, fill: "#475569" };
const tooltipClass =
  "max-w-[240px] rounded-xl border border-violet-100 bg-white p-3 text-right text-xs leading-6 text-slate-700 shadow-lg";
export const metricLabel = (metric: ChartMetric) =>
  metric === "revenue"
    ? "הכנסות"
    : metric === "purchases"
      ? "רכישות"
      : "לידים חדשים";
const compact = (value: number) =>
  new Intl.NumberFormat("he-IL", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);

type AlignedPoint = ReturnType<typeof alignTimeline>[number];
function TimelineTooltip({
  active,
  payload,
  metric,
  mode,
  granularity,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: AlignedPoint }>;
  metric: ChartMetric;
  mode: ComparisonMode;
  granularity: "day" | "month";
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const format = metric === "revenue" ? money : count;
  return (
    <div dir="rtl" className={tooltipClass}>
      <p className="font-semibold text-violet-900">
        {granularity === "month" ? "חודש" : "יום"} {point.ordinal} בטווח
      </p>
      <p>
        נוכחית · <bdi>{point.currentPeriod ?? "מחוץ לטווח"}</bdi>:{" "}
        <strong>
          {point.currentValue === null
            ? "אין נקודה"
            : format(point.currentValue)}
        </strong>
      </p>
      <p>
        קודמת · <bdi>{point.previousPeriod ?? "מחוץ לטווח"}</bdi>:{" "}
        <strong>
          {point.previousValue === null
            ? "אין נקודה"
            : format(point.previousValue)}
        </strong>
      </p>
      <p>
        שינוי: <bdi>{point.change}</bdi>
        {mode === "relative" && " לעומת הקודמת"}
      </p>
      <p className="border-t border-slate-100 pt-1 text-slate-500">
        מיקום מקביל בטווח, לא אותו תאריך.
      </p>
    </div>
  );
}

export function PeriodLegend() {
  return (
    <div
      className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600"
      aria-label="מקרא תקופות"
    >
      <span className="inline-flex items-center gap-2">
        <span
          className="h-2.5 w-2.5 rounded-full bg-[#7452b8]"
          aria-hidden="true"
        />
        נוכחית
      </span>
      <span className="inline-flex items-center gap-2">
        <span
          className="h-2.5 w-2.5 rounded-full bg-slate-400"
          aria-hidden="true"
        />
        קודמת
      </span>
    </div>
  );
}

export function TrendChart({
  report,
  metric,
  product,
  mode,
}: {
  report: BusinessDashboardReport;
  metric: ChartMetric;
  product: ProductFilter;
  mode: ComparisonMode;
}) {
  const id = useId();
  const rows = alignTimeline(report, metric, product, mode);
  const format = metric === "revenue" ? money : count;
  const blocked =
    metric === "revenue" &&
    mode === "relative" &&
    !report.quality.previousSalesComplete;
  const empty = rows.every(
    row => (row.currentValue ?? 0) === 0 && (row.previousValue ?? 0) === 0
  );
  const heading = `${metricLabel(metric)} לאורך ${report.granularity === "month" ? "חודשים" : "ימים"}`;
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="font-semibold text-slate-900">
          {heading}
        </h3>
        <PeriodLegend />
      </div>
      <p className="text-xs leading-5 text-slate-600">
        ציר הזמן לפי סדר {report.granularity === "month" ? "החודשים" : "הימים"}{" "}
        בכל טווח — לא אותו תאריך קלנדרי.{" "}
        {mode === "relative"
          ? "הקודמת היא בסיס 0%; הנוכחית היא השינוי באחוזים. בסיס אפס מוצג כ׳חדש׳ בטבלה, ללא נקודה מחושבת."
          : "כל קו מציג את הערך המתועד בתקופה שלו."}
      </p>
      {blocked ? (
        <div
          role="status"
          className="flex min-h-[260px] items-center justify-center rounded-xl bg-amber-50 p-5 text-sm text-amber-900"
        >
          אין בסיס היסטורי מלא להשוואת הכנסות באחוזים. אפשר לעבור לערכים
          מוחלטים.
        </div>
      ) : empty ? (
        <div
          role="status"
          className="flex min-h-[260px] items-center justify-center rounded-xl bg-slate-50 p-5 text-sm text-slate-500"
        >
          אין פעילות מתועדת בתקופה בתרשים זה.
        </div>
      ) : (
        <div
          dir="ltr"
          className="h-[280px] min-w-0 w-full"
          role="img"
          aria-label={`${heading}; נוכחית בסגול וקודמת באפור; נתונים מלאים בטבלה הבאה`}
        >
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart
              data={rows}
              margin={{ top: 18, right: 14, left: 0, bottom: 24 }}
              accessibilityLayer
            >
              <CartesianGrid stroke="#ede9f3" vertical={false} />
              <XAxis
                dataKey="ordinal"
                type="number"
                domain={[1, Math.max(2, rows.length)]}
                allowDecimals={false}
                minTickGap={24}
                tick={axisStyle}
                tickLine={false}
                axisLine={false}
                label={{
                  value:
                    report.granularity === "month"
                      ? "מספר החודש בטווח"
                      : "מספר היום בטווח",
                  position: "bottom",
                  offset: 8,
                  ...axisStyle,
                }}
              />
              <YAxis
                width={48}
                tick={axisStyle}
                tickLine={false}
                axisLine={false}
                tickFormatter={value =>
                  mode === "relative"
                    ? `${compact(value)}%`
                    : metric === "revenue"
                      ? `${compact(value)} ₪`
                      : compact(value)
                }
                allowDecimals={mode === "relative" || metric === "revenue"}
              />
              <Tooltip
                content={
                  <TimelineTooltip
                    metric={metric}
                    mode={mode}
                    granularity={report.granularity}
                  />
                }
                filterNull={false}
              />
              {mode === "relative" && <ReferenceLine y={0} stroke="#cbd5e1" />}
              <Line
                name="נוכחית"
                type="linear"
                dataKey="currentPlot"
                stroke={PURPLE}
                strokeWidth={2.5}
                dot={rows.length <= 15 ? { r: 3 } : false}
                activeDot={{ r: 5 }}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                name="קודמת"
                type="linear"
                dataKey="previousPlot"
                stroke={GREY}
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={rows.length <= 15 ? { r: 2 } : false}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <details className="rounded-lg border border-slate-100 text-xs">
        <summary className="cursor-pointer rounded-lg px-3 py-2 font-medium text-violet-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500">
          תאריכים וערכים מדויקים · טבלת מגמה
        </summary>
        <div
          className="max-h-80 overflow-auto px-3 pb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500"
          tabIndex={0}
          role="region"
          aria-label={`טבלת ${heading}`}
        >
          <table className="w-full min-w-[480px] text-right">
            <caption className="sr-only">
              השוואת מיקום בטווח, לא תאריך זהה
            </caption>
            <thead>
              <tr>
                {[
                  "מיקום",
                  "תאריך נוכחי",
                  "ערך נוכחי",
                  "תאריך קודם",
                  "ערך קודם",
                  "שינוי",
                ].map(label => (
                  <th
                    key={label}
                    scope="col"
                    className="border-b border-slate-200 p-2 font-medium text-slate-500"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr
                  key={row.ordinal}
                  className="border-b border-slate-100 last:border-0"
                >
                  <th scope="row" className="p-2 font-normal">
                    {row.ordinal}
                  </th>
                  <td className="p-2">
                    <bdi>{row.currentPeriod ?? "מחוץ לטווח"}</bdi>
                  </td>
                  <td className="p-2">
                    <bdi>
                      {row.currentValue === null
                        ? "—"
                        : format(row.currentValue)}
                    </bdi>
                  </td>
                  <td className="p-2">
                    <bdi>{row.previousPeriod ?? "מחוץ לטווח"}</bdi>
                  </td>
                  <td className="p-2">
                    <bdi>
                      {row.previousValue === null
                        ? "—"
                        : format(row.previousValue)}
                    </bdi>
                  </td>
                  <td className="p-2">
                    <bdi>
                      {metric === "revenue" &&
                      !report.quality.previousSalesComplete
                        ? "כיסוי קודם חלקי"
                        : row.change}
                    </bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

type ProductChartRow = ReturnType<typeof productRows>[number] & {
  currentPlot: number | null;
  previousPlot: number | null;
};
function ProductTooltip({
  active,
  payload,
  metric,
  mode,
  report,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ProductChartRow }>;
  metric: "purchases" | "revenue";
  mode: ComparisonMode;
  report: BusinessDashboardReport;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const field = metric === "revenue" ? "revenueAgorot" : "purchases";
  const format = metric === "revenue" ? money : count;
  return (
    <div dir="rtl" className={tooltipClass}>
      <p className="font-semibold text-violet-900">{row.label}</p>
      <p>
        נוכחית: <strong>{format(row.current[field])}</strong>
        {mode === "relative" &&
          ` · ${share(row.current[field], report.current[field])} מסך הנוכחית`}
      </p>
      <p>
        קודמת: <strong>{format(row.previous[field])}</strong>
        {mode === "relative" &&
          ` · ${share(row.previous[field], report.previous[field])} מסך הקודמת`}
      </p>
      {!report.quality.previousSalesComplete && (
        <p className="text-amber-800">כיסוי המכירות הקודם חלקי</p>
      )}
    </div>
  );
}

export function ProductChart({
  report,
  metric,
  mode,
  selected,
}: {
  report: BusinessDashboardReport;
  metric: "purchases" | "revenue";
  mode: ComparisonMode;
  selected: ProductFilter;
}) {
  const field = metric === "revenue" ? "revenueAgorot" : "purchases";
  const relative = mode === "relative";
  const incomplete = !report.quality.previousSalesComplete;
  const rows = productRows(report).map(row => ({
    ...row,
    currentPlot: relative
      ? report.current[field] > 0
        ? (row.current[field] / report.current[field]) * 100
        : null
      : metric === "revenue"
        ? row.current[field] / 100
        : row.current[field],
    previousPlot: relative
      ? incomplete || report.previous[field] <= 0
        ? null
        : (row.previous[field] / report.previous[field]) * 100
      : metric === "revenue"
        ? row.previous[field] / 100
        : row.previous[field],
  }));
  return (
    <div className="space-y-3">
      <p className="text-xs leading-5 text-slate-600">
        {relative
          ? "חלק יחסי מכלל " +
            (metric === "revenue" ? "ההכנסות" : "הרכישות") +
            " בכל תקופה, לא שיעור שינוי."
          : "ערכים מוחלטים לכל מוצר, כולל מוצרים ללא רכישות."}{" "}
        הבחירה במוצר מסננת רק את מגמת המכירות; כאן מוצג כל התמהיל.
      </p>
      {incomplete && (
        <p className="text-xs text-amber-800">
          כיסוי המכירות הקודם חלקי; החלק היחסי של הקודמת אינו מחושב.
        </p>
      )}
      <div
        dir="ltr"
        className="h-[560px] min-w-0 w-full"
        role="img"
        aria-label="השוואת מוצרים: נוכחית בסגול, קודמת באפור; טבלה נגישה בהמשך"
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            data={rows}
            layout="vertical"
            margin={{ left: 0, right: 18, top: 4, bottom: 20 }}
            accessibilityLayer
            barGap={3}
          >
            <CartesianGrid stroke="#ede9f3" horizontal={false} />
            <XAxis
              type="number"
              tick={axisStyle}
              axisLine={false}
              tickLine={false}
              tickFormatter={value =>
                relative
                  ? `${compact(value)}%`
                  : metric === "revenue"
                    ? `${compact(value)} ₪`
                    : compact(value)
              }
              label={{
                value: relative ? "חלק מכלל התקופה (%)" : metricLabel(metric),
                position: "bottom",
                ...axisStyle,
              }}
            />
            <YAxis
              dataKey="label"
              type="category"
              width={100}
              tick={{ ...axisStyle, fontWeight: 500 }}
              axisLine={false}
              tickLine={false}
              interval={0}
            />
            <Tooltip
              content={
                <ProductTooltip report={report} metric={metric} mode={mode} />
              }
              cursor={{ fill: "#f5f3fa" }}
            />
            <Bar
              name="נוכחית"
              dataKey="currentPlot"
              fill={PURPLE}
              radius={[0, 3, 3, 0]}
              maxBarSize={14}
              isAnimationActive={false}
            />
            <Bar
              name="קודמת"
              dataKey="previousPlot"
              fill={GREY}
              radius={[0, 3, 3, 0]}
              maxBarSize={14}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="text-xs text-slate-600">
        מכנה החלק היחסי · נוכחית:{" "}
        <bdi>
          {metric === "revenue"
            ? money(report.current.revenueAgorot)
            : count(report.current.purchases)}
        </bdi>{" "}
        · קודמת:{" "}
        <bdi>
          {metric === "revenue"
            ? money(report.previous.revenueAgorot)
            : count(report.previous.purchases)}
        </bdi>
        {incomplete && " (חלקית)"}. מכנה אפס: אין בסיס לחישוב.
      </p>
      <div
        className="overflow-x-auto rounded-xl border border-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500"
        role="region"
        tabIndex={0}
        aria-label="טבלת מוצרים וחלק יחסי"
      >
        <table className="w-full min-w-[570px] text-right text-xs">
          <caption className="sr-only">
            כל המוצרים, ערכים מתועדים וחלק יחסי בכל תקופה
          </caption>
          <thead>
            <tr>
              {[
                "מוצר",
                "נוכחית",
                "קודמת",
                "שינוי",
                "חלק נוכחי",
                "חלק קודם",
              ].map(label => (
                <th
                  key={label}
                  scope="col"
                  className="bg-slate-50 p-3 font-medium text-slate-500"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const change = comparison(
                row.current[field],
                row.previous[field],
                mode,
                metric === "revenue" ? money : count,
                !incomplete
              );
              return (
                <tr
                  key={row.key}
                  className={`border-t border-slate-100 ${selected === row.key ? "bg-violet-50" : ""}`}
                >
                  <th scope="row" className="p-3 font-medium text-slate-800">
                    {row.label}
                    {selected === row.key && (
                      <span className="sr-only"> · מוצר נבחר</span>
                    )}
                  </th>
                  <td className="p-3">
                    <bdi>
                      {metric === "revenue"
                        ? money(row.current.revenueAgorot)
                        : count(row.current.purchases)}
                    </bdi>
                  </td>
                  <td className="p-3">
                    <bdi>
                      {metric === "revenue"
                        ? money(row.previous.revenueAgorot)
                        : count(row.previous.purchases)}
                    </bdi>
                  </td>
                  <td className="p-3">
                    <bdi>{change.text}</bdi>
                  </td>
                  <td className="p-3">
                    {share(row.current[field], report.current[field])}
                  </td>
                  <td className="p-3">
                    {incomplete
                      ? "כיסוי חלקי"
                      : share(row.previous[field], report.previous[field])}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function LeadSources({
  report,
  mode,
}: {
  report: BusinessDashboardReport;
  mode: ComparisonMode;
}) {
  const rows = report.leadSources;
  const largest = Math.max(
    1,
    ...rows.flatMap(row => [row.current, row.previous])
  );
  return (
    <div className="space-y-3">
      <h3 className="font-semibold text-slate-900">
        מקורות הלידים · נוכחית מול קודמת
      </h3>
      <p className="text-xs leading-5 text-slate-600">
        מקור מתועד ב־CRM, לא הוכחת השפעה שיווקית. לידים אינם מסוננים לפי מוצר.
      </p>
      {rows.length === 0 ? (
        <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
          אין לידים מתועדים לפי מקור בתקופה.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map(row => {
            const change = comparison(row.current, row.previous, mode);
            return (
              <li
                key={row.key}
                className="grid min-w-0 gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(120px,2fr)]"
              >
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium">{row.label}</p>
                  <p className="mt-1 text-xs text-slate-600">
                    נוכחית {count(row.current)} · קודמת {count(row.previous)} ·
                    שינוי <bdi>{change.text}</bdi>
                  </p>
                </div>
                <div className="space-y-1.5 self-center" aria-hidden="true">
                  <div className="h-2 rounded-full bg-slate-50">
                    <div
                      className="h-2 rounded-full bg-[#7452b8]"
                      style={{ width: `${(row.current / largest) * 100}%` }}
                    />
                  </div>
                  <div className="h-2 rounded-full bg-slate-50">
                    <div
                      className="h-2 rounded-full bg-slate-400"
                      style={{ width: `${(row.previous / largest) * 100}%` }}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-slate-500">
        אורכי הפסים יחסיים למקור הגדול ביותר בשתי התקופות (
        {count(
          largest === 1 &&
            rows.every(row => row.current === 0 && row.previous === 0)
            ? 0
            : largest
        )}{" "}
        לידים), לא שיעור המרה.
      </p>
    </div>
  );
}
