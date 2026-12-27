import type { DateRange, ISODate } from "./types";

const DAY_MS = 86_400_000;

export function toISODate(date: Date): ISODate {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: ISODate, days: number): ISODate {
  return toISODate(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));
}

export function eachDay(range: DateRange): ISODate[] {
  const days: ISODate[] = [];
  for (let d = range.start; d <= range.end; d = addDays(d, 1)) days.push(d);
  return days;
}

export function rangeLength(range: DateRange): number {
  return eachDay(range).length;
}

/** The last `days` complete days, ending yesterday. */
export function lastNDays(days: number, today: Date = new Date()): DateRange {
  const end = addDays(toISODate(today), -1);
  return { start: addDays(end, -(days - 1)), end };
}

/** The equally long period right before `range`, for comparisons. */
export function previousPeriod(range: DateRange): DateRange {
  const length = rangeLength(range);
  return {
    start: addDays(range.start, -length),
    end: addDays(range.start, -1),
  };
}

export const RANGE_OPTIONS = [7, 14, 30, 90] as const;
export type RangeOption = (typeof RANGE_OPTIONS)[number];
