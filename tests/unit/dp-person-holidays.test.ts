import assert from 'node:assert/strict';
import test from 'node:test';

import { personHolidays } from '../../src/lib/dp-person-holidays';

const holidays = new Map([
  ['slz', new Set(['2027-06-29', '2027-07-28'])],
  ['outra', new Set(['2027-07-28', '2027-06-15'])],
]);
const schedules = new Map([['s-slz', 'slz'], ['s-outra', 'outra']]);

test('a pessoa só recebe o feriado do calendário das próprias escalas', () => {
  assert.deepEqual(personHolidays(holidays, schedules, [{ date: '2027-06-01', scheduleId: 's-slz' }]), ['2027-06-29', '2027-07-28']);
  assert.deepEqual(personHolidays(holidays, schedules, [{ date: '2027-06-01', scheduleId: 's-outra' }]), ['2027-06-15', '2027-07-28']);
});

test('quem trabalha nas duas segue o calendário do turno do dia', () => {
  const result = personHolidays(holidays, schedules, [
    { date: '2027-06-15', scheduleId: 's-slz' }, { date: '2027-06-29', scheduleId: 's-slz' },
  ]);
  assert.deepEqual(result, ['2027-06-29', '2027-07-28']);
  assert.ok(!personHolidays(holidays, schedules, [
    { date: '2027-06-15', scheduleId: 's-slz' }, { date: '2027-06-20', scheduleId: 's-outra' },
  ]).includes('2027-06-15'));
});

test('sem escala própria, só o feriado comum a todos', () => {
  assert.deepEqual(personHolidays(holidays, schedules, []), ['2027-07-28']);
  assert.deepEqual(personHolidays(new Map(), schedules, []), []);
});

test('dia sem turno de quem atua em duas escalas considera os calendários das duas', () => {
  assert.ok(personHolidays(holidays, schedules, [
    { date: '2027-06-16', scheduleId: 's-slz' }, { date: '2027-06-20', scheduleId: 's-outra' },
  ]).includes('2027-06-29'));
});
