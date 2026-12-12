import { lazy, Suspense, useMemo, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  ChevronDown,
  Globe2,
  RefreshCw,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { BusinessDashboardPanel } from "@/components/BusinessDashboardPanel";
import { MarketingChannelsPanel } from "@/components/MarketingChannelsPanel";
import EditorialAutomationPanel from "@/components/EditorialAutomationPanel";
import { Skeleton } from "@/components/ui/skeleton";
import {
  comparisonRange,
  monthRange,
  validBusinessRanges,
  type ComparisonMode,
} from "@/lib/businessComparisonRange";
import {
  addCalendarDays,
  endOfIsraelCalendarDate,
  formatIsraelCalendarDate,
  formatIsraelDateRange,
  getCurrentIsraelMonthStart,
  getIsraelCalendarDaysStart,
  parseIsraelCalendarDate,
} from "@/lib/dashboardDateRange";

const DashboardDetailPanels = lazy(
  () => import("@/components/DashboardDetailPanels")
);
const PRESETS = [
  { label: "החודש", key: "month" },
  { label: "חודש קודם", key: "last_month" },
  { label: "היום", key: "today" },
  { label: "אתמול", key: "yesterday" },
  { label: "3 ימים מלאים", key: "full_days" },
  { label: "7 ימים", key: "week" },
  { label: "30 ימים", key: "30_days" },
  { label: "90 ימים", key: "90_days" },
  { label: "השנה", key: "year" },
] as const;

function DeferredSection({
  title,
  subtitle,
  children,
  icon,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="group min-w-0 rounded-2xl border border-violet-100 bg-white"
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 sm:p-5 focus-visible:outline focus-visible:outline-violet-500">
        <span className="rounded-xl bg-violet-50 p-2 text-violet-700">
          {icon || <BarChart3 size={18} />}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-sm text-slate-900">{title}</strong>
          <span className="mt-1 block text-xs leading-5 text-slate-500">
            {subtitle}
          </span>
        </span>
        <ChevronDown
          className="shrink-0 text-slate-400 transition group-open:rotate-180"
          size={17}
        />
      </summary>
      {open && (
        <div className="min-w-0 border-t border-violet-50 p-3 sm:p-5">
          {children}
        </div>
      )}
    </details>
  );
}

export default function Dashboard() {
  const [preset, setPreset] =
    useState<(typeof PRESETS)[number]["key"]>("month");
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [useCustom, setUseCustom] = useState(false);
  const [comparisonMode, setComparisonMode] =
    useState<ComparisonMode>("previous_month");
  const [previousStart, setPreviousStart] = useState("");
  const [previousEnd, setPreviousEnd] = useState("");
  const [granularity, setGranularity] = useState<"day" | "month">("day");
  const utils = trpc.useUtils();

  const range = useMemo(() => {
    const today = formatIsraelCalendarDate(refreshedAt);
    if (useCustom)
      return {
        startDate: customStart
          ? parseIsraelCalendarDate(customStart)
          : getCurrentIsraelMonthStart(refreshedAt),
        endDate: customEnd ? endOfIsraelCalendarDate(customEnd) : refreshedAt,
      };
    if (preset === "last_month") return monthRange(refreshedAt, -1);
    if (preset === "yesterday") {
      const yesterday = addCalendarDays(today, -1);
      return {
        startDate: parseIsraelCalendarDate(yesterday),
        endDate: endOfIsraelCalendarDate(yesterday),
      };
    }
    if (preset === "full_days")
      return {
        startDate: parseIsraelCalendarDate(addCalendarDays(today, -3)),
        endDate: endOfIsraelCalendarDate(addCalendarDays(today, -1)),
      };
    const days =
      preset === "week"
        ? 7
        : preset === "30_days"
          ? 30
          : preset === "90_days"
            ? 90
            : 1;
    return {
      startDate:
        preset === "month"
          ? getCurrentIsraelMonthStart(refreshedAt)
          : preset === "year"
            ? parseIsraelCalendarDate(`${today.slice(0, 4)}-01-01`)
            : getIsraelCalendarDaysStart(days, refreshedAt),
      endDate: refreshedAt,
    };
  }, [preset, refreshedAt, useCustom, customStart, customEnd]);
  const automaticPrevious = useMemo(
    () =>
      comparisonRange(
        range.startDate,
        range.endDate,
        comparisonMode === "previous_period"
          ? "previous_period"
          : "previous_month"
      ),
    [range, comparisonMode]
  );
  const previousRange = useMemo(
    () =>
      comparisonMode === "custom"
        ? {
            startDate: previousStart
              ? parseIsraelCalendarDate(previousStart)
              : automaticPrevious.startDate,
            endDate: previousEnd
              ? endOfIsraelCalendarDate(previousEnd)
              : automaticPrevious.endDate,
          }
        : automaticPrevious,
    [comparisonMode, previousStart, previousEnd, automaticPrevious]
  );
  const valid = validBusinessRanges(
    range.startDate,
    range.endDate,
    previousRange.startDate,
    previousRange.endDate
  );
  const input = useMemo(
    () => ({
      startDate: range.startDate,
      endDate: range.endDate + 1,
      previousStartDate: previousRange.startDate,
      previousEndDate: previousRange.endDate + 1,
      granularity,
    }),
    [range, previousRange, granularity]
  );
  const overview = trpc.dashboard.businessOverview.useQuery(input, {
    enabled: valid,
    retry: false,
    staleTime: 30_000,
  });
  const comparisonLabel = formatIsraelDateRange(
    previousRange.startDate,
    previousRange.endDate
  );
  const includesPartialToday =
    formatIsraelCalendarDate(range.endDate) ===
    formatIsraelCalendarDate(refreshedAt);
  const detailsAvailable = range.endDate - range.startDate <= 93 * 86_400_000;
  const refresh = () => {
    setRefreshedAt(Date.now());
    void utils.dashboard.invalidate();
    void utils.marketingChannels.invalidate();
    void utils.editorialAutomation.invalidate();
  };
  const choosePreset = (key: (typeof PRESETS)[number]["key"]) => {
    setPreset(key);
    setUseCustom(false);
    setComparisonMode(
      key === "month" || key === "last_month"
        ? "previous_month"
        : "previous_period"
    );
    setGranularity(key === "year" || key === "90_days" ? "month" : "day");
  };

  return (
    <div className="min-h-screen bg-[#f7f7fc] text-slate-900" dir="rtl">
      <header className="border-b border-violet-100 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-7">
          <div className="flex items-center gap-3">
            <a
              href="/crm"
              aria-label="חזרה ל־CRM"
              className="rounded-lg border border-violet-100 p-2 text-[#191265] hover:bg-violet-50"
            >
              <ArrowRight size={18} />
            </a>
            <div>
              <p className="text-xs font-medium text-violet-600">
                הילית כספי · תמונה עסקית
              </p>
              <h1 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">
                דשבורד שיווק ומכירות
              </h1>
            </div>
          </div>
          <button
            onClick={refresh}
            className="inline-flex items-center gap-2 rounded-xl border border-violet-100 bg-white px-4 py-2 text-xs font-semibold text-[#191265] hover:bg-violet-50"
            disabled={overview.isFetching}
          >
            <RefreshCw
              size={14}
              className={
                overview.isFetching
                  ? "animate-spin motion-reduce:animate-none"
                  : ""
              }
            />
            {overview.isFetching ? "מעדכן נתונים" : "רענון נתונים"}
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-[1440px] space-y-6 px-3 py-5 sm:px-7 sm:py-7">
        <section
          aria-label="בחירת תקופות והשוואה"
          className="rounded-2xl border border-violet-100 bg-white p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#191265]">
              <CalendarDays size={17} />
              מה השתנה בתקופה הזו?
            </div>
            <span className="text-[11px] text-slate-500">
              כל התאריכים בשעון ישראל
            </span>
          </div>
          <div
            className="mt-4 flex flex-wrap gap-1.5"
            aria-label="תקופות מהירות"
          >
            {PRESETS.map(item => (
              <button
                key={item.key}
                aria-pressed={preset === item.key && !useCustom}
                onClick={() => choosePreset(item.key)}
                className={`rounded-lg px-3 py-2 text-xs font-medium transition ${preset === item.key && !useCustom ? "bg-[#191265] text-white" : "bg-slate-50 text-slate-600 hover:bg-violet-50"}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            <fieldset className="min-w-0">
              <legend className="mb-2 text-xs font-semibold text-slate-600">
                תקופה נוכחית
              </legend>
              <div className="flex min-w-0 items-center gap-2">
                <input
                  aria-label="תחילת התקופה הנוכחית"
                  type="date"
                  value={
                    customStart && useCustom
                      ? customStart
                      : formatIsraelCalendarDate(range.startDate)
                  }
                  onChange={event => {
                    setCustomStart(event.target.value);
                    if (!customEnd)
                      setCustomEnd(formatIsraelCalendarDate(range.endDate));
                    setUseCustom(true);
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-2 text-xs"
                />
                <span className="text-xs text-slate-400">עד</span>
                <input
                  aria-label="סוף התקופה הנוכחית"
                  type="date"
                  value={
                    customEnd && useCustom
                      ? customEnd
                      : formatIsraelCalendarDate(range.endDate)
                  }
                  onChange={event => {
                    setCustomEnd(event.target.value);
                    if (!customStart)
                      setCustomStart(formatIsraelCalendarDate(range.startDate));
                    setUseCustom(true);
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-2 text-xs"
                />
              </div>
            </fieldset>
            <label className="min-w-0 text-xs font-semibold text-slate-600">
              להשוות מול
              <select
                aria-label="בסיס ההשוואה"
                value={comparisonMode}
                onChange={event =>
                  setComparisonMode(event.target.value as ComparisonMode)
                }
                className="mt-2 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-normal"
              >
                <option value="previous_month">אותם תאריכים בחודש הקודם</option>
                <option value="previous_period">
                  התקופה הקודמת באותו אורך
                </option>
                <option value="custom">תקופה לבחירה</option>
              </select>
            </label>
            <fieldset>
              <legend className="mb-2 text-xs font-semibold text-slate-600">
                רזולוציית הגרף
              </legend>
              <div
                className="flex rounded-lg bg-slate-50 p-1"
                aria-label="רזולוציית הגרף"
              >
                {(["day", "month"] as const).map(key => (
                  <button
                    key={key}
                    onClick={() => setGranularity(key)}
                    aria-pressed={key === granularity}
                    className={`flex-1 rounded-md px-4 py-1.5 text-xs ${key === granularity ? "bg-white font-semibold text-[#191265] shadow-sm" : "text-slate-500"}`}
                  >
                    {key === "day" ? "יום" : "חודש"}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          {comparisonMode === "custom" && (
            <fieldset className="mt-4 max-w-xl">
              <legend className="mb-2 text-xs font-semibold text-slate-600">
                תקופת ההשוואה לבחירה
              </legend>
              <div className="flex min-w-0 items-center gap-2">
                <input
                  aria-label="תחילת תקופת ההשוואה"
                  type="date"
                  value={
                    previousStart ||
                    formatIsraelCalendarDate(previousRange.startDate)
                  }
                  onChange={event => setPreviousStart(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg border px-2 py-2 text-xs"
                />
                <span className="text-xs text-slate-400">עד</span>
                <input
                  aria-label="סוף תקופת ההשוואה"
                  type="date"
                  value={
                    previousEnd ||
                    formatIsraelCalendarDate(previousRange.endDate)
                  }
                  onChange={event => setPreviousEnd(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg border px-2 py-2 text-xs"
                />
              </div>
            </fieldset>
          )}
          {valid ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-violet-50 pt-3 text-xs text-slate-500">
              <span>
                <strong className="text-[#191265]">נוכחי:</strong>{" "}
                {formatIsraelDateRange(range.startDate, range.endDate)}
              </span>
              <span>
                <strong className="text-slate-600">השוואה:</strong>{" "}
                {comparisonLabel}
              </span>
              {includesPartialToday && (
                <span className="text-amber-800">
                  היום חלקי; אפשר לבחור ימים מלאים להשוואה נקייה.
                </span>
              )}
              {comparisonMode === "previous_month" &&
                previousRange.endDate < range.startDate &&
                range.endDate - range.startDate > 32 * 86_400_000 && (
                  <span className="text-amber-800">
                    בטווח ארוך ההשוואה היא לתקופה הקודמת ללא חפיפה.
                  </span>
                )}
            </div>
          ) : (
            <p
              role="alert"
              className="mt-4 rounded-xl bg-amber-50 p-3 text-xs text-amber-900"
            >
              יש לבחור שני טווחים תקינים שאינם חופפים, עד שנה לכל טווח. לא נשלחה
              בקשת נתונים.
            </p>
          )}
        </section>

        {valid && (
          <BusinessDashboardPanel
            data={!overview.error ? overview.data : undefined}
            loading={overview.isLoading}
            error={!!overview.error}
            onRetry={() => {
              void overview.refetch();
            }}
          />
        )}

        <DeferredSection
          title="פירוט מכירות, הוצאות וערוצי שיווק"
          subtitle="מאיפה הגיעה כל רכישה, ניסיונות שלא הושלמו, Meta, מיילים ודמוגרפיה. נפתח רק לפי הצורך."
        >
          {valid && detailsAvailable ? (
            <Suspense
              fallback={<Skeleton className="h-40 w-full rounded-xl" />}
            >
              <DashboardDetailPanels
                startDate={range.startDate}
                endDate={range.endDate}
                comparisonLabel={comparisonLabel}
              />
            </Suspense>
          ) : (
            <p className="text-sm text-slate-600">
              פירוט הרשומות הקיים זמין בטווח של עד 93 ימים. לגרפים חודשיים רחבים
              ממשיכים להשתמש בסקירה למעלה.
            </p>
          )}
        </DeferredSection>
        <DeferredSection
          title="Google, YouTube ואורגני"
          subtitle="תנועה ומכירות מתועדות מהאתר, מצב חיבור מקורות וקידום תוכן. משני לתמונה העסקית, לא במקום שלה."
          icon={<Globe2 size={18} />}
        >
          <div className="space-y-5">
            <p className="rounded-xl bg-violet-50 p-4 text-xs leading-6 text-violet-950">
              נתוני האתר אינם מדד לחשיפות בגוגל או לצפיות ב־YouTube. GA4, Search
              Console ו־YouTube Analytics יוצגו רק לאחר חיבור מקור מורשה; היעדר
              חיבור אינו אפס פעילות.
            </p>
            {valid && (
              <MarketingChannelsPanel
                startDate={range.startDate}
                endDate={range.endDate + 1}
                useSummary={trpc.marketingChannels.summary.useQuery}
              />
            )}
            <DeferredSection
              title="ניהול כתבות ותוכן אורגני"
              subtitle="הפעולות הקיימות לניהול תוכן נשמרו בנפרד מהדיווח העסקי."
            >
              <EditorialAutomationPanel />
            </DeferredSection>
          </div>
        </DeferredSection>
        <p className="pb-3 text-center text-[11px] leading-5 text-slate-400">
          המדידה מיועדת להחלטות עסקיות ולזיהוי נקודות לבדיקה. אין שליחה ללקוחות
          או שינוי תשלומים מתוך מסך ההשוואה.
        </p>
      </main>
    </div>
  );
}
