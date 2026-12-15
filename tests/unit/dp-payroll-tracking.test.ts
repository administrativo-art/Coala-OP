import assert from 'node:assert/strict';
import test from 'node:test';

import { trackingPhase, trackingTimeline, type TrackingInput } from '../../src/features/dp/payroll-cycle/payroll-tracking';

const preview = (extra: Partial<NonNullable<TrackingInput['preview']>> = {}): NonNullable<TrackingInput['preview']> => ({ releasedAt: '2026-12-08T13:00:00Z',
  signatureStatus: 'not_started', conversationStatus: 'none', sentAt: null, signedAt: null, refusedAt: null, rectificationPending: false, ...extra });
const base = (extra: Partial<TrackingInput> = {}): TrackingInput => ({ paymentStatus: 'not_ordered', orderSentAt: null, scheduledAcceptedAt: null, paidAt: null, preview: null, ...extra });

test('fases seguem o andamento real, do pedido ao documento assinado', () => {
  assert.equal(trackingPhase(base()), 'awaiting_release');
  assert.equal(trackingPhase(base({ paymentStatus: 'awaiting_financial_authorization' })), 'payment_requested');
  assert.equal(trackingPhase(base({ paymentStatus: 'scheduled' })), 'schedule_accepted');
  assert.equal(trackingPhase(base({ paymentStatus: 'paid' })), 'paid_document_pending');
  assert.equal(trackingPhase(base({ paymentStatus: 'paid', preview: preview() })), 'document_available');
  assert.equal(trackingPhase(base({ paymentStatus: 'paid', preview: preview({ conversationStatus: 'awaiting_hr' }) })), 'conversation_open');
  assert.equal(trackingPhase(base({ paymentStatus: 'paid', preview: preview({ signatureStatus: 'sent' }) })), 'signature_in_progress');
  assert.equal(trackingPhase(base({ paymentStatus: 'paid', preview: preview({ signatureStatus: 'signed' }) })), 'signed');
  assert.equal(trackingPhase(base({ paymentStatus: 'paid', preview: preview({ signatureStatus: 'refused' }) })), 'refused');
});

test('retificação pendente e fonte inconsistente aparecem antes do restante, assinatura final encerra', () => {
  assert.equal(trackingPhase(base({ paymentStatus: 'paid', preview: preview({ rectificationPending: true, conversationStatus: 'closed' }) })), 'rectification_pending');
  assert.equal(trackingPhase(base({ paymentStatus: 'source_inconsistent', preview: preview() })), 'source_inconsistent');
  assert.equal(trackingPhase(base({ paymentStatus: 'paid', preview: preview({ signatureStatus: 'signed', rectificationPending: true }) })), 'signed');
});

test('linha do tempo só mostra horário gravado e a etapa extra de retificação só com correção pendente', () => {
  const steps = trackingTimeline(base({ paymentStatus: 'paid', orderSentAt: '2026-12-04T12:00:00Z', paidAt: null, preview: preview() }));
  const byKey = Object.fromEntries(steps.map((step) => [step.key, step]));
  assert.equal(byKey.order.at, '2026-12-04T12:00:00Z');
  assert.equal(byKey.paid.at, null, 'pago sem horário gravado continua sem horário');
  assert.equal(byKey.paid.reached, true);
  assert.equal(byKey.signed.reached, false);
  assert.equal(steps.some((step) => step.key === 'rectification'), false);
  const withFix = trackingTimeline(base({ paymentStatus: 'paid', preview: preview({ rectificationPending: true }) }));
  assert.equal(withFix.at(-1)?.key, 'rectification');
  const refused = trackingTimeline(base({ paymentStatus: 'paid', preview: preview({ signatureStatus: 'refused', refusedAt: '2026-12-09T10:00:00Z' }) }));
  assert.equal(refused.some((step) => step.key === 'refused' && step.at === '2026-12-09T10:00:00Z'), true);
  assert.equal(refused.some((step) => step.key === 'signed'), false);
});
