import assert from "node:assert/strict";
import test from "node:test";
import { cliExpenseCreateSchema } from "../../src/features/financial/expenses/cli-create-contract";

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
