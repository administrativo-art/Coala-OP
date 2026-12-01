import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { DEFAULT_RETURN_REASON, dayCorrectionAction } from '../../src/features/dp/time-adjustments/day-corrections';

const base = { action: 'request', employeeUid: 'uid-1', workDate: '2026-11-03' };

describe('Devolver dia ao colaborador (01/12/2026)', () => {
  it('sem orientação, usa o texto padrão: os alertas do dia já dizem o que conferir', () => {
    const parsed = dayCorrectionAction.parse(base);
    assert.equal(parsed.action === 'request' && parsed.reason, DEFAULT_RETURN_REASON);
    assert.ok(DEFAULT_RETURN_REASON.length >= 10);
  });

  it('orientação escrita continua valendo e mantém o mínimo de 10 caracteres', () => {
    const parsed = dayCorrectionAction.parse({ ...base, reason: '  Ajuste a batida do almoço.  ' });
    assert.equal(parsed.action === 'request' && parsed.reason, 'Ajuste a batida do almoço.');
    assert.equal(dayCorrectionAction.safeParse({ ...base, reason: 'curto' }).success, false);
    assert.equal(dayCorrectionAction.safeParse({ ...base, reason: '' }).success, false);
  });

  it('as demais ações do colaborador e do RH seguem exigindo justificativa', () => {
    for (const action of ['respond', 'cancel', 'accept', 'return']) {
      assert.equal(dayCorrectionAction.safeParse({ action, id: 'x1', expectedVersion: 1 }).success, false, action);
    }
  });
});
