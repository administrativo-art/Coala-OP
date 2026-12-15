import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCaseRecord, caseDaysToResolve, caseRecordId } from '../../src/features/dp/payroll-cycle/case-record';

const get = (data: Record<string, unknown>) => ({ get: (field: string) => data[field] });
const conversation = get({ id: 'c1', workspaceId: 'w', previewId: 'p', unitIds: ['u1'], competence: '2026-11',
  subjectKeys: ['main.users:u'], openedAt: '2026-12-01T00:00:00.000Z', messageCount: 4,
  rubrics: [{ key: 'a', code: 'R010', name: 'Horas extras 50%', side: 'earning' }, { key: 'b', code: 'R999', name: 'Algo novo', side: 'deduction' }],
  rubricReviews: { a: { status: 'rectify', conclusion: 'texto livre que não pode ir ao registro' }, b: { status: 'analysis' } } });

test('registro do caso guarda só categorias, estados e números', () => {
  const record = buildCaseRecord({ conversation, preview: get({ cycleId: 'c'.repeat(64) }), outcome: 'summary_confirmed', closedAt: '2026-12-02T12:00:00.000Z' });
  assert.deepEqual(record.items, [
    { code: 'R010', side: 'earning', ruleClass: 'overtime', ruleVerdict: 'verify', hrDecision: 'rectify' },
    { code: 'R999', side: 'deduction', ruleClass: 'other', ruleVerdict: 'verify', hrDecision: 'analysis' }]);
  assert.equal(record.rectifyCount, 1); assert.equal(record.daysToResolve, 1.5);
  assert.equal(record.accountantReturn, null); assert.equal(record.cycleId, 'c'.repeat(64));
  assert.equal(JSON.stringify(record).includes('texto livre'), false);
  assert.equal(JSON.stringify(record).includes('Horas extras'), false);
});

test('decisão do resumo confirmado prevalece sobre a gravada na conversa', () => {
  const record = buildCaseRecord({ conversation, preview: get({}), outcome: 'summary_confirmed', closedAt: '2026-12-02T12:00:00.000Z', decisions: { R999: 'clarified' } });
  assert.equal(record.items[1].hrDecision, 'clarified'); assert.equal(record.cycleId, null);
});

test('dias para resolver não inventa valor com instante inválido e o id é estável', () => {
  assert.equal(caseDaysToResolve('invalido', '2026-12-02T00:00:00Z'), null);
  assert.equal(caseDaysToResolve('2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z'), null);
  assert.equal(caseRecordId('c1'), caseRecordId('c1')); assert.notEqual(caseRecordId('c1'), caseRecordId('c2'));
});
