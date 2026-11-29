import assert from 'node:assert/strict';
import test from 'node:test';

import { CLOSING_PHASES, type ClosingPhase } from '../../src/features/dp/time-adjustments/closing-progress';
import { closingStage, closingStageStep, groupByClosingStage } from '../../src/features/dp/time-adjustments/closing-stages';

test('toda situação do servidor cai numa etapa, e só a assinada conta como concluída', () => {
  for (const phase of Object.keys(CLOSING_PHASES) as ClosingPhase[]) {
    assert.equal(closingStage(phase).key === 'unknown', phase === 'restricted', phase);
    assert.equal(closingStage(phase).key === 'done', phase === 'signed', phase);
  }
  assert.equal(closingStage(undefined).key, 'unknown');
  assert.equal(closingStageStep('signed', false), 'Aguarda o fechamento geral');
  assert.equal(closingStageStep('signed', true), 'Fechamento geral concluído');
  assert.equal(closingStageStep('restricted', false), '');
});

test('a lista segue a ordem das etapas e não mostra etapa vazia', () => {
  const people: Array<{ uid: string; phase?: ClosingPhase }> = [{ uid: 'a', phase: 'signed' }, { uid: 'b', phase: 'divergent' }, { uid: 'c' }, { uid: 'd', phase: 'awaiting_payslip' }];
  assert.deepEqual(groupByClosingStage(people, (person) => person.phase).map((group) => [group.stage.title, group.people.map((person) => person.uid).join('')]),
    [['Contador e retorno', 'bd'], ['Concluídas', 'a'], ['Etapa não informada', 'c']]);
});
