import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) =>
  readFileSync(resolve(process.cwd(), file), "utf8");
const dashboardSource = read("client/src/pages/Dashboard.tsx");
const detailedSource = read("client/src/components/DashboardDetailPanels.tsx");
const tableSource = read("client/src/components/SalesSourcesTable.tsx");
const serviceSource = read("server/salesIntelligence.ts");
const routerSource = read("server/dashboardRouter.ts");

describe("restored dashboard presentation", () => {
  it("keeps the business overview primary and preserves the prior detailed reports", () => {
    expect(dashboardSource).toContain("דשבורד שיווק ומכירות");
    expect(dashboardSource).toContain("BusinessDashboardPanel");
    expect(dashboardSource).toContain("Google, YouTube ואורגני");
    expect(detailedSource).toContain("דמוגרפיה: מצבה כיום");
    expect(detailedSource).toContain("Meta Ads — תקציב ותוצאות מדווחות");
    // The traffic block now labels event counts, not attributable SEO visits.
    expect(detailedSource).toContain("אירועי פעילות באתר");
    expect(dashboardSource).not.toContain('id="campaign-journey"');
    expect(dashboardSource).not.toContain("campaignJourney.useQuery");
    expect(dashboardSource).not.toContain("שתי עדשות שיוך");
  });
  it("shows a three-full-day choice, refresh and a simple row per purchase", () => {
    expect(dashboardSource).toContain('label: "3 ימים מלאים"');
    expect(dashboardSource).toContain("setRefreshedAt(Date.now())");
    expect(detailedSource).toContain("SalesSourcesTable");
    for (const label of [
      "מאיפה הגיעה כל רכישה",
      "רוכש",
      "מוצר",
      "סכום",
      "מסלול הרכישה",
      "המקור הראשוני",
      "סיכום רכישות לפי מקור",
    ])
      expect(tableSource).toContain(label);
    expect(tableSource).toContain("sale.closing.channel");
    expect(tableSource).toContain("sale.acquisition.campaign");
    expect(tableSource).toContain('timeZone: "Asia/Jerusalem"');
    expect(tableSource).not.toMatch(/sale\.email\b/);
  });
  it("keeps included income and review rows on one shared source", () => {
    expect(dashboardSource).toContain(
      "trpc.dashboard.businessOverview.useQuery"
    );
    expect(detailedSource).toContain(
      "trpc.dashboard.salesIntelligence.useQuery"
    );
    expect(detailedSource).toMatch(
      /\(intelligence\.data\?\.summary\.includedRevenueAgorot\s*\|\|\s*0\)\s*\/\s*100/
    );
    expect(detailedSource).toContain("intelligence.data.channels.map");
    expect(tableSource).toContain(
      "בדיקת התשלום מול Grow נפרדת מזיהוי מקור ההגעה"
    );
    expect(tableSource).toContain("מודל האתר אינו זהה לייחוס ב־Ads Manager");
    expect(dashboardSource).not.toContain("Grow מאומת");
  });
  it("keeps names opt-in behind the staff route and out of automatic digests", () => {
    const route = routerSource.slice(
      routerSource.indexOf("salesIntelligence: teamProcedure"),
      routerSource.indexOf("profitAndLoss: teamProcedure")
    );
    expect(route.indexOf("guardAdmin(ctx)")).toBeLessThan(
      route.indexOf("includeBuyerNames: true")
    );
    expect(serviceSource).toContain("includeBuyerNames = false");
    expect(serviceSource).toContain("includeBuyerNames ? { buyerName:");
    expect(read("server/dailyReportService.ts")).not.toContain(
      "includeBuyerNames: true"
    );
    expect(read("server/salesDailyDigest.ts")).not.toContain("buyerName");
  });
  it("does not restore sending buttons or contradictory revenue figures", () => {
    expect(dashboardSource).not.toContain("sendWeeklyReport");
    expect(dashboardSource).not.toContain("sendCompletionSms");
    expect(detailedSource).toContain("expensesOnly");
    expect(dashboardSource).toContain("<details");
  });
});

describe("product selector and understandable evidence", () => {
  it("shares product-filtered rows between summary and purchase list", () => {
    expect(tableSource).toContain(
      "useState<SalesProductFilter>(DEFAULT_SALES_PRODUCT)"
    );
    expect(tableSource).toContain("summarizeSalesSources(scopedSales, lens)");
    expect(tableSource).toContain("summarizeProductSales(scopedSales)");
    expect(tableSource).toContain("[...scopedSales].reverse()");
    expect(tableSource).not.toContain("data.summary.includedCount");
    expect(tableSource).toContain("בחירת מוצר ברכישות");
    expect(tableSource).toContain("setSelectedGroup(null)");
  });
  it("defaults to closing and uses one explicit lens for cards, filters and rows", () => {
    expect(tableSource).toContain(
      "useState<SalesSourceLens>(DEFAULT_SALES_SOURCE_LENS)"
    );
    expect(tableSource).toContain("salesSourceForLens(sale, lens)");
    expect(tableSource).toContain("summarizeSalesSources(scopedSales, lens)");
    expect(tableSource).toContain("SourceBadge sale={sale} lens={lens}");
    expect(tableSource).toContain("SALES_SOURCE_LENSES[lens]");
    expect(tableSource).not.toContain(
      'journey.emailClosed ? "email" : journey.group'
    );
  });
  it("labels a consistent day or period and does not expose stale totals on failure", () => {
    expect(tableSource).toContain('useState<"day" | "period">("day")');
    expect(tableSource).toContain(
      'timeScope === "day" ? productDays.visible : productSales'
    );
    expect(tableSource).toContain(
      'timeScope === "period" && dayRows.older.length > 0'
    );
    expect(tableSource).toContain("!loading && !error ? data : undefined");
    expect(tableSource).toContain("SALES_SOURCE_TAG_NOTE");
    expect(tableSource).not.toContain("salesSourceJourney(sale)");
  });
  it("hides raw tags behind a second expansion and does not invent acquisition", () => {
    expect(tableSource).toContain("פרטי המדידה (לפי הצורך)");
    expect(tableSource).toContain("explainSalesSourceEvidence(sale)");
    expect(tableSource).toContain("זה לא ערוץ נוסף");
    expect(tableSource).not.toContain("ראיית המקור:");
  });
});
