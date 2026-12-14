import assert from "node:assert/strict";
import test from "node:test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { NextRequest } from "next/server";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

const projectId = "demo-coala-boleto";
assertFirestoreEmulatorSafety({ projectId });
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? "";
assert.match(authHost, /^(?:localhost|127\.0\.0\.1):\d+$/);

test("CLI rateia despesa com boleto em aprovação e cria previsão uma vez", { timeout: 120_000 }, async () => {
  const app = initializeApp({ projectId }, "cli-rateio-e2e");
  const mainDb = getFirestore(app, "coala");
  const financialDb = getFirestore(app, "coala-financeiro");
  const auth = getAuth(app);
  const { POST, PATCH } = await import("../../src/app/api/financial/expenses/cli-create/route");

  async function token(uid: string, admin: boolean) {
    const email = `${uid}@coala.test`;
    await auth.createUser({ uid, email, password: "test-only-password" });
    await auth.setCustomUserClaims(uid, { isDefaultAdmin: admin, profileId: uid });
    await mainDb.collection("profiles").doc(uid).set({ name: uid, isDefaultAdmin: admin,
      permissions: { financial: { view: true, expenses: { view: true, create: true } } } });
    await mainDb.collection("users").doc(uid).set({
      username: uid, email, profileId: uid, isActive: true,
      unitAccessScope: admin ? "all" : "selected", unitAccessUnitIds: admin ? [] : ["unit-a"],
      phone: "5598999999999", birthDate: "1990-01-01",
      profileCompliance: { status: "complete", policyVersion: 1, missingFields: [], invalidFields: [],
        evaluatedAt: new Date().toISOString(), completedAt: new Date().toISOString(),
        lastConfirmedAt: new Date().toISOString(), nextReviewAt: "2099-01-01T00:00:00Z" },
    });
    const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "test-only-password", returnSecureToken: true }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).idToken as string;
  }
  const [admin, restricted] = await Promise.all([token("cli-rateio-admin", true), token("cli-rateio-restricted", false)]);
  const supplierEntityId = "cli-rateio-supplier";
  await Promise.all([
    mainDb.collection("entities").doc(supplierEntityId).set({ name: "Fornecedor fictício", type: "pessoa_fisica",
      document: "52998224725", status: "active", workspaceId: "coala" }),
    mainDb.collection("kiosks").doc("unit-a").set({ name: "Unidade teste", workspaceId: "coala", status: "active" }),
    financialDb.collection("accounts").doc("final-account").set({ name: "Despesa teste", workspaceId: "coala", active: true, isGroup: false }),
    financialDb.collection("resultCenters").doc("center-a").set({ name: "Centro teste", workspaceId: "coala", active: true, unitIds: ["unit-a"] }),
  ]);
  const manifest = {
    description: "Manutenção fictícia", supplierEntityId, unitId: "unit-a", accountPlanId: "final-account",
    referenceResultCenterId: "center-a", totalCents: 53000,
  };
  const call = (handler: typeof POST | typeof PATCH, method: "POST" | "PATCH", access: string, body: Record<string, unknown>) => (
    handler(new NextRequest("http://127.0.0.1/api/financial/expenses/cli-create", {
      method, headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }), undefined)
  );
  const createExpense = async (input: Record<string, unknown>) => {
    const preview = await call(POST, "POST", admin, { ...input, dryRun: true });
    assert.equal(preview.status, 200, await preview.clone().text());
    const { preflightToken } = await preview.json() as { preflightToken: string };
    return call(POST, "POST", admin, { ...input, preflightToken });
  };
  await Promise.all([
    financialDb.collection("resultCenters").doc("center-b").set({ name: "Outro centro", active: true, workspaceId: "coala" }),
    financialDb.collection("resultCenters").doc("center-c").set({ name: "Terceiro centro", active: true, workspaceId: "coala" }),
  ]);
  const apportionments = [
    { resultCenterId: "center-a", percentageBasisPoints: 3334 },
    { resultCenterId: "center-b", percentageBasisPoints: 3333 },
    { resultCenterId: "center-c", percentageBasisPoints: 3333 },
  ];
  const actual = { ...manifest, idempotencyKey: "rateio-actual", competenceMonth: "2027-01",
    installments: [{ number: 1, dueDate: "2027-01-15", amountCents: manifest.totalCents }] };
  const created = await createExpense(actual);
  assert.equal(created.status, 200, await created.clone().text());
  const { expenseId } = await created.json() as { expenseId: string };
  const expense = financialDb.collection("expenses").doc(expenseId);
  const request = financialDb.collection("bankPaymentRequests").doc(`expense_boleto_${expenseId}`);
  await request.set({ expenseId, workspaceId: "coala", sourceType: "expense_boleto",
    status: "awaiting_bank_approval", interRequestId: "fictional-inter-order", amount: 530 });
  await expense.update({ paymentRequestId: request.id, paymentSchedulingStatus: "awaiting_bank_approval" });
  const bankBefore = (await request.get()).data();
  const expenseBefore = (await expense.get()).data()!;
  const rateio = { expenseId, unitId: actual.unitId, accountPlanId: actual.accountPlanId,
    referenceResultCenterId: actual.referenceResultCenterId, competenceMonth: actual.competenceMonth,
    totalCents: actual.totalCents, apportionments };
  const patch = (access: string, body: Record<string, unknown>) => call(PATCH, "PATCH", access, body);
  assert.equal((await patch(restricted, { ...rateio, dryRun: true })).status, 403);
  assert.equal((await patch(admin, rateio)).status, 409);
  assert.equal((await patch(admin, { ...rateio, totalCents: 1, dryRun: true })).status, 409);
  const preview = await patch(admin, { ...rateio, dryRun: true });
  assert.equal(preview.status, 200, await preview.clone().text());
  const { preflightToken } = await preview.json() as { preflightToken: string };
  assert.deepEqual((await expense.get()).data(), expenseBefore);
  const applied = await patch(admin, { ...rateio, preflightToken });
  assert.equal(applied.status, 200, await applied.clone().text());
  assert.equal((await applied.json()).changed, true);
  const updated = (await expense.get()).data()!;
  const editedFields = new Set(["isApportioned", "apportionments", "resultCenter", "resultCenterId", "resultCenterName",
    "rateioCriterion", "rateioEffectiveFrom", "rateioFirstMonthMode", "rateioVersionId", "rateioPolicy", "updatedAt", "updatedBy"]);
  const remaining = (doc: Record<string, unknown>) => Object.fromEntries(Object.entries(doc).filter(([key]) => !editedFields.has(key)));
  assert.deepEqual(remaining(updated), remaining(expenseBefore));
  assert.deepEqual((await request.get()).data(), bankBefore);
  assert.equal(updated.isApportioned, true);
  assert.deepEqual(updated.apportionments.map((row: { percentage: number }) => row.percentage), [33.34, 33.33, 33.33]);
  assert.equal((await patch(admin, { ...rateio, preflightToken }).then(response => response.json())).changed, false);
  assert.equal((await expense.collection("events").where("type", "==", "EXPENSE_RATEIO_UPDATED").get()).size, 1);

  const forecast = { ...actual, idempotencyKey: "rateio-forecast", competenceMonth: "2027-02",
    installments: [{ number: 1, dueDate: "2027-02-15", amountCents: manifest.totalCents }],
    forecast: { seriesKey: "recurring:honorario-contabil:unidade-teste" }, apportionments };
  assert.equal((await call(POST, "POST", restricted, { ...actual, dryRun: true })).status, 200);
  assert.equal((await call(POST, "POST", restricted, { ...forecast, dryRun: true })).status, 403);
  const result = await createExpense(forecast);
  assert.equal(result.status, 200, await result.clone().text());
  const { expenseId: forecastId } = await result.json() as { expenseId: string };
  const stored = (await financialDb.collection("expenses").doc(forecastId).get()).data()!;
  assert.equal(stored.provisionType, "forecast");
  assert.equal(stored.status, "provisioned");
  assert.equal(stored.provisionSeriesKey, forecast.forecast.seriesKey);
  assert.deepEqual(stored.apportionments, updated.apportionments);
  assert.equal((await financialDb.collection("bankPaymentRequests").where("expenseId", "==", forecastId).get()).empty, true);
  assert.equal((await createExpense(forecast).then(response => response.json())).duplicate, true);
  assert.equal((await createExpense({ ...forecast, idempotencyKey: "rateio-forecast-duplicado", totalCents: 58000,
    installments: [{ number: 1, dueDate: "2027-02-17", amountCents: 58000 }] })).status, 409);
  const { forecast: _forecast, ...actualAfterForecast } = forecast;
  assert.equal((await createExpense({ ...actualAfterForecast, idempotencyKey: "rateio-actual-after-forecast" })).status, 200);
});
