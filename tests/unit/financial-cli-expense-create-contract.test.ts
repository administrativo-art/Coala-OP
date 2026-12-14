import assert from "node:assert/strict";
import test from "node:test";
import { cliExpenseCreateSchema, cliExpenseRateioRequestSchema } from "../../src/features/financial/expenses/cli-create-contract";

const valid = {
  idempotencyKey: "fictional-20261128", description: "Manutenção fictícia",
  supplierEntityId: "person-1", unitId: "unit-a", accountPlanId: "account-1",
  referenceResultCenterId: "center-1", competenceMonth: "2026-11", totalCents: 53000,
  installments: [
    { number: 1, dueDate: "2026-11-28", amountCents: 26500 },
    { number: 2, dueDate: "2026-11-30", amountCents: 26500 },
  ],
};

test("manifesto exige soma exata, sequência e datas reais", () => {
  assert.equal(cliExpenseCreateSchema.safeParse(valid).success, true);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...valid, totalCents: 53001 }).success, false);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...valid, installments: [
    valid.installments[0], { ...valid.installments[1], number: 1 },
  ] }).success, false);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...valid, installments: [
    { ...valid.installments[0], dueDate: "2026-11-31" }, valid.installments[1],
  ] }).success, false);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...valid, sourceType: "purchase_order" }).success, false);
});

const shares = [
  { resultCenterId: "center-1", percentageBasisPoints: 3334 },
  { resultCenterId: "center-2", percentageBasisPoints: 3333 },
  { resultCenterId: "center-3", percentageBasisPoints: 3333 },
];

test("edição de rateio exige identificação e centros distintos que somam 100%", () => {
  const input = {
    expenseId: "expense-1", unitId: valid.unitId, competenceMonth: valid.competenceMonth,
    accountPlanId: valid.accountPlanId, referenceResultCenterId: valid.referenceResultCenterId,
    totalCents: valid.totalCents, apportionments: shares,
  };
  assert.equal(cliExpenseRateioRequestSchema.safeParse({ ...input, dryRun: true }).success, true);
  assert.equal(cliExpenseRateioRequestSchema.safeParse({ ...input, paymentRequestId: "payment-1" }).success, false);
  assert.equal(cliExpenseRateioRequestSchema.safeParse({ ...input, apportionments: [...shares.slice(0, 2), shares[1]] }).success, false);
  assert.equal(cliExpenseRateioRequestSchema.safeParse({ ...input, apportionments: shares.slice(0, 2) }).success, false);
  assert.equal(cliExpenseRateioRequestSchema.safeParse({ ...input, referenceResultCenterId: undefined }).success, false);
  assert.equal(cliExpenseRateioRequestSchema.safeParse({ ...input, apportionments: [
    ...shares.slice(0, 2), { ...shares[2], percentageBasisPoints: 3333.1 },
  ] }).success, false);
});

test("previsão mensal valida série e usa parcela única sem override", () => {
  const forecast = { seriesKey: "recurring:honorario-contabil:unidade-teste" };
  const input = { ...valid, installments: [{ number: 1, dueDate: "2026-11-30", amountCents: 53000 }],
    forecast, apportionments: shares };
  assert.equal(cliExpenseCreateSchema.safeParse(input).success, true);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...valid, forecast }).success, false);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...input, forecast: { seriesKey: "payroll:expense" } }).success, false);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...input, overrideDuplicate: {
    expenseId: "expense-1", reason: "Não é permitido duplicar esta previsão",
  } }).success, false);
});
