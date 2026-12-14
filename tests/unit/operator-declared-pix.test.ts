import assert from "node:assert/strict";
import test from "node:test";
import { hasNoDeclaredEntityDocument, normalizeDeclaredPixKey } from "../../src/features/financial/beneficiaries/normalization";
import { entityPixProfileInputSchema } from "../../src/features/financial/beneficiaries/schemas";
import { cliExpenseCreateSchema } from "../../src/features/financial/expenses/cli-create-contract";
import { supplierEntitySchema } from "../../scripts/financial/payment-cli-purchase-contract";

test("declared keys require explicit supported type and canonical value", () => {
  assert.equal(normalizeDeclaredPixKey("+55 (98) 99123-4567", "phone"), "+5598991234567");
  assert.equal(normalizeDeclaredPixKey("11991234567", "phone"), null);
  assert.equal(normalizeDeclaredPixKey("Ma@EXAMPLE.COM", "email"), "ma@example.com");
  assert.equal(normalizeDeclaredPixKey("MÁ@example.com", "email"), null);
  assert.equal(normalizeDeclaredPixKey("A550E840-E29B-41D4-A716-446655440000", "random"), "a550e840-e29b-41d4-a716-446655440000");
  assert.equal(normalizeDeclaredPixKey("52998224725", "cpf"), null);
  assert.equal(normalizeDeclaredPixKey("02558157000405", "cnpj"), null);
  for (const pixKeyType of ["phone", "email", "random"] as const) {
    const pixKey = pixKeyType === "phone" ? "+5598991234567" : pixKeyType === "email"
      ? "ma@example.com" : "a550e840-e29b-41d4-a716-446655440000";
    assert.equal(entityPixProfileInputSchema.safeParse({ pixKey, pixKeyType,
      identityKind: "operator_declared_person", purpose: "occasional_work",
      declarationConfirmed: true, expectedName: "Pessoa Exemplo" }).success, true);
  }
  assert.equal(entityPixProfileInputSchema.safeParse({ pixKey: "52998224725", pixKeyType: "cpf",
    identityKind: "operator_declared_person", purpose: "occasional_work",
    declarationConfirmed: true, expectedName: "Pessoa Exemplo" }).success, false);
});

test("supplier manifest distinguishes absent document from invalid raw input", () => {
  const base = { type: "pessoa_fisica", name: "Pessoa Exemplo", identityKind: "operator_declared_person" };
  for (const document of [undefined, "", "  "]) {
    assert.equal(supplierEntitySchema.safeParse({ ...base, document }).success, true);
  }
  for (const document of ["abc", "-", "abc123", "529.982.247-25"]) {
    assert.equal(supplierEntitySchema.safeParse({ ...base, document }).success, false);
  }
  assert.equal(supplierEntitySchema.safeParse({ type: "pessoa_fisica", name: "Documentada", document: "529.982.247-25" }).success, true);
  assert.equal(supplierEntitySchema.safeParse({ type: "pessoa_fisica", name: "Documentada", document: "529.982.247‑25" }).success, true);
  assert.equal(supplierEntitySchema.safeParse({ type: "pessoa_juridica", name: "Empresa Exemplo",
    fantasyName: "Empresa Exemplo", document: "02.558.157/0004‑05",
    address: { street: "Rua Exemplo", number: "1", neighborhood: "Centro", city: "Belém", state: "PA", zipCode: "66000000" } }).success, true);
  assert.equal(supplierEntitySchema.safeParse({ type: "pessoa_fisica", name: "Sem declaração" }).success, false);
});

test("declared identity requires raw document aliases to be truly empty", () => {
  assert.equal(hasNoDeclaredEntityDocument({ document: "", cnpj: "  ", documentNormalized: null }), true);
  for (const field of ["document", "documentNormalized", "cnpj", "cpf", "cpfCnpj"]) {
    for (const value of ["sem CPF", "---", "123"]) {
      assert.equal(hasNoDeclaredEntityDocument({ document: "", [field]: value }), false, `${field}: ${value}`);
    }
  }
});

test("declared expense requires one actual installment and frozen identity", () => {
  const base = {
    idempotencyKey: "synthetic-20261214", description: "Diária eventual sintética",
    supplierEntityId: "entity-demo", unitId: "unit-demo", accountPlanId: "account-demo",
    referenceResultCenterId: "center-demo", competenceMonth: "2026-12", totalCents: 7155,
    installments: [{ number: 1, dueDate: "2026-12-17", amountCents: 7155 }],
    operatorDeclaredPerson: { declarationFingerprint: "a".repeat(64), destinationHash: "b".repeat(64) },
  };
  assert.equal(cliExpenseCreateSchema.safeParse(base).success, true);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...base, forecast: { seriesKey: "recurring:demo:person" } }).success, false);
  assert.equal(cliExpenseCreateSchema.safeParse({ ...base, totalCents: 14310,
    installments: [{ number: 1, dueDate: "2026-12-17", amountCents: 7155 },
      { number: 2, dueDate: "2026-12-18", amountCents: 7155 }] }).success, false);
});
