import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { conflictsWithCoverage, coverageInterval, coversUnavailableDates, DIARIST_AGENDA_LOOKBACK_MS, statusOnDate } from '../../src/features/dp/diarists/core';
import { diaristCoverageMutationSchema, diaristDirectoryMutationSchema, diaristDirectoryPostSchema } from '../../src/features/dp/diarists/schemas';

test('cadastro normaliza o CPF, aceita BRL decimal e rejeita entrada inválida', () => {
  const valid = { action: 'create', requestId: randomUUID(), profile: { fullName: ' Ana  Pessoa ', cpf: '529.982.247-25', defaultAmount: 142.33 } };
  const parsed = diaristDirectoryMutationSchema.parse(valid);
  assert.equal(parsed.action, 'create');
  assert.deepEqual(parsed.profile, { fullName: 'Ana Pessoa', cpf: '52998224725', defaultAmount: 142.33 });
  for (const invalid of [{ cpf: '000.000.000-00' }, { cpf: 'abc52998224725' }, { pixKey: 123 },
    { defaultAmount: 142.335 }, { defaultAmount: 'R$ 142,33' }, { fullName: 'Ana' },
    { availability: { from: '2028-02-29', to: '2028-02-28', reason: 'Férias' } }]) {
    assert.equal(diaristDirectoryMutationSchema.safeParse({ ...valid, profile: { ...valid.profile, ...invalid } }).success, false);
  }
});

test('lote bloqueia datas duplicadas, datas impossíveis e nomes ou horários enviados pelo cliente', () => {
  const base = { action: 'create', requestId: randomUUID(), diaristId: 'd1', shiftDefinitionId: 's1', reason: 'Cobertura de plantão' };
  assert.equal(diaristCoverageMutationSchema.safeParse({ ...base, dates: ['2028-02-29'] }).success, true);
  assert.equal(diaristCoverageMutationSchema.safeParse({ ...base, dates: ['2027-02-29'] }).success, false);
  assert.equal(diaristCoverageMutationSchema.safeParse({ ...base, dates: ['2028-02-29', '2028-02-29'] }).success, false);
  assert.equal(diaristCoverageMutationSchema.safeParse({ ...base, dates: ['2028-02-29'], startTime: '12:00', diaristName: 'Pessoa alheia' }).success, false);
});

test('turno noturno consulta a data seguinte e valida 11 horas no tempo absoluto entre unidades', () => {
  const first = coverageInterval('2028-01-01', '22:00', '02:00', 'America/Fortaleza');
  assert.equal(first.lastDate, '2028-01-02');
  const unavailable = { from: '2028-01-02', to: '2028-01-03', reason: 'Compromisso' };
  assert.equal(coversUnavailableDates(unavailable, '2028-01-01', first.lastDate), true);
  assert.equal(statusOnDate(true, unavailable, '2028-01-03'), 'unavailable');
  assert.equal(statusOnDate(true, unavailable, '2028-01-04'), 'active');
  assert.equal(statusOnDate(false, unavailable, '2028-01-03'), 'inactive');
  assert.equal(conflictsWithCoverage(first, coverageInterval('2028-01-02', '11:59', '18:00', 'America/Manaus')), true);
  assert.equal(conflictsWithCoverage(first, coverageInterval('2028-01-02', '12:00', '18:00', 'America/Manaus')), false);
});

test('noturno explícito preserva a virada de data com fim posterior ou igual ao início', () => {
  const zone = 'America/Fortaleza';
  const hour = 60 * 60 * 1000;
  const longer = coverageInterval('2028-01-31', '20:00', '21:00', zone, true);
  const equal = coverageInterval('2028-01-31', '20:00', '20:00', zone, true);
  assert.equal(longer.endAt - longer.startAt, 25 * hour);
  assert.equal(equal.endAt - equal.startAt, 24 * hour);
  assert.equal(longer.lastDate, '2028-02-01');
  const maximum = coverageInterval('2028-01-31', '00:00', '23:59', zone, true);
  const conflictBeyondOriginalWindow = coverageInterval('2028-02-02', '09:00', '10:00', zone);
  const afterRest = coverageInterval('2028-02-02', '10:59', '11:59', zone);
  assert.ok(conflictBeyondOriginalWindow.startAt - maximum.startAt > 48 * hour);
  assert.ok(conflictBeyondOriginalWindow.startAt - maximum.startAt < DIARIST_AGENDA_LOOKBACK_MS);
  assert.equal(conflictsWithCoverage(maximum, conflictBeyondOriginalWindow), true);
  assert.equal(conflictsWithCoverage(maximum, afterRest), false);
});

test('a consulta exata recebe somente a ação e um CPF canônico', () => {
  assert.deepEqual(diaristDirectoryPostSchema.parse({ action: 'lookup_cpf', cpf: '529.982.247-25' }),
    { action: 'lookup_cpf', cpf: '52998224725' });
  assert.equal(diaristDirectoryPostSchema.safeParse({ action: 'lookup_cpf', cpf: '529.982' }).success, false);
  assert.equal(diaristDirectoryPostSchema.safeParse({ action: 'lookup_cpf', cpf: '529.982.247-25', workspaceId: 'outro' }).success, false);
});
