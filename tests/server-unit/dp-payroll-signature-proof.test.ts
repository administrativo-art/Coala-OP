import assert from 'node:assert/strict';
import test from 'node:test';

import { ownProofBytes } from '../../src/features/dp/payroll-cycle/payroll-signature.server';

const actor = {} as never;
const pdf = Buffer.from('%PDF-1.7 comprovante');
type Reader = Parameters<typeof ownProofBytes>[3];
const reader = (status: unknown, proof?: unknown): Reader => (async (_actor: unknown, input: { view: string }) =>
  input.view === 'status' ? status : proof) as never;

test('sem ordem salarial no sistema o pacote segue sem comprovante', async () => {
  assert.equal(await ownProofBytes(actor, 'c'.repeat(64), '2026-11', reader({ status: 'not_available' })), null);
});

test('ordem ainda não paga bloqueia a assinatura em vez de fechar o documento sem comprovante', async () => {
  for (const status of ['scheduled', 'awaiting_financial_authorization', 'failed', 'unknown'])
    await assert.rejects(ownProofBytes(actor, 'c'.repeat(64), '2026-11', reader({ status, proofAvailable: false })),
      { code: 'DP_PAYSLIP_PAYMENT_PENDING' });
});

test('pago sem comprovante verificável tem erro próprio, para o RH conferir em vez de a pessoa esperar sem fim', async () => {
  await assert.rejects(ownProofBytes(actor, 'c'.repeat(64), '2026-11', reader({ status: 'paid', proofAvailable: false })),
    { code: 'DP_PAYSLIP_PROOF_UNVERIFIED' });
  await assert.rejects(ownProofBytes(actor, 'c'.repeat(64), '2026-11', reader({ status: 'paid', proofAvailable: true }, { status: 'not_available' })),
    { code: 'DP_PAYSLIP_PAYMENT_PENDING' });
});

test('pago com comprovante íntegro devolve os bytes para entrar no documento', async () => {
  const bytes = await ownProofBytes(actor, 'c'.repeat(64), '2026-11',
    reader({ status: 'paid', proofAvailable: true }, { status: 'paid', bytes: pdf, filename: 'x.pdf' }));
  assert.equal(bytes?.toString(), pdf.toString());
});
