import * as React from "react";
import { useId, useState } from "react";
import {
  RefreshCw,
  TrendingUp,
  ShoppingBag,
  Users,
  Target,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatIsraelCalendarDate,
  formatIsraelDateRange,
  parseIsraelCalendarDate,
  addCalendarDays,
} from "@/lib/dashboardDateRange";
import {
  BUSINESS_PRODUCTS,
  type BusinessDashboardReport,
} from "@shared/businessDashboard";
import {
  comparison,
  count,
  money,
  percent,
  type ChartMetric,
  type ComparisonMode,
  type ProductFilter,
} from "./business-dashboard/presentation";
import {
  LeadSources,
  PeriodLegend,
  ProductChart,
  TrendChart,
  metricLabel,
} from "./business-dashboard/Charts";
import { MeasuredJourney } from "./business-dashboard/MeasuredJourney";

export type BusinessDashboardPanelProps = {
  data?: BusinessDashboardReport;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
};

const selectedButton =
  "border-violet-200 bg-violet-100 text-violet-900 hover:bg-violet-200";
const unselectedButton =
  "border-slate-200 bg-white text-slate-600 hover:bg-slate-50";

function ComparisonControls({
  mode,
  onChange,
  label,
}: {
  mode: ComparisonMode;
  onChange: (mode: ComparisonMode) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {(["absolute", "relative"] as const).map(option => (
        <Button
          key={option}
          type="button"
          variant="outline"
          size="sm"
          aria-pressed={mode === option}
          className={`min-h-10 text-xs ${mode === option ? selectedButton : unselectedButton}`}
          onClick={() => onChange(option)}
        >
          {option === "absolute" ? "ערכים מוחלטים" : "שינוי באחוזים"}
        </Button>
      ))}
    </div>
  );
}

function ChangeText({
  current,
  previous,
  mode,
  format,
  complete = true,
  percentagePoints = false,
}: {
  current: number | null;
  previous: number | null;
  mode: ComparisonMode;
  format?: (n: number) => string;
  complete?: boolean;
  percentagePoints?: boolean;
}) {
  const result = comparison(current, previous, mode, format, complete);
  const color =
    result.direction === "up"
      ? "text-emerald-700"
      : result.direction === "down"
        ? "text-amber-800"
        : "text-slate-500";
  return (
    <p className={`mt-2 text-xs leading-5 ${color}`}>
      <bdi className="font-semibold">{result.text}</bdi>
      {percentagePoints &&
      mode === "absolute" &&
      current !== null &&
      previous !== null
        ? " נקודות אחוז"
        : ""}
      {complete &&
      current !== null &&
      previous !== null &&
      !["חדש", "ללא פעילות בשתי התקופות"].includes(result.text)
        ? " לעומת הקודמת"
        : ""}
    </p>
  );
}

function Kpi({
  title,
  value,
  prior,
  icon,
  children,
  note,
}: {
  title: string;
  value: string;
  prior: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  note: string;
}) {
  return (
    <article className="min-w-0 rounded-2xl border border-white bg-white/85 p-4 shadow-[0_2px_8px_rgba(64,34,104,0.035)] sm:p-5">
      <h3 className="flex items-start gap-2 text-xs font-medium leading-5 text-slate-600">
        <span className="mt-0.5 shrink-0 text-violet-500" aria-hidden="true">
          {icon}
        </span>
        {title}
      </h3>
      <p className="mt-3 break-words text-2xl font-semibold leading-tight tabular-nums tracking-tight text-[#29184c] sm:text-3xl">
        <bdi>{value}</bdi>
      </p>
      <p className="mt-2 text-xs leading-5 text-slate-500">
        קודמת: <bdi>{prior}</bdi>
      </p>
      {children}
      <p className="mt-3 text-xs leading-5 text-slate-500">{note}</p>
    </article>
  );
}

function hasPartialDay(report: BusinessDashboardReport) {
  const end = report.currentRange.endDate;
  const day = formatIsraelCalendarDate(end);
  const start = parseIsraelCalendarDate(day);
  const next = parseIsraelCalendarDate(addCalendarDays(day, 1));
  return end !== start && end < next - 1;
}
function hasPartialMonth(report: BusinessDashboardReport) {
  if (report.granularity !== "month") return false;
  const startKey = formatIsraelCalendarDate(report.currentRange.startDate);
  const endKey = formatIsraelCalendarDate(report.currentRange.endDate);
  const startMonth = parseIsraelCalendarDate(`${startKey.slice(0, 7)}-01`);
  const nextDay = addCalendarDays(endKey, 1);
  const endIsExclusiveBoundary =
    endKey.endsWith("-01") &&
    report.currentRange.endDate === parseIsraelCalendarDate(endKey);
  const endIsMonthEnd =
    nextDay.endsWith("-01") &&
    report.currentRange.endDate >= parseIsraelCalendarDate(nextDay) - 1;
  return (
    report.currentRange.startDate !== startMonth ||
    !(endIsExclusiveBoundary || endIsMonthEnd)
  );
}

/** Pure presentation: parent owns queries and period controls. No transport,
 * tracking, mutations, storage, personal identifiers, or sample data here. */
export function BusinessDashboardPanel({
  data,
  loading,
  error,
  onRetry,
}: BusinessDashboardPanelProps) {
  const id = useId();
  const [product, setProduct] = useState<ProductFilter>("all");
  const [chartMetric, setChartMetric] = useState<ChartMetric>("purchases");
  const [mode, setMode] = useState<ComparisonMode>("absolute");
  const [productMetric, setProductMetric] = useState<"purchases" | "revenue">(
    "purchases"
  );
  const [productView, setProductView] = useState<"absolute" | "relative">(
    "absolute"
  );
  const [tab, setTab] = useState("sales");
  const productLabel =
    product === "all"
      ? "כל המוצרים"
      : (BUSINESS_PRODUCTS.find(row => row.key === product)?.label ??
        "כל המוצרים");
  const nothingRecorded =
    data &&
    data.current.purchases === 0 &&
    data.current.revenueAgorot === 0 &&
    data.current.leads === 0;
  const allZero =
    nothingRecorded &&
    data.previous.purchases === 0 &&
    data.previous.revenueAgorot === 0 &&
    data.previous.leads === 0;

  // Error and loading take precedence even if a query still retains old data.
  if (error)
    return (
      <section
        dir="rtl"
        aria-labelledby={`${id}-title`}
        className="min-w-0 rounded-2xl border border-amber-200 bg-white p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-semibold text-[#29184c]">
          תמונת העסק
        </h2>
        <div
          role="alert"
          className="mt-3 space-y-3 text-sm leading-6 text-amber-900"
        >
          <p>
            לא ניתן לטעון את הדוח העסקי כרגע. נתונים קודמים לא מוצגים כדי לא
            להציג אותם כמידע מעודכן.
          </p>
          <Button
            type="button"
            variant="outline"
            className="min-h-10 gap-2"
            onClick={onRetry}
          >
            <RefreshCw size={15} aria-hidden="true" />
            ניסיון נוסף
          </Button>
        </div>
      </section>
    );
  if (loading)
    return (
      <section
        dir="rtl"
        aria-labelledby={`${id}-title`}
        aria-busy="true"
        className="min-w-0 rounded-2xl border border-violet-100 bg-white p-4 sm:p-6"
      >
        <h2 id={`${id}-title`} className="text-lg font-semibold text-[#29184c]">
          תמונת העסק
        </h2>
        <p role="status" className="mt-2 text-sm text-slate-500">
          טוען את הדוח העסקי…
        </p>
        <div
          className="mt-5 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-hidden="true"
        >
          {[0, 1, 2, 3].map(key => (
            <Skeleton key={key} className="h-40 min-w-0 rounded-xl" />
          ))}
        </div>
        <Skeleton
          className="mt-6 h-[280px] min-w-0 rounded-xl"
          aria-hidden="true"
        />
      </section>
    );
  if (!data)
    return (
      <section
        dir="rtl"
        aria-labelledby={`${id}-title`}
        className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-semibold text-[#29184c]">
          תמונת העסק
        </h2>
        <p role="status" className="mt-2 text-sm leading-6 text-slate-600">
          לא התקבל דוח מהמקור. זה אינו דוח עם אפס פעילות.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={onRetry}
          className="mt-3 min-h-10"
        >
          טעינה מחדש
        </Button>
      </section>
    );

  return (
    <section
      dir="rtl"
      aria-labelledby={`${id}-title`}
      className="min-w-0 max-w-full space-y-5 text-slate-800"
    >
      <div className="min-w-0 rounded-2xl border border-violet-100 bg-gradient-to-l from-[#f1ebfa] via-[#f8f5fc] to-[#faf9fc] p-4 sm:p-6">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-wide text-violet-700">
              מבט עסקי · נתונים מתועדים
            </p>
            <h2
              id={`${id}-title`}
              className="mt-1 text-2xl font-semibold tracking-tight text-[#29184c]"
            >
              תמונת העסק
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              הכנסות, רכישות ולידים — לפני שנכנסים לפרטי המסע באתר.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-10 gap-2 border-violet-200 bg-white/80 text-violet-900"
            onClick={onRetry}
          >
            <RefreshCw size={15} aria-hidden="true" />
            רענון הדוח
          </Button>
        </div>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-3 border-t border-violet-200/60 pt-4">
          <div className="text-xs leading-6 text-slate-600">
            <p>
              <span className="font-medium text-violet-900">נוכחית</span> ·{" "}
              <bdi>
                {formatIsraelDateRange(
                  data.currentRange.startDate,
                  data.currentRange.endDate - 1
                )}
              </bdi>
            </p>
            <p>
              קודמת ·{" "}
              <bdi>
                {formatIsraelDateRange(
                  data.previousRange.startDate,
                  data.previousRange.endDate - 1
                )}
              </bdi>
            </p>
            <p className="text-slate-500">
              שעון ישראל · רגע הסיום אינו כלול · עדכון:{" "}
              <bdi>
                {new Date(data.generatedAt).toLocaleString("he-IL", {
                  timeZone: "Asia/Jerusalem",
                  day: "numeric",
                  month: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </bdi>
            </p>
          </div>
          <ComparisonControls
            mode={mode}
            onChange={setMode}
            label="אופן השוואת התקופות"
          />
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-500">
          שינוי מוחלט: נוכחית פחות קודמת. שינוי באחוזים: ההפרש חלקי הקודמת;
          כשהקודמת אפס והנוכחית חיובית מוצג ׳חדש׳, לא אחוז מחושב.
        </p>
        <div className="mt-5 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi
            title="הכנסות מאומתות"
            value={money(data.current.revenueAgorot)}
            prior={money(data.previous.revenueAgorot)}
            icon={<TrendingUp size={15} />}
            note="סכום הרשומות שנכללו בדוח, לא אומדן ולא רווח."
          >
            <ChangeText
              current={data.current.revenueAgorot}
              previous={data.previous.revenueAgorot}
              mode={mode}
              format={money}
              complete={data.quality.previousSalesComplete}
            />
          </Kpi>
          <Kpi
            title="רכישות מאומתות"
            value={count(data.current.purchases)}
            prior={count(data.previous.purchases)}
            icon={<ShoppingBag size={15} />}
            note="מספר רכישות, לא מספר לקוחות ייחודיים."
          >
            <ChangeText
              current={data.current.purchases}
              previous={data.previous.purchases}
              mode={mode}
              complete={data.quality.previousSalesComplete}
            />
          </Kpi>
          <Kpi
            title="לידים חדשים"
            value={count(data.current.leads)}
            prior={count(data.previous.leads)}
            icon={<Users size={15} />}
            note="לידים שנוצרו בתקופה לפי רישומי ה־CRM."
          >
            <ChangeText
              current={data.current.leads}
              previous={data.previous.leads}
              mode={mode}
            />
          </Kpi>
          <Kpi
            title="המרת קבוצת הלידים"
            value={percent(data.current.leadConversionPct)}
            prior={percent(data.previous.leadConversionPct)}
            icon={<Target size={15} />}
            note={`${count(data.current.leadBuyers)} לידים רוכשים מתוך ${count(data.current.leads)} לידים חדשים.`}
          >
            <ChangeText
              current={data.current.leadConversionPct}
              previous={data.previous.leadConversionPct}
              mode={mode}
              complete={data.quality.previousSalesComplete}
              percentagePoints
            />
          </Kpi>
        </div>
        <p className="mt-4 text-xs leading-6 text-slate-600">
          המרת הקבוצה: לידים שנוצרו בין{" "}
          <bdi>
            {formatIsraelDateRange(
              data.currentRange.startDate,
              data.currentRange.endDate - 1
            )}
          </bdi>{" "}
          ורכשו לאחר יצירתם באותו טווח, מתוך כלל הלידים החדשים בו. בקודמת:{" "}
          {count(data.previous.leadBuyers)} מתוך {count(data.previous.leads)},
          לפי תאריכי התקופה הקודמת. לא מחלקים את כלל הרכישות בכלל הלידים. קבוצה
          חדשה עשויה עדיין לא להספיק לרכוש.
        </p>
      </div>

      <div className="space-y-2 text-xs leading-6">
        {!data.quality.previousSalesComplete && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900"
          >
            <AlertTriangle
              size={16}
              className="mt-1 shrink-0"
              aria-hidden="true"
            />
            <span>
              כיסוי המכירות בתקופה הקודמת חלקי. אין בסיס היסטורי מלא להשוואה;
              שינוי ההכנסות באחוזים אינו מחושב. ערכי הקודמת בתרשימים הם הרשומות
              שנכללו בלבד.
            </span>
          </p>
        )}
        {data.quality.truncated && (
          <p
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900"
          >
            הדוח הגיע למגבלת איסוף. הנתונים חלקיים; כדאי לבדוק את הכיסוי לפני
            קבלת החלטות.
          </p>
        )}
        {data.quality.reviewPayments > 0 && (
          <p className="rounded-xl bg-amber-50 px-4 py-2 text-amber-900">
            {count(data.quality.reviewPayments)} תשלומים מסומנים לבירור. פירוט
            כללי ההכללה נמצא באיכות הנתונים.
          </p>
        )}
        {(hasPartialDay(data) || hasPartialMonth(data)) && (
          <p className="rounded-xl bg-white px-4 py-2 text-slate-600">
            {hasPartialMonth(data)
              ? "הטווח כולל חודש חלקי; נקודה חודשית אינה בהכרח חודש מלא."
              : "הטווח מסתיים ביום חלקי."}{" "}
            אין להשליך קצב עתידי מהנתונים האלה; להשוואה נקייה כדאי לבדוק טווחים
            מלאים.
          </p>
        )}
        {nothingRecorded && (
          <p
            role="status"
            className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700"
          >
            אין פעילות מתועדת בתקופה
            {allZero ? " בשני טווחי ההשוואה" : " הנוכחית"}. המקור החזיר דוח; אין
            להסיק מכך שלא הייתה פעילות שלא נמדדה.
          </p>
        )}
      </div>

      <Card className="min-w-0 max-w-full gap-0 rounded-2xl border-slate-200 bg-white py-0 shadow-sm">
        <CardHeader className="min-w-0 gap-4 border-b border-slate-100 px-4 py-5 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-[#29184c]">
                מגמות ותמהיל
              </h3>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                הסקירה למעלה נשארת כלל־עסקית. בחירת מוצר משנה את מגמת המכירות
                בלבד.
              </p>
            </div>
            <PeriodLegend />
          </div>
          <div
            className="min-w-0 max-w-full overflow-x-auto pb-1"
            role="group"
            aria-label="סינון מוצר למגמת המכירות"
          >
            <div className="flex w-max gap-1.5">
              {[
                { key: "all" as const, label: "כל המוצרים" },
                ...BUSINESS_PRODUCTS,
              ].map(option => (
                <Button
                  key={option.key}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={product === option.key}
                  className={`min-h-10 ${product === option.key ? selectedButton : unselectedButton}`}
                  onClick={() => setProduct(option.key)}
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="min-w-0 max-w-full px-4 py-5 sm:px-6">
          <Tabs
            value={tab}
            onValueChange={setTab}
            dir="rtl"
            className="min-w-0 max-w-full gap-5"
          >
            <div className="min-w-0 max-w-full overflow-x-auto pb-1">
              <TabsList
                aria-label="תצוגת ניתוח עסקי"
                className="h-auto min-h-11 w-max bg-slate-100"
              >
                <TabsTrigger
                  value="sales"
                  className="min-h-10 px-4 data-[state=active]:text-violet-900"
                >
                  מגמת מכירות
                </TabsTrigger>
                <TabsTrigger
                  value="products"
                  className="min-h-10 px-4 data-[state=active]:text-violet-900"
                >
                  תמהיל מוצרים
                </TabsTrigger>
                <TabsTrigger
                  value="leads"
                  className="min-h-10 px-4 data-[state=active]:text-violet-900"
                >
                  לידים ומקורות
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="sales" className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium text-violet-900">
                  {productLabel}
                </p>
                <div
                  role="group"
                  aria-label="מדד מגמה"
                  className="flex flex-wrap gap-1.5"
                >
                  {(["purchases", "revenue", "leads"] as const).map(metric => (
                    <Button
                      type="button"
                      key={metric}
                      size="sm"
                      variant="outline"
                      className={`min-h-10 ${chartMetric === metric ? selectedButton : unselectedButton}`}
                      aria-pressed={chartMetric === metric}
                      onClick={() => setChartMetric(metric)}
                    >
                      {metricLabel(metric)}
                    </Button>
                  ))}
                </div>
              </div>
              {chartMetric === "leads" && (
                <p className="text-xs text-slate-600">
                  מגמת הלידים כלל־עסקית ואינה מסוננת לפי המוצר שנבחר.
                </p>
              )}
              <TrendChart
                report={data}
                metric={chartMetric}
                product={product}
                mode={mode}
              />
            </TabsContent>
            <TabsContent value="products" className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="font-semibold text-slate-900">
                  תמהיל המוצרים · השוואת התקופות
                </h3>
                <div className="flex flex-wrap gap-3">
                  <div
                    role="group"
                    aria-label="מדד תמהיל"
                    className="flex flex-wrap gap-1.5"
                  >
                    {(["purchases", "revenue"] as const).map(metric => (
                      <Button
                        key={metric}
                        type="button"
                        variant="outline"
                        size="sm"
                        className={`min-h-10 ${productMetric === metric ? selectedButton : unselectedButton}`}
                        aria-pressed={productMetric === metric}
                        onClick={() => setProductMetric(metric)}
                      >
                        {metricLabel(metric)}
                      </Button>
                    ))}
                  </div>
                  <div
                    role="group"
                    aria-label="ערכים או חלק יחסי במוצרים"
                    className="flex flex-wrap gap-1.5"
                  >
                    {(["absolute", "relative"] as const).map(view => (
                      <Button
                        key={view}
                        type="button"
                        variant="outline"
                        size="sm"
                        className={`min-h-10 ${productView === view ? selectedButton : unselectedButton}`}
                        aria-pressed={productView === view}
                        onClick={() => setProductView(view)}
                      >
                        {view === "absolute" ? "ערכים" : "חלק יחסי"}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
              <ProductChart
                report={data}
                metric={productMetric}
                mode={productView}
                selected={product}
              />
            </TabsContent>
            <TabsContent value="leads" className="min-w-0 space-y-6">
              <TrendChart
                report={data}
                metric="leads"
                product="all"
                mode={mode}
              />
              <LeadSources report={data} mode={mode} />
            </TabsContent>
          </Tabs>
          <MeasuredJourney report={data} />
        </CardContent>
      </Card>
    </section>
  );
}

export default BusinessDashboardPanel;
