import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
import { encryptPaymentDestination } from "../../src/features/financial/beneficiaries/security.server";
import { maskPaymentDestination } from "../../src/features/financial/beneficiaries/normalization";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from "firebase/firestore";

const projectId = "demo-coala-boleto";
assertFirestoreEmulatorSafety({ projectId });
const app = initializeApp({ projectId });
const main = getFirestore(app, "coala");
const financial = getFirestore(app, "coala-financeiro");
const auth = getAuth(app);
const origin = "http://127.0.0.1:3117";
const encryptionKey = "ab".repeat(32);
process.env.PAYMENT_DATA_ENCRYPTION_KEY = encryptionKey;

function civilDate(offset: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const date = new Date(`${value.year}-${value.month}-${value.day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

test("API E2E: declared Pix identity, two dates, destination claims and settlement", { timeout: 300_000 }, async context => {
  const server = spawn("node_modules/.bin/next", ["dev", "--hostname", "127.0.0.1", "--port", "3117"], {
    env: { ...process.env, NODE_ENV: "development", PAYMENT_DATA_ENCRYPTION_KEY: encryptionKey },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { logs = (logs + chunk).slice(-4000); });
  context.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill("SIGTERM");
      await new Promise(resolve => server.once("exit", resolve));
    }
  });
  for (let attempt = 0; attempt < 90; attempt++) {
    try { await fetch(`${origin}/login`); break; }
    catch { if (server.exitCode !== null) throw new Error(logs); await new Promise(resolve => setTimeout(resolve, 1000)); }
  }

  const uid = "declared-pix-admin";
  const email = `${uid}@coala.test`;
  await auth.createUser({ uid, email, password: "test-only-password" });
  await auth.setCustomUserClaims(uid, { isDefaultAdmin: true, profileId: uid });
  await main.collection("profiles").doc(uid).set({ name: uid, isDefaultAdmin: true, permissions: {} });
  const now = new Date().toISOString();
  await main.collection("users").doc(uid).set({ username: uid, email, profileId: uid, isActive: true,
    workspaceId: "coala", unitAccessScope: "all", phone: "5598999999999", birthDate: "1990-01-01",
    profileCompliance: { status: "complete", policyVersion: 1, missingFields: [], invalidFields: [],
      evaluatedAt: now, completedAt: now, lastConfirmedAt: now, nextReviewAt: "2099-01-01T00:00:00Z" } });
  const signIn = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "test-only-password", returnSecureToken: true }),
  });
  assert.equal(signIn.status, 200);
  const token = (await signIn.json()).idToken as string;
  const post = (path: string, body: Record<string, unknown> = {}) => fetch(origin + path, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const patch = (path: string, body: Record<string, unknown>) => fetch(origin + path, {
    method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  await main.collection("kiosks").doc("declared-unit").set({ name: "Matriz sintética", workspaceId: "coala", status: "active", active: true });
  await financial.collection("accounts").doc("declared-account").set({ name: "Diárias sintéticas", workspaceId: "coala", active: true, isGroup: false });
  for (const id of ["declared-reference", "declared-kiosk-a", "declared-kiosk-b", "declared-kiosk-c"]) {
    await financial.collection("resultCenters").doc(id).set({ name: id, workspaceId: "coala", active: true, unitIds: ["declared-unit"] });
  }
  const entities = ["declared-person-a", "declared-person-b"];
  const phones = ["+5598991234567", "+5598991234568"];
  const dates = [civilDate(0), civilDate(3)];
  const profiles: { declarationFingerprint: string; destinationHash: string }[] = [];
  const { authorizePaymentRequest, submitPaymentRequest, refreshPaymentRequest } = await import("../../src/features/financial/payment-requests/service.server");
  const { supplierPixSourceFingerprint } = await import("../../src/features/financial/payment-requests/expense-supplier-pix.server");
  for (let index = 0; index < 2; index++) {
    const entityId = entities[index];
    const name = `Pessoa Sintética ${index + 1}`;
    await main.collection("entities").doc(entityId).set({ name, type: "pessoa_fisica", document: "", status: "active", workspaceId: "coala", createdBy: uid });
    const profileResponse = await patch(`/api/financial/beneficiaries/entities/${entityId}`, {
      pixKey: phones[index], pixKeyType: "phone", identityKind: "operator_declared_person",
      purpose: "occasional_work", declarationConfirmed: true, expectedName: name,
    });
    assert.equal(profileResponse.status, 200, `${await profileResponse.clone().text()} ${logs}`);
    const { profile } = await profileResponse.json() as { profile: { declarationFingerprint: string; destinationHash: string } };
    profiles.push({ declarationFingerprint: profile.declarationFingerprint, destinationHash: profile.destinationHash });
    const profileGet = await fetch(`${origin}/api/financial/beneficiaries/entities/${entityId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(profileGet.status, 200);
    const profileBody = await profileGet.text();
    assert.ok(!profileBody.includes(phones[index]), "A leitura declarada não devolve a chave Pix em claro.");
    assert.equal((JSON.parse(profileBody) as { pixKey?: string }).pixKey, undefined);
    const manifest = {
      idempotencyKey: `declared-expense-${index}`, description: `Diária sintética ${index + 1}`,
      supplierEntityId: entityId, unitId: "declared-unit", accountPlanId: "declared-account",
      referenceResultCenterId: "declared-reference", competenceMonth: dates[index].slice(0, 7), totalCents: 7155,
      installments: [{ number: 1, dueDate: dates[index], amountCents: 7155 }],
      apportionments: [
        { resultCenterId: "declared-kiosk-a", percentageBasisPoints: 3334 },
        { resultCenterId: "declared-kiosk-b", percentageBasisPoints: 3333 },
        { resultCenterId: "declared-kiosk-c", percentageBasisPoints: 3333 },
      ],
      operatorDeclaredPerson: { declarationFingerprint: profile.declarationFingerprint, destinationHash: profile.destinationHash },
    };
    const previewResponse = await post("/api/financial/expenses/cli-create", { ...manifest, dryRun: true });
    assert.equal(previewResponse.status, 200, `${await previewResponse.clone().text()} ${logs}`);
    const preview = await previewResponse.json() as { expenseId: string; preflightToken: string; canCreate: boolean };
    assert.equal(preview.canCreate, true);
    const createResponse = await post("/api/financial/expenses/cli-create", { ...manifest, preflightToken: preview.preflightToken });
    assert.equal(createResponse.status, 200, `${await createResponse.clone().text()} ${logs}`);
    const expense = await financial.collection("expenses").doc(preview.expenseId).get();
    assert.equal(expense.get("supplierIdentity.personRef.id"), entityId);
    assert.equal(expense.get("billingIdentity.supplierTaxId"), "");
    if (index === 0) {
      const original = expense.data()!;
      const reverseMap = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).reverse());
      assert.equal(supplierPixSourceFingerprint(original), supplierPixSourceFingerprint({
        ...original, supplierIdentity: reverseMap({ ...original.supplierIdentity,
          personRef: reverseMap(original.supplierIdentity.personRef) }),
        apportionments: original.apportionments.map((row: Record<string, unknown>) => reverseMap(row)),
        rateioPolicy: reverseMap({ ...original.rateioPolicy,
          participants: original.rateioPolicy.participants.map((row: Record<string, unknown>) => reverseMap(row)) }),
      }));
    }
    const preparePath = `/api/financial/expenses/${preview.expenseId}/supplier-pix`;
    const preparation = { supplierEntityId: entityId, amountCents: 7155, operatorDeclaredPerson: true, scheduledFor: dates[index] };
    const prepared = await post(preparePath, preparation);
    assert.equal(prepared.status, 200, `${await prepared.clone().text()} ${logs}`);
    const requestId = (await prepared.json()).request.id as string;
    assert.equal((await post(preparePath, { ...preparation, scheduledFor: dates[1 - index] })).status, 409);
    assert.equal((await post(preparePath, preparation)).status, 200);
    const stored = await financial.collection("bankPaymentRequests").doc(requestId).get();
    assert.equal(stored.get("beneficiarySnapshot.documentHash"), undefined);
    assert.equal(stored.get("scheduledFor"), dates[index]);
    await authorizePaymentRequest(requestId, { uid });
    let sentDate: string | null = null;
    const submitted = await submitPaymentRequest(requestId, { uid }, undefined, async input => {
      sentDate = input.scheduledFor ?? null;
      return { codigoSolicitacao: `bank-declared-${index}`, tipoRetorno: "PROCESSAMENTO", dataPagamento: dates[index] };
    });
    assert.equal(sentDate, dates[index]);
    assert.equal(submitted.scheduledFor, dates[index]);
    if (index === 0) {
      await financial.collection("bankPaymentRequests").doc(requestId).update({ proofStoragePath: `test-only/${requestId}.pdf` });
      const refreshed = await refreshPaymentRequest(requestId, { uid }, async () => ({ transacaoPix: {
        codigoSolicitacao: `bank-declared-${index}`, status: "PAGO", valor: 71.55,
        endToEnd: `e2e-declared-${index}`, dataHoraMovimento: new Date().toISOString(),
        recebedor: { nome: "Nome bancário não comprovado", cpfCnpj: "***.***.***-**" },
      } }));
      assert.equal(refreshed.status, "paid");
      assert.equal(refreshed.beneficiarySnapshot.documentHash, undefined);
      assert.equal(refreshed.beneficiaryVerificationStatus, "unavailable");
      assert.equal((await financial.collection("expenses").doc(preview.expenseId).get()).get("status"), "paid");
    }
  }

  const { resolveDeclaredEntityPixBeneficiary } = await import("../../src/features/financial/beneficiaries/resolver.server");
  for (const [field, value] of [["document", "sem CPF"], ["document", "---"],
    ["document", "123"], ["documentNormalized", "sem CPF"], ["cnpj", "---"], ["cpf", "sem CPF"]] as const) {
    const entityId = `declared-bad-document-${field}-${value.length}`;
    await main.collection("entities").doc(entityId).set({ name: "Pessoa sem documento válido", type: "pessoa_fisica",
      document: "", status: "active", workspaceId: "coala", [field]: value });
    const response = await patch(`/api/financial/beneficiaries/entities/${entityId}`, {
      pixKey: "+5598991234500", pixKeyType: "phone", identityKind: "operator_declared_person",
      purpose: "occasional_work", declarationConfirmed: true, expectedName: "Pessoa sem documento válido",
    });
    assert.ok(response.status >= 400, `${field}: ${value}`);
  }
  await main.collection("entities").doc(entities[1]).update({ documentNormalized: "sem CPF" });
  await assert.rejects(() => resolveDeclaredEntityPixBeneficiary(entities[1]), /incompleto|diverge/);
  await main.collection("entities").doc(entities[1]).update({ documentNormalized: "" });

  await main.collection("entities").doc("declared-other-workspace").set({ name: "Pessoa de outro ambiente",
    type: "pessoa_fisica", document: "", status: "active", workspaceId: "outro" });
  await financial.collection("supplierPaymentProfiles").doc("declared-other-workspace").set({
    entityId: "declared-other-workspace", workspaceId: "outro", identityKind: "operator_declared_person",
    active: true, maskedPaymentDestination: "55*******0000", validatedAt: now,
  });
  const beneficiaryList = await fetch(`${origin}/api/financial/beneficiaries`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(beneficiaryList.status, 200, `${await beneficiaryList.clone().text()} ${logs}`);
  assert.ok(!(await beneficiaryList.text()).includes("declared-other-workspace"));
  const foreignUid = "declared-foreign-admin";
  const foreignEmail = `${foreignUid}@coala.test`;
  await auth.createUser({ uid: foreignUid, email: foreignEmail, password: "test-only-password" });
  await auth.setCustomUserClaims(foreignUid, { isDefaultAdmin: true, profileId: foreignUid });
  await main.collection("profiles").doc(foreignUid).set({ name: foreignUid, isDefaultAdmin: true, permissions: {} });
  await main.collection("users").doc(foreignUid).set({ ...(await main.collection("users").doc(uid).get()).data(),
    username: foreignUid, email: foreignEmail, profileId: foreignUid, workspaceId: "outro" });
  const foreignLogin = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: foreignEmail, password: "test-only-password", returnSecureToken: true }),
  });
  assert.equal(foreignLogin.status, 200);
  const foreignToken = (await foreignLogin.json()).idToken as string;
  assert.equal((await fetch(`${origin}/api/financial/beneficiaries`, {
    headers: { Authorization: `Bearer ${foreignToken}` },
  })).status, 403);

  // A manual expense may use one direct center. These two requested daily expenses above use three-center allocation.
  async function extraExpense(suffix: string, totalCents: number, apportionments?: { resultCenterId: string; percentageBasisPoints: number }[]) {
    const manifest = {
      idempotencyKey: `declared-extra-${suffix}`, description: `Despesa sintética ${suffix}`,
      supplierEntityId: entities[1], unitId: "declared-unit", accountPlanId: "declared-account",
      referenceResultCenterId: "declared-reference", competenceMonth: dates[1].slice(0, 7), totalCents,
      installments: [{ number: 1, dueDate: dates[1], amountCents: totalCents }],
      ...(apportionments ? { apportionments } : {}),
      operatorDeclaredPerson: profiles[1],
    };
    const preview = await post("/api/financial/expenses/cli-create", { ...manifest, dryRun: true });
    assert.equal(preview.status, 200, `${await preview.clone().text()} ${logs}`);
    const { expenseId, preflightToken } = await preview.json() as { expenseId: string; preflightToken: string };
    const created = await post("/api/financial/expenses/cli-create", { ...manifest, preflightToken });
    assert.equal(created.status, 200, `${await created.clone().text()} ${logs}`);
    const prepared = await post(`/api/financial/expenses/${expenseId}/supplier-pix`, {
      supplierEntityId: entities[1], amountCents: totalCents, operatorDeclaredPerson: true, scheduledFor: dates[1],
    });
    assert.equal(prepared.status, 200, `${await prepared.clone().text()} ${logs}`);
    return { expenseId, requestId: (await prepared.json()).request.id as string };
  }
  const direct = await extraExpense("direct", 7255);
  const directRef = financial.collection("expenses").doc(direct.expenseId);
  const directStored = await directRef.get();
  assert.equal(directStored.get("isApportioned"), false);
  assert.equal(directStored.get("resultCenterId"), "declared-reference");
  assert.equal(directStored.get("originModule"), "manual");
  assert.equal(directStored.get("sourceType"), "cli_manual_expense");
  await directRef.update({ originModule: "rh", resultCenterId: "declared-kiosk-a" });
  await assert.rejects(() => authorizePaymentRequest(direct.requestId, { uid }), /despesa|manual|origem|mudou|diverge/i);
  assert.equal((await financial.collection("bankPaymentRequests").doc(direct.requestId).get()).get("status"), "awaiting_financial_authorization");

  const allocated = await extraExpense("allocated", 7355, [
    { resultCenterId: "declared-kiosk-a", percentageBasisPoints: 5000 },
    { resultCenterId: "declared-kiosk-b", percentageBasisPoints: 5000 },
  ]);
  await authorizePaymentRequest(allocated.requestId, { uid });
  await financial.collection("expenses").doc(allocated.expenseId).update({
    rateioPolicy: { criterion: "fixed", participants: [{ resultCenter: "declared-kiosk-c", percentage: 100 }] },
    hasAccountAllocations: true,
  });
  let bankCalls = 0;
  await assert.rejects(() => submitPaymentRequest(allocated.requestId, { uid }, undefined, async () => {
    bankCalls += 1;
    return { codigoSolicitacao: "should-not-send", tipoRetorno: "PROCESSAMENTO" };
  }), /despesa|manual|rateio|mudou|diverge/i);
  assert.equal(bankCalls, 0);

  const changedManifest = { idempotencyKey: "declared-rateio-after-create", description: "Rateio posterior sintético",
    supplierEntityId: entities[1], unitId: "declared-unit", accountPlanId: "declared-account",
    referenceResultCenterId: "declared-reference", competenceMonth: dates[1].slice(0, 7), totalCents: 7455,
    installments: [{ number: 1, dueDate: dates[1], amountCents: 7455 }], operatorDeclaredPerson: profiles[1] };
  const changedPreview = await post("/api/financial/expenses/cli-create", { ...changedManifest, dryRun: true });
  assert.equal(changedPreview.status, 200);
  const changedPreflight = await changedPreview.json() as { expenseId: string; preflightToken: string };
  assert.equal((await post("/api/financial/expenses/cli-create", {
    ...changedManifest, preflightToken: changedPreflight.preflightToken,
  })).status, 200);
  const rateioManifest = { expenseId: changedPreflight.expenseId, unitId: "declared-unit",
    accountPlanId: "declared-account", referenceResultCenterId: "declared-reference",
    competenceMonth: dates[1].slice(0, 7), totalCents: 7455,
    apportionments: [
      { resultCenterId: "declared-kiosk-a", percentageBasisPoints: 5000 },
      { resultCenterId: "declared-kiosk-b", percentageBasisPoints: 5000 },
    ] };
  const rateioPreview = await patch("/api/financial/expenses/cli-create", { ...rateioManifest, dryRun: true });
  assert.equal(rateioPreview.status, 200);
  const rateioToken = (await rateioPreview.json()).preflightToken as string;
  const rateioUpdate = await patch("/api/financial/expenses/cli-create", { ...rateioManifest, preflightToken: rateioToken });
  assert.equal(rateioUpdate.status, 200, `${await rateioUpdate.clone().text()} ${logs}`);
  assert.equal((await post(`/api/financial/expenses/${changedPreflight.expenseId}/supplier-pix`, {
    supplierEntityId: entities[1], amountCents: 7455, operatorDeclaredPerson: true, scheduledFor: dates[1],
  })).status, 200);

  // A forged conversion before first preparation has no server-only CLI claim.
  const secondExpenseId = `expense_cli_${(await import("node:crypto")).createHash("sha256")
    .update("declared-expense-1").digest("hex").slice(0, 40)}`;
  const secondExpense = (await financial.collection("expenses").doc(secondExpenseId).get()).data()!;
  const unclaimedId = "declared-forged-before-prepare";
  await financial.collection("expenses").doc(unclaimedId).set({ ...secondExpense,
    cliBusinessClaimId: "forged-claim", paymentRequestId: null });
  const forgedPreparation = await post(`/api/financial/expenses/${unclaimedId}/supplier-pix`, {
    supplierEntityId: entities[1], amountCents: 7155, operatorDeclaredPerson: true, scheduledFor: dates[1],
  });
  assert.ok(forgedPreparation.status >= 400);
  assert.match(await forgedPreparation.text(), /reserva de criação/);

  // The same destination cannot be reassigned to another entity, including a documented PF.
  await main.collection("entities").doc("declared-duplicate").set({ name: "Outra pessoa", type: "pessoa_fisica", document: "", status: "active", workspaceId: "coala", createdBy: uid });
  assert.ok((await patch("/api/financial/beneficiaries/entities/declared-duplicate", {
    pixKey: phones[0], pixKeyType: "phone", identityKind: "operator_declared_person",
    purpose: "occasional_work", declarationConfirmed: true, expectedName: "Outra pessoa",
  })).status >= 400);
  await main.collection("entities").doc("declared-documental").set({ name: "Pessoa documental", type: "pessoa_fisica", document: "52998224725", status: "active", workspaceId: "coala", createdBy: uid });
  assert.ok((await patch("/api/financial/beneficiaries/entities/declared-documental", {
    pixKey: phones[0], pixKeyType: "phone",
  })).status >= 400);

  // Legacy email masks retain case in the local prefix and domain. All four prefixes must be searched.
  const { saveEntityPixProfile } = await import("../../src/features/financial/beneficiaries/repository.server");
  await main.collection("entities").doc("declared-email-target").set({ name: "Pessoa email", type: "pessoa_fisica", document: "", status: "active", workspaceId: "coala" });
  await main.collection("entities").doc("declared-email-legacy").set({ name: "Pessoa legada", type: "pessoa_fisica", document: "52998224725", status: "active", workspaceId: "coala" });
  for (const prefix of ["ma", "mA", "Ma", "MA"]) {
    const key = `${prefix}@EXAMPLE.COM`;
    await financial.collection("supplierPaymentProfiles").doc("declared-email-legacy").set({
      entityId: "declared-email-legacy", workspaceId: "coala", active: prefix !== "MA", paymentMethod: "pix_key",
      pixKeyType: "email", holderDocument: "52998224725", maskedPaymentDestination: maskPaymentDestination(key),
      encryptedPaymentData: encryptPaymentDestination({ pixKey: key }, encryptionKey), validatedAt: now,
    });
    await assert.rejects(() => saveEntityPixProfile("declared-email-target", {
      pixKey: "ma@example.com", pixKeyType: "email", identityKind: "operator_declared_person",
      purpose: "occasional_work", declarationConfirmed: true, expectedName: "Pessoa email",
    }, { uid }), /vinculada a outro cadastro/);
  }
  await financial.collection("supplierPaymentProfiles").doc("declared-email-legacy").delete();
  const emailProfile = await saveEntityPixProfile("declared-email-target", {
    pixKey: "ma@example.com", pixKeyType: "email", identityKind: "operator_declared_person",
    purpose: "occasional_work", declarationConfirmed: true, expectedName: "Pessoa email",
  }, { uid });
  assert.equal(emailProfile.profile?.identityKind, "operator_declared_person");
  await main.collection("entities").doc("declared-random-target").set({ name: "Pessoa aleatória", type: "pessoa_fisica", document: "", status: "active", workspaceId: "coala" });
  const randomKey = "a550e840-e29b-41d4-a716-446655440000";
  const randomProfile = await saveEntityPixProfile("declared-random-target", {
    pixKey: randomKey, pixKeyType: "random", identityKind: "operator_declared_person",
    purpose: "occasional_work", declarationConfirmed: true, expectedName: "Pessoa aleatória",
  }, { uid });
  assert.equal(randomProfile.profile?.identityKind, "operator_declared_person");
  await assert.rejects(() => saveEntityPixProfile("declared-email-target", {
    pixKey: randomKey, pixKeyType: "random", identityKind: "operator_declared_person",
    purpose: "occasional_work", declarationConfirmed: true, expectedName: "Pessoa email",
  }, { uid }), /vinculada a outro cadastro/);
  await assert.rejects(() => saveEntityPixProfile("declared-email-target", {
    pixKey: "52998224725", pixKeyType: "cpf", identityKind: "operator_declared_person",
    purpose: "occasional_work", declarationConfirmed: true, expectedName: "Pessoa email",
  }, { uid }), /chave Pix não documental/);

  // Concurrent writers, including a documented PF, contend on the same hash claim.
  for (const [id, document] of [["declared-race-a", ""], ["declared-race-b", ""],
    ["declared-race-documental", "52998224725"]] as const) {
    await main.collection("entities").doc(id).set({ name: id, type: "pessoa_fisica", document,
      status: "active", workspaceId: "coala", createdBy: uid });
  }
  const concurrentPhone = "+5598991234599";
  const declaredInput = (expectedName: string) => ({ pixKey: concurrentPhone, pixKeyType: "phone",
    identityKind: "operator_declared_person", purpose: "occasional_work", declarationConfirmed: true, expectedName });
  const pair = await Promise.all(["declared-race-a", "declared-race-b"].map(id =>
    patch(`/api/financial/beneficiaries/entities/${id}`, declaredInput(id))));
  assert.equal(pair.filter(response => response.status === 200).length, 1);
  assert.equal(pair.filter(response => response.status >= 400).length, 1);
  const documentedRace = await patch("/api/financial/beneficiaries/entities/declared-race-documental", {
    pixKey: concurrentPhone, pixKeyType: "phone",
  });
  assert.ok(documentedRace.status >= 400);

  // Date and source guards reject past dates, purchase origins and changed declaration.
  const secondPath = `/api/financial/expenses/${secondExpenseId}/supplier-pix`;
  for (const [suffix, mutation] of [["forecast", { provisionType: "forecast" }],
    ["purchase", { originModule: "purchasing", purchaseOrderId: "synthetic-order" }],
    ["rh", { originModule: "rh" }], ["inbox", { financialInboxMessageId: "synthetic-inbox" }],
    ["installments", { paymentMethod: "installments" }],
    ["single-with-two-installments", { installments: [...secondExpense.installments, ...secondExpense.installments] }]] as const) {
    const foreignExpenseId = `declared-ineligible-${suffix}`;
    await financial.collection("expenses").doc(foreignExpenseId).set({ ...secondExpense, ...mutation, paymentRequestId: null });
    assert.ok((await post(`/api/financial/expenses/${foreignExpenseId}/supplier-pix`, {
      supplierEntityId: entities[1], amountCents: 7155,
      operatorDeclaredPerson: true, scheduledFor: dates[1],
    })).status >= 400, suffix);
  }
  assert.ok((await post(secondPath, { supplierEntityId: entities[1], amountCents: 7155,
    operatorDeclaredPerson: true, scheduledFor: civilDate(-1) })).status >= 400);
  await assert.rejects(() => refreshPaymentRequest(`expense_supplier_pix_${secondExpenseId}`, { uid }, async () => ({
    transacaoPix: { codigoSolicitacao: "wrong-bank-id", status: "PAGO", valor: 71.55,
      endToEnd: "wrong-end-to-end" },
  })), /IDs bancários/);
  await main.collection("entities").doc(entities[1]).update({ name: "Nome alterado" });
  assert.ok((await post(secondPath, { supplierEntityId: entities[1], amountCents: 7155,
    operatorDeclaredPerson: true, scheduledFor: dates[1] })).status >= 400);

  const { collectPersonSource } = await import("../../src/features/privacy/person-inventory.server");
  const inventoryActor = { isDefaultAdmin: true, workspace_id: "coala",
    userDoc: { unitAccessScope: "all" }, permissions: {} } as any;
  const subject = { namespace: "main.entities", id: entities[0] } as const;
  const claimInventory = await collectPersonSource({ actor: inventoryActor,
    sourceId: "supplier-payment-destination-claim-subjects", ref: subject, limit: 10 });
  assert.equal(claimInventory.items.length, 1);
  const expenseInventory = await collectPersonSource({ actor: inventoryActor,
    sourceId: "financial-declared-person-expenses", ref: subject, limit: 10 });
  assert.equal(expenseInventory.items.length, 1);
  const actorInventory = await collectPersonSource({ actor: inventoryActor,
    sourceId: "supplier-payment-destination-claim-actors", ref: { namespace: "main.users", id: uid }, limit: 10 });
  assert.ok(actorInventory.items.length >= 2);
});

test("regras: cliente financeiro não forja nem converte despesa declarada", async () => {
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(":");
  const env = await initializeTestEnvironment({ projectId: "demo-declared-expense-rules", firestore: {
    host, port: Number(port), rules: await readFile("firestore.financial.rules", "utf8"),
  } });
  try {
    await env.withSecurityRulesDisabled(async context => {
      const store = context.firestore();
      await setDoc(doc(store, "users/declared-rules-user"), { active: true, sessionVersion: 0,
        permissions: { view: true, expenses: { view: true, create: true, edit: true, delete: true } } });
      await setDoc(doc(store, "accounts/declared-account"), { active: true, isGroup: false });
      await setDoc(doc(store, "expenses/server-declared"), { workspaceId: "coala", accountPlan: "declared-account",
        accountId: "declared-account", status: "pending", originModule: "manual", sourceType: "cli_manual_expense",
        supplierIdentity: { identityKind: "operator_declared_person" }, cliBusinessClaimId: "server-claim" });
    });
    const store = env.authenticatedContext("declared-rules-user", { sessionVersion: 0 }).firestore();
    const ordinary = { workspaceId: "coala", accountPlan: "declared-account", accountId: "declared-account",
      status: "pending", provisionType: "actual" };
    await assertSucceeds(setDoc(doc(store, "expenses/ordinary"), ordinary));
    await assertSucceeds(getDoc(doc(store, "expenses/ordinary")));
    await assertFails(setDoc(doc(store, "expenses/forged-create"), { ...ordinary,
      originModule: "manual", sourceType: "cli_manual_expense", cliCreationFingerprint: "forged",
      supplierIdentity: { identityKind: "operator_declared_person" }, cliBusinessClaimId: "forged-claim" }));
    await assertFails(updateDoc(doc(store, "expenses/ordinary"), {
      originModule: "manual", sourceType: "cli_manual_expense", provisionType: "actual",
      cliCreationFingerprint: "forged", supplierIdentity: { identityKind: "operator_declared_person" },
      cliBusinessClaimId: "forged-claim",
    }));
    await assertFails(updateDoc(doc(store, "expenses/server-declared"), { resultCenterId: "forged-center" }));
    await assertFails(deleteDoc(doc(store, "expenses/server-declared")));
    await assertSucceeds(updateDoc(doc(store, "expenses/ordinary"), { description: "Edição documental ordinária" }));
  } finally { await env.cleanup(); }
});
