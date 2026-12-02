import assert from 'node:assert/strict';
import test from 'node:test';

import { absorbedBreakExcessMinutes, assessBreak, breakToleranceFor, journeyBreakReductionTable, journeyBreakTolerance } from '../../src/features/dp/time-config/policy-rules';

test('sem campos na jornada valem 5 de redução e 5 de excesso; valores inválidos voltam ao padrão', () => {
  assert.deepEqual(journeyBreakTolerance({}), { reductionMinutes: 5, excessMinutes: 5, shortReductionMinutes: 2 });
  assert.deepEqual(journeyBreakTolerance(null), { reductionMinutes: 5, excessMinutes: 5, shortReductionMinutes: 2 });
  assert.deepEqual(journeyBreakTolerance({ breakReductionToleranceMinutes: 3, breakExcessToleranceMinutes: 0, shortBreakReductionToleranceMinutes: 0 }), { reductionMinutes: 3, excessMinutes: 0, shortReductionMinutes: 0 });
  assert.deepEqual(journeyBreakTolerance({ breakReductionToleranceMinutes: 99, breakExcessToleranceMinutes: 'x', shortBreakReductionToleranceMinutes: 9 }), { reductionMinutes: 5, excessMinutes: 5, shortReductionMinutes: 5 });
});

test('intervalo de 15 e 30 min usa a tolerância curta (padrão 2); de 1h usa a da jornada', () => {
  const table = journeyBreakReductionTable(journeyBreakTolerance(null));
  assert.equal(breakToleranceFor(15, { breakMinutes: table }), 2);
  assert.equal(breakToleranceFor(30, { breakMinutes: table }), 2);
  assert.equal(breakToleranceFor(60, { breakMinutes: table }), 5);
  assert.equal(breakToleranceFor(15, { breakMinutes: journeyBreakReductionTable(journeyBreakTolerance({ shortBreakReductionToleranceMinutes: 0 })) }), 0);
});

test('12 min em 15 indeniza o que faltou; 13 e 14 min em 15 e 56 min em 60 não; 54 min em 60 indeniza tudo que faltou', () => {
  const base = { plannedWorkMinutes: 360, scheduledBreakMinutes: 15, coverage: false, split: 'single' as const, minPauseMinutes: null, unsupported: false,
    tolerances: { breakMinutes: journeyBreakReductionTable(journeyBreakTolerance(null)) } };
  assert.equal(assessBreak({ ...base, workedMinutes: 361, pauses: [14] }).status, 'ok');
  assert.equal(assessBreak({ ...base, workedMinutes: 361, pauses: [13] }).status, 'ok');
  assert.deepEqual(assessBreak({ ...base, workedMinutes: 362, pauses: [12] }), { status: 'pay', expectedMinutes: 15, minutes: 3 });
  const long = { ...base, plannedWorkMinutes: 480, scheduledBreakMinutes: 60, workedMinutes: 480 };
  assert.equal(assessBreak({ ...long, pauses: [56] }).status, 'ok');
  assert.equal(assessBreak({ ...long, pauses: [55] }).status, 'ok');
  assert.deepEqual(assessBreak({ ...long, pauses: [54] }), { status: 'pay', expectedMinutes: 60, minutes: 6 });
});

test('excesso do intervalo: dentro da tolerância conta como trabalhado; passou, nada é absorvido', () => {
  assert.equal(absorbedBreakExcessMinutes(15, 16, 5, 60), 1);
  assert.equal(absorbedBreakExcessMinutes(15, 20, 5, 60), 5);
  assert.equal(absorbedBreakExcessMinutes(15, 21, 5, 60), 0);
  assert.equal(absorbedBreakExcessMinutes(60, 66, 5, 60), 0);
  assert.equal(absorbedBreakExcessMinutes(60, 60, 5, 60), 0);
  assert.equal(absorbedBreakExcessMinutes(0, 10, 5, 60), 0);
  // O perdão nunca vira crédito: só cobre o que falta para a carga.
  assert.equal(absorbedBreakExcessMinutes(15, 20, 5, 2), 2);
  assert.equal(absorbedBreakExcessMinutes(15, 20, 5, 0), 0);
});
