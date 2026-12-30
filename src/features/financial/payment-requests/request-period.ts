import { financialDateKey } from "./timeline";

export function shiftRequestDate(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function recentRequestPeriod(now = new Date()) {
  const dateTo = financialDateKey(now);
  return { dateFrom: shiftRequestDate(dateTo, -29), dateTo };
}

export function requestPeriodBounds(from: string, to: string) {
  return {
    start: new Date(`${from}T00:00:00-03:00`).toISOString(),
    end: new Date(`${shiftRequestDate(to, 1)}T00:00:00-03:00`).toISOString(),
  };
}
