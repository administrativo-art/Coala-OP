import assert from 'node:assert/strict';
import test from 'node:test';
import type { Firestore } from 'firebase-admin/firestore';

import { regionalPaymentDeadline } from '../../src/features/dp/payroll-cycle/finance.server';

function database(holidays: Record<string, string[]>) {
  const docs = (items: Record<string, unknown>[]) => ({ docs: items.map((item) => ({ get: (key: string) => item[key] })) });
  const schedules = { where: () => schedules, select: () => schedules, get: async () => docs(Object.keys(holidays).map((id) => ({ calendarId: id }))) };
  return { collection: (name: string) => name === 'dp_schedules' ? schedules : { doc: (id: string) => ({
    collection: () => ({ limit: () => ({ get: async () => docs(holidays[id].map((date) => ({ date, type: 'municipal' }))) }) }),
  }) } } as unknown as Firestore;
}

const cycle = { competence: '2027-06', unitIds: ['u'] };

test('feriado de um calendário não atrasa o prazo de quem usa outro', async () => {
  assert.equal(await regionalPaymentDeadline(database({ a: ['2027-07-02'] }), cycle), '2027-07-07');
  assert.equal(await regionalPaymentDeadline(database({ a: ['2027-07-02'], b: [] }), cycle), '2027-07-06');
  assert.equal(await regionalPaymentDeadline(database({}), cycle), '2027-07-06');
  assert.equal(await regionalPaymentDeadline(database({ a: ['2027-07-02'], '': [] }), cycle), '2027-07-06');
});
