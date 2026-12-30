import { zonedFiscalTimestamp } from '@/features/dp/time-adjustments/core';
import { repPDateInZone } from '@/features/dp/rep-p/time-zones';
import type { DiaristAvailability, DiaristStatus } from './types';

export const DIARIST_NAMESPACE = 'main.diarists' as const;
export const COVERAGE_DEFAULT_TIME_ZONE = 'America/Fortaleza';
const HOUR_MS = 60 * 60 * 1000;
export const DIARIST_REST_MS = 11 * HOUR_MS;
// An explicit overnight shift can reach 47h59 on the civil clock. Allow for offset changes.
export const DIARIST_MAX_SHIFT_MS = 50 * HOUR_MS;
export const DIARIST_AGENDA_LOOKBACK_MS = DIARIST_MAX_SHIFT_MS + DIARIST_REST_MS;

type Interval = { startAt: number; endAt: number };

function followingDate(date: string) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export function coverageInterval(date: string, start: string, end: string, zone: string, overnight = false) {
  const endDate = overnight || end < start ? followingDate(date) : date;
  const startAt = Date.parse(zonedFiscalTimestamp(date, start, zone));
  const endAt = Date.parse(zonedFiscalTimestamp(endDate, end, zone));
  const lastDate = repPDateInZone(zone, new Date(endAt - 1));
  return { startAt, endAt, lastDate };
}

export function conflictsWithCoverage(left: Interval, right: Interval) {
  return left.startAt < right.endAt + DIARIST_REST_MS
    && right.startAt < left.endAt + DIARIST_REST_MS;
}

export function coversUnavailableDates(availability: DiaristAvailability | null, from: string, to = from) {
  return Boolean(availability && availability.from <= to && availability.to >= from);
}

export function statusOnDate(active: boolean, availability: DiaristAvailability | null, date: string): DiaristStatus {
  if (!active) return 'inactive';
  return coversUnavailableDates(availability, date) ? 'unavailable' : 'active';
}
