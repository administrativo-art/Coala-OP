import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";

import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

const projectId = "demo-coala-boleto";
assertFirestoreEmulatorSafety({ projectId });
const app = initializeApp({ projectId });
const db = getFirestore(app, "coala");
const financial = getFirestore(app, "coala-financeiro");
const hr = getFirestore(app, "coala-rh");
const auth = getAuth(app);
const origin = "http://127.0.0.1:3110";
const scheduledFor = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

test("API E2E: cria salário idempotente e bloqueia divergência e falta de permissão", { timeout: 240_000 }, async (context) => {
  const server = spawn("node_modules/.bin/next", ["dev", "--hostname", "127.0.0.1", "--port", "3110"], {
    env: { ...process.env, NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", (chunk) => { logs = (logs + chunk).slice(-5000); });
  }
  context.after(async () => {
    server.kill("SIGTERM");
    await new Promise((resolve) => server.once("exit", resolve));
  });
  for (let attempt = 0; attempt < 90; attempt += 1) {
    try {
      await fetch(`${origin}/login`);
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  async function createUser(uid: string, isDefaultAdmin: boolean) {
    const email = `${uid}@coala.test`;
    await auth.createUser({ uid, email, password: "test-only-password" });
    await auth.setCustomUserClaims(uid, { isDefaultAdmin, profileId: uid });
    await db.collection("profiles").doc(uid).set({ name: uid, isDefaultAdmin, permissions: {} });
    const now = new Date().toISOString();
    await db.collection("users").doc(uid).set({
      username: uid,
      email,
      profileId: uid,
      isActive: true,
      phone: "5598999999999",
      birthDate: "1990-01-01",
      profileCompliance: {
        status: "complete",
        policyVersion: 1,
        missingFields: [],
        invalidFields: [],
        evaluatedAt: now,
        completedAt: now,
        lastConfirmedAt: now,
        nextReviewAt: "2099-01-01T00:00:00Z",
      },
    });
    const response = await fetch(
      `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "test-only-password", returnSecureToken: true }),
      },
    );
    const credentials = await response.json();
    assert.equal(response.status, 200);
    assert.equal(typeof credentials.idToken, "string");
    return credentials.idToken as string;
  }

  const adminToken = await createUser("salary-admin", true);
  const restrictedToken = await createUser("salary-restricted", false);
  const employeeDocumentId = "salary-employee-hr";
  const employeeAuthId = "salary-employee-auth";
  const expenseId = "salary_202609_salary-employee-auth";
  const description = "Salário - 09/2026 | Pessoa Teste";

  const employee = hr.collection("employees").doc(employeeDocumentId);
  await employee.set({ name: "Pessoa Teste", status: "active", auth_uid: employeeAuthId, synced_at: Timestamp.now() });
  await employee.collection("field_values").doc("employee.cpf").set({ value_text: "12345678901" });
  await employee.collection("field_values").doc("employee.pix_key").set({ value_text: "91999999999", updated_at: Timestamp.now() });
  await employee.collection("field_values").doc("employee.pix_key_type").set({ value_text: "phone", updated_at: Timestamp.now() });
  await financial.collection("expenses").doc(expenseId).set({
    workspaceId: "coala",
    status: "pending",
    provisionType: "actual",
    payrollEarningType: "salary",
    employeeId: employeeAuthId,
    totalValue: 1768.82,
    description,
  });

  const payload = {
    sourceType: "salary",
    sourceId: expenseId,
    expenseId,
    beneficiaryReference: { sourceType: "employee", sourceId: employeeDocumentId },
    amount: 1768.82,
    description,
    scheduledFor,
  };
  const create = (token: string, body = payload) => fetch(`${origin}/api/financial/payment-requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const denied = await create(restrictedToken);
  assert.equal(denied.status, 403);

  const first = await create(adminToken);
  const firstBody = await first.json();
  assert.equal(first.status, 201, `${JSON.stringify(firstBody)}\n${logs}`);
  assert.equal(firstBody.request.sourceType, "salary");
  assert.equal(firstBody.request.status, "awaiting_financial_authorization");
  assert.equal(firstBody.request.expenseId, expenseId);
  assert.equal((await financial.collection("expenses").doc(expenseId).get()).get("paymentRequestId"), firstBody.request.id);

  const repeated = await create(adminToken);
  const repeatedBody = await repeated.json();
  assert.equal(repeated.status, 201, JSON.stringify(repeatedBody));
  assert.equal(repeatedBody.request.id, firstBody.request.id);

  const divergentExpenseId = `${expenseId}-divergent`;
  await financial.collection("expenses").doc(divergentExpenseId).set({
    workspaceId: "coala",
    status: "pending",
    provisionType: "actual",
    payrollEarningType: "salary",
    employeeId: employeeAuthId,
    totalValue: 1768.82,
    description,
  });
  const divergent = await create(adminToken, {
    ...payload,
    sourceId: divergentExpenseId,
    expenseId: divergentExpenseId,
    amount: 1768.81,
  });
  assert.equal(divergent.status, 400);
  assert.equal((await financial.collection("bankPaymentRequests").where("sourceType", "==", "salary").get()).size, 1);

  const oldId = firstBody.request.id as string;
  const oldRef = financial.collection("bankPaymentRequests").doc(oldId);
  await oldRef.update({ status: "scheduled", bankStatus: "AGENDAMENTO_CANCELADO", interRequestId: "pix-original-fixture" });
  const newDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const replace = (token: string) => fetch(`${origin}/api/financial/payment-requests/${oldId}/cancel-and-replace`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ scheduledFor: newDate, confirmed: true }),
  });
  assert.equal((await replace(restrictedToken)).status, 403);
  const { getPaymentRequest } = await import("../../src/features/financial/payment-requests/repository.server");
  const { replaceCancelledSalaryPix } = await import("../../src/features/financial/payment-requests/salary-pix-replacement.server");
  const { authorizePaymentRequest, markStalePaymentSubmissionForReview, refreshPaymentRequest, submitPaymentRequest } = await import("../../src/features/financial/payment-requests/service.server");
  const { queueMatchedBankPayment, registerReportedPayment } = await import("../../src/features/financial/obligations/service.server");
  const original = await getPaymentRequest(oldId);
  const actor = { uid: "salary-admin", workspaceId: "coala" };
  const observe = async (id: string, status: string, valor = 1768.82) => {
    assert.equal(id, "pix-original-fixture");
    return { transacaoPix: { codigoSolicitacao: id, status, valor, recebedor: { cpfCnpj: "***456789**" } } };
  };
  await assert.rejects(replaceCancelledSalaryPix(original, newDate, actor, (id) => observe(id, "AGENDADO")), /não confirmou o cancelamento/);
  await assert.rejects(replaceCancelledSalaryPix(original, newDate, actor, (id) => observe(id, "AGENDAMENTO_CANCELADO", 1)), /não confirmou o cancelamento/);
  await assert.rejects(replaceCancelledSalaryPix(original, newDate, actor, async () => ({ transacaoPix: { status: "CANCELADO" } })), /não confirmou o cancelamento/);
  await assert.rejects(replaceCancelledSalaryPix(original, newDate, actor, async (id) => ({
    transacaoPix: { ...(await observe(id, "CANCELADO")).transacaoPix, codigoSolicitacao: "other-bank-id" },
  })), /não confirmou o cancelamento/);
  await assert.rejects(replaceCancelledSalaryPix(original, newDate, actor, async (id) => ({
    transacaoPix: { ...(await observe(id, "CANCELADO")).transacaoPix, recebedor: { cpfCnpj: "11111111111" } },
  })), /não confirmou o cancelamento/);
  const key = employee.collection("field_values").doc("employee.pix_key");
  await key.update({ value_text: "98988887777", updated_at: Timestamp.now() });
  await assert.rejects(replaceCancelledSalaryPix(original, newDate, actor, (id) => observe(id, "AGENDAMENTO_CANCELADO")), /destino Pix original mudou/);
  await key.update({ value_text: "91999999999", updated_at: Timestamp.now() });
  const cancelled = (id: string) => observe(id, "AGENDAMENTO_CANCELADO");
  const expense = financial.collection("expenses").doc(expenseId);
  await expense.update({ payrollCycleId: "incomplete-origin" });
  await assert.rejects(replaceCancelledSalaryPix(original, newDate, actor, cancelled), /origem da folha está incompleta/);
  assert.equal((await expense.get()).get("paymentRequestId"), oldId);
  await expense.update({ payrollCycleId: FieldValue.delete() });
  const [replacement, concurrent] = await Promise.all([
    replaceCancelledSalaryPix(original, newDate, actor, cancelled),
    replaceCancelledSalaryPix(original, newDate, actor, cancelled),
  ]);
  assert.equal(replacement.id, concurrent.id);
  assert.notEqual(replacement.idempotencyKey, original.idempotencyKey);
  assert.equal(replacement.status, "awaiting_financial_authorization");
  assert.equal((await oldRef.get()).get("status"), "cancelled");
  assert.equal((await financial.collection("expenses").doc(expenseId).get()).get("paymentRequestId"), replacement.id);
  const resumed = await replace(adminToken);
  assert.equal(resumed.status, 200, `${resumed.status}\n${logs}`);
  const resumedBody = (await resumed.json()).request;
  assert.equal(resumedBody.id, replacement.id);
  assert.equal(resumedBody.idempotencyKey, undefined);
  assert.equal(resumedBody.beneficiarySnapshot, undefined);
  const recreated = await create(adminToken, { ...payload, scheduledFor: newDate });
  assert.equal(recreated.status, 201);
  const recreatedBody = (await recreated.json()).request;
  assert.equal(recreatedBody.id, replacement.id);
  assert.equal(recreatedBody.beneficiarySnapshot, undefined);
  assert.equal(recreatedBody.idempotencyKey, undefined);

  const authorize = await fetch(`${origin}/api/financial/payment-requests/${replacement.id}/authorize`, {
    method: "POST", headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(authorize.status, 200, `${authorize.status}\n${logs}`);
  assert.equal((await authorize.json()).request.status, "ready_to_submit");
  let submissions = 0;
  const forbidden = async () => assert.fail("O envio ao banco deveria estar bloqueado.");
  await assert.rejects(submitPaymentRequest(replacement.id, { ...actor, workspaceId: "outro" }, undefined, forbidden,
    { readSalaryReplacementBank: cancelled }), /não pertence ao workspace/);
  const debit = financial.collection("expectedBankDebits").doc(`request_${oldId}`);
  await debit.set({ status: "matched" });
  await assert.rejects(submitPaymentRequest(replacement.id, actor, undefined, forbidden,
    { readSalaryReplacementBank: cancelled }), /débito esperado/);
  await debit.delete();
  await assert.rejects(submitPaymentRequest(replacement.id, actor, undefined, async () => {
    assert.fail("Uma ordem anterior ativa bloqueia o envio.");
  }, { readSalaryReplacementBank: (id) => observe(id, "AGENDADO") }), /não confirmou o cancelamento/);
  await assert.rejects(submitPaymentRequest(replacement.id, actor, async () => {
    await key.update({ value_text: "98988887777" });
  }, forbidden, { readSalaryReplacementBank: cancelled }), /destino Pix do salário mudou/);
  const restored = await getPaymentRequest(replacement.id);
  assert.equal(restored.status, "ready_to_submit");
  assert.equal(restored.submissionAttemptCount, 0);
  assert.equal(restored.idempotencyKey, replacement.idempotencyKey);
  await key.update({ value_text: "91999999999" });
  await assert.rejects(submitPaymentRequest(replacement.id, actor, async () => {
    await expense.update({ employeeId: "different-employee" });
  }, forbidden, { readSalaryReplacementBank: cancelled }), /favorecido não corresponde ao colaborador/);
  assert.equal((await getPaymentRequest(replacement.id)).status, "ready_to_submit");
  assert.equal((await expense.get()).get("salaryPixDispatch"), undefined);
  await expense.update({ employeeId: employeeAuthId });
  await assert.rejects(submitPaymentRequest(replacement.id, actor, async () => {
    await markStalePaymentSubmissionForReview(replacement.id, new Date(Date.now() + 60_000));
  }, forbidden, { readSalaryReplacementBank: cancelled }), /a reserva do pagamento mudou/i);
  assert.equal((await expense.get()).get("salaryPixDispatch"), undefined);
  await financial.collection("bankPaymentRequests").doc(replacement.id).update({ status: "ready_to_submit",
    submissionStartedAt: FieldValue.delete(), submissionReservationId: FieldValue.delete(), lastError: FieldValue.delete(),
    submissionAttemptCount: 0 });
  const sent = await submitPaymentRequest(replacement.id, actor, undefined, async (input) => {
    submissions++;
    assert.equal(input.amount, 1768.82);
    assert.equal(input.scheduledFor, newDate);
    assert.equal(input.idempotencyKey, replacement.idempotencyKey);
    assert.equal(input.beneficiary.pixKey, "91999999999");
    assert.equal((await expense.get()).get("salaryPixDispatch.requestId"), replacement.id);
    await assert.rejects(registerReportedPayment(expenseId, {
      idempotencyKey: "manual-race-salary", paidAt: new Date().toISOString(), interest: 0, fine: 0, notes: "",
      splits: [{ amount: 1768.82, accountId: "test-account", accountName: "Conta teste", paymentMethodId: "pix", paymentMethodLabel: "Pix" }],
    }, actor), /Pix salarial em acompanhamento/);
    await markStalePaymentSubmissionForReview(replacement.id, new Date(Date.now() + 60_000));
    return { tipoRetorno: "APROVACAO", codigoSolicitacao: "pix-substitute-fixture", dataPagamento: newDate };
  }, { readSalaryReplacementBank: cancelled });
  assert.equal(submissions, 1);
  assert.equal(sent.status, "awaiting_bank_approval");
  const closed = await refreshPaymentRequest(replacement.id, actor, async (id) => ({
    transacaoPix: { codigoSolicitacao: id, status: "AGENDAMENTO_CANCELADO", valor: 1768.82 },
  }));
  assert.equal(closed.status, "rejected");
  assert.equal((await expense.get()).get("salaryPixDispatch"), undefined);
  await assert.rejects(replaceCancelledSalaryPix(closed, scheduledFor, actor, forbidden), /não está apta para substituição/);
  await expense.update({ paymentRequestId: "other" });
  assert.equal((await replace(adminToken)).status, 409);

  const uncertainId = `${expenseId}-unknown-response`;
  const uncertainExpense = financial.collection("expenses").doc(uncertainId);
  await uncertainExpense.set({ workspaceId: "coala", status: "pending", provisionType: "actual", payrollEarningType: "salary",
    employeeId: employeeAuthId, totalValue: 1768.82, description });
  const uncertainSeed = await create(adminToken, { ...payload, sourceId: uncertainId, expenseId: uncertainId });
  assert.equal(uncertainSeed.status, 201);
  const uncertainOriginalId = (await uncertainSeed.json()).request.id;
  await financial.collection("bankPaymentRequests").doc(uncertainOriginalId).update({ status: "scheduled", interRequestId: "pix-unknown-fixture" });
  const observeCancelledAlternate = async (id: string) => ({ transacaoPix: { codigoSolicitacao: id, status: "CANCELADO", valor: 1768.82 } });
  const uncertainRequest = await replaceCancelledSalaryPix(await getPaymentRequest(uncertainOriginalId), newDate, actor, observeCancelledAlternate);
  await authorizePaymentRequest(uncertainRequest.id, actor);
  let dispatchAttempted = false;
  await assert.rejects(submitPaymentRequest(uncertainRequest.id, actor, undefined, async () => {
    dispatchAttempted = true;
    throw new Error("fixture lost bank response");
  }, { readSalaryReplacementBank: observeCancelledAlternate }), Error);
  assert.equal(dispatchAttempted, true);
  assert.equal((await getPaymentRequest(uncertainRequest.id)).status, "failed");
  await assert.rejects(submitPaymentRequest(uncertainRequest.id, actor, undefined, forbidden,
    { readSalaryReplacementBank: observeCancelledAlternate }), /Pix salarial em acompanhamento/);
  await assert.rejects(registerReportedPayment(uncertainId, {
    idempotencyKey: "manual-unknown-salary", paidAt: new Date().toISOString(), interest: 0, fine: 0, notes: "",
    splits: [{ amount: 1768.82, accountId: "test-account", accountName: "Conta teste", paymentMethodId: "pix", paymentMethodLabel: "Pix" }],
  }, actor), /Pix salarial em acompanhamento/);
  await assert.rejects(queueMatchedBankPayment({ batch: financial.batch(), expenseId: uncertainId,
    expense: (await uncertainExpense.get()).data()!, bankTransactionId: "statement-unknown-fixture",
    principalAmount: 1768.82, cashAmount: 1768.82, paidAt: Timestamp.now(), actor }), /Pix salarial em acompanhamento/);
});
