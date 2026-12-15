import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { hrDbAdmin: hr } = await import("../../src/lib/firebase-rh-admin.ts");
const { dbAdmin: main } = await import("../../src/lib/firebase-admin.ts");
const { createPaymentRequest, authorizePaymentRequest, submitPaymentRequest, refreshPaymentRequest } = await import("../../src/features/financial/payment-requests/service.server.ts");
const actor = { uid: "schedule-operator", email: "schedule@example.test" };
const at = "2026-12-15T18:00:00.000Z", cpf = "52998224725";

for (const [label, returned, expected] of [
  ["21", "2026-12-21", "2026-12-21"], ["22", "2026-12-22", "2026-12-22"],
  ["absent", undefined, null], ["invalid-calendar", "2026-02-30", null],
  ["invalid-text", "2026-12-21unexpected", null], ["timestamp", "2026-12-21T09:00:00-03:00", "2026-12-21"],
]) test(`salary persists bank ID/date atomically (${label}); refresh never echoes requested date`, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  const employeeId = `schedule-employee-${label}`, uid = `schedule-user-${label}`, sourceId = `schedule-actual-${label}`;
  await main.collection("users").doc(uid).set({ workspaceId: "coala", username: `Synthetic ${label}`, hrEmployeeId: employeeId });
  const employee = hr.collection("employees").doc(employeeId);
  await employee.set({ name: `Synthetic ${label}`, status: "active", auth_uid: uid, synced_at: at });
  for (const [key, value] of [["employee.cpf", cpf], ["employee.pix_key", cpf], ["employee.pix_key_type", "cpf"]]) {
    await employee.collection("field_values").doc(key).set({ value_text: value, updated_at: at });
  }
  const expense = db.collection("expenses").doc(sourceId);
  await expense.set({ workspaceId: "coala", provisionType: "actual", status: "pending", payrollEarningType: "salary", payrollComponent: "thirteenth_balance",
    employeeId, employeeUserId: uid, competenceMonth: "2026-12", totalValue: 123.45, dueDate: "2026-12-18T15:00:00Z", description: `Synthetic salary ${label}` });
  const prepared = await createPaymentRequest({ sourceType: "salary", sourceId, expenseId: sourceId, beneficiaryReference: { sourceType: "employee", sourceId: employeeId },
    amount: 123.45, description: `Synthetic salary ${label}`, scheduledFor: "2026-12-21" }, actor);
  await authorizePaymentRequest(prepared.id, actor);
  let posts = 0; const bankId = randomUUID();
  const submitted = await submitPaymentRequest(prepared.id, actor, undefined, async (input) => {
    posts += 1; assert.equal(input.scheduledFor, "2026-12-21");
    return { tipoRetorno: "APROVACAO", codigoSolicitacao: bankId, ...(returned === undefined ? {} : { dataPagamento: returned }) };
  });
  assert.equal(submitted.status, "awaiting_bank_approval");
  const stored = (await db.collection("bankPaymentRequests").doc(prepared.id).get()).data();
  assert.equal(stored.interRequestId, bankId); assert.equal(stored.bankScheduledFor, expected); assert.equal(stored.scheduledFor, "2026-12-21");
  assert.equal(stored.bankStatus, "APROVACAO"); assert.equal(stored.paidAt, undefined);
  const events = await db.collection("bankPaymentRequests").doc(prepared.id).collection("events").where("type", "==", "BANK_APPROVAL_REQUIRED").get();
  assert.equal(events.size, 1); assert.equal(events.docs[0].get("bankScheduledFor"), expected); assert.equal(events.docs[0].get("interRequestId"), bankId);
  // Other bank timestamps are not the accepted payment date. An unknown status
  // must not become scheduled from the original input when the bank date is null.
  const refreshed = await refreshPaymentRequest(prepared.id, actor, async (id) => {
    assert.equal(id, bankId);
    return { transacaoPix: { codigoSolicitacao: bankId, status: "IN_ANALYSIS", valor: 123.45,
      recebedor: { cpfCnpj: cpf }, dataHoraSolicitacao: "2026-12-23T12:00:00Z", dataHoraMovimento: "2026-12-24T12:00:00Z" } };
  });
  assert.equal(refreshed.bankScheduledFor, expected);
  assert.equal(refreshed.status, expected ? "scheduled" : "processing");
  assert.equal(refreshed.nextBankStatusCheckAt, expected ? `${expected}T09:00:00.000Z` : "2026-12-15T18:05:00.000Z");
  assert.equal((await expense.get()).get("status"), "pending"); assert.equal((await expense.get()).get("paidAt"), undefined);
  assert.equal(posts, 1); assert.equal((await db.collection("payments").where("expenseId", "==", sourceId).get()).empty, true);
});
