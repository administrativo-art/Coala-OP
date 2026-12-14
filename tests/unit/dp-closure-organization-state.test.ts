import assert from 'node:assert/strict';
import test from 'node:test';

import { dayMask, maskCovers, monthDates, organizationLockOn, personDaysLock } from '../../src/features/dp/time-adjustments/closure-organization-state';
import { mergePersonParts, personPart } from '../../src/features/dp/time-adjustments/organization-closure-core';
import { normalizeClosurePerson, type ClosurePerson } from '../../src/features/dp/time-adjustments/closure-core';

const frozen = { 'ana': dayMask(['2026-11-01', '2026-11-02']) };
const entries = { 'org:a': { status: 'closed' as const, version: 2, frozenDays: frozen }, 'org:b': { status: 'open' as const, version: 1 } };

test('máscara marca só os dias pedidos e o mês tem os dias certos', () => {
  assert.equal(dayMask(['2026-11-01', '2026-11-30']).length, 31);
  assert.equal(maskCovers(frozen.ana, '2026-11-02'), true);
  assert.equal(maskCovers(frozen.ana, '2026-11-03'), false);
  assert.equal(monthDates('2028-02').length, 29);
});

test('o dia congelado trava mesmo com o cadastro apontando para organização aberta', () => {
  assert.equal(organizationLockOn(entries, 'ana', '2026-11-01', 'org:b')?.version, 2);
  assert.equal(organizationLockOn(entries, 'ana', '2026-11-03', 'org:b'), null);
});

test('trava retroativa vale para a organização atual, e sem organização resolvida trava', () => {
  assert.equal(organizationLockOn(entries, 'bia', '2026-11-10', 'org:a')?.version, 2);
  assert.equal(organizationLockOn(entries, 'bia', '2026-11-10', 'org:b'), null);
  assert.equal(organizationLockOn(entries, 'bia', '2026-11-10', undefined)?.version, 2);
  assert.equal(organizationLockOn({ 'org:b': { status: 'open' } }, 'bia', '2026-11-10', undefined), null);
  assert.equal(organizationLockOn({ 'org:a': { status: 'closing' } }, 'bia', '2026-11-10', 'org:a')?.status, 'closing');
});

test('o fechamento geral continua valendo para todos, com a versão gravada', () => {
  assert.deepEqual(personDaysLock({ status: 'closed', version: 3 }, 'ana', ['2026-11-01'], () => undefined), { closed: true, version: 3 });
  assert.deepEqual(personDaysLock({ status: 'open', version: 3 }, 'ana', ['2026-11-01'], () => undefined), { closed: false, version: 3 });
  assert.deepEqual(personDaysLock({}, 'ana', ['2026-11-01'], () => undefined), { closed: false, version: undefined });
});

test('mês inteiro trava se qualquer dia estiver travado; reaberta, a versão é a da organização da pessoa', () => {
  const document = { status: 'open', organizations: entries };
  assert.deepEqual(personDaysLock(document, 'ana', monthDates('2026-11'), () => 'org:b'), { closed: true, version: 2 });
  assert.deepEqual(personDaysLock(document, 'bia', monthDates('2026-11'), () => 'org:b'), { closed: false, version: 1 });
});

test('o recorte separa os dias e a reunião não duplica o pedido que cruza a troca', () => {
  const absence = { id: 'aus', startDate: '2026-11-14', endDate: '2026-11-17' };
  const person = { uid: 'ana', name: 'Ana', absences: [absence], shiftSwaps: [{ id: 't', date: '2026-11-20' }],
    adjustments: [{ id: 'x', workDate: '2026-11-05' }, { id: 'y', workDate: '2026-11-25' }],
    overtimeDecisions: { '2026-11-05': { date: '2026-11-05' }, '2026-11-25': { date: '2026-11-25' } } } as unknown as ClosurePerson;
  const days = monthDates('2026-11');
  const first = personPart(person, dayMask(days.slice(0, 15)), '2026-11');
  const second = personPart(person, dayMask(days.slice(15)), '2026-11');
  assert.deepEqual(first.adjustments.map((item) => item.id), ['x']);
  assert.deepEqual(first.shiftSwaps, []);
  assert.deepEqual(Object.keys(second.overtimeDecisions ?? {}), ['2026-11-25']);
  assert.equal(first.absences.length + second.absences.length, 2);
  const whole = mergePersonParts([{ ...first, appliedAlertReviews: ['f1'], breakReviewDates: ['2026-11-05'] }, second]);
  assert.deepEqual(whole.adjustments.map((item) => item.id), ['x', 'y']);
  assert.equal(whole.absences.length, 1);
  assert.deepEqual(Object.keys(whole.overtimeDecisions ?? {}).sort(), ['2026-11-05', '2026-11-25']);
  assert.deepEqual(whole.appliedAlertReviews, ['f1']);
  assert.deepEqual(whole.breakReviewDates, ['2026-11-05']);
});

test('quem ficou fora da equipe tem os dias travados, e a cópia da parte não sai com a declaração', () => {
  const entry = { 'org:a': { status: 'closed' as const, version: 1, lockedDays: frozen } };
  assert.equal(organizationLockOn(entry, 'ana', '2026-11-02', 'org:b')?.version, 1);
  const stored = { uid: 'ana', name: 'Ana', adjustments: [], absences: [], shiftSwaps: [], completes: true,
    part: { uid: 'ana', overtimeDecisions: { '2026-11-02': {} } } } as unknown as ClosurePerson;
  assert.equal(JSON.stringify(normalizeClosurePerson(stored)).includes('overtimeDecisions'), false);
});

test('depois de reabrir, a versão vem dos dias congelados mesmo sem ler o cadastro', () => {
  const document = { status: 'open', organizations: { 'org:a': { status: 'open' as const, version: 4, frozenDays: frozen } } };
  assert.deepEqual(personDaysLock(document, 'ana', ['2026-11-01'], () => undefined), { closed: false, version: 4 });
  assert.deepEqual(personDaysLock(document, 'ana', ['2026-11-20'], () => undefined), { closed: false, version: undefined });
});
