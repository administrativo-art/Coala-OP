import { isCivilDate } from '@/features/dp/employment-reference/resolve';

const timestamp = /^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,9}))?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/;

export function ownerPayrollPaidAt(status: string, value: unknown): string | null {
  if (status !== 'paid' || typeof value !== 'string') return null;
  if (isCivilDate(value)) return value;
  const match = timestamp.exec(value);
  if (!match) return null;
  const [, date, hour, minute, second, fraction = '', offset] = match;
  if (!isCivilDate(date)) return null;
  if (!offset) return date;
  const zone = offset.length === 5 ? `${offset.slice(0, 3)}:${offset.slice(3)}` : offset;
  const instant = new Date(`${date}T${hour}:${minute}:${second}.${fraction.slice(0, 3).padEnd(3, '0')}${zone}`).toISOString();
  if (!isCivilDate(instant.slice(0, 10))) return null;
  return fraction.length > 3 ? instant.slice(0, -1) + fraction.slice(3) + 'Z' : instant;
}
