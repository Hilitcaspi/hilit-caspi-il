export const BUSINESS_PRODUCTS = [
  { key: "database", label: "מאגר" },
  { key: "personal_matchmaking", label: "קליק אישי" },
  { key: "plus", label: "Plus" },
  { key: "match_boost", label: "Boost" },
  { key: "session", label: "פגישת היכרות" },
  { key: "coaching", label: "ליווי 8 פגישות" },
  { key: "coaching_mas", label: "ליווי 12 פגישות" },
  { key: "course", label: "קורס" },
  { key: "guide", label: "מדריך" },
  { key: "bundles", label: "חבילות" },
  { key: "other", label: "מוצרים נוספים" },
] as const;
export type BusinessProduct = (typeof BUSINESS_PRODUCTS)[number]["key"];
export type BusinessRange = { startDate: number; endDate: number };
export type BusinessDashboardInput = BusinessRange & {
  previousStartDate: number;
  previousEndDate: number;
  granularity: "day" | "month";
};
export type BusinessTotals = {
  leads: number;
  purchases: number;
  revenueAgorot: number;
  leadBuyers: number;
  leadConversionPct: number | null;
};
export type BusinessProductTotals = {
  purchases: number;
  revenueAgorot: number;
};
export type BusinessTimelinePoint = {
  key: string;
  leads: number;
  purchases: number;
  revenueAgorot: number;
  products: Record<BusinessProduct, BusinessProductTotals>;
};
export type BusinessBehaviorSummary = {
  status: "available" | "empty" | "unavailable";
  measuredSessions: number;
  measuredPageViews: number;
  legacyEvents: number;
  firstMeasuredAt: number | null;
  avgActiveSeconds: number | null;
  deepScrollPct: number | null;
  repeatedClickSessions: number;
  funnel: Array<{
    key: string;
    label: string;
    sessions: number;
    percentOfStart: number | null;
  }>;
  pages: Array<{
    path: string;
    label: string;
    views: number;
    avgActiveSeconds: number | null;
    deepScrollPct: number | null;
    ctaSessions: number;
    checkoutSessions: number;
    frictionSessions: number;
  }>;
  issues: Array<{
    key: string;
    label: string;
    sessions: number;
    suggestion: string;
  }>;
  note: string;
};
export type BusinessDashboardReport = {
  generatedAt: number;
  currentRange: BusinessRange;
  previousRange: BusinessRange;
  granularity: "day" | "month";
  current: BusinessTotals;
  previous: BusinessTotals;
  products: Array<{
    key: BusinessProduct;
    label: string;
    current: BusinessProductTotals;
    previous: BusinessProductTotals;
  }>;
  leadSources: Array<{
    key: string;
    label: string;
    current: number;
    previous: number;
  }>;
  timeline: BusinessTimelinePoint[];
  previousTimeline: BusinessTimelinePoint[];
  behavior: BusinessBehaviorSummary;
  quality: {
    excludedTests: number;
    excludedEstimated: number;
    reviewPayments: number;
    salesCoverageStart: number;
    previousSalesComplete: boolean;
    truncated: boolean;
    notes: string[];
  };
};
