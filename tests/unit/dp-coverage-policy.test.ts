import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { coverageResolutionField, dpCoverageDecision, isCoveragePolicyActive } from '../../src/lib/dp-coverage-policy';
import { parsePersonFlexPeriod, personFlexActiveOn } from '../../src/lib/dp-person-flex';
import { buildDPShiftReference } from '../../src/lib/dp-shift-reference';
import { updateJourneySchema } from '../../src/features/dp/time-config/schemas';
import type { DPJourney } from '../../src/types';

const LIDER = 'AY7PsLQaQbanA8OAjOwG';
const journey = {
  id: 'j40', lineageId: 'l40', version: 2, name: 'Jornada 40h | 8h diárias', validFrom: '2026-12-01',
  weeklyMinutes: 2400, cycleLengthDays: 7, days: [{ dayIndex: 1, plannedMinutes: 480, isRestDay: false }],
  useDefinedShiftWhenShorter: true, toleranceMinutes: 5,
  // Dado antigo, por cargo/função: fica guardado nas versões publicadas, mas não decide mais (01/12/2026).
  coveragePolicy: { jobRoleIds: [], jobFunctionIds: [LIDER] },
} as unknown as DPJourney;
const base = { collaboratorId: 'euclid', resolvedBy: 'company' as const, definition: null, executionUnitId: 'tirirical',
  date: '2026-12-01', startTime: '09:00', endTime: '15:15', capturedAt: '2026-11-25T12:00:00.000Z' };

describe('Vigência por pessoa (cobertura e entre unidades)', () => {
  it('vale de validFrom até validTo, inclusive; sem fim, vale daí em diante; formato ruim = desligado', () => {
    const period = { validFrom: '2026-12-01', validTo: '2026-12-31' };
    assert.equal(personFlexActiveOn(period, '2026-11-30'), false);
    assert.equal(personFlexActiveOn(period, '2026-12-01'), true);
    assert.equal(personFlexActiveOn(period, '2026-12-31'), true);
    assert.equal(personFlexActiveOn(period, '2027-01-01'), false);
    assert.equal(personFlexActiveOn({ validFrom: '2026-12-01' }, '2030-01-01'), true);
    for (const bad of [null, undefined, {}, { validFrom: 'ontem' }, 'x', 7]) assert.equal(personFlexActiveOn(bad, '2026-12-01'), false);
  });

  it('valida o que o cadastro envia: null desliga; datas reais; fim não antes do início; sem campos estranhos', () => {
    assert.equal(parsePersonFlexPeriod(null, 'X'), null);
    assert.equal(parsePersonFlexPeriod(undefined, 'X'), null);
    assert.deepEqual(parsePersonFlexPeriod({ validFrom: '2026-12-01', validTo: '' }, 'X'), { validFrom: '2026-12-01' });
    assert.deepEqual(parsePersonFlexPeriod({ validFrom: '2026-12-01', validTo: '2026-12-10' }, 'X'), { validFrom: '2026-12-01', validTo: '2026-12-10' });
    for (const bad of [{ validFrom: '2026-02-30' }, { validFrom: '2026-12-10', validTo: '2026-12-01' }, { validFrom: '2026-12-01', extra: 1 }, [], 'x', {}]) {
      assert.throws(() => parsePersonFlexPeriod(bad, 'X'), Error, JSON.stringify(bad));
    }
  });
});

describe('Política de jornada de cobertura, por pessoa', () => {
  it('só entra quem tem o período no cadastro, na data do turno; cargo e função não decidem mais', () => {
    const person = { coveragePeriod: { validFrom: '2026-12-01' } };
    assert.deepEqual(dpCoverageDecision(journey, person, '2026-12-02'), { applies: true, matchedBy: 'person', journeyId: 'j40', journeyVersion: 2 });
    assert.equal(dpCoverageDecision(journey, person, '2026-11-30'), null);
    assert.equal(dpCoverageDecision(journey, { coveragePeriod: null }, '2026-12-02'), null);
    // O dado antigo de função não faz ninguém entrar.
    assert.equal(dpCoverageDecision(journey, { jobFunctionIds: [LIDER] } as never, '2026-12-02'), null);
  });

  it('sem "Usar o expediente definido no turno" a política fica inativa, mesmo com período na pessoa', () => {
    const off = { ...journey, useDefinedShiftWhenShorter: false };
    assert.equal(isCoveragePolicyActive(off), false);
    assert.equal(dpCoverageDecision(off, { coveragePeriod: { validFrom: '2026-12-01' } }, '2026-12-02'), null);
  });

  it('congela cobertura e "entre unidades" na referência do turno, sem mudar a forma das antigas', () => {
    const leader = buildDPShiftReference({ ...base, journey, user: { coveragePeriod: { validFrom: '2026-12-01' }, crossUnitPeriod: { validFrom: '2026-12-01', validTo: '2026-12-31' } } });
    assert.equal(leader.coverage?.matchedBy, 'person');
    assert.equal(leader.crossUnit, true);
    assert.deepEqual(coverageResolutionField(leader), { coverage: leader.coverage, crossUnit: true });

    const attendant = buildDPShiftReference({ ...base, journey, user: {} });
    assert.equal('coverage' in attendant, false);
    assert.equal('crossUnit' in attendant, false);
    assert.deepEqual(coverageResolutionField(attendant), {});

    const outside = buildDPShiftReference({ ...base, date: '2027-01-05', journey, user: { crossUnitPeriod: { validFrom: '2026-12-01', validTo: '2026-12-31' } } });
    assert.equal('crossUnit' in outside, false);
  });

  it('o cadastro da jornada ainda aceita limpar o campo antigo com null', () => {
    assert.equal(updateJourneySchema.safeParse({ action: 'update', data: { coveragePolicy: null } }).success, true);
  });
});
