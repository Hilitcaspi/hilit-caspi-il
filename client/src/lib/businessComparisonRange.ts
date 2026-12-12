import {
  addCalendarDays,
  endOfIsraelCalendarDate,
  formatIsraelCalendarDate,
  parseIsraelCalendarDate,
} from "./dashboardDateRange";

export type ComparisonMode = "previous_period" | "previous_month" | "custom";

export function shiftCalendarMonth(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Inputs and outputs are inclusive like the existing Dashboard date controls. */
export function comparisonRange(
  startDate: number,
  endDate: number,
  mode: Exclude<ComparisonMode, "custom">
) {
  if (mode === "previous_period") {
    const duration = endDate - startDate + 1;
    return { startDate: startDate - duration, endDate: startDate - 1 };
  }
  const startKey = formatIsraelCalendarDate(startDate);
  const endKey = formatIsraelCalendarDate(endDate);
  const shiftedStart = shiftCalendarMonth(startKey, -1);
  const shiftedEnd = shiftCalendarMonth(endKey, -1);
  const elapsed = endDate - parseIsraelCalendarDate(endKey);
  const fullDay = endDate === endOfIsraelCalendarDate(endKey);
  const range = {
    startDate: parseIsraelCalendarDate(shiftedStart),
    endDate: fullDay
      ? endOfIsraelCalendarDate(shiftedEnd)
      : Math.min(
          parseIsraelCalendarDate(shiftedEnd) + elapsed,
          endOfIsraelCalendarDate(shiftedEnd)
        ),
  };
  // Long ranges shifted by a month can overlap. Keep the comparison disjoint.
  if (range.endDate >= startDate)
    return comparisonRange(startDate, endDate, "previous_period");
  return range;
}

export function monthRange(date: number, offset: number) {
  const key = formatIsraelCalendarDate(date);
  const first = shiftCalendarMonth(`${key.slice(0, 7)}-01`, offset);
  const next = shiftCalendarMonth(first, 1);
  return {
    startDate: parseIsraelCalendarDate(first),
    endDate: endOfIsraelCalendarDate(addCalendarDays(next, -1)),
  };
}

export function validBusinessRanges(
  start: number,
  end: number,
  previousStart: number,
  previousEnd: number
) {
  const max = 366 * 86_400_000;
  return (
    [start, end, previousStart, previousEnd].every(Number.isSafeInteger) &&
    end >= start &&
    previousEnd >= previousStart &&
    end - start < max &&
    previousEnd - previousStart < max &&
    (previousEnd < start || end < previousStart)
  );
}
