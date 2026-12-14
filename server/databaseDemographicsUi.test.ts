import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/trpc", () => ({
  trpc: { matchmaking: { getDatabaseDemographics: { useQuery: mocks.query } } },
}));
vi.mock("./db", () => ({
  getDb: () => {
    throw new Error("No DB calls in UI tests");
  },
}));
import DatabaseDemographicsPanel from "../client/src/components/DatabaseDemographicsPanel";
import { aggregateDatabaseDemographics } from "./databaseDemographics";

const snapshot = aggregateDatabaseDemographics(
  [
    {
      isActive: true,
      isPaid: true,
      isSeed: false,
      gender: "female",
      age: 35,
      height: 170,
      city: "Tel Aviv",
      maritalStatus: "single",
      dnaType: "anchor",
      education: "master",
      religiosity: "secular",
      shomerShabbat: false,
    },
    {
      isActive: true,
      isPaid: true,
      isSeed: false,
      gender: "male",
      age: null,
      height: null,
      city: null,
      maritalStatus: null,
      dnaType: null,
      education: null,
      religiosity: null,
      shomerShabbat: null,
    },
  ],
  { regions: [] },
  Date.UTC(2026, 11, 14, 10, 30)
);
function render(overrides: Record<string, unknown> = {}) {
  mocks.query.mockReturnValue({
    data: snapshot,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  });
  return renderToStaticMarkup(React.createElement(DatabaseDemographicsPanel));
}
beforeEach(() => vi.clearAllMocks());

describe("rendered database demographics panel", () => {
  it("renders successful summary counts, age-gender table, readable percent bars and export control", () => {
    const html = render();
    for (const text of [
      "דמוגרפיה והרכב חברי המאגר",
      "קבוצות גיל לפי מגדר",
      "אזורי מגורים",
      "מצב משפחתי",
      "סגנון DNA",
      "השכלה",
      "דתיות",
      "שמירת שבת",
      "ייצוא סיכום CSV",
      "50%",
      "שעון ישראל",
    ])
      expect(html).toContain(text);
    expect(html).toContain("<table");
    expect(html).toContain('role="img"');
    expect(html).not.toContain("Tel Aviv");
    expect(html).toContain("חברי מאגר פעילים ששילמו, ללא פרופילי דמה");
    expect(html).toContain("לא מושפעים ממסנני התאריכים");
  });
  it("uses separate applied filters and stable query options; no automatic per-keystroke polling", () => {
    render();
    expect(mocks.query).toHaveBeenCalledWith(
      { regions: [] },
      {
        staleTime: 60_000,
        refetchOnWindowFocus: false,
        retry: false,
        placeholderData: undefined,
      }
    );
    const source = readFileSync(
      new URL(
        "../client/src/components/DatabaseDemographicsPanel.tsx",
        import.meta.url
      ),
      "utf8"
    );
    expect(source).toContain("useQuery(applied,");
    expect(source).not.toContain("useQuery(draft");
    expect(source).not.toContain("keepPreviousData");
    expect(source).not.toContain("refetchInterval");
  });
  it("hides stale successful data during fetch, showing status instead of old counts", () => {
    const html = render({ isFetching: true });
    expect(html).toContain('role="status"');
    expect(html).toContain("מחשב תמונת מצב מלאה");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("תמונת מצב חושבה");
    expect(html).toContain('disabled=""');
  });
  it("does not turn an error into zeros or expose raw server/SQL errors or stale data", () => {
    const html = render({ error: new Error("SQL_PRIVATE_ERROR@example.test") });
    expect(html).toContain('role="alert"');
    expect(html).toContain("לא מוצגים אפסים או נתונים קודמים");
    expect(html).not.toContain("SQL_PRIVATE_ERROR");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("תמונת מצב חושבה");
  });
  it("clearly distinguishes a successful empty inventory from errors", () => {
    const html = render({
      data: aggregateDatabaseDemographics(
        [],
        { regions: [] },
        snapshot.calculatedAt
      ),
    });
    expect(html).toContain("אין כרגע חברים באוכלוסיית הבסיס");
    expect(html).toContain("<table");
    expect(html).not.toContain('role="alert"');
  });
  it("renders collapsible combined filters, explicit unknowns, multi-select regions, Apply and Reset", () => {
    const html = render();
    expect(html).toContain("<details");
    for (const text of [
      "מסננים משולבים",
      "החלת מסננים",
      "איפוס מסננים",
      "גיל מינימלי",
      "גיל מקסימלי",
      "גובה מינימלי",
      "גובה מקסימלי",
      "מסננים שהוחלו",
      "לא ידוע או לא תקין",
    ])
      expect(html).toContain(text);
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(4);
    expect((html.match(/type="number"/g) ?? []).length).toBe(4);
    expect(html).toContain('aria-label="מגדר"');
    expect(html).toContain('aria-label="דתיות"');
    expect(html).toContain('aria-label="השכלה"');
    expect(html).toContain('dir="rtl"');
  });
  it("keeps the existing dashboard and its date filters intact, inserting the panel independently", () => {
    const dashboard = readFileSync(
      new URL("../client/src/pages/MatchmakingDashboard.tsx", import.meta.url),
      "utf8"
    );
    expect(dashboard).toContain("<DatabaseDemographicsPanel />");
    expect(dashboard).not.toContain("<DatabaseDemographicsPanel dateRange");
    for (const section of [
      "getDashboardData.useQuery",
      "DATE_PRESETS",
      "OutcomeSegmentsSection",
      "OperationsSection",
      "PlusPilotAdminSection",
      "MarketingMessageLibrary",
    ])
      expect(dashboard).toContain(section);
  });
});
