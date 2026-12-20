import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { initializeApp } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { encryptPaymentDestination } from "../../src/features/financial/beneficiaries/security.server";
import { authorizePaymentRequest, createInboxBarcodePaymentRequest, createInboxPixCopyPastePaymentRequest,
  submitPaymentRequest } from "../../src/features/financial/payment-requests/service.server";
import { analyzeFinancialInboxMessage, linkInboxChargeToExistingExpense } from "../../src/features/financial/inbox/workflow.server";
import { collectPersonSource } from "../../src/features/privacy/person-inventory.server";
import { prepareExpenseSupplierPix } from "../../src/features/financial/payment-requests/expense-supplier-pix.server";
import { queueMatchedBankPayment } from "../../src/features/financial/obligations/service.server";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

const projectId = "demo-coala-boleto";
assertFirestoreEmulatorSafety({ projectId });
for (const key of ["FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_STORAGE_EMULATOR_HOST"]) {
  assert.match(process.env[key] ?? "", /^(127\.0\.0\.1|localhost):\d+$/);
}
const app = initializeApp({ projectId });
const mainDb = getFirestore(app, "coala");
const financialDb = getFirestore(app, "coala-financeiro");
const auth = getAuth(app);
const origin = "http://127.0.0.1:3114";
const encryptionKey = "ab".repeat(32);
process.env.PAYMENT_DATA_ENCRYPTION_KEY = encryptionKey;

test("API Pix parcelado: criação, revalidação, baixa parcial, segunda parcela e replay", { timeout: 240_000 }, async context => {
  const server = spawn("node_modules/.bin/next", ["dev", "--hostname", "127.0.0.1", "--port", "3114"], {
    env: { ...process.env, NODE_ENV: "development", PAYMENT_DATA_ENCRYPTION_KEY: encryptionKey },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { logs = (logs + chunk).slice(-6000); });
  context.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill("SIGTERM");
      await new Promise(resolve => server.once("exit", resolve));
    }
  });
  for (let attempt = 0; attempt < 90; attempt++) {
    try { await fetch(`${origin}/login`); break; }
    catch {
      if (server.exitCode !== null) throw new Error(logs);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
  async function token(uid: string, admin: boolean) {
    const email = `${uid}@coala.test`;
    await auth.createUser({ uid, email, password: "test-only-password" });
    await auth.setCustomUserClaims(uid, { isDefaultAdmin: admin, profileId: uid });
    await mainDb.collection("profiles").doc(uid).set({ name: uid, isDefaultAdmin: admin, permissions: {} });
    await mainDb.collection("users").doc(uid).set({
      username: uid, email, profileId: uid, isActive: true,
      unitAccessScope: admin ? "all" : "selected", unitAccessUnitIds: admin ? [] : ["other-unit"],
      phone: "5598999999999", birthDate: "1990-01-01",
      profileCompliance: { status: "complete", policyVersion: 1, missingFields: [], invalidFields: [],
        evaluatedAt: new Date().toISOString(), completedAt: new Date().toISOString(),
        lastConfirmedAt: new Date().toISOString(), nextReviewAt: "2099-01-01T00:00:00Z" },
    });
    const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "test-only-password", returnSecureToken: true }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).idToken as string;
  }
  const admin = await token("installments-admin", true);
  const restricted = await token("installments-restricted", false);
  const post = (path: string, access: string, body?: Record<string, unknown>) => fetch(origin + path, {
    method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const supplierEntityId = "installments-person";
  const cpf = "52998224725";
  const now = new Date().toISOString();
  await mainDb.collection("entities").doc(supplierEntityId).set({ name: "Fornecedor fictício", type: "pessoa_fisica",
    document: cpf, status: "active", workspaceId: "coala" });
  await financialDb.collection("supplierPaymentProfiles").doc(supplierEntityId).set({
    entityId: supplierEntityId, workspaceId: "coala", active: true, paymentMethod: "pix_key", pixKeyType: "cpf",
    holderDocument: cpf, encryptedPaymentData: encryptPaymentDestination({ pixKey: cpf }, encryptionKey),
    validatedAt: now, updatedAt: now,
  });
  await mainDb.collection("kiosks").doc("unit-a").set({ name: "Unidade teste", workspaceId: "coala", status: "active" });
  await financialDb.collection("accounts").doc("final-account").set({ name: "Despesa teste", workspaceId: "coala", active: true, isGroup: false });
  await financialDb.collection("resultCenters").doc("center-a").set({ name: "Centro teste", workspaceId: "coala", active: true, unitIds: ["unit-a"] });
  const manifest = {
    idempotencyKey: "fictional-installments-20261128", description: "Manutenção fictícia por parcelas",
    supplierEntityId, unitId: "unit-a", accountPlanId: "final-account", referenceResultCenterId: "center-a",
    competenceMonth: "2026-11", totalCents: 53000,
    installments: [
      { number: 1, dueDate: "2026-11-28", amountCents: 26500 },
      { number: 2, dueDate: "2026-11-30", amountCents: 26500 },
    ],
  };
  const createPath = "/api/financial/expenses/cli-create";
  const createExpense = async (input: typeof manifest) => {
    const preview = await post(createPath, admin, { ...input, dryRun: true });
    assert.equal(preview.status, 200, await preview.clone().text());
    const preflight = await preview.json() as { preflightToken: string; canCreate: boolean; expenseId: string; likelyDuplicates: string[] };
    return post(createPath, admin, { ...input, preflightToken: preflight.preflightToken });
  };
  assert.equal((await post(createPath, restricted, manifest)).status, 403);
  assert.equal((await post(createPath, admin, { ...manifest, totalCents: 53001 })).status, 400);
  const created = await createExpense(manifest);
  assert.equal(created.status, 200, `${created.status} ${await created.clone().text()} ${logs}`);
  const { expenseId } = await created.json() as { expenseId: string };
  const shifted = { ...manifest, idempotencyKey: "same-business-shifted-dates",
    installments: [{ number: 1, dueDate: "2026-11-29", amountCents: 26500 },
      { number: 2, dueDate: "2026-12-01", amountCents: 26500 }] };
  const shiftedPreview = await post(createPath, admin, { ...shifted, dryRun: true }).then(response => response.json()) as { likelyDuplicates: string[]; duplicateDetails: Array<{ expenseId: string; installments: unknown[] }>; canCreate: boolean; preflightToken: string };
  assert.equal(shiftedPreview.canCreate, false);
  assert.ok(shiftedPreview.likelyDuplicates.includes(expenseId));
  assert.equal(shiftedPreview.duplicateDetails.find(item => item.expenseId === expenseId)?.installments.length, 2);
  assert.equal((await post(createPath, admin, { ...shifted, preflightToken: shiftedPreview.preflightToken })).status, 409);
  const racing = ["race-key-1", "race-key-2"].map(idempotencyKey => ({ ...manifest, idempotencyKey,
    totalCents: 52000, installments: [{ number: 1, dueDate: "2026-12-02", amountCents: 26000 },
      { number: 2, dueDate: "2026-12-03", amountCents: 26000 }] }));
  const racingPreviews = await Promise.all(racing.map(input => post(createPath, admin, { ...input, dryRun: true }).then(response => response.json()) as Promise<{ preflightToken: string }>));
  const racingResults = await Promise.all(racing.map((input, index) => post(createPath, admin,
    { ...input, preflightToken: racingPreviews[index].preflightToken })));
  assert.deepEqual(racingResults.map(response => response.status).sort(), [200, 409]);
  const replayPreflight = await post(createPath, admin, { ...manifest, dryRun: true }).then(response => response.json()) as { preflightToken: string };
  assert.equal((await post(createPath, admin, { ...manifest, preflightToken: replayPreflight.preflightToken }).then(response => response.json())).duplicate, true);
  assert.equal((await createExpense({ ...manifest, description: "Alterada" })).status, 409);
  const expenseRef = financialDb.collection("expenses").doc(expenseId);
  const requestPath = `/api/financial/expenses/${expenseId}/supplier-pix`;
  const prepare = (number?: number, amountCents = 26500) => post(requestPath, admin, {
    supplierEntityId, amountCents, ...(number == null ? {} : { installmentNumber: number }),
  });
  assert.equal((await prepare()).status, 409);
  assert.equal((await prepare(1, 53000)).status, 409);
  const pair = await Promise.all([prepare(1), prepare(1)]);
  assert.deepEqual(pair.map(response => response.status), [200, 200]);
  const part1Id = (await pair[0].json()).request.id as string;
  assert.equal(part1Id, `expense_supplier_pix_${expenseId}_1`);
  assert.equal((await expenseRef.get()).get("supplierPixInstallmentLock.firstPaymentRequestId"), part1Id);
  const inboxDueDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const fgtsPayload = "00020101021226900014br.gov.bcb.pix2568pix-qrcode.caixa.gov.br/api/v2/cobv/7848581fcaea42e993a4208953e6c5cb5204000053039865802BR5923CAIXA ECONOMICA FEDERAL6008Brasilia62070503***6304DC8A";
  for (const rail of ["barcode", "pix_copy_paste"] as const) {
    const inboxId = `locked-inbox-${rail}`;
    const inboxRef = financialDb.collection("financialInboxMessages").doc(inboxId);
    await inboxRef.set({ workspaceId: "coala", status: "linked", linkedExpenseId: expenseId,
      linkedExpenseInstallmentNumber: 2, subject: "Cobrança fictícia", attachments: [],
      classification: { amountCents: 26500, dueDate: inboxDueDate,
        ...(rail === "barcode" ? { barcode: "1".repeat(47) } : { documentType: "fgts", fiscalIdentity: { documentKind: "fgts" } }) },
    });
    await assert.rejects(linkInboxChargeToExistingExpense(inboxId, expenseId,
      { uid: "installments-admin", email: "installments-admin@coala.test", name: "Operador fictício" }, "coala", 2));
    const inboxActor = { uid: "installments-admin", email: "installments-admin@coala.test", name: "Operador fictício" };
    if (rail === "barcode") await assert.rejects(createInboxBarcodePaymentRequest({
      inboxMessageId: inboxId, workspaceId: "coala", scheduledFor: inboxDueDate,
      barcode: "1".repeat(47), beneficiaryDocument: "11222333000181",
    }, inboxActor, { workspace_id: "coala", userDoc: { id: inboxActor.uid } as import("../../src/lib/auth-server").ServerUserContext["userDoc"], isDefaultAdmin: true }));
    else await assert.rejects(createInboxPixCopyPastePaymentRequest({
      inboxMessageId: inboxId, workspaceId: "coala", scheduledFor: inboxDueDate, pixCopyPaste: fgtsPayload,
    }, inboxActor));
    assert.equal((await financialDb.collection("bankPaymentRequests").doc(`inbox_${inboxId}`).get()).exists, false);
    const stale = financialDb.collection("bankPaymentRequests").doc(`inbox_${inboxId}`);
    await stale.set({ workspaceId: "coala", sourceType: "financial_inbox", sourceId: inboxId,
      expenseId, paymentRail: rail, amount: 265, status: "awaiting_financial_authorization" });
    await assert.rejects(authorizePaymentRequest(stale.id, inboxActor));
    await stale.update({ status: "ready_to_submit" });
    let staleBankCalls = 0;
    await assert.rejects(submitPaymentRequest(stale.id, inboxActor, undefined, async () => {
      staleBankCalls++;
      return { codigoSolicitacao: "should-not-call", tipoRetorno: "APROVACAO" };
    }));
    assert.equal(staleBankCalls, 0);
    await stale.delete();
    await inboxRef.delete();
  }
  for (const rail of ["barcode", "pix_copy_paste"] as const) {
    const reverseId = `inbox-before-pix-${rail}`;
    const reverseRef = financialDb.collection("expenses").doc(reverseId);
    await reverseRef.set({ workspaceId: "coala", status: "pending", provisionType: "actual",
      paymentMethod: "installments", supplierId: supplierEntityId, billingIdentity: { supplierTaxId: cpf },
      unitId: "unit-a", description: "Outra despesa fictícia", competenceMonth: "2026-11",
      dueDate: "2026-11-28", accountPlan: "final-account", referenceResultCenterId: "center-a",
      totalValue: 530, installments: [
        { number: 1, value: 265, status: "pending", dueDate: "2026-11-28" },
        { number: 2, value: 265, status: "pending", dueDate: "2026-11-30", financialInboxMessageId: `prelinked-${rail}` },
      ] });
    assert.equal((await post(`/api/financial/expenses/${reverseId}/supplier-pix`, admin,
      { supplierEntityId, amountCents: 26500, installmentNumber: 1 })).status, 409);
    assert.equal((await reverseRef.get()).get("supplierPixInstallmentLock"), undefined);
    assert.equal((await financialDb.collection("bankPaymentRequests").doc(`expense_supplier_pix_${reverseId}_1`).get()).exists, false);
  }
  // A análise automática da caixa não pode anexar um boleto à segunda parcela Pix.
  const autoSupplierId = "automatic-inbox-pix-supplier";
  const autoCnpj = "11222333000181";
  await mainDb.collection("entities").doc(autoSupplierId).set({ name: "Acme", type: "pessoa_juridica",
    document: autoCnpj, status: "active", workspaceId: "coala" });
  await financialDb.collection("supplierPaymentProfiles").doc(autoSupplierId).set({
    entityId: autoSupplierId, workspaceId: "coala", active: true, paymentMethod: "pix_key", pixKeyType: "cnpj",
    holderDocument: autoCnpj, encryptedPaymentData: encryptPaymentDestination({ pixKey: autoCnpj }, encryptionKey),
    validatedAt: now, updatedAt: now,
  });
  await financialDb.collection("financialInboxSettings").doc("coala").set({ mode: "document_identity", policyVersion: 1 });
  const invoiceBarcode = "1".repeat(47);
  const autoExpenseId = "automatic-inbox-pix-locked";
  const autoExpenseRef = financialDb.collection("expenses").doc(autoExpenseId);
  await autoExpenseRef.set({ workspaceId: "coala", status: "pending", provisionType: "actual",
    paymentMethod: "installments", supplierId: autoSupplierId, supplier: "Acme",
    billingIdentity: { supplierTaxId: autoCnpj, customerAccount: null, contractNumber: null,
      serviceType: "other", serviceNumbers: [] }, unitId: "unit-a", description: "NF 123456 manutenção fictícia",
    competenceMonth: "2026-11", dueDate: "2026-11-28", accountPlan: "final-account",
    referenceResultCenterId: "center-a", totalValue: 530, updatedAt: now,
    installments: [
      { number: 1, value: 265, status: "pending", dueDate: "2026-11-28" },
      { number: 2, value: 265, status: "pending", dueDate: "2026-11-30" },
    ] });
  const autoPix1 = await post(`/api/financial/expenses/${autoExpenseId}/supplier-pix`, admin,
    { supplierEntityId: autoSupplierId, amountCents: 26500, installmentNumber: 1 });
  assert.equal(autoPix1.status, 200, await autoPix1.clone().text());
  const seedAutomaticInvoice = async (id: string, invoice: string) => {
    const ref = financialDb.collection("financialInboxMessages").doc(id);
    await ref.set({ workspaceId: "coala", provider: "resend", status: "pending_review", updatedAt: now,
      subject: `Boleto NF ${invoice} parcela 2/2`, senderDomain: "acme.com.br", senderAuthentication: { status: "unknown" },
      textContent: `Boleto NF ${invoice}. Fornecedor Acme CNPJ 11.222.333/0001-81. Parcela 2/2. Valor R$ 265,00. Vencimento: 30/11/2026. Código de barras: ${invoiceBarcode}`,
      attachments: [], archiveWarnings: [], classification: { links: [] },
    });
    return ref;
  };
  const lockedInboxRef = await seedAutomaticInvoice("automatic-inbox-pix-locked-message", "123456");
  const lockedBefore = (await autoExpenseRef.get()).data()!;
  const obligationRef = financialDb.collection("financialObligations").doc(`obl_${autoExpenseId}`);
  const lockedAnalysis = await analyzeFinancialInboxMessage(lockedInboxRef.id, "coala");
  assert.equal(lockedAnalysis.status, "pending_review");
  assert.equal(lockedAnalysis.existingExpenseSuggestion?.status, "ambiguous");
  assert.equal(lockedAnalysis.existingExpenseSuggestion?.automaticLinkEligible, false);
  assert.match((lockedAnalysis.existingExpenseSuggestion?.reasons ?? []).join(" "), /Pix parcelado.*revisão manual/);
  assert.equal((await lockedInboxRef.get()).get("linkedExpenseId"), undefined);
  assert.equal((await lockedInboxRef.get()).get("thread"), undefined);
  assert.equal((await obligationRef.get()).exists, false);
  assert.deepEqual((await autoExpenseRef.get()).get("installments"), lockedBefore.installments);
  assert.deepEqual((await autoExpenseRef.get()).get("documentIdentity"), lockedBefore.documentIdentity);
  const autoPix2 = await post(`/api/financial/expenses/${autoExpenseId}/supplier-pix`, admin,
    { supplierEntityId: autoSupplierId, amountCents: 26500, installmentNumber: 2 });
  assert.equal(autoPix2.status, 200, await autoPix2.clone().text());
  const autoPix2Id = (await autoPix2.json()).request.id as string;
  assert.equal((await post(`/api/financial/payment-requests/${autoPix2Id}/authorize`, admin)).status, 200);
  // Esta fixture já cumpriu seu papel e não pode contaminar a busca da corrida abaixo.
  await autoExpenseRef.update({ status: "cancelled" });

  // O lock pode surgir entre a leitura dos candidatos e o commit da identificação.
  const raceExpenseRef = financialDb.collection("expenses").doc("automatic-inbox-pix-race");
  const raceExpenseBase = { ...lockedBefore };
  delete raceExpenseBase.supplierPixInstallmentLock;
  await raceExpenseRef.set({ ...raceExpenseBase,
    description: "NF 654321 manutenção fictícia", installments: [
      { number: 1, value: 265, status: "pending", dueDate: "2026-11-28" },
      { number: 2, value: 265, status: "pending", dueDate: "2026-11-30" },
    ] });
  const raceInboxRef = await seedAutomaticInvoice("automatic-inbox-pix-race-message", "654321");
  const raceBefore = (await raceExpenseRef.get()).data()!;
  const raceAnalysis = await analyzeFinancialInboxMessage(raceInboxRef.id, "coala", {
    beforeCommit: async () => { await raceExpenseRef.update({ supplierPixInstallmentLock: { firstPaymentRequestId: "race" } }); },
  });
  assert.equal(raceAnalysis.status, "pending_review");
  assert.equal(raceAnalysis.existingExpenseSuggestion?.status, "ambiguous");
  assert.match((raceAnalysis.existingExpenseSuggestion?.reasons ?? []).join(" "), /Pix parcelado.*revisão manual/);
  assert.equal((await raceInboxRef.get()).get("thread"), undefined);
  assert.equal((await raceInboxRef.collection("events").doc("automatic-reminder-identification-v1").get()).exists, false);
  assert.equal((await financialDb.collection("financialObligations").doc(`obl_${raceExpenseRef.id}`).get()).exists, false);
  assert.deepEqual((await raceExpenseRef.get()).data(), {
    ...raceBefore, supplierPixInstallmentLock: { firstPaymentRequestId: "race" },
  });
  const request1 = financialDb.collection("bankPaymentRequests").doc(part1Id);
  const sourceFingerprint = (await request1.get()).get("supplierPixSourceFingerprint");
  const actor = { uid: "installments-admin", email: "installments-admin@coala.test", name: "Operador fictício" };
  await request1.update({ supplierPixSourceFingerprint: FieldValue.delete() });
  assert.equal((await prepare(1)).status, 409);
  await request1.update({ supplierPixSourceFingerprint: sourceFingerprint });
  assert.equal((await financialDb.collection("bankPaymentRequests").where("expenseId", "==", expenseId).get()).size, 1);
  const beforeGenericExpense = (await expenseRef.get()).data()!;
  await assert.rejects(queueMatchedBankPayment({
    batch: financialDb.batch(), expenseId, expense: beforeGenericExpense, bankTransactionId: "generic-before-partial",
    principalAmount: 265, cashAmount: 265, paidAt: beforeGenericExpense.createdAt,
    actor: { uid: "installments-admin", name: "Operador fictício" },
  }), /EXPENSE_SUPPLIER_PIX_INSTALLMENT_LOCKED/);
  assert.equal((await financialDb.collection("payments").doc("bank_generic-before-partial").get()).exists, false);
  const manualInput = {
    idempotencyKey: "manual-fictitious-265", paidAt: "2026-11-28T18:00:00.000Z",
    splits: [{ accountId: "test-bank", accountName: "Banco teste", paymentMethodId: "pix",
      paymentMethodLabel: "Pix", amount: 265 }],
  };
  const manualPath = `/api/financial/expenses/${expenseId}/payments`;
  const manual = await post(manualPath, admin, manualInput);
  assert.equal(manual.status, 400);
  assert.match((await manual.json()).error.message, /Pix bancário vinculado/);
  assert.equal((await post(`/api/financial/payment-requests/${part1Id}/authorize`, admin)).status, 200);
  let sentCents = 0;
  await submitPaymentRequest(part1Id, actor, undefined, async payment => {
    sentCents = Math.round(payment.amount * 100);
    return { codigoSolicitacao: "demo-order-part-1", tipoRetorno: "APROVACAO" };
  });
  assert.equal(sentCents, 26500);
  const proofStoragePath = `financial/payment-proofs/${part1Id}/comprovante-pagamento.pdf`;
  const proof = Buffer.from("%PDF-1.4\ncomprovante-sintetico\n%%EOF");
  await getStorage(app).bucket(`${projectId}.firebasestorage.app`).file(proofStoragePath)
    .save(proof, { contentType: "application/pdf" });
  await request1.update({ status: "paid", paidAt: "2026-11-28T18:00:00.000Z", proofStoragePath });

  const paymentPath = `/api/financial/payment-requests/${part1Id}`;
  const readProof = (access: string) => fetch(origin + paymentPath + "/proof", {
    headers: { Authorization: `Bearer ${access}` },
  });
  const otherUnit = await token("installments-other-unit", false);
  await mainDb.collection("profiles").doc("installments-other-unit").update({
    permissions: { financial: { view: true, expenses: { view: true, pay: true },
      paymentRequests: { view: true, refresh: true, viewProof: true } } },
  });
  const beforeRequest = await request1.get();
  const beforeExpense = await expenseRef.get();
  for (const access of [restricted, otherUnit]) {
    for (const response of [
      await readProof(access),
      await post(paymentPath + "/refresh", access),
      await post(manualPath, access, manualInput),
    ]) {
      assert.ok([403, 404].includes(response.status), `Recusa esperada, recebido HTTP ${response.status}`);
      const body = await response.text();
      assert.ok(!body.includes(part1Id) && !body.includes(expenseId) && !body.includes("comprovante-sintetico"));
      assert.equal(Object.hasOwn(JSON.parse(body), "error"), true);
    }
    assert.deepEqual((await request1.get()).updateTime, beforeRequest.updateTime);
    assert.deepEqual((await expenseRef.get()).updateTime, beforeExpense.updateTime);
    assert.equal((await financialDb.collection("payments").doc(`inter_${part1Id}`).get()).exists, false);
  }
  const operator = await token("installments-operator", false);
  await mainDb.collection("users").doc("installments-operator").update({ unitAccessUnitIds: ["unit-a"] });
  const operatorProfile = mainDb.collection("profiles").doc("installments-operator");
  await operatorProfile.update({
    permissions: { financial: { view: true, paymentRequests: { view: true, viewProof: true } } },
  });
  const authorizedProof = await readProof(operator);
  assert.equal(authorizedProof.status, 200);
  assert.deepEqual(Buffer.from(await authorizedProof.arrayBuffer()), proof);
  const [metadata] = await getStorage(app).bucket(`${projectId}.firebasestorage.app`)
    .file(proofStoragePath).getMetadata();
  assert.match(String(metadata.generation), /^[1-9][0-9]*$/);
  await request1.update({ proofGeneration: String(metadata.generation), proofSha256: "0".repeat(64) });
  const corruptSnapshot = await request1.get();
  const mismatch = await readProof(operator);
  assert.equal(mismatch.status, 404);
  assert.deepEqual(Object.keys(await mismatch.json()), ["error"]);
  assert.deepEqual((await request1.get()).updateTime, corruptSnapshot.updateTime);
  await request1.update({ proofSha256: createHash("sha256").update(proof).digest("hex") });
  const pinned = await readProof(operator);
  assert.equal(pinned.status, 200);
  assert.deepEqual(Buffer.from(await pinned.arrayBuffer()), proof);
  await request1.update({ proofGeneration: FieldValue.delete(), proofSha256: FieldValue.delete() });
  assert.equal((await post(paymentPath + "/refresh", operator)).status, 403);
  const independentExpense = financialDb.collection("expenses").doc("manual-unit-a");
  await independentExpense.set({
    workspaceId: "coala", unitId: "unit-a", description: "Despesa sintética",
    totalValue: 265, status: "pending", paymentMethod: "single", provisionType: "actual",
  });
  const registerPath = `/api/financial/expenses/${independentExpense.id}/payments`;
  const receipts = financialDb.collection("payments").where("expenseId", "==", independentExpense.id);
  const originalExpense = await independentExpense.get();
  assert.equal((await post(registerPath, operator, manualInput)).status, 403);
  assert.ok([403, 404].includes((await post(registerPath, otherUnit, manualInput)).status));
  assert.deepEqual((await independentExpense.get()).updateTime, originalExpense.updateTime);
  assert.equal((await receipts.get()).size, 0);
  await operatorProfile.update({
    permissions: { financial: { view: true, expenses: { view: true, pay: true } } },
  });
  assert.equal((await readProof(operator)).status, 403);
  const wrongAccount = financialDb.collection("bankAccounts").doc("test-bank");
  await wrongAccount.set({ workspaceId: "other", name: "Banco restrito", active: true,
    paymentMethods: [{ id: "pix", label: "Pix", type: "pix" }] });
  const rejected = await post(registerPath, operator, manualInput);
  assert.equal(rejected.status, 400);
  assert.deepEqual(Object.keys(await rejected.json()), ["error"]);
  assert.deepEqual((await independentExpense.get()).updateTime, originalExpense.updateTime);
  assert.equal((await receipts.get()).size, 0);
  await wrongAccount.update({ workspaceId: "coala" });
  assert.equal((await post(registerPath, operator, manualInput)).status, 201);
  const replay = await post(registerPath, operator, manualInput);
  assert.equal(replay.status, 200);
  const confirmation = await replay.json();
  assert.equal(confirmation.idempotent, true);
  assert.doesNotMatch(JSON.stringify(confirmation), /test-bank|Banco restrito|splits/);
  const reported = await receipts.get();
  assert.equal(reported.size, 1);
  assert.equal(reported.docs[0].get("createdBy"), "installments-operator");
  assert.equal(reported.docs[0].get("status"), "REPORTED");
  await operatorProfile.update({
    permissions: { financial: { view: true, paymentRequests: { view: true, refresh: true } } },
  });
  await expenseRef.update({ paymentMethod: "single" });
  assert.ok((await post(`/api/financial/payment-requests/${part1Id}/refresh`, admin)).status >= 400);
  assert.equal((await financialDb.collection("payments").doc(`inter_${part1Id}`).get()).exists, false);
  await expenseRef.update({ paymentMethod: "installments", supplierId: "wrong-person" });
  assert.ok((await post(`/api/financial/payment-requests/${part1Id}/refresh`, admin)).status >= 400);
  assert.equal((await financialDb.collection("payments").doc(`inter_${part1Id}`).get()).exists, false);
  await expenseRef.update({ supplierId: supplierEntityId });
  const refreshed = await post(paymentPath + "/refresh", operator);
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).request.id, part1Id);
  let expense = (await expenseRef.get()).data()!;
  assert.equal(expense.status, "pending");
  assert.equal(expense.paidAt, undefined);
  assert.equal(expense.installments[0].status, "paid");
  assert.equal(expense.installments[1].status, "pending");
  assert.equal(expense.installments[1].paymentProofStoragePath, undefined);
  assert.equal(expense.installments[0].paymentProofStoragePath, proofStoragePath);
  await assert.rejects(queueMatchedBankPayment({
    batch: financialDb.batch(), expenseId, expense, bankTransactionId: "generic-forged",
    principalAmount: 265, cashAmount: 265, paidAt: (await expenseRef.get()).get("createdAt"),
    actor: { uid: actor.uid, name: actor.name },
  }), /EXPENSE_SUPPLIER_PIX_INSTALLMENT_LOCKED/);
  assert.equal((await financialDb.collection("payments").doc("bank_generic-forged").get()).exists, false);
  await request1.update({ postPaymentProcessingStatus: "pending", sourceCompletedAt: FieldValue.delete() });
  assert.equal((await post(`/api/financial/payment-requests/${part1Id}/refresh`, admin)).status, 200);
  assert.equal((await financialDb.collection("payments").where("expenseId", "==", expenseId).get()).size, 1);

  const second = await prepare(2);
  assert.equal(second.status, 200, `${second.status} ${await second.clone().text()}`);
  const part2Id = (await second.json()).request.id as string;
  assert.equal(part2Id, `expense_supplier_pix_${expenseId}_2`);
  assert.equal((await post(`/api/financial/payment-requests/${part2Id}/authorize`, admin)).status, 200);
  const request2 = financialDb.collection("bankPaymentRequests").doc(part2Id);
  sentCents = 0;
  const fakeSend = async (payment: { amount: number }) => {
    sentCents = Math.round(payment.amount * 100);
    return { codigoSolicitacao: "demo-order-part-2", tipoRetorno: "APROVACAO" };
  };
  await assert.rejects(submitPaymentRequest(part2Id, { uid: "installments-restricted", email: "installments-restricted@coala.test", name: "Restrito" },
    undefined, fakeSend));
  assert.equal(sentCents, 0);
  await expenseRef.update({ supplierId: "wrong-person" });
  await assert.rejects(submitPaymentRequest(part2Id, actor, undefined, fakeSend));
  assert.equal(sentCents, 0);
  await expenseRef.update({ supplierId: supplierEntityId });
  await assert.rejects(submitPaymentRequest(part2Id, actor, async () => {
    await expenseRef.update({ supplierId: "changed-after-reservation" });
  }, fakeSend));
  assert.equal(sentCents, 0);
  assert.equal((await request2.get()).get("status"), "ready_to_submit");
  await expenseRef.update({ supplierId: supplierEntityId });
  await submitPaymentRequest(part2Id, actor, undefined, async payment => {
    sentCents = Math.round(payment.amount * 100);
    return { codigoSolicitacao: "demo-order-part-2", tipoRetorno: "APROVACAO" };
  });
  assert.equal(sentCents, 26500);
  await request2.update({ status: "paid", paidAt: "2026-11-30T18:00:00.000Z", proofStoragePath: "test-only/part-2.pdf" });
  assert.equal((await post(`/api/financial/payment-requests/${part2Id}/refresh`, admin)).status, 200);
  expense = (await expenseRef.get()).data()!;
  assert.equal(expense.status, "paid");
  assert.equal(expense.installments[1].status, "paid");
  assert.equal(expense.installments[1].paymentProofStoragePath, "test-only/part-2.pdf");
  assert.equal(expense.supplierPixInstallmentLock.firstPaymentRequestId, part1Id);
  await request2.update({ postPaymentProcessingStatus: "pending", sourceCompletedAt: FieldValue.delete() });
  assert.equal((await post(`/api/financial/payment-requests/${part2Id}/refresh`, admin)).status, 200);
  assert.equal((await financialDb.collection("payments").where("expenseId", "==", expenseId).get()).size, 2);
  assert.equal((await financialDb.collection("transactions").where("expenseId", "==", expenseId).get()).size, 2);

  const legacyId = "legacy-single-fictitious";
  await financialDb.collection("expenses").doc(legacyId).set({
    workspaceId: "coala", status: "pending", provisionType: "actual", paymentMethod: "single",
    supplierId: supplierEntityId, billingIdentity: { supplierTaxId: cpf }, unitId: "unit-a",
    description: "Despesa única fictícia", competenceMonth: "2026-11", dueDate: "2026-11-30",
    accountPlan: "final-account", referenceResultCenterId: "center-a", totalValue: 100,
    installments: [{ number: 1, value: 100, status: "pending" }],
  });
  const legacyPath = `/api/financial/expenses/${legacyId}/supplier-pix`;
  assert.equal((await post(legacyPath, admin, { supplierEntityId, amountCents: 10000, installmentNumber: 1 })).status, 409);
  const legacy = await post(legacyPath, admin, { supplierEntityId, amountCents: 10000 });
  assert.equal(legacy.status, 200);
  assert.equal((await legacy.json()).request.id, `expense_supplier_pix_${legacyId}`);
  assert.equal((await post(`/api/financial/payment-requests/expense_supplier_pix_${legacyId}/authorize`, admin)).status, 200);

  const oldGlobal = await createExpense({ ...manifest, idempotencyKey: "old-global-multi", overrideDuplicate: {
    expenseId, reason: "Despesa distinta de teste para vínculo global legado", }, } as typeof manifest);
  assert.equal(oldGlobal.status, 200);
  const oldGlobalId = (await oldGlobal.json()).expenseId as string;
  const actorInventory = await collectPersonSource({
    actor: { workspace_id: "coala", isDefaultAdmin: true, permissions: {}, userDoc: { unitAccessScope: "all" } } as never,
    sourceId: "financial-expense-duplicate-overriders", ref: { namespace: "main.users", id: "installments-admin" },
    limit: 25, sourceDb: financialDb,
  });
  assert.ok(actorInventory.items.some(item => item.id === oldGlobalId && item.role === "actor"));
  assert.ok(!actorInventory.items.some(item => item.id === expenseId));
  const supplierInventory = await collectPersonSource({
    actor: { workspace_id: "coala", isDefaultAdmin: true, permissions: {}, userDoc: { unitAccessScope: "all" } } as never,
    sourceId: "financial-expense-duplicate-overriders", ref: { namespace: "main.entities", id: supplierEntityId },
    limit: 25, sourceDb: financialDb,
  });
  assert.equal(supplierInventory.items.length, 0);
  const retryExpenseId = "supplier-pix-retry-fixture";
  await financialDb.collection("expenses").doc(retryExpenseId).set({ workspaceId: "coala", status: "pending",
    provisionType: "actual", paymentMethod: "installments", supplierId: supplierEntityId,
    billingIdentity: { supplierTaxId: cpf }, unitId: "unit-a", description: "Substituição fictícia",
    competenceMonth: "2026-11", dueDate: "2026-11-28", accountPlan: "final-account",
    referenceResultCenterId: "center-a", totalValue: 530,
    installments: [{ number: 1, value: 265, status: "pending", dueDate: "2026-11-28" },
      { number: 2, value: 265, status: "pending", dueDate: "2026-11-30" }] });
  const firstRetryRequest = await prepareExpenseSupplierPix(retryExpenseId, supplierEntityId, 26500,
    "coala", actor, undefined, undefined, undefined, undefined, undefined, 1);
  await financialDb.collection("bankPaymentRequests").doc(firstRetryRequest.id).update({
    status: "rejected", interRequestId: "demo-rejected-order", bankStatus: "REJEITADO",
  });
  const readClosedOrder = async () => ({ transacaoPix: {
    codigoSolicitacao: "demo-rejected-order", valor: 265, status: "REJEITADO",
  } });
  const replacement = await prepareExpenseSupplierPix(retryExpenseId, supplierEntityId, 26500,
    "coala", actor, undefined, firstRetryRequest.id, readClosedOrder as never, undefined, undefined, 1);
  const replacementReplay = await prepareExpenseSupplierPix(retryExpenseId, supplierEntityId, 26500,
    "coala", actor, undefined, firstRetryRequest.id, readClosedOrder as never, undefined, undefined, 1);
  assert.equal(replacementReplay.id, replacement.id);
  assert.equal((await financialDb.collection("bankPaymentRequests").where("expenseId", "==", retryExpenseId).get()).size, 2);
  await financialDb.collection("expenses").doc(oldGlobalId).update({ paymentRequestId: "legacy-global-order" });
  assert.equal((await post(`/api/financial/expenses/${oldGlobalId}/supplier-pix`, admin,
    { supplierEntityId, amountCents: 26500, installmentNumber: 1 })).status, 409);

  const mixed = await createExpense({ ...manifest, idempotencyKey: "mixed-boleto-pix", overrideDuplicate: {
    expenseId, reason: "Despesa distinta de teste com boleto incompatível", }, } as typeof manifest);
  assert.equal(mixed.status, 200);
  const mixedId = (await mixed.json()).expenseId as string;
  const boletoId = `expense_boleto_${mixedId}_2`;
  const mixedRef = financialDb.collection("expenses").doc(mixedId);
  const mixedData = (await mixedRef.get()).data()!;
  await mixedRef.update({ installments: mixedData.installments.map((item: Record<string, unknown>) =>
    item.number === 2 ? { ...item, paymentRequestId: boletoId } : item) });
  const boletoRef = financialDb.collection("bankPaymentRequests").doc(boletoId);
  await boletoRef.set({ workspaceId: "coala", sourceType: "expense_boleto", sourceId: mixedId,
    expenseId: mixedId, installmentNumber: 2, amount: 264, status: "awaiting_financial_authorization" });
  const mixedPixPath = `/api/financial/expenses/${mixedId}/supplier-pix`;
  assert.equal((await post(mixedPixPath, admin, { supplierEntityId, amountCents: 26500, installmentNumber: 1 })).status, 409);
  await boletoRef.update({ amount: 265 });
  assert.equal((await post(mixedPixPath, admin, { supplierEntityId, amountCents: 26500, installmentNumber: 1 })).status, 409);
});
