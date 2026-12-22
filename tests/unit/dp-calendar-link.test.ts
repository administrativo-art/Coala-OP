import assert from 'node:assert/strict';
import test from 'node:test';

import { organizationCalendar, planCalendarLinks, unitOrganizationId } from '../../src/lib/dp-calendar-link';

const calendars = [
  { id: 'a2026', name: 'A', year: '2026', organizationIds: ['r1', 'r2'] },
  { id: 'b2026', name: 'B', year: 2026 },
  { id: 'a2027', name: 'C', year: 2027, organizationIds: ['r1'] },
];

test('a organização do grupo vale antes da unidade', () => {
  const groups = [{ id: 'g', organizationId: 'r2' }];
  assert.equal(unitOrganizationId({ organizationId: 'r1', groupId: 'g' }, groups), 'r2');
  assert.equal(unitOrganizationId({ organizationId: 'r1' }, groups), 'r1');
  assert.equal(unitOrganizationId({ groupId: 'x' }, groups), undefined);
});

test('escolhe o calendário pelo ano, mesmo gravado como texto', () => {
  assert.equal(organizationCalendar(calendars, 'r1', 2026)?.id, 'a2026');
  assert.equal(organizationCalendar(calendars, 'r1', 2027)?.id, 'a2027');
  assert.equal(organizationCalendar(calendars, 'r2', 2027), undefined);
  assert.equal(organizationCalendar(calendars, undefined, 2027), undefined);
});

test('trocar de calendário tira a organização do anterior, só no mesmo ano, com ano numérico', () => {
  assert.deepEqual(planCalendarLinks(calendars, 'b2026', ['r1'], '2026'), [
    { id: 'b2026', organizationIds: ['r1'], year: 2026 },
    { id: 'a2026', organizationIds: ['r2'], year: 2026 },
  ]);
});
