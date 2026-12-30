import assert from 'node:assert/strict';
import test from 'node:test';
import { Timestamp } from 'firebase/firestore';

import {
  advanceVacationWorkflowToNotice,
  analyzeVacationScheduling,
  cancelVacationWorkflow,
  createInitialVacationWorkflow,
  mergeVacationPaymentRead,
  shouldDisplayVacationWorkflow,
  VACATION_WORKFLOW_DISPLAY_STAGE_META,
  vacationWorkflowDeadlines,
  vacationWorkflowDisplayStageId,
} from '../../src/lib/dp-vacation-workflow';
import type { DPVacationRecord } from '../../src/types';

test('consulta de pagamento não restaura uma ordem, projeção ou etapa anterior', () => {
  const now = '2026-12-30T18:10:00.000Z';
  const workflow = createInitialVacationWorkflow({
    status: 'APPROVED', startDate: '2027-01-04', endDate: '2027-02-02',
    asOfDate: '2026-12-30', now, actorId: 'rh-teste',
  });
  const record = {
    id: 'ferias-teste', userId: 'colaboradora-teste', status: 'APPROVED',
    cycleId: '2025-2026', warnings: [], createdAt: Timestamp.fromDate(new Date(now)),
    recordType: 'gozo', startDate: '2027-01-04', endDate: '2027-02-02', days: 30,
    workflow: {
      ...workflow, currentStage: 'payment',
      payment: { ...workflow.payment, paymentRequestId: 'ordem-atual', status: 'scheduled', financialOrderObservedAt: now },
    },
  } satisfies DPVacationRecord;
  const stale = {
    ...record,
    workflow: { ...record.workflow, payment: { ...record.workflow.payment,
      status: 'ready_to_submit', financialOrderObservedAt: '2026-12-30T18:00:00.000Z' } },
  } satisfies DPVacationRecord;
  assert.equal(mergeVacationPaymentRead(record, stale), record);
  assert.equal(mergeVacationPaymentRead(record, {
    ...stale, workflow: { ...stale.workflow, payment: { ...stale.workflow.payment, paymentRequestId: 'ordem-anterior' } },
  }), record);
  const paid = {
    ...record,
    workflow: { ...record.workflow, payment: { ...record.workflow.payment, status: 'processing',
      bankSettlementConfirmed: true, financialOrderObservedAt: '2026-12-30T18:15:00.000Z' } },
  } satisfies DPVacationRecord;
  const shown = mergeVacationPaymentRead(record, paid);
  assert.equal(shown.workflow?.payment.bankSettlementConfirmed, true);
  assert.equal(shown.workflow?.payment.status, 'processing');
  assert.equal(shown.workflow?.receiptSignature.status, 'blocked_until_payment');
  const newerWorkflowWithOlderOrder = {
    ...stale, workflow: { ...stale.workflow, updatedAt: '2026-12-30T18:16:00.000Z' },
  } satisfies DPVacationRecord;
  const combined = mergeVacationPaymentRead(shown, newerWorkflowWithOlderOrder);
  assert.equal(combined.workflow?.updatedAt, newerWorkflowWithOlderOrder.workflow.updatedAt);
  assert.equal(combined.workflow?.payment.bankSettlementConfirmed, true);
  assert.equal(combined.workflow?.payment.status, 'processing');
  const afterCompletion = {
    ...shown,
    workflow: { ...paid.workflow, currentStage: 'receipt_signature', updatedAt: '2026-12-30T18:16:00.000Z' },
  } satisfies DPVacationRecord;
  assert.equal(mergeVacationPaymentRead(afterCompletion, paid), afterCompletion);
});

test('calcula os marcos do aviso e do pagamento a partir do início do gozo', () => {
  assert.deepEqual(vacationWorkflowDeadlines('2026-10-01'), {
    noticeDeadline: '2026-09-01',
    paymentDeadline: '2026-09-29',
  });
});

test('considera exatamente 30 dias como comunicação dentro do prazo', () => {
  const analysis = analyzeVacationScheduling({
    startDate: '2026-10-01',
    endDate: '2026-10-15',
    asOfDate: '2026-09-01',
  });

  assert.equal(analysis.noticeLeadDays, 30);
  assert.equal(
    analysis.checks.find((check) => check.code === 'notice_lead_time')?.status,
    'ok',
  );
});

test('antecedência inferior a 30 dias gera alerta não impeditivo', () => {
  const analysis = analyzeVacationScheduling({
    startDate: '2026-09-20',
    endDate: '2026-10-04',
    asOfDate: '2026-09-01',
  });
  const leadTime = analysis.checks.find((check) => check.code === 'notice_lead_time');

  assert.equal(analysis.noticeLeadDays, 19);
  assert.equal(leadTime?.status, 'warning');
  assert.equal(leadTime?.blocking, false);
});

test('trilha planejada começa na análise e mantém assinatura do recibo bloqueada', () => {
  const workflow = createInitialVacationWorkflow({
    status: 'PLANNED',
    startDate: '2026-10-01',
    endDate: '2026-10-15',
    asOfDate: '2026-09-01',
    now: '2026-09-01T12:00:00.000-03:00',
    actorId: 'rh-1',
  });

  assert.equal(workflow.currentStage, 'scheduling');
  assert.equal(workflow.steps[0].status, 'in_progress');
  assert.equal(workflow.receiptSignature.status, 'blocked_until_payment');
  assert.equal(workflow.payment.dueAt, '2026-09-29');
});

test('contador e revisão compartilham uma única etapa visual sem remover os controles internos', () => {
  assert.equal(VACATION_WORKFLOW_DISPLAY_STAGE_META.length, 6);
  const accountant = VACATION_WORKFLOW_DISPLAY_STAGE_META.find((stage) => stage.id === 'accountant');
  assert.deepEqual(accountant?.stageIds, ['accountant', 'receipt_review']);
  assert.equal(vacationWorkflowDisplayStageId('accountant'), 'accountant');
  assert.equal(vacationWorkflowDisplayStageId('receipt_review'), 'accountant');
});

test('aprovação conclui o agendamento e abre a geração do aviso', () => {
  const workflow = createInitialVacationWorkflow({
    status: 'PLANNED',
    startDate: '2026-10-01',
    endDate: '2026-10-15',
    asOfDate: '2026-09-01',
    now: '2026-09-01T12:00:00.000-03:00',
  });
  const approved = advanceVacationWorkflowToNotice(workflow, {
    now: '2026-09-02T09:00:00.000-03:00',
    actorId: 'rh-2',
  });

  assert.equal(approved.currentStage, 'notice');
  assert.equal(approved.steps.find((step) => step.id === 'scheduling')?.status, 'completed');
  assert.equal(approved.steps.find((step) => step.id === 'notice')?.status, 'in_progress');
  assert.equal(approved.notice.status, 'not_generated');
});

test('rejeição cancela somente os passos ainda não concluídos', () => {
  const approved = createInitialVacationWorkflow({
    status: 'APPROVED',
    startDate: '2026-10-01',
    endDate: '2026-10-15',
    asOfDate: '2026-09-01',
    now: '2026-09-01T12:00:00.000-03:00',
    actorId: 'rh-1',
  });
  const cancelled = cancelVacationWorkflow(approved, '2026-09-02T09:00:00.000-03:00');

  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.steps.find((step) => step.id === 'scheduling')?.status, 'completed');
  assert.equal(cancelled.steps.find((step) => step.id === 'notice')?.status, 'cancelled');
});

test('registro legado encerrado permanece no histórico e não reabre a trilha', () => {
  const historicalRecord = {
    recordType: 'gozo' as const,
    status: 'APPROVED' as const,
    endDate: '2026-07-30',
  };

  assert.equal(shouldDisplayVacationWorkflow(historicalRecord, '2026-09-17'), false);
  assert.equal(shouldDisplayVacationWorkflow({ ...historicalRecord, endDate: '2026-10-05' }, '2026-09-17'), true);
});

test('trilhas persistidas ativas ou canceladas permanecem disponíveis e concluídas saem da área ativa', () => {
  const workflow = createInitialVacationWorkflow({
    status: 'APPROVED',
    startDate: '2026-07-15',
    endDate: '2026-07-30',
    asOfDate: '2026-07-01',
    now: '2026-07-01T12:00:00.000-03:00',
  });
  const record = {
    recordType: 'gozo' as const,
    status: 'APPROVED' as const,
    endDate: '2026-07-30',
    workflow,
  };

  assert.equal(shouldDisplayVacationWorkflow(record, '2026-09-17'), true);
  assert.equal(shouldDisplayVacationWorkflow({
    ...record,
    status: 'REJECTED' as const,
    workflow: { ...workflow, status: 'cancelled' as const },
  }, '2026-09-17'), true);
  assert.equal(shouldDisplayVacationWorkflow({
    ...record,
    workflow: { ...workflow, status: 'completed' as const },
  }, '2026-09-17'), false);
});
