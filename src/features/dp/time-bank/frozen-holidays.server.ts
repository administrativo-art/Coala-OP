import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { applyScheduledHoliday, monthTotals, type BankMonthRecord, type BankPolicy } from './core';

/** Usa a versão da política referenciada por cada dia, inclusive após o arquivamento. */
export async function withFrozenHolidays<T extends BankMonthRecord>(db: Firestore, month: T): Promise<T> {
  const ids = [...new Set(month.days.filter((day) => day.issues.includes('HOLIDAY_SCHEDULED') && day.policy)
    .map((day) => day.policy!.id))];
  if (!ids.length) return month;
  const docs = await db.getAll(...ids.map((id) => db.collection('dp_overtimePolicies').doc(id)));
  const policies = new Map(docs.filter((doc) => doc.exists).map((doc) => [doc.id, { ...doc.data(), id: doc.id } as BankPolicy]));
  const days = month.days.map((day) => applyScheduledHoliday(day, day.policy ? policies.get(day.policy.id) ?? null : null));
  return { ...month, days, totals: monthTotals(days) };
}
