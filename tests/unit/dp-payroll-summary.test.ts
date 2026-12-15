import assert from 'node:assert/strict';
import test from 'node:test';

import { summarizeCases, summarizePreviews, SUMMARY_PHASES } from '../../src/features/dp/payroll-cycle/payroll-summary';

const preview = (signatureStatus: string, conversationStatus = 'none', rectificationPending = false) => ({ signatureStatus, conversationStatus, rectificationPending });

test('resumo conta cada pessoa na mesma fase do acompanhamento', () => {
  const phases = summarizePreviews([preview('signed'), preview('signed'), preview('refused'), preview('sent'), preview('not_started', 'awaiting_employee'),
    preview('not_started', 'none', true), preview('not_started')]);
  assert.deepEqual(SUMMARY_PHASES.map((phase) => [phase, phases[phase]]), [['signed', 2], ['refused', 1], ['signature_in_progress', 1],
    ['conversation_open', 1], ['rectification_pending', 1], ['document_available', 1]]);
});

test('resumo dos casos soma desfechos e rubricas a retificar por categoria, sem texto', () => {
  const summary = summarizeCases([
    { outcome: 'summary_confirmed', items: [{ ruleClass: 'overtime', hrDecision: 'rectify' }, { ruleClass: 'other', hrDecision: 'clarified' }] },
    { outcome: 'summary_confirmed', items: [{ ruleClass: 'overtime', hrDecision: 'rectify' }] }, { outcome: 'inactivity', items: [] }]);
  assert.deepEqual(summary, { total: 3, byOutcome: { summary_confirmed: 2, inactivity: 1 }, rectifyRubrics: 2, byRuleClass: { overtime: 2 } });
});
