import assert from 'node:assert/strict';
import test from 'node:test';
import { canViewMobilePayments, mobileDocument, mobileGroup, mobilePaymentsFor, toMobilePayment } from '../../src/features/financial/payment-requests/mobile-view';
import type { BankPaymentRequest } from '../../src/features/financial/payment-requests/types';

const boleto = {
  id: 'a', sourceType: 'expense_boleto', paymentRail: 'barcode', sourceId: 'e', amount: 10.5, description: 'Gelo',
  status: 'ready_to_submit', idempotencyKey: 'secret-key', interRequestId: 'bank-id', createdAt: '2026-12-01', createdBy: 'u', updatedAt: '2026-12-01',
  barcodeSnapshot: { type: 'barcode', code: '34191790010104351004791020150008291070026000', maskedCode: '****', dueDate: '2026-12-30', scheduledFor: '2026-12-29', beneficiaryDocument: '22222222000122' },
  legalEntitySnapshot: { legalName: 'Coala', cnpj: '11111111000191' },
} as BankPaymentRequest;

test('o app recebe só os campos liberados', () => {
  const [item] = mobilePaymentsFor([boleto], 'w', 'w');
  assert.equal(item.payeeDocument, '22.222.222/0001-22');
  assert.equal(item.group, 'send');
  assert.equal(item.statusLabel, 'Pronto para enviar');
  assert.equal(item.dueDate, '2026-12-30');
  assert.doesNotMatch(JSON.stringify(item), /34191790|secret-key|bank-id|createdBy|barcode_?code/);
});

test('o app só lista o próprio workspace; pedido antigo sem workspace é do padrão', () => {
  assert.equal(mobilePaymentsFor([{ ...boleto, workspaceId: 'outro' }], 'w', 'w').length, 0);
  assert.equal(mobilePaymentsFor([boleto], 'outro', 'w').length, 0);
});

test('CPF sai mascarado, CNPJ formatado', () => {
  assert.equal(mobileDocument('123.456.789-09'), '***.456.789-**');
  assert.equal(mobileDocument('11111111000191'), '11.111.111/0001-91');
  assert.equal(mobileDocument(null), null);
});

test('falha precisa de atenção; cancelado ou substituído fica encerrado', () => {
  for (const status of ['failed', 'rejected', 'approval_expired'] as const) assert.equal(mobileGroup({ ...boleto, status } as BankPaymentRequest), 'attention');
  assert.equal(mobileGroup({ ...boleto, status: 'cancelled' } as BankPaymentRequest), 'closed');
  assert.equal(mobileGroup({ ...boleto, status: 'failed', supersededByPaymentRequestId: 'b' } as BankPaymentRequest), 'closed');
});

test('só vê pagamentos quem tem as duas permissões financeiras, ou o administrador', () => {
  assert.equal(canViewMobilePayments({ permissions: {} }), false);
  assert.equal(canViewMobilePayments({ permissions: { financial: { view: true } } }), false);
  assert.equal(canViewMobilePayments({ permissions: { financial: { paymentRequests: { view: true } } } }), false);
  assert.equal(canViewMobilePayments({ permissions: { financial: { view: true, paymentRequests: { view: true } } } }), true);
  assert.equal(canViewMobilePayments({ isDefaultAdmin: true, permissions: {} }), true);
});

test("documento de Pix já mascarado chega ao app e o conjunto de campos é fechado", () => {
  assert.equal(mobileDocument("***.***.***-09"), "***.***.***-09");
  assert.equal(mobileDocument("**.***.***/****-90"), "**.***.***/****-90");
  assert.equal(mobileDocument("texto ***-09"), null);
  const item = toMobilePayment({ id: "p", status: "ready_to_submit", sourceType: "expense_pix", amount: 1, description: "d", createdAt: "2026-12-01",
    beneficiarySnapshot: { name: "Sintético", document: "***.***.***-09" } } as never);
  assert.equal(item.payeeDocument, "***.***.***-09");
  assert.deepEqual(Object.keys(item).sort(), ["amount", "createdAt", "description", "dueDate", "errorMessage", "group", "id", "paidAt",
    "payeeDocument", "payeeName", "payerDocument", "payerName", "rail", "scheduledFor", "statusLabel"]);
});
