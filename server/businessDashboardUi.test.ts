import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BUSINESS_PRODUCTS,
  type BusinessDashboardReport,
  type BusinessTimelinePoint,
} from "../shared/businessDashboard";
import { BusinessDashboardPanel } from "../client/src/components/BusinessDashboardPanel";
import {
  ProductChart,
  TrendChart,
  LeadSources,
} from "../client/src/components/business-dashboard/Charts";
import { MeasuredJourney } from "../client/src/components/business-dashboard/MeasuredJourney";
import {
  alignTimeline,
  anonymousPage,
  comparison,
  productRows,
  share,
  timelineValue,
} from "../client/src/components/business-dashboard/presentation";

// Existing shadcn Skeleton relies on the app's automatic JSX transform.
// Vitest's node config uses classic JSX; provide React for that dependency only.
beforeAll(() => vi.stubGlobal("React", React));
afterAll(() => vi.unstubAllGlobals());

// Synthetic fixture, test-only. Never imported into the application UI.
function point(
  key: string,
  purchases = 0,
  revenueAgorot = 0,
  leads = 0
): BusinessTimelinePoint {
  return {
    key,
    purchases,
    revenueAgorot,
    leads,
    products: Object.fromEntries(
      BUSINESS_PRODUCTS.map(product => [
        product.key,
        {
          purchases: product.key === "database" ? purchases : 0,
          revenueAgorot: product.key === "database" ? revenueAgorot : 0,
        },
      ])
    ) as BusinessTimelinePoint["products"],
  };
}
function fixture(): BusinessDashboardReport {
  return {
    generatedAt: Date.parse("2026-12-12T10:00:00Z"),
    currentRange: {
      startDate: Date.parse("2026-12-01T00:00:00+02:00"),
      endDate: Date.parse("2026-12-12T12:00:00+02:00"),
    },
    previousRange: {
      startDate: Date.parse("2026-11-01T00:00:00+02:00"),
      endDate: Date.parse("2026-11-12T12:00:00+02:00"),
    },
    granularity: "day",
    current: {
      leads: 4,
      purchases: 2,
      revenueAgorot: 24000,
      leadBuyers: 1,
      leadConversionPct: 25,
    },
    previous: {
      leads: 2,
      purchases: 1,
      revenueAgorot: 10000,
      leadBuyers: 1,
      leadConversionPct: 50,
    },
    products: [
      {
        key: "database",
        label: "מאגר",
        current: { purchases: 2, revenueAgorot: 24000 },
        previous: { purchases: 1, revenueAgorot: 10000 },
      },
    ],
    leadSources: [{ key: "direct", label: "ישיר", current: 4, previous: 2 }],
    timeline: [point("2026-12-01", 2, 24000, 4), point("2026-12-02")],
    previousTimeline: [point("2026-11-01", 1, 10000, 2)],
    behavior: {
      status: "available",
      measuredSessions: 5,
      measuredPageViews: 7,
      legacyEvents: 12,
      firstMeasuredAt: Date.parse("2026-11-01T00:00:00Z"),
      avgActiveSeconds: 14,
      deepScrollPct: 40,
      repeatedClickSessions: 1,
      funnel: [
        {
          key: "start",
          label: "תחילת ביקור",
          sessions: 5,
          percentOfStart: 100,
        },
        {
          key: "payment_success",
          label: "תשלום מאומת",
          sessions: 2,
          percentOfStart: 40,
        },
      ],
      pages: [
        {
          path: "/checkout/order-private-77?name=PrivatePerson",
          label: "PrivatePerson",
          views: 2,
          avgActiveSeconds: 14,
          deepScrollPct: 40,
          ctaSessions: 1,
          checkoutSessions: 1,
          frictionSessions: 1,
        },
      ],
      issues: [
        {
          key: "repeat_click",
          label: "PrivatePerson",
          sessions: 1,
          suggestion: "הסיבה היא כפתור מקולקל",
        },
      ],
      note: "המדידה מתייחסת לאירועים שנקלטו בלבד.",
    },
    quality: {
      excludedTests: 1,
      excludedEstimated: 2,
      reviewPayments: 0,
      salesCoverageStart: Date.parse("2026-01-01T00:00:00Z"),
      previousSalesComplete: true,
      truncated: false,
      notes: [],
    },
  };
}
const render = (
  report: BusinessDashboardReport | undefined,
  options: { loading?: boolean; error?: boolean } = {}
) =>
  renderToStaticMarkup(
    createElement(BusinessDashboardPanel, {
      data: report,
      loading: options.loading ?? false,
      error: options.error ?? false,
      onRetry: () => undefined,
    })
  );

function zeroFixture() {
  const data = fixture();
  const totals = {
    leads: 0,
    purchases: 0,
    revenueAgorot: 0,
    leadBuyers: 0,
    leadConversionPct: null,
  };
  data.current = { ...totals };
  data.previous = { ...totals };
  data.products = [];
  data.leadSources = [];
  data.timeline = [point("2026-12-01")];
  data.previousTimeline = [point("2026-11-01")];
  data.behavior = {
    ...data.behavior,
    status: "empty",
    measuredSessions: 0,
    measuredPageViews: 0,
    avgActiveSeconds: null,
    deepScrollPct: null,
    funnel: [],
    pages: [],
    issues: [],
  };
  return data;
}

describe("BusinessDashboardPanel — node static rendering", () => {
  it("renders a Hebrew RTL business overview and four real KPI headings", () => {
    const html = render(fixture());
    expect(html).toContain('dir="rtl"');
    for (const title of [
      "תמונת העסק",
      "הכנסות מאומתות",
      "רכישות מאומתות",
      "לידים חדשים",
      "המרת קבוצת הלידים",
    ])
      expect(html).toContain(title);
    expect(html).toContain("240");
    expect(html).toContain("25%");
    expect(html).toContain("1 לידים רוכשים מתוך 4 לידים חדשים");
    expect(html).toContain("לא מחלקים את כלל הרכישות בכלל הלידים");
    expect(html).toContain("קליק אישי");
    expect(html).toContain("הטווח מסתיים ביום חלקי");
    expect(html).not.toMatch(/נתוני דוגמה|PrivatePerson|order-private-77/);
  });
  it("does not render retained stale values when the query has failed", () => {
    const html = render(fixture(), { error: true });
    expect(html).toContain('role="alert"');
    expect(html).toContain("ניסיון נוסף");
    expect(html).toContain("נתונים קודמים לא מוצגים");
    expect(html).not.toContain("240");
    expect(html).not.toContain("הכנסות מאומתות");
  });
  it("loading hides retained values and renders skeletons with accessible status", () => {
    const html = render(fixture(), { loading: true });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("טוען את הדוח העסקי");
    expect(html).not.toContain("240");
    expect(html).not.toContain("המרת קבוצת הלידים");
  });
  it("error wins even if both loading and error are true", () => {
    expect(render(fixture(), { loading: true, error: true })).toContain(
      "ניסיון נוסף"
    );
  });
  it("distinguishes no report from a successfully measured zero report", () => {
    const missing = render(undefined);
    expect(missing).toContain("לא התקבל דוח מהמקור");
    expect(missing).not.toContain("אין פעילות מתועדת בתקופה");
    const zero = render(zeroFixture());
    expect(zero).toContain("אין פעילות מתועדת בתקופה");
    expect(zero).toContain("אין בסיס לחישוב");
    expect(zero).toContain("קליק אישי");
    expect(zero).not.toMatch(/Infinity|NaN/);
  });
  it("warns about incomplete historical coverage and collection limits", () => {
    const data = fixture();
    data.quality.previousSalesComplete = false;
    data.quality.truncated = true;
    const html = render(data);
    expect(html).toContain("כיסוי המכירות בתקופה הקודמת חלקי");
    expect(html).toContain("אין בסיס היסטורי מלא להשוואה");
    expect(html).toContain("הנתונים חלקיים");
    expect(html).toContain("ערכי הקודמת בתרשימים הם הרשומות שנכללו בלבד");
  });
  it("shows month granularity and explicitly labels partial months without annualizing", () => {
    const data = fixture();
    data.granularity = "month";
    data.timeline = [point("2026-12", 2, 24000, 4)];
    data.previousTimeline = [point("2026-11", 1, 10000, 2)];
    const html = render(data);
    expect(html).toContain("רכישות לאורך חודשים");
    expect(html).toContain("הטווח כולל חודש חלקי");
    expect(html).toContain("לא אותו תאריך קלנדרי");
    expect(html).toContain("2026-12");
    expect(html).toContain("2026-11");
  });
  it("keeps charts/tables constrained and tabs locally scrollable", () => {
    const html = render(fixture());
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("min-w-0");
    expect(html).toContain("h-[280px]");
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("תאריכים וערכים מדויקים");
    expect(html).toContain('tabindex="0"');
  });
});

describe("business dashboard presentation math", () => {
  it("uses new, not an invented 0% or Infinity, when the denominator is zero", () => {
    expect(comparison(4, 0, "relative").text).toBe("חדש");
    expect(comparison(0, 0, "relative").text).toBe("ללא פעילות בשתי התקופות");
    expect(
      comparison(0, 2, "relative").text.replace(/[\u200e\u200f]/g, "")
    ).toBe("-100%");
    expect(comparison(4, 2, "relative").text).toBe("+100%");
    expect(comparison(4, 2, "absolute").text).toBe("+2");
    expect(comparison(null, 2, "relative").text).toBe("אין בסיס להשוואה");
    expect(comparison(4, 2, "relative", undefined, false).text).toBe(
      "אין בסיס היסטורי מלא להשוואה"
    );
    expect(share(2, 4)).toBe("50%");
    expect(share(0, 0)).toBe("אין בסיס");
  });
  it("aligns timelines by ordinal position, preserves dates and missing points", () => {
    const rows = alignTimeline(fixture(), "revenue", "all", "absolute");
    expect(rows[0]).toMatchObject({
      ordinal: 1,
      currentKey: "2026-12-01",
      previousKey: "2026-11-01",
      currentValue: 24000,
      previousValue: 10000,
      currentPlot: 240,
      previousPlot: 100,
    });
    expect(rows[1].previousKey).toBeNull();
    expect(rows[1].previousValue).toBeNull();
    const relative = alignTimeline(fixture(), "revenue", "all", "relative");
    expect(relative[0].currentPlot).toBe(140);
    expect(relative[0].previousPlot).toBe(0);
    expect(relative[1].currentPlot).toBeNull();
  });
  it("selected product changes sales trend, while leads remain distinct", () => {
    const data = fixture();
    expect(timelineValue(data.timeline[0], "purchases", "database")).toBe(2);
    expect(
      timelineValue(data.timeline[0], "purchases", "personal_matchmaking")
    ).toBe(0);
    expect(
      timelineValue(data.timeline[0], "leads", "personal_matchmaking")
    ).toBe(4);
    expect(productRows(data)).toHaveLength(BUSINESS_PRODUCTS.length);
    expect(
      productRows(data).find(row => row.key === "personal_matchmaking")
    ).toMatchObject({
      label: "קליק אישי",
      current: { purchases: 0, revenueAgorot: 0 },
    });
  });
  it("keeps new values unplotted with zero previous baseline but visible in the exact-values table", () => {
    const data = fixture();
    data.previousTimeline[0] = point("2026-11-01");
    const rows = alignTimeline(data, "purchases", "all", "relative");
    expect(rows[0].currentPlot).toBeNull();
    expect(rows[0].previousPlot).toBeNull();
    expect(rows[0].change).toBe("חדש");
    const html = renderToStaticMarkup(
      createElement(TrendChart, {
        report: data,
        metric: "purchases",
        product: "all",
        mode: "relative",
      })
    );
    expect(html).toContain("חדש");
    expect(html).not.toMatch(/Infinity|NaN/);
  });
});

describe("charts and measured journey", () => {
  it("blocks relative revenue trend with incomplete previous sales", () => {
    const data = fixture();
    data.quality.previousSalesComplete = false;
    const html = renderToStaticMarkup(
      createElement(TrendChart, {
        report: data,
        metric: "revenue",
        product: "all",
        mode: "relative",
      })
    );
    expect(html).toContain("אין בסיס היסטורי מלא להשוואת הכנסות באחוזים");
    expect(html).not.toContain("+140%");
  });
  it("renders every product including zero personal matchmaking and explicit relative denominators", () => {
    const html = renderToStaticMarkup(
      createElement(ProductChart, {
        report: fixture(),
        metric: "purchases",
        mode: "relative",
        selected: "personal_matchmaking",
      })
    );
    expect(html).toContain("קליק אישי");
    expect(html).toContain("מוצר נבחר");
    expect(html).toContain("מכנה החלק היחסי");
    expect(html).toContain("לא שיעור שינוי");
    expect(html).toContain("100%");
    expect(html).toContain("חלק קודם");
    expect(html).toContain("h-[560px]");
  });
  it("shows per-source current/prior and safe new-relative comparison", () => {
    const data = fixture();
    data.leadSources[0].previous = 0;
    const html = renderToStaticMarkup(
      createElement(LeadSources, { report: data, mode: "relative" })
    );
    expect(html).toContain("ישיר");
    expect(html).toContain("נוכחית 4 · קודמת 0");
    expect(html).toContain("חדש");
    expect(html).toContain("לא הוכחת השפעה שיווקית");
  });
  it("separates client success, confirmed business payments and historical event counts", () => {
    const html = renderToStaticMarkup(
      createElement(MeasuredJourney, { report: fixture() })
    );
    expect(html).toContain("הצלחת תשלום בצד הלקוח");
    expect(html).toContain("היא אינה תשלום מאושר");
    expect(html).toContain("אירועים היסטוריים בשיטה הישנה");
    expect(html).toContain("לא אנשים או ביקורים ייחודיים");
    expect(html).toContain("כדאי לבדוק");
    expect(html).not.toContain("הסיבה היא כפתור מקולקל");
    expect(html).not.toContain("PrivatePerson");
    expect(html).not.toContain("order-private-77");
    expect(html).toContain("/checkout");
    expect((html.match(/<details/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
  it("unavailable behavior is not shown as measured zero and retained pages are hidden", () => {
    const data = fixture();
    data.behavior.status = "unavailable";
    const html = renderToStaticMarkup(
      createElement(MeasuredJourney, { report: data })
    );
    expect(html).toContain("מקור מדידת ההתנהגות אינו זמין");
    expect(html).not.toContain("גלילה עמוקה</dt>");
    expect(html).not.toContain("PrivatePerson");
    expect(html).not.toContain("/checkout");
  });
  it("maps dynamic page paths to anonymous fixed labels, never echoes identifiers", () => {
    expect(anonymousPage("/checkout/123?name=PrivatePerson")).toEqual({
      label: "תשלום",
      path: "/checkout",
    });
    expect(anonymousPage("/members/PrivatePerson/123")).toEqual({
      label: "עמוד נוסף",
      path: null,
    });
    expect(anonymousPage("/personal-matchmaking?campaign=x")).toEqual({
      label: "קליק אישי",
      path: "/personal-matchmaking",
    });
    expect(anonymousPage("/")).toEqual({ label: "עמוד הבית", path: "/" });
  });
});
