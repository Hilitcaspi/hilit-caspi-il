import {
  BUSINESS_PRODUCTS,
  type BusinessDashboardReport,
  type BusinessProduct,
  type BusinessTimelinePoint,
  type BusinessRange,
} from "@shared/businessDashboard";
import {
  formatIsraelDateRange,
  parseIsraelCalendarDate,
} from "@/lib/dashboardDateRange";

export type ProductFilter = "all" | BusinessProduct;
export type ChartMetric = "purchases" | "revenue" | "leads";
export type ComparisonMode = "absolute" | "relative";
export const count = (value: number) =>
  new Intl.NumberFormat("he-IL", { maximumFractionDigits: 1 }).format(value);
export const money = (agorot: number) =>
  new Intl.NumberFormat("he-IL", {
    style: "currency",
    currency: "ILS",
    maximumFractionDigits: 2,
  }).format(agorot / 100);
export const percent = (value: number | null) =>
  value === null ? "אין בסיס לחישוב" : `${count(value)}%`;

/** No invented zero-percent improvement when the prior denominator is zero. */
export function comparison(
  current: number | null,
  previous: number | null,
  mode: ComparisonMode,
  format: (n: number) => string = count,
  complete = true
): { text: string; direction: "up" | "down" | "neutral" } {
  if (!complete)
    return { text: "אין בסיס היסטורי מלא להשוואה", direction: "neutral" };
  if (current === null || previous === null)
    return { text: "אין בסיס להשוואה", direction: "neutral" };
  const difference = current - previous;
  const direction = difference > 0 ? "up" : difference < 0 ? "down" : "neutral";
  if (mode === "relative" && previous === 0)
    return { text: current > 0 ? "חדש" : "ללא פעילות בשתי התקופות", direction };
  const value =
    mode === "relative" ? (difference / previous) * 100 : difference;
  return {
    text: `${value > 0 ? "+" : ""}${mode === "relative" ? `${count(value)}%` : format(value)}`,
    direction,
  };
}

export function timelineValue(
  point: BusinessTimelinePoint | undefined,
  metric: ChartMetric,
  product: ProductFilter
): number | null {
  if (!point) return null;
  if (metric === "leads") return point.leads;
  const totals = product === "all" ? point : point.products[product];
  if (!totals) return 0;
  return metric === "revenue" ? totals.revenueAgorot : totals.purchases;
}

export function timelinePeriod(
  key: string | undefined,
  range: BusinessRange,
  granularity: "day" | "month"
): string | null {
  if (!key) return null;
  if (granularity === "day") return key;
  const [year, month] = key.split("-").map(Number);
  if (!year || !month || month > 12) return key;
  const nextMonth =
    month === 12
      ? `${year + 1}-01-01`
      : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const start = Math.max(parseIsraelCalendarDate(`${key}-01`), range.startDate);
  const end = Math.min(parseIsraelCalendarDate(nextMonth), range.endDate) - 1;
  return `${key} · ${formatIsraelDateRange(start, end)}`;
}

export function alignTimeline(
  report: BusinessDashboardReport,
  metric: ChartMetric,
  product: ProductFilter,
  mode: ComparisonMode
) {
  return Array.from(
    {
      length: Math.max(report.timeline.length, report.previousTimeline.length),
    },
    (_, index) => {
      const current = report.timeline[index];
      const previous = report.previousTimeline[index];
      const currentValue = timelineValue(current, metric, product);
      const previousValue = timelineValue(previous, metric, product);
      const hasBase = previousValue !== null && previousValue > 0;
      const comparable = currentValue !== null && hasBase;
      return {
        ordinal: index + 1,
        currentKey: current?.key ?? null,
        previousKey: previous?.key ?? null,
        currentPeriod: timelinePeriod(
          current?.key,
          report.currentRange,
          report.granularity
        ),
        previousPeriod: timelinePeriod(
          previous?.key,
          report.previousRange,
          report.granularity
        ),
        currentValue,
        previousValue,
        currentPlot:
          mode === "relative"
            ? comparable
              ? ((currentValue! - previousValue!) / previousValue!) * 100
              : null
            : currentValue === null
              ? null
              : metric === "revenue"
                ? currentValue / 100
                : currentValue,
        previousPlot:
          mode === "relative"
            ? hasBase
              ? 0
              : null
            : previousValue === null
              ? null
              : metric === "revenue"
                ? previousValue / 100
                : previousValue,
        change: comparison(
          currentValue,
          previousValue,
          mode,
          metric === "revenue" ? money : count,
          metric !== "revenue" || report.quality.previousSalesComplete
        ).text,
      };
    }
  );
}

export function productRows(report: BusinessDashboardReport) {
  return BUSINESS_PRODUCTS.map(product => {
    const item = report.products.find(row => row.key === product.key);
    return {
      ...product,
      current: item?.current ?? { purchases: 0, revenueAgorot: 0 },
      previous: item?.previous ?? { purchases: 0, revenueAgorot: 0 },
    };
  });
}

export function share(numerator: number, denominator: number) {
  return denominator > 0
    ? `${count((numerator / denominator) * 100)}%`
    : "אין בסיס";
}

/** Never echo dynamic paths, query strings, visitor IDs or names into the panel. */
export function anonymousPage(path: string): {
  label: string;
  path: string | null;
} {
  const clean = path.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  const fixed: Record<string, string> = {
    "/": "עמוד הבית",
    "/database": "המאגר",
    "/database-now": "המאגר",
    "/personal-matchmaking": "קליק אישי",
    "/maagar": "מאגר",
    "/november": "מבצע מאגר",
    "/live/database": "מאגר — הצעה",
    "/database-plus": "Plus",
    "/boost-now": "Boost — הצעה",
    "/single-session": "פגישת היכרות",
    "/course-sales": "קורס",
    "/guide-free": "מדריך חינמי",
    "/signs": "מדריך סימנים",
    "/attraction": "מדריך משיכה",
    "/tu-bav": "חבילת טו באב",
    "/new-year-love": "חבילת שנה חדשה",
    "/november-love": "חבילת נובמבר",
    "/september": "הצעות עונתיות",
    "/live": "אירוע לייב",
    "/dna-quiz": "שאלון היכרות",
    "/compass": "מצפן — שלבים בלבד",
    "/plus": "Plus",
    "/boost": "Boost",
    "/match-boost": "Boost",
    "/session": "פגישת היכרות",
    "/coaching": "ליווי",
    "/course": "קורס",
    "/guide": "מדריך",
    "/checkout": "תשלום",
    "/payment": "תשלום",
    "/dna": "שאלון היכרות",
    "/register": "הרשמה",
    "/registration": "הרשמה",
    "/login": "כניסה",
    "/blog": "מאמרים",
  };
  if (fixed[clean]) return { label: fixed[clean], path: clean };
  for (const base of ["/checkout", "/payment", "/blog", "/dna"]) {
    if (clean.startsWith(`${base}/`)) return { label: fixed[base], path: base };
  }
  return { label: "עמוד נוסף", path: null };
}
