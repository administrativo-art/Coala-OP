import assert from 'node:assert/strict';
import test from 'node:test';
import { historyCorrectionInputSchema, historyDay, historyFiltersSchema, historyMatchesSearch, historyPeriodBounds, projectHistoryLifecycle, provenDurationDays } from '../../../src/features/assets/history-details';

test('projeta percurso, ator e executor sem expor IDs ou inferir o lançamento antigo', () => {
  const movement = {
    type: 'MOVIMENTACAO', occurredAt: '2026-11-27T12:00:00Z',
    locationFrom: { nameSnapshot: 'Matriz', since: '2026-11-20T12:00:00Z', sourceEventId: 'evento-real' },
    locationTo: { nameSnapshot: 'Tirirical', refId: 'unidade-privada' },
    actor: { userId: 'id-ator', nameSnapshot: 'Ana' }, performedBy: { id: 'id-executor', nameSnapshot: 'João' },
    serialNumber: 'nao-expor',
  };
  const info = projectHistoryLifecycle('movement', movement)!;
  assert.equal(info.fromLabel, 'Matriz'); assert.equal(info.toLabel, 'Tirirical');
  assert.equal(info.actorLabel, 'Ana'); assert.equal(info.performedByLabel, 'João');
  assert.equal(info.previousDurationDays, 7); assert.equal(info.recordedAt, null);
  assert.equal(JSON.stringify(info).includes('privada'), false);
  assert.equal(JSON.stringify(info).includes('id-ator'), false);
  assert.equal(projectHistoryLifecycle('movement', { type: 'EDICAO' }), undefined);
});

test('posse distingue data efetiva e data de lançamento', () => {
  const info = projectHistoryLifecycle('custody', {
    fromHolder: { holderNameSnapshot: 'Empresa' }, toHolder: { holderNameSnapshot: 'Ana' },
    effectiveAt: '2026-11-20T12:00:00Z', createdAt: '2026-11-27T15:00:00Z',
  })!;
  assert.equal(info.kind, 'custody'); assert.equal(info.toLabel, 'Ana');
  assert.equal(info.effectiveAt, '2026-11-20T12:00:00Z');
  assert.equal(info.recordedAt, '2026-11-27T15:00:00Z');
  assert.equal(info.previousDurationDays, null);
});

test('duração exige datas ordenadas e evento de origem comprovado', () => {
  assert.equal(provenDurationDays('2026-11-20', '2026-11-22', 'real'), 2);
  assert.equal(provenDurationDays('2026-11-20', '2026-11-20', 'real'), 0);
  for (const source of [undefined, '', 'legacy:asset', 'migration:asset']) assert.equal(provenDurationDays('2026-11-20', '2026-11-22', source), null);
  assert.equal(provenDurationDays('2026-11-22', '2026-11-20', 'real'), null);
  assert.equal(provenDurationDays('invalid', '2026-11-20', 'real'), null);
  assert.equal(provenDurationDays('2026-11-20', '2026-11-22', 'real', true), null);
});

test('busca por pessoa/local usa todos os termos e ignora acentos', () => {
  const item = { id: 'm', source: 'movement', type: 'MOVIMENTACAO', at: '2026-11-27', description: 'Entrega autorizada',
    lifecycle: projectHistoryLifecycle('movement', { type: 'MOVIMENTACAO', locationTo: { nameSnapshot: 'São Luís' }, actor: { nameSnapshot: 'José' } }) };
  assert.equal(historyMatchesSearch(item, 'JOSE sao'), true);
  assert.equal(historyMatchesSearch(item, 'autorizada'), true);
  assert.equal(historyMatchesSearch(item, 'São Recife'), false);
});

test('período valida datas civis reais e inclui o último dia inteiro de Belém', () => {
  const filters = historyFiltersSchema.parse({ from: '2026-11-27', to: '2026-11-30' });
  assert.deepEqual(historyPeriodBounds(filters), { start: '2026-11-27T03:00:00.000Z', end: '2026-12-01T03:00:00.000Z' });
  assert.equal(historyDay('2026-11-28T01:00:00.000Z'), '2026-11-27');
  for (const input of [{ from: '2026-02-30' }, { from: '2026-12-01', to: '2026-11-30' }, { q: 'a'.repeat(121) }]) assert.equal(historyFiltersSchema.safeParse(input).success, false);
});

test('retificação exige referência exata e motivo e rejeita identidade ou estado enviados pelo cliente', () => {
  const valid = { target: { source: 'movement', id: 'evento' }, correction: 'Informação corrigida', reason: 'Conferência do comprovante', idempotencyKey: 'retry-estavel' };
  assert.equal(historyCorrectionInputSchema.safeParse(valid).success, true);
  for (const changes of [{ reason: '' }, { target: { source: 'assets', id: 'a' } }, { target: { source: 'movement', id: '../outro' } }, { actor: { userId: 'outro' } }, { currentLocation: {} }]) {
    assert.equal(historyCorrectionInputSchema.safeParse({ ...valid, ...changes }).success, false);
  }
});
