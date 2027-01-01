import assert from 'node:assert/strict';
import test from 'node:test';
import { canAuthorizeAndSubmitMobileBoleto, canViewMobilePayments, canViewMobileExpense, mobileAsoRequestedOn, mobileBoletoCnpj, mobileDocument, mobileExpenseContext, mobileGroup, mobileLinkedExpense, mobilePaymentsFor, mobileRegistryNames, toMobilePayment } from '../../src/features/financial/payment-requests/mobile-view';
import type { BankPaymentRequest } from '../../src/features/financial/payment-requests/types';

const boleto = {
  id: 'a', sourceType: 'expense_boleto', paymentRail: 'barcode', sourceId: 'e', amount: 10.5, description: 'Gelo',
  status: 'ready_to_submit', idempotencyKey: 'secret-key', interRequestId: 'bank-id', createdAt: '2026-12-01', createdBy: 'u', updatedAt: '2026-12-01',
  barcodeSnapshot: { type: 'barcode', code: '34191790010104351004791020150008291070026000', maskedCode: '****', dueDate: '2026-12-30', scheduledFor: '2026-12-29', beneficiaryDocument: '22222222000122' },
  legalEntitySnapshot: { legalName: 'Coala', cnpj: '11111111000191' },
} as BankPaymentRequest;

test('o dia da solicitação do ASO é o dia da emissão no fuso financeiro', () => {
  assert.equal(mobileAsoRequestedOn({ sourceType: 'aso', createdAt: '2027-01-01T02:59:59.000Z' }), '2026-12-31');
  assert.equal(mobileAsoRequestedOn({ sourceType: 'aso', createdAt: '2027-01-01T03:00:00.000Z' }), '2027-01-01');
  assert.equal(mobileAsoRequestedOn({ sourceType: 'aso', createdAt: '2027-01-01' }), '2027-01-01');
  assert.equal(mobileAsoRequestedOn({ sourceType: 'aso', createdAt: '' }), null);
  assert.equal(mobileAsoRequestedOn(boleto), null);
});

test('a despesa vinculada mostra rateio contábil exato em centavos e só a parcela vinculada', () => {
  const expense = { totalValue: 65, accountPlanName: 'Saúde ocupacional', referenceResultCenterName: 'Administrativo',
    isApportioned: true, apportionments: [
      { resultCenter: 'A', percentage: 33.34 }, { resultCenter: 'B', percentage: 33.33 }, { resultCenter: 'C', percentage: 33.33 },
    ], installments: [{ number: 1, bankKey: 'never expose' }, { number: 2 }], personAllocations: [{ employee: 'never expose' }] };
  const detail = mobileLinkedExpense('expense_demo', expense, 'Matriz', 2);
  assert.deepEqual(detail.installment, { number: 2, count: 2 });
  assert.deepEqual(detail.allocations, [
    { name: 'A', percentage: 33.34, amount: 21.67 }, { name: 'B', percentage: 33.33, amount: 21.67 },
    { name: 'C', percentage: 33.33, amount: 21.66 },
  ]);
  assert.equal(detail.unitName, 'Matriz');
  assert.equal(detail.referenceCenter, 'Administrativo');
  assert.doesNotMatch(JSON.stringify(detail), /never expose/);
  assert.equal(mobileLinkedExpense('expense_demo', expense, null, 3).installment, null);
});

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
  assert.deepEqual(Object.keys(item).sort(), ["amount", "attentionReason", "category", "competence", "createdAt", "description", "dueDate",
    "errorMessage", "group", "id", "origin", "paidAt", "payeeDocument", "payeeName", "payeeNote", "payerDocument", "payerName", "rail",
    "registeredPayeeName", "scheduledFor", "statementMatched", "status", "statusLabel", "supplier", "supplierCnpjMismatch", "units"]);
});

test('a unidade vem do rateio, das pessoas ou do centro, sem nome de colaborador', () => {
  const split = mobileExpenseContext({ isApportioned: true, apportionments: [{ resultCenter: 'Quiosque A' }, { resultCenterName: 'Quiosque B' }] });
  assert.deepEqual(split.units, ['Quiosque A', 'Quiosque B']);
  const people = mobileExpenseContext({ accountPlanName: 'Plano odontológico', provisionCompetence: '2026-10',
    personAllocations: [{ employeeName: 'Pessoa Sintética', resultCenter: 'Quiosque A' }, { employeeName: 'Outra', resultCenter: 'Quiosque A' }] });
  assert.deepEqual(people, { units: ['Quiosque A'], category: 'Plano odontológico', competence: '2026-10', supplier: null });
  const single = mobileExpenseContext({ resultCenterName: 'Quiosque C', referenceResultCenterName: 'Centro administrativo', competenceMonth: '2026-12' });
  assert.deepEqual(single.units, ['Quiosque C']);
  assert.deepEqual(mobileExpenseContext({ referenceResultCenterName: 'Centro administrativo' }).units, []);
});

test('o Pix de ASO sem despesa usa o mês local de emissão da solicitação', () => {
  const aso = {
    ...boleto, sourceType: 'aso', paymentRail: 'pix', barcodeSnapshot: undefined,
    createdAt: '2027-01-01T02:30:00.000Z', scheduledFor: '2027-01-03', paidAt: '2027-01-03T13:00:00.000Z',
  } as BankPaymentRequest;
  assert.equal(toMobilePayment(aso).competence, '2026-12');
  assert.equal(toMobilePayment({ ...aso, createdAt: '2027-01-01' }).competence, '2027-01');
  assert.equal(toMobilePayment({ ...aso, createdAt: '' }).competence, null);
  assert.equal(toMobilePayment(aso, mobileExpenseContext({ competenceMonth: '2027-01' })).competence, '2027-01');
  assert.equal(toMobilePayment(boleto).competence, null);
});

test('o contexto da despesa não muda o favorecido e não vaza nome de colaborador', () => {
  const context = mobileExpenseContext({ supplier: 'Fornecedor na despesa', billingIdentity: { supplierTaxId: '33.333.333/0001-33' },
    personAllocations: [{ employeeName: 'Pessoa Sintética', resultCenter: 'A' }] });
  const [item] = mobilePaymentsFor([{ ...boleto, expenseId: 'x' }], 'w', 'w', new Map([['x', context]]));
  assert.equal(item.payeeName, null);
  assert.equal(item.supplier, 'Fornecedor na despesa');
  assert.equal(item.supplierCnpjMismatch, true);
  assert.equal(toMobilePayment(boleto).supplierCnpjMismatch, false);
  assert.equal(toMobilePayment(boleto, { ...context, supplierCnpj: '22222222000122' }).supplierCnpjMismatch, false);
  assert.equal(item.origin, 'Despesa');
  assert.doesNotMatch(JSON.stringify(item), /Pessoa Sintética|33333333000133/);
});

test('atenção explica o motivo; fora de atenção não há motivo', () => {
  assert.equal(toMobilePayment({ ...boleto, status: 'failed' } as BankPaymentRequest).attentionReason, 'O envio falhou. Revise no Coala One.');
  assert.equal(toMobilePayment({ ...boleto, status: 'failed', lastError: { safeMessage: 'Recusa sintética' } } as never).attentionReason, 'Recusa sintética');
  assert.equal(toMobilePayment(boleto).attentionReason, null);
});

test('pessoa declarada sem CPF leva a nota de titularidade', () => {
  const item = toMobilePayment({ ...boleto, status: 'paid', beneficiarySnapshot: { name: 'Sintética', identityKind: 'operator_declared_person' } } as never);
  assert.match(item.payeeNote!, /não verificou a titularidade/);
});

test("nome vindo do cadastro é separado do nome no boleto, com CNPJ exato e escopo do workspace", () => {
  const wanted = new Set(["22222222000122"]);
  const row = (name: string, document = "22.222.222/0001-22", extra = {}) => ({ name, document, ...extra });
  assert.equal(mobileRegistryNames([row("Imobiliária"), row("Outra", "33333333000133")], wanted, "w", "w").get("22222222000122"), "Imobiliária");
  assert.equal(mobileRegistryNames([row("Imobiliária"), row("Homônima")], wanted, "w", "w").size, 0);
  assert.equal(mobileRegistryNames([row("Alheia", "22222222000122", { workspaceId: "outro" })], wanted, "w", "w").size, 0);
  assert.equal(mobileRegistryNames([row("Cadastro legado")], wanted, "outro", "w").size, 0);
  const unprinted = toMobilePayment(boleto, undefined, "Imobiliária");
  assert.equal(unprinted.payeeName, null);
  assert.equal(unprinted.registeredPayeeName, "Imobiliária");
  assert.equal(mobileBoletoCnpj({ barcodeSnapshot: { beneficiaryDocument: "12345678901" } } as any), null);
});

test("dados da despesa só para quem vê despesas, e o fornecedor só em boleto", () => {
  assert.equal(canViewMobileExpense({ permissions: { financial: { view: true } } }), false);
  assert.equal(canViewMobileExpense({ permissions: { financial: { view: true, expenses: { view: true } } } }), true);
  const context = { units: [], category: null, competence: null, supplier: "Pessoa Sintética" };
  assert.equal(toMobilePayment({ ...boleto, paymentRail: "pix", barcodeSnapshot: undefined } as unknown as BankPaymentRequest, context).supplier, null);
  assert.equal(toMobilePayment(boleto, context).supplier, "Pessoa Sintética");
});

test('a ação contínua de boleto só aparece com as duas alçadas e o Inter configurado', () => {
  const waiting = { ...boleto, status: 'awaiting_financial_authorization' as const };
  const context = { today: '2026-12-29', interConfigured: true };
  const user = (authorize: boolean, submit: boolean) => ({
    permissions: { financial: { view: true, paymentRequests: { view: true, authorize, submit } } },
  });
  assert.equal(canAuthorizeAndSubmitMobileBoleto(waiting, user(true, true), context), true);
  assert.equal(canAuthorizeAndSubmitMobileBoleto(waiting, user(true, false), context), false);
  assert.equal(canAuthorizeAndSubmitMobileBoleto(waiting, user(false, true), context), false);
  assert.equal(canAuthorizeAndSubmitMobileBoleto(waiting, user(true, true), { ...context, today: '2026-12-31' }), false);
  assert.equal(canAuthorizeAndSubmitMobileBoleto(waiting, user(true, true), { ...context, interConfigured: false }), false);
  assert.equal(canAuthorizeAndSubmitMobileBoleto(boleto, user(true, true), context), false);
});
