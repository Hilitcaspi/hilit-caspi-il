import { describe, expect, it } from "vitest";
import { comparisonRange, monthRange, shiftCalendarMonth, validBusinessRanges } from "../client/src/lib/businessComparisonRange";
import { endOfIsraelCalendarDate, formatIsraelCalendarDate, parseIsraelCalendarDate } from "../client/src/lib/dashboardDateRange";

describe("business dashboard comparison controls", () => {
  it("uses disjoint inclusive periods of precisely the same duration", () => {
    const start = parseIsraelCalendarDate("2026-12-12"), end = start + 12 * 3600000;
    const previous = comparisonRange(start, end, "previous_period");
    expect(previous.endDate).toBe(start - 1);
    expect(previous.endDate - previous.startDate).toBe(end - start);
    expect(validBusinessRanges(start, end, previous.startDate, previous.endDate)).toBe(true);
  });
  it("clamps unavailable month dates instead of rolling into March", () => {
    expect(shiftCalendarMonth("2026-03-31", -1)).toBe("2026-02-28");
    expect(shiftCalendarMonth("2028-03-31", -1)).toBe("2028-02-29");
    expect(shiftCalendarMonth("2026-01-12", -1)).toBe("2025-12-12");
  });
  it("compares month to date with the same prior dates", () => {
    const previous = comparisonRange(parseIsraelCalendarDate("2026-12-01"), endOfIsraelCalendarDate("2026-12-12"), "previous_month");
    expect(formatIsraelCalendarDate(previous.startDate)).toBe("2026-11-01");
    expect(previous.endDate).toBe(endOfIsraelCalendarDate("2026-11-12"));
  });
  it("full previous month does not include one instant from the next", () => {
    const range = monthRange(parseIsraelCalendarDate("2026-12-12"), -1);
    expect(range.startDate).toBe(parseIsraelCalendarDate("2026-11-01"));
    expect(range.endDate + 1).toBe(parseIsraelCalendarDate("2026-12-01"));
  });
  it("long ranges fall back to nonoverlapping equal comparison", () => {
    const start = parseIsraelCalendarDate("2026-01-01"), end = endOfIsraelCalendarDate("2026-12-12");
    const previous = comparisonRange(start, end, "previous_month");
    expect(previous.endDate).toBe(start - 1);
  });
  it("rejects reversed, overlapping, too large and invalid ranges", () => {
    expect(validBusinessRanges(100, 90, 1, 20)).toBe(false);
    expect(validBusinessRanges(100, 200, 150, 250)).toBe(false);
    expect(validBusinessRanges(NaN, 200, 1, 20)).toBe(false);
    expect(validBusinessRanges(100, 100 + 367 * 86400000, 1, 20)).toBe(false);
    expect(validBusinessRanges(100, 200, 1, 99)).toBe(true);
  });
});
