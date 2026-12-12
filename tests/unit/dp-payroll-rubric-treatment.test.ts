import assert from 'node:assert/strict';
import test from 'node:test';

import { payrollConversationActionSchema, payrollStaffActionSchema } from '../../src/features/dp/payroll-cycle/model';
import { classifyRubric, suggestRubricTreatment } from '../../src/features/dp/payroll-cycle/rubric-treatment';
import { MIRROR_PREVIEW_SNAPSHOT } from '../../src/features/dp/time-adjustments/mirror-core';

const line = (description: string) => ({ code: 'R1', description, side: 'earning', amountCents: 1000 });

test('as cinco regras reconhecem a rubrica pelo nome impresso, sem depender de acento ou caixa', () => {
  assert.deepEqual(['Horas extras 50%', 'Vale transporte', 'Faltas e atrasos', 'Adicional Noturno', 'Líquido a receber', 'Gratificação']
    .map((description) => classifyRubric({ description })), ['overtime', 'advance', 'attendance', 'night', 'net', 'other']);
  assert.equal(classifyRubric({ description: 'Desconto INSS' }), 'other', 'desconto genérico não é falta nem atraso');
});

test('a sugestão traz fatos do espelho e nunca decide: veredito é sempre Verificar e sem status sugerido', () => {
  for (const description of ['Horas extras', 'Vale', 'Faltas', 'Adicional noturno', 'Líquido', 'Outra']) {
    const suggestion = suggestRubricTreatment(line(description), MIRROR_PREVIEW_SNAPSHOT);
    assert.equal(suggestion.verdict, 'verify');
    assert.equal(suggestion.suggestedStatus, null);
    assert.ok(suggestion.text.length > 10);
  }
  assert.ok(suggestRubricTreatment(line('Faltas'), MIRROR_PREVIEW_SNAPSHOT).facts.length >= 2);
  assert.deepEqual(suggestRubricTreatment(line('Vale'), MIRROR_PREVIEW_SNAPSHOT).facts, []);
});

const ids = { competence: '2026-11', conversationId: 'a'.repeat(64), expectedRevision: 2, operationId: '7f0a8c3e-1b52-4d6a-9a47-5c1f2e8b9d10' };

test('ações novas da colaboradora e do RH validam campos e rejeitam o que sobra', () => {
  assert.ok(payrollConversationActionSchema.safeParse({ action: 'addRubric', ...ids, rubricCode: 'R010' }).success);
  assert.ok(payrollConversationActionSchema.safeParse({ action: 'confirmSummary', ...ids, summaryId: 'b'.repeat(64) }).success);
  assert.equal(payrollConversationActionSchema.safeParse({ action: 'requestReview', ...ids, summaryId: 'b'.repeat(64) }).success, false);
  assert.equal(payrollConversationActionSchema.safeParse({ action: 'addRubric', ...ids, rubricCode: 'R010', extra: 1 }).success, false);
  const open = payrollConversationActionSchema.parse({ action: 'open', competence: '2026-11', expectedPreviewHash: 'c'.repeat(64),
    message: 'Preciso revisar este recibo.', operationId: ids.operationId });
  assert.deepEqual(open.action === 'open' && open.rubricCodes, []);
  const staff = { conversationId: ids.conversationId, expectedRevision: 2, operationId: ids.operationId };
  assert.ok(payrollStaffActionSchema.safeParse({ ...staff, message: 'Resposta simples.' }).success, 'corpo antigo continua valendo');
  assert.ok(payrollStaffActionSchema.safeParse({ ...staff, action: 'decide', rubricCode: 'R010', status: 'rectify', conclusion: 'Retificar horas.' }).success);
  assert.equal(payrollStaffActionSchema.safeParse({ ...staff, action: 'decide', rubricCode: 'R010', status: 'analysis', conclusion: 'Retificar horas.' }).success, false);
  assert.ok(payrollStaffActionSchema.safeParse({ ...staff, action: 'sendSummary' }).success);
});
