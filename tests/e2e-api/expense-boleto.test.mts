import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import { PDFDocument } from "pdf-lib";
import { classifyFinancialEmail } from "../../src/features/financial/inbox/parser";
import { spawn } from "node:child_process";
import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
import { boletoFixture } from "../helpers/boleto-fixture";

const projectId = "demo-coala-boleto";
assertFirestoreEmulatorSafety({ projectId });
for (const key of ["FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_STORAGE_EMULATOR_HOST"]) assert.match(process.env[key] ?? "", /^(127\.0\.0\.1|localhost):\d+$/);
const app = initializeApp({ projectId }), db = getFirestore(app, "coala"), financial = getFirestore(app, "coala-financeiro"), auth = getAuth(app);
const origin = "http://127.0.0.1:3106";
const dueDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const competenceMonth = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 7);
test("API E2E: anexa PDF, prepara uma ordem, preserva competência e bloqueia duplicidade/permissão", { timeout: 240000 }, async t => {
  const server = spawn("node_modules/.bin/next", ["dev", "--hostname", "127.0.0.1", "--port", "3106"], { env: { ...process.env, NODE_ENV: "development", INTER_RECONCILIATION_SECRET: "inbox-e2e-only" }, stdio: ["ignore", "pipe", "pipe"] });
  let logs = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { logs = (logs + chunk).slice(-4000); });
  t.after(async () => { server.kill("SIGTERM"); await new Promise(resolve => server.once("exit", resolve)); });
  for (let i = 0; i < 90; i++) { try { await fetch(`${origin}/login`); break; } catch { await new Promise(resolve => setTimeout(resolve, 1000)); } }
  async function user(uid: string, admin: boolean, permissions = {}) {
    await auth.createUser({ uid, email: `${uid}@coala.test`, password: "test-only-password" });
    await auth.setCustomUserClaims(uid, { isDefaultAdmin: admin, profileId: uid });
    await db.collection("profiles").doc(uid).set({ name: uid, isDefaultAdmin: admin, permissions });
    const now = new Date().toISOString();
    await db.collection("users").doc(uid).set({ username: uid, email: `${uid}@coala.test`, profileId: uid, isActive: true, phone: "5598999999999", birthDate: "1990-01-01", profileCompliance: { status: "complete", policyVersion: 1, missingFields: [], invalidFields: [], evaluatedAt: now, completedAt: now, lastConfirmedAt: now, nextReviewAt: "2099-01-01T00:00:00Z" } });
    const r = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${uid}@coala.test`, password: "test-only-password", returnSecureToken: true }) });
    const credentials = await r.json(); assert.equal(r.status, 200); assert.equal(typeof credentials.idToken, "string"); return credentials.idToken as string;
  }
  const token = await user("boleto-admin", true), restricted = await user("boleto-restricted", false);
  const id = "expense-boleto-e2e", path = `/api/financial/expenses/${id}/boleto`;
  await financial.collection("expenses").doc(id).set({ workspaceId: "coala", status: "provisioned", provisionType: "forecast", paymentMethod: "single", totalValue: 3000, competenceMonth, dueDate: Timestamp.fromDate(new Date(`${dueDate}T15:00:00Z`)), description: "Aluguel de teste", installments: [{ number: 1, status: "provisioned" }] });
  const samplePdf = await PDFDocument.create();
  samplePdf.addPage().drawText("Boleto de teste do Coala");
  const pdf = Buffer.from(await samplePdf.save());
  function form(input: { installmentNumber?: number; dueDate?: string; amountCents?: number; documentReference?: string } = {}) {
    const payload = input.installmentNumber
      ? Buffer.concat([pdf, Buffer.from(`\n% parcela artificial ${input.installmentNumber}\n`)])
      : pdf;
    const body = new FormData();
    body.set("file", new Blob([new Uint8Array(payload)], { type: "application/pdf" }), "boleto-teste.pdf");
    const targetDueDate = input.dueDate ?? dueDate;
    const targetAmountCents = input.amountCents ?? 300000;
    for (const [key, value] of Object.entries({ ...(input.installmentNumber ? { installmentNumber: String(input.installmentNumber) } : {}), barcode: boletoFixture(targetDueDate, targetAmountCents), amountCents: String(targetAmountCents), dueDate: targetDueDate, competenceMonth, beneficiaryDocument: "11222333000181", documentReference: input.documentReference ?? "TEST-1", confirmed: "true" })) body.set(key, value);
    return body;
  }
  const upload = await fetch(origin + path, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form() });
  assert.equal(upload.status, 200, `${await upload.text()}\n${logs}`);
  const downloaded = await fetch(origin + path, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(downloaded.status, 200); assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), pdf);
  const denied = await fetch(origin + path, { headers: { Authorization: `Bearer ${restricted}` } }); assert.equal(denied.status, 403);
  const deniedUpload = await fetch(origin + path, { method: "POST", headers: { Authorization: `Bearer ${restricted}` }, body: form() }); assert.equal(deniedUpload.status, 403);
  const send = (access: string) => fetch(origin + path + "/payment", { method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" }, body: JSON.stringify({ scheduledFor: dueDate, confirmed: true }) });
  const deniedPrepare = await send(restricted); assert.equal(deniedPrepare.status, 403);
  const results = await Promise.all([send(token), send(token)]);
  const requests = await Promise.all(results.map(async r => { const payload = await r.json(); assert.equal(r.status, 200, JSON.stringify(payload)); return payload.request; }));
  assert.equal(requests[0].id, requests[1].id); assert.equal(requests[0].sourceType, "expense_boleto"); assert.equal(requests[0].barcodeSnapshot.beneficiaryDocument, "11222333000181");
  assert.equal((await financial.collection("financialInboxMessages").limit(1).get()).size, 0);
  const expense = await financial.collection("expenses").doc(id).get(); assert.equal(expense.get("competenceMonth"), competenceMonth); assert.equal(expense.get("status"), "provisioned");

  const installmentId = "expense-boleto-installments-e2e";
  const installmentDates = [30, 37, 44].map(days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10));
  await financial.collection("expenses").doc(installmentId).set({
    workspaceId: "coala", status: "pending", paymentMethod: "installments", totalValue: 3343.56,
    competenceMonth, dueDate: Timestamp.fromDate(new Date(`${installmentDates[0]}T15:00:00Z`)), description: "Compra parcelada de teste",
    installments: installmentDates.map((date, index) => ({ number: index + 1, value: 1114.52, dueDate: Timestamp.fromDate(new Date(`${date}T15:00:00Z`)), status: "pending" })),
  });
  const installmentRequests = [];
  for (let index = 0; index < installmentDates.length; index += 1) {
    const number = index + 1;
    const installmentPath = `/api/financial/expenses/${installmentId}/boleto`;
    const uploadInstallment = await fetch(origin + installmentPath, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form({ installmentNumber: number, dueDate: installmentDates[index], amountCents: 111452, documentReference: `TEST-${number}` }) });
    assert.equal(uploadInstallment.status, 200, `${await uploadInstallment.text()}\n${logs}`);
    const prepared = await fetch(origin + installmentPath + "/payment", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ scheduledFor: installmentDates[index], installmentNumber: number, confirmed: true }) });
    const preparedBody = await prepared.json();
    assert.equal(prepared.status, 200, JSON.stringify(preparedBody));
    assert.equal(preparedBody.request.id, `expense_boleto_${installmentId}_${number}`);
    assert.equal(preparedBody.request.installmentNumber, number);
    installmentRequests.push(preparedBody.request.id);
  }
  assert.equal(new Set(installmentRequests).size, 3);
  const installmentExpense = await financial.collection("expenses").doc(installmentId).get();
  assert.deepEqual(installmentExpense.get("installments").map((item: { paymentRequestId?: string }) => item.paymentRequestId), installmentRequests);
  const requestRef = financial.collection("bankPaymentRequests").doc(requests[0].id);
  const expenseRef = financial.collection("expenses").doc(id);
  const attachmentRef = financial.collection("expenseBoletoAttachments").doc(id);
  const inbox = financial.collection("financialInboxMessages");
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const authHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const treatment = { expenseId: id, paymentRequestId: requestRef.id, installmentNumber: null, sha256, dryRun: true };
  function recognize(messageId: string, input = treatment, headers = authHeaders) {
    return fetch(`${origin}/api/financial/inbox/${messageId}/link`, {
      method: "POST", headers, body: JSON.stringify({ existingExpenseBoleto: input }),
    });
  }
  async function seedReceived(messageId: string, workspaceId = "coala", bytes = pdf) {
    const at = new Date().toISOString();
    const storagePath = `financial-inbox/${workspaceId}/${messageId}/arquivo.pdf`;
    await getStorage(app).bucket(`${projectId}.firebasestorage.app`).file(storagePath)
      .save(bytes, { resumable: false, contentType: "application/pdf" });
    await inbox.doc(messageId).set({
      workspaceId, provider: "resend", status: "document_pending", subject: "Boleto de teste",
      senderDomain: null, textContent: "", receivedAt: at, createdAt: at, updatedAt: at,
      classification: classifyFinancialEmail({ subject: "Boleto de teste" }).classification,
      attachments: [{
        id: "pdf", filename: "arquivo.pdf", contentType: "application/pdf", archiveStatus: "stored",
        storagePath, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length,
        extractionStatus: "not_attempted",
      }],
    });
  }

  const primary = "inbox-boleto-e2e-a";
  const duplicate = "inbox-boleto-e2e-b";
  const automatic = "inbox-boleto-e2e-c";
  await Promise.all([seedReceived(primary), seedReceived(duplicate), seedReceived(automatic)]);
  await requestRef.update({ status: "scheduled", interRequestId: "bank-schedule-demo" });
  await expenseRef.update({ status: "pending", provisionType: null, supplier: "Fornecedor demo" });
  const before = { request: (await requestRef.get()).data(), expense: (await expenseRef.get()).data(),
    attachment: (await attachmentRef.get()).data() };
  const dryRun = await recognize(primary);
  assert.equal(dryRun.status, 200, `${await dryRun.clone().text()}\n${logs}`);
  assert.equal((await dryRun.json()).bankState, "scheduled");
  assert.equal((await inbox.doc(primary).get()).get("status"), "document_pending");
  assert.equal((await recognize(primary, { ...treatment, sha256: "0".repeat(64) })).status, 409);
  assert.equal((await recognize(primary, { ...treatment, installmentNumber: 1 })).status, 409);
  assert.equal((await recognize(primary, treatment, { ...authHeaders, Authorization: `Bearer ${restricted}` })).status, 403);
  const differentWorkspace = "inbox-boleto-e2e-other";
  await seedReceived(differentWorkspace, "other");
  assert.equal((await recognize(differentWorkspace)).status, 404);

  const expenseConflict = "inbox-boleto-e2e-conflict";
  await seedReceived(expenseConflict);
  const conflictRef = inbox.doc(expenseConflict);
  await conflictRef.update({ "classification.amountCents": 12050 });
  assert.equal((await recognize(expenseConflict)).status, 409);
  await conflictRef.update({ "classification.amountCents": null, documentAnalysisOperation: { id: "analise-em-andamento" } });
  assert.equal((await recognize(expenseConflict)).status, 409);
  await conflictRef.update({ documentAnalysisOperation: null, rawArchiveOperation: { fileId: "pdf" } });
  assert.equal((await recognize(expenseConflict)).status, 409);
  await conflictRef.update({ rawArchiveOperation: null, linkedExpenseId: "outro-lancamento" });
  assert.equal((await recognize(expenseConflict)).status, 409);

  const bucket = getStorage(app).bucket(`${projectId}.firebasestorage.app`);
  const inboxFile = bucket.file(`financial-inbox/coala/${primary}/arquivo.pdf`);
  const canonicalFile = bucket.file(before.attachment?.storagePath);
  const changedPdf = Buffer.concat([pdf, Buffer.from("\n% bytes trocados\n")]);
  await inboxFile.delete();
  assert.equal((await recognize(primary)).status, 409);
  await inboxFile.save(changedPdf, { resumable: false, contentType: "application/pdf" });
  assert.equal((await recognize(primary)).status, 409);
  await inboxFile.save(pdf, { resumable: false, contentType: "application/pdf" });
  await canonicalFile.delete();
  assert.equal((await recognize(primary)).status, 409);
  await canonicalFile.save(changedPdf, { resumable: false, contentType: "application/pdf" });
  assert.equal((await recognize(primary)).status, 409);
  await canonicalFile.save(pdf, { resumable: false, contentType: "application/pdf" });

  const missing = "inbox-boleto-with-missing-pdf";
  await seedReceived(missing);
  await bucket.file(`financial-inbox/coala/${missing}/arquivo.pdf`).delete();
  await financial.collection("financialInboxSettings").doc("coala").set({ mode: "document_identity" });
  assert.equal((await fetch(`${origin}/api/financial/inbox/${missing}/analyze`, { method: "POST", headers: authHeaders })).status, 200);
  assert.equal((await inbox.doc(missing).get()).get("paymentRequestId"), undefined);
  const noProof = "inbox-boleto-without-exact-proof";
  await seedReceived(noProof);
  await inbox.doc(noProof).update({
    attachments: [],
    "classification.supplierName": "Fornecedor demo", "classification.amountCents": 300000,
    "classification.dueDate": dueDate, "classification.competence": competenceMonth,
  });
  const generic = await fetch(`${origin}/api/financial/inbox/${noProof}/link`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ expenseId: id, resolutionOnly: true }),
  });
  assert.equal(generic.status, 409);
  assert.equal((await inbox.doc(noProof).get()).get("paymentRequestId"), undefined);

  const versioned = inbox.doc("inbox-boleto-link-versions");
  const versionedPath = "financial-inbox/coala/" + versioned.id + "/linked/";
  await seedReceived(versioned.id);
  const originalFile = (await versioned.get()).get("attachments")[0];
  const versionedHints = {
    ...classifyFinancialEmail({ subject: "Boleto" }).classification,
    barcode: boletoFixture(dueDate, 300000), dueDate, amountCents: 300000,
    confidence: "high", documentText: boletoFixture(dueDate, 300000),
  };
  const compatiblePdf = Buffer.concat([pdf, Buffer.from("\\n% outra versao do mesmo link\\n")]);
  await Promise.all([
    bucket.file(versionedPath + "original.pdf").save(pdf, { contentType: "application/pdf" }),
    bucket.file(versionedPath + "updated.pdf").save(compatiblePdf, { contentType: "application/pdf" }),
  ]);
  const originalVersion = { ...originalFile, sourceType: "link", sourceFingerprint: "c".repeat(64),
    storagePath: versionedPath + "original.pdf", sha256, extractionStatus: "extracted", extractedHints: versionedHints };
  const updatedVersion = { ...originalVersion, id: "updated", storagePath: versionedPath + "updated.pdf",
    sha256: createHash("sha256").update(compatiblePdf).digest("hex"), size: compatiblePdf.length };
  await versioned.update({ attachments: [updatedVersion, originalVersion] });
  assert.equal((await recognize(versioned.id, { ...treatment, sha256: updatedVersion.sha256 })).status, 409);
  const versionProof = await recognize(versioned.id);
  assert.equal(versionProof.status, 200, await versionProof.clone().text());
  assert.equal((await versionProof.json()).paymentRequestId, requestRef.id);
  await versioned.update({ attachments: [
    { ...updatedVersion, extractedHints: { ...versionedHints, dueDate: "2099-01-01" } }, originalVersion,
  ] });
  assert.equal((await recognize(versioned.id)).status, 409);

  const ambiguousRef = financial.collection("expenseBoletoAttachments").doc("ambiguous");
  await ambiguousRef.set({ ...before.attachment });
  assert.equal((await recognize(primary)).status, 409);
  await ambiguousRef.delete();
  const applied = await Promise.all([
    recognize(primary, { ...treatment, dryRun: false }),
    recognize(primary, { ...treatment, dryRun: false }),
    recognize(duplicate, { ...treatment, dryRun: false }),
  ]);
  assert.deepEqual(applied.map((response) => response.status), [200, 200, 200]);
  assert.deepEqual((await Promise.all(applied.map((response) => response.json()))).map((row) => row.outcome).sort(),
    ["already_applied", "matched", "matched"]);
  for (const messageId of [primary, duplicate]) {
    const saved = await inbox.doc(messageId).get();
    assert.equal(saved.get("status"), "archived");
    assert.equal(saved.get("retentionClass"), "financial_standard");
    assert.equal(saved.get("resolution.financialState"), "scheduled");
    assert.equal(saved.get("linkedExpenseId"), undefined);
    assert.equal((await saved.ref.collection("events").get()).size, 1);
  }

  await financial.collection("financialInboxSettings").doc("coala").set({ mode: "document_identity" });
  const analysis = await fetch(`${origin}/api/financial/inbox/${automatic}/analyze`, { method: "POST", headers: authHeaders });
  assert.equal(analysis.status, 200, `${await analysis.clone().text()}\n${logs}`);
  const analyzed = await inbox.doc(automatic).get();
  assert.equal(analyzed.get("status"), "archived");
  assert.equal(analyzed.get("resolution.mode"), "automatic");
  assert.equal(analyzed.get("attachments")[0].extractionStatus, "extracted", logs);
  const codePdf = await PDFDocument.create();
  codePdf.addPage().drawText(boletoFixture(dueDate, 300000), { x: 30, y: 740, size: 12 });
  const codeMessage = "inbox-boleto-e2e-code";
  await seedReceived(codeMessage, "coala", Buffer.from(await codePdf.save()));
  const codeAnalysis = await fetch(`${origin}/api/financial/inbox/${codeMessage}/analyze`, { method: "POST", headers: authHeaders });
  assert.equal(codeAnalysis.status, 200);
  const extractedByCode = await inbox.doc(codeMessage).get();
  assert.notEqual(extractedByCode.get("status"), "archived");
  assert.equal(extractedByCode.get("paymentRequestId"), undefined);
  assert.equal(extractedByCode.get("attachments")[0].extractionStatus, "extracted");
  assert.equal(extractedByCode.get("classification.barcode"), boletoFixture(dueDate, 300000));
  assert.equal((await recognize(codeMessage, { ...treatment, sha256: extractedByCode.get("attachments")[0].sha256 })).status, 409);
  assert.equal((await fetch(`${origin}/api/financial/inbox/${codeMessage}/link`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ expenseId: id, resolutionOnly: true }),
  })).status, 409);
  const truncatedPdf = await PDFDocument.create();
  truncatedPdf.addPage().drawText(boletoFixture(dueDate, 300000), { x: 30, y: 740, size: 12 });
  for (let page = 2; page <= 40; page += 1) truncatedPdf.addPage();
  truncatedPdf.addPage().drawText(boletoFixture(dueDate, 300010), { x: 30, y: 740, size: 12 });
  const truncated = "inbox-boleto-two-lines";
  await seedReceived(truncated, "coala", Buffer.from(await truncatedPdf.save()));
  assert.equal((await fetch(`${origin}/api/financial/inbox/${truncated}/analyze`, { method: "POST", headers: authHeaders })).status, 200);
  assert.equal((await inbox.doc(truncated).get()).get("paymentRequestId"), undefined);
  const demoRaster = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1cAAAAASUVORK5CYII=", "base64");
  for (const rasterPosition of ["same-page", "other-page"]) {
    const renderedPdf = await PDFDocument.create();
    const textPage = renderedPdf.addPage();
    textPage.drawText(boletoFixture(dueDate, 300000), { x: 30, y: 740, size: 12 });
    const rasterPage = rasterPosition === "same-page" ? textPage : renderedPdf.addPage();
    rasterPage.drawText("Outro documento de teste", { x: 30, y: 650, size: 12 });
    rasterPage.drawImage(await renderedPdf.embedPng(demoRaster), { x: 30, y: 540, width: 80, height: 80 });
    const rasterMessage = `inbox-boleto-raster-${rasterPosition}`;
    await seedReceived(rasterMessage, "coala", Buffer.from(await renderedPdf.save()));
    assert.equal((await fetch(`${origin}/api/financial/inbox/${rasterMessage}/analyze`, { method: "POST", headers: authHeaders })).status, 200);
    const message = await inbox.doc(rasterMessage).get();
    assert.equal(message.get("attachments")[0].extractionStatus, "extracted");
    assert.equal(message.get("paymentRequestId"), undefined);
    assert.notEqual(message.get("status"), "archived");
  }



  assert.deepEqual((await requestRef.get()).data(), before.request);
  assert.deepEqual((await expenseRef.get()).data(), before.expense);
  assert.deepEqual((await attachmentRef.get()).data(), before.attachment);
  assert.equal((await financial.collection("financialObligations").limit(1).get()).size, 0);
  assert.equal((await financial.collection("expectedBankDebits").limit(1).get()).size, 0);

  function queueProjection() {
    return financial.collection("financialSystemState").doc(`expense-boleto-inbox-projection_${requestRef.id}`)
      .set({ requestId: requestRef.id, cursor: null, expenseBoletoInboxProjectionAvailableAt: new Date().toISOString() });
  }
  function project() {
    return fetch(`${origin}/api/jobs/financial-inbox/maintenance`, {
      method: "POST", headers: { Authorization: "Bearer inbox-e2e-only", "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "execute" }),
    });
  }
  const replacement = financial.collection("bankPaymentRequests").doc("existing-boletos-replacement");
  const transitions = [
    [{ status: "rejected", bankStatus: "REJEITADO" }, "payment_failed", "failed"],
    [{ status: "awaiting_bank_approval", bankStatus: "PENDENTEAPROVACAO" }, "awaiting_authorization", "awaiting_bank_approval"],
    [{ status: "scheduled", bankStatus: "AGENDADO" }, "archived", "scheduled"],
    [{ status: "awaiting_statement", statementReconciliationStatus: "divergent" }, "divergent", "divergent"],
    [{ status: "paid", statementReconciliationStatus: "matched", statementTransactionId: "statement-demo" }, "awaiting_statement", "awaiting_statement"],
  ] as const;
  for (const [patch, status, bankState] of transitions) {
    await requestRef.update(patch);
    await queueProjection();
    const response = await project();
    assert.equal(response.status, 200, `${await response.text()}\n${logs}`);
    for (const messageId of [primary, duplicate, automatic]) {
      const saved = await inbox.doc(messageId).get();
      assert.equal(saved.get("status"), status);
      assert.equal(saved.get("bankState"), bankState);
    }
  }
  const unsupportedArchive = await fetch(`${origin}/api/financial/inbox/bulk-review`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ ids: [primary], status: "archived" }),
  });
  assert.equal(unsupportedArchive.status, 409);
  const directStatement = "statement-demo";
  await expenseRef.update({ status: "paid", linkedBankTransactionId: directStatement,
    settlementSummary: { balanceAmountCents: 0, reconciliationStatus: "MATCHED" } });
  await financial.collection("expectedBankDebits").doc(`request_${requestRef.id}`).set({
    workspaceId: "coala", status: "matched", paymentRequestId: requestRef.id, sourceType: "expense_boleto",
    expenseId: id, financialInboxMessageId: null, bankTransactionCode: "bank-schedule-demo",
    principalAmountCents: 300000, amountCents: 300000, statementTransactionId: directStatement, matchedAt: Timestamp.now(),
  });
  await financial.collection("transactions").doc(directStatement).set({
    type: "expense_payment", workspaceId: "coala", paymentRequestId: requestRef.id,
    expenseId: id, linkedExpenseId: id, amount: 3000,
  });
  const beforeProjection = await recognize(primary, { ...treatment, dryRun: false });
  assert.equal(beforeProjection.status, 200);
  assert.equal((await beforeProjection.json()).status, "awaiting_statement");
  await queueProjection();
  assert.equal((await project()).status, 200);
  assert.equal((await inbox.doc(primary).get()).get("bankState"), "reconciled");

  const middle = financial.collection("bankPaymentRequests").doc("existing-boletos-middle");
  await requestRef.update({ status: "cancelled", bankStatus: "CANCELADO",
    statementReconciliationStatus: "not_expected", supersededByPaymentRequestId: middle.id });
  await middle.set({ ...before.request, status: "cancelled", supersedesPaymentRequestId: requestRef.id,
    supersededByPaymentRequestId: replacement.id });
  await replacement.set({ ...before.request, status: "awaiting_financial_authorization", interRequestId: null,
    statementReconciliationStatus: "not_expected", supersedesPaymentRequestId: "unrelated-order" });
  await expenseRef.update({ paymentRequestId: replacement.id });
  assert.equal((await recognize(primary)).status, 409);
  await queueProjection();
  assert.equal((await project()).status, 200);
  assert.equal((await inbox.doc(primary).get()).get("paymentRequestId"), requestRef.id);
  await replacement.update({ supersedesPaymentRequestId: middle.id });
  await queueProjection();
  assert.equal((await project()).status, 200);
  assert.equal((await inbox.doc(primary).get()).get("paymentRequestId"), replacement.id);
  assert.equal((await inbox.doc(primary).get()).get("status"), "awaiting_authorization");
  await financial.collection("expenses").doc(id).update({ status: "paid" });
  assert.equal((await send(token)).status, 409);
  const linkedExpenseId = "inbox-expense-for-settled-reminder";
  const linkedRequestId = "existing-inbox-settled-request";
  const linkedStatementId = "demo-statement-settled-reminder";
  const originalMessage = "inbox-original-settled-reminder";
  const reminder = "inbox-reminder-already-identified";
  await Promise.all([seedReceived(originalMessage), seedReceived(reminder)]);
  await inbox.doc(originalMessage).update({ status: "archived", linkedExpenseId, paymentRequestId: linkedRequestId });
  await inbox.doc(reminder).update({
    status: "payment_failed", bankState: "failed",
    resolution: { status: "identified", kind: "reminder", targetType: "expense", targetId: linkedExpenseId,
      installmentNumber: 1, financialState: "open", reasons: [] },
  });
  const settledExpense = financial.collection("expenses").doc(linkedExpenseId);
  const settledRequest = financial.collection("bankPaymentRequests").doc(linkedRequestId);
  const expenseData = { workspaceId: "coala", status: "paid", totalValue: 3000, financialInboxMessageId: originalMessage,
    paymentRequestId: linkedRequestId, linkedBankTransactionId: linkedStatementId,
    settlementSummary: { balanceAmountCents: 0, reconciliationStatus: "MATCHED" } };
  const requestData = { workspaceId: "coala", sourceType: "financial_inbox", sourceId: originalMessage, expenseId: linkedExpenseId,
    installmentNumber: 1, paymentRail: "barcode", amount: 3000, status: "paid", statementReconciliationStatus: "matched",
    statementTransactionId: linkedStatementId };
  await settledExpense.set(expenseData);
  await settledRequest.set({ ...requestData, statementTransactionId: "other-statement" });
  function refreshReminder() {
    return fetch(`${origin}/api/financial/inbox/${reminder}/link`, {
      method: "POST", headers: authHeaders, body: JSON.stringify({ expenseId: linkedExpenseId, installmentNumber: 1, resolutionOnly: true }),
    });
  }
  assert.equal((await refreshReminder()).status, 200);
  assert.equal((await inbox.doc(reminder).get()).get("status"), "payment_failed");
  await settledRequest.set(requestData);
  await financial.collection("expectedBankDebits").doc(`request_${linkedRequestId}`).set({
    workspaceId: "coala", status: "matched", paymentRequestId: linkedRequestId, sourceType: "financial_inbox",
    expenseId: linkedExpenseId, financialInboxMessageId: originalMessage,
    principalAmountCents: 300000, amountCents: 300000, statementTransactionId: linkedStatementId, matchedAt: Timestamp.now(),
  });
  const linkedLedger = financial.collection("transactions").doc(linkedStatementId);
  await linkedLedger.set({
    type: "expense_payment", amount: 3000, paymentRequestId: "wrong-order",
    expenseId: linkedExpenseId, linkedExpenseId,
  });
  assert.equal((await refreshReminder()).status, 200);
  assert.equal((await inbox.doc(reminder).get()).get("status"), "payment_failed");
  await linkedLedger.update({ paymentRequestId: linkedRequestId });
  assert.equal((await refreshReminder()).status, 200);
  assert.equal((await inbox.doc(reminder).get()).get("status"), "archived");
  assert.equal((await inbox.doc(reminder).get()).get("resolution.financialState"), "reconciled");
  assert.equal((await refreshReminder()).status, 200);
  assert.equal((await inbox.doc(reminder).collection("events").get()).size, 1);
  assert.deepEqual((await settledExpense.get()).data(), expenseData);
  assert.deepEqual((await settledRequest.get()).data(), requestData);
  const scheduledReminder = "inbox-reminder-already-scheduled";
  await seedReceived(scheduledReminder);
  await inbox.doc(scheduledReminder).update({
    status: "identified", resolution: { status: "identified", kind: "reminder", targetType: "expense",
      targetId: linkedExpenseId, installmentNumber: 1, financialState: "open", reasons: [] },
  });
  await settledExpense.update({ status: "pending", linkedBankTransactionId: null, settlementSummary: null });
  const legacyDebit = financial.collection("expectedBankDebits").doc(`request_${linkedRequestId}`);
  await legacyDebit.update({ status: "active", bankTransactionCode: "inter-historical-demo", statementTransactionId: null, matchedAt: null });
  await settledRequest.update({ status: "awaiting_bank_approval", interRequestId: "inter-historical-demo",
    bankStatus: "PENDENTEAPROVACAO", statementTransactionId: null, statementReconciliationStatus: "expected" });
  const refreshScheduledReminder = () => fetch(`${origin}/api/financial/inbox/${scheduledReminder}/link`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ expenseId: linkedExpenseId, installmentNumber: 1, resolutionOnly: true }),
  });
  await refreshScheduledReminder();
  assert.equal((await inbox.doc(scheduledReminder).get()).get("status"), "awaiting_authorization");
  await settledRequest.update({ status: "scheduled", bankStatus: "AGENDADO" });
  assert.equal((await refreshScheduledReminder()).status, 200);
  assert.equal((await inbox.doc(scheduledReminder).get()).get("resolution.financialState"), "scheduled");

  await settledRequest.update({ status: "cancelled", bankStatus: "CANCELADO" });
  assert.equal((await refreshScheduledReminder()).status, 200);
  const reopened = await inbox.doc(scheduledReminder).get();
  assert.equal(reopened.get("status"), "payment_failed");
  assert.equal(reopened.get("archivedAt"), null);
  assert.equal(reopened.get("resolution.targetId"), linkedExpenseId);
  assert.equal(reopened.get("paymentRequestId"), linkedRequestId);

  const inboxOperator = await user("inbox-link-only", false, { financial: { view: true, inbox: { view: true, link: true } } });
  const inboxOperatorHeaders = { ...authHeaders, Authorization: `Bearer ${inboxOperator}` };
  const first = financial.collection("expenses").doc("expense-reminder-first");
  const second = financial.collection("expenses").doc("expense-reminder-second");
  const accounting = {
    workspaceId: "coala", status: "pending", supplier: "Fornecedor demo", description: "NF 4242",
    totalValue: 6000, dueDate, paymentMethod: "installments", competenceMonth,
    installments: [{ number: 1, value: 3000, dueDate }, { number: 2, value: 3000, dueDate }],
  };
  await Promise.all([first.set(accounting), second.set(accounting)]);
  const immutableReminder = "inbox-reminder-immutable-target";
  await seedReceived(immutableReminder);
  await inbox.doc(immutableReminder).update({
    attachments: [], classification: {
      ...classifyFinancialEmail({ subject: "Fornecedor demo - Boleto NF 4242" }).classification,
      supplierName: accounting.supplier, amountCents: 300000, dueDate, documentReferences: ["4242"],
    },
  });
  const immutableLink = async (expenseId: string, installmentNumber: number, resolutionOnly = true) => fetch(
    `${origin}/api/financial/inbox/${immutableReminder}/link`,
    { method: "POST", headers: inboxOperatorHeaders, body: JSON.stringify({ expenseId, installmentNumber, resolutionOnly }) },
  );
  const obligationsBefore = (await financial.collection("financialObligations").get()).size;
  assert.equal((await immutableLink(first.id, 1, false)).status, 403);
  const linkedReminder = await immutableLink(first.id, 1);
  assert.equal(linkedReminder.status, 200, await linkedReminder.clone().text());
  const reminderSnapshot = (await inbox.doc(immutableReminder).get()).data();
  assert.equal(reminderSnapshot?.resolution.targetId, first.id);
  assert.equal(reminderSnapshot?.resolution.installmentNumber, 1);
  assert.equal(reminderSnapshot?.linkedExpenseId, undefined);
  assert.equal(reminderSnapshot?.paymentRequestId, undefined);
  assert.equal((await immutableLink(second.id, 1)).status, 409);
  assert.equal((await immutableLink(first.id, 2)).status, 409);
  assert.equal((await immutableLink(first.id, 1)).status, 200);
  assert.deepEqual((await inbox.doc(immutableReminder).get()).data(), reminderSnapshot);
  assert.equal((await inbox.doc(immutableReminder).collection("events").get()).size, 1);
  assert.deepEqual((await first.get()).data(), accounting);
  assert.deepEqual((await second.get()).data(), accounting);
  assert.equal((await financial.collection("financialObligations").get()).size, obligationsBefore);

  const provision = financial.collection("expenses").doc("inbox-provision-confirmed-origin");
  const provisionExpense = financial.collection("expenses").doc("inbox-provision-actual-expense");
  const provisionPrimary = inbox.doc("inbox-provision-primary-message");
  const provisionReminder = inbox.doc("inbox-provision-confirmed-reminder");
  const provisionCandidate = inbox.doc("inbox-provision-unconfirmed-message");
  const provisionRequest = financial.collection("bankPaymentRequests").doc("inbox-provision-paid-order");
  const provisionDebit = financial.collection("expectedBankDebits").doc(`request_${provisionRequest.id}`);
  const provisionLedger = financial.collection("transactions").doc("inbox-provision-matched-statement");
  const provisionObligation = financial.collection("financialObligations").doc("inbox-provision-obligation");
  const provisionAmount = 427.86;
  const provisionLine = boletoFixture(dueDate, 42786);
  const provisionReference = { linkedProvisionId: provision.id, obligationId: provisionObligation.id };
  const provenance = { provisionType: "actual", reconciledProvisionId: provision.id, provisionReconciliationStatus: "reconciled" };
  const provisionAt = new Date().toISOString();
  const parsedProvision = classifyFinancialEmail({ subject: "Boleto de teste",
    text: `Linha digitável: ${provisionLine}` });
  const receivedProvision = {
    ...parsedProvision, workspaceId: "coala", provider: "resend", subject: "Boleto de teste", attachments: [],
    receivedAt: provisionAt, createdAt: provisionAt, updatedAt: provisionAt, ...provisionReference,
  };
  await Promise.all([
    provision.set({ workspaceId: "coala", provisionType: "forecast", status: "reconciled",
      provisionReconciliationStatus: "reconciled", replacedByExpenseId: provisionExpense.id }),
    provisionExpense.set({ workspaceId: "coala", status: "paid", financialInboxMessageId: provisionPrimary.id,
      paymentMethod: "single", totalValue: provisionAmount, obligationId: provisionObligation.id, ...provenance,
      installments: [{ number: 1, status: "paid", value: provisionAmount }],
      paymentRequestId: provisionRequest.id, linkedBankTransactionId: provisionLedger.id,
      settlementSummary: { reconciliationStatus: "MATCHED", balanceAmountCents: 0 } }),
    provisionPrimary.set({ ...receivedProvision, status: "archived", linkedExpenseId: provisionExpense.id, paymentRequestId: provisionRequest.id }),
    provisionReminder.set({ ...receivedProvision, status: "identified", linkedExpenseId: null,
      resolution: { status: "identified", kind: "reminder", targetType: "expense", targetId: provisionExpense.id,
        installmentNumber: 1, financialState: "open", mode: "manual", reasons: [] } }),
    provisionCandidate.set({ ...receivedProvision, status: "pending_review" }),
    provisionRequest.set({ workspaceId: "coala", sourceType: "financial_inbox", sourceId: provisionPrimary.id,
      expenseId: provisionExpense.id, installmentNumber: null, paymentRail: "barcode", amount: provisionAmount,
      barcodeSnapshot: { type: "barcode", code: provisionLine, dueDate }, interRequestId: "inter-provision-fixture",
      status: "paid", statementReconciliationStatus: "matched", statementTransactionId: provisionLedger.id }),
    provisionDebit.set({ workspaceId: "coala", sourceType: "financial_inbox", financialInboxMessageId: provisionPrimary.id,
      paymentRequestId: provisionRequest.id, expenseId: provisionExpense.id, status: "matched", bankTransactionCode: "inter-provision-fixture",
      amountCents: 42786, principalAmountCents: 42786, statementTransactionId: provisionLedger.id, matchedAt: Timestamp.now() }),
    provisionLedger.set({ workspaceId: "coala", type: "expense_payment", amount: provisionAmount,
      expenseId: provisionExpense.id, linkedExpenseId: provisionExpense.id, paymentRequestId: provisionRequest.id }),
    provisionObligation.set({ workspaceId: "coala", status: "PAID", forecastExpenseId: provision.id, actualExpenseId: provisionExpense.id }),
  ]);
  const readProvisionEvidence = async () => (await Promise.all([
    provision.get(), provisionExpense.get(), provisionPrimary.get(), provisionRequest.get(),
    provisionDebit.get(), provisionLedger.get(), provisionObligation.get(),
  ])).map((snapshot) => snapshot.data());
  const linkProvisionReminder = (messageId = provisionReminder.id, expenseId = provisionExpense.id, installmentNumber: number | null = 1) =>
    fetch(`${origin}/api/financial/inbox/${messageId}/link`, {
      method: "POST", headers: inboxOperatorHeaders, body: JSON.stringify({ expenseId, installmentNumber, resolutionOnly: true }),
    });
  const expectProvisionRefusal = async (messageId: string, expenseId: string, installmentNumber: number) => {
    const before = await readProvisionEvidence();
    const messageBefore = (await inbox.doc(messageId).get()).data();
    assert.equal((await linkProvisionReminder(messageId, expenseId, installmentNumber)).status, 409);
    assert.deepEqual((await inbox.doc(messageId).get()).data(), messageBefore);
    assert.deepEqual(await readProvisionEvidence(), before);
  };
  await expectProvisionRefusal(provisionReminder.id, second.id, 1);
  await expectProvisionRefusal(provisionReminder.id, provisionExpense.id, 2);
  for (const { ref, field, wrong, original } of [
    { ref: provisionReminder, field: "linkedProvisionId", wrong: "other-provision", original: provision.id },
    { ref: provisionExpense, field: "reconciledProvisionId", wrong: "other-provision", original: provision.id },
    { ref: provisionExpense, field: "provisionReconciliationStatus", wrong: "open", original: "reconciled" },
    { ref: provisionExpense, field: "provisionType", wrong: "forecast", original: "actual" },
    { ref: provisionPrimary, field: "linkedProvisionId", wrong: "other-provision", original: provision.id },
    { ref: provisionPrimary, field: "workspaceId", wrong: "other", original: "coala" },
  ]) {
    await ref.update({ [field]: wrong });
    await expectProvisionRefusal(provisionReminder.id, provisionExpense.id, 1);
    await ref.update({ [field]: original });
  }
  await expectProvisionRefusal(provisionCandidate.id, provisionExpense.id, 1);
  const frozenProvisionEvidence = await readProvisionEvidence();
  const analyzedProvisionCandidate = await fetch(`${origin}/api/financial/inbox/${provisionCandidate.id}/analyze`, {
    method: "POST", headers: authHeaders,
  });
  assert.equal(analyzedProvisionCandidate.status, 200);
  const candidate = await provisionCandidate.get();
  assert.equal(candidate.get("existingExpenseSuggestion.automaticLinkEligible"), true);
  assert.notEqual(candidate.get("status"), "archived");
  assert.notEqual(candidate.get("status"), "identified");
  assert.equal(candidate.get("resolution.targetId"), null);
  assert.equal(candidate.get("linkedProvisionId"), provision.id);
  assert.equal(candidate.get("paymentRequestId"), undefined);
  assert.equal((await provisionCandidate.collection("events").doc("automatic-reminder-identification-v1").get()).exists, false);
  assert.equal((await provisionReminder.collection("events").get()).size, 0);
  const provedProvisionReminder = await linkProvisionReminder();
  assert.equal(provedProvisionReminder.status, 200, await provedProvisionReminder.clone().text());
  const resolvedProvisionReminder = await provisionReminder.get();
  assert.equal(resolvedProvisionReminder.get("status"), "archived");
  assert.equal(resolvedProvisionReminder.get("resolution.financialState"), "reconciled");
  assert.equal(resolvedProvisionReminder.get("resolution.targetId"), provisionExpense.id);
  assert.equal(resolvedProvisionReminder.get("resolution.installmentNumber"), 1);
  assert.equal(resolvedProvisionReminder.get("linkedProvisionId"), provision.id);
  assert.equal(resolvedProvisionReminder.get("linkedExpenseId"), null);
  assert.equal(resolvedProvisionReminder.get("paymentRequestId"), provisionRequest.id);
  assert.equal(resolvedProvisionReminder.get("statementTransactionId"), provisionLedger.id);
  assert.equal((await linkProvisionReminder()).status, 200);
  assert.equal((await provisionReminder.collection("events").get()).size, 1);
  assert.deepEqual(await readProvisionEvidence(), frozenProvisionEvidence);

  const wholeExpenseLink = inbox.doc("inbox-provision-whole-expense-link");
  const wholeExpenseQueue = inbox.doc("inbox-provision-whole-expense-queue");
  const wholeExpenseReminder = { ...receivedProvision, status: "identified", linkedExpenseId: provisionExpense.id,
    linkedExpenseInstallmentNumber: null, existingExpenseSuggestion: { installmentNumber: 2 },
    resolution: { status: "identified", kind: "reminder", targetType: "expense", targetId: provisionExpense.id,
      installmentNumber: null, financialState: "open", mode: "manual", reasons: [] } };
  await Promise.all([wholeExpenseLink.set(wholeExpenseReminder), wholeExpenseQueue.set(wholeExpenseReminder)]);
  const appliedWholeExpenseLink = await linkProvisionReminder(wholeExpenseLink.id, provisionExpense.id, null);
  assert.equal(appliedWholeExpenseLink.status, 200, await appliedWholeExpenseLink.clone().text());
  const queueProvisionProjection = () => financial.collection("financialSystemState")
    .doc(`expense-boleto-inbox-projection_${provisionRequest.id}`)
    .set({ requestId: provisionRequest.id, cursor: null, expenseBoletoInboxProjectionAvailableAt: new Date().toISOString() });
  await queueProvisionProjection();
  const appliedWholeExpenseQueue = await project();
  assert.equal(appliedWholeExpenseQueue.status, 200, await appliedWholeExpenseQueue.clone().text());
  for (const reminder of [wholeExpenseLink, wholeExpenseQueue]) {
    const saved = await reminder.get();
    assert.equal(saved.get("status"), "archived");
    assert.equal(saved.get("resolution.targetId"), provisionExpense.id);
    assert.equal(saved.get("resolution.installmentNumber"), null);
    assert.equal(saved.get("linkedExpenseInstallmentNumber"), null);
    assert.equal(saved.get("linkedProvisionId"), provision.id);
    assert.equal(saved.get("existingExpenseSuggestion.installmentNumber"), 2);
    const response = await fetch(`${origin}/api/financial/inbox/${reminder.id}`, { headers: inboxOperatorHeaders });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).message.resolution.installmentNumber, null);
  }
  assert.deepEqual(await readProvisionEvidence(), frozenProvisionEvidence);

  const legacyProvisionReminder = inbox.doc("inbox-provision-legacy-confirmed-reminder");
  const archivedProvisionReminder = inbox.doc("zz-backfill-provision-archived-reminder");
  const bulkProvisionReminder = inbox.doc("inbox-provision-bulk-confirmed-reminder");
  const expectedDebitBeforeLegacy = (await provisionDebit.get()).data()!;
  await Promise.all([
    provisionRequest.update({ interRequestId: FieldValue.delete() }),
    provisionDebit.delete(),
    legacyProvisionReminder.set({ ...receivedProvision, status: "identified", linkedExpenseId: null,
      resolution: { status: "identified", kind: "reminder", targetType: "expense", targetId: provisionExpense.id,
        installmentNumber: 1, financialState: "open", mode: "manual", reasons: [] } }),
    archivedProvisionReminder.set({ ...wholeExpenseReminder, status: "archived", bankState: "reconciled",
      resolution: { ...wholeExpenseReminder.resolution, status: "archived", financialState: "reconciled" },
      paymentRequestId: provisionRequest.id, paymentRequestSourceType: "financial_inbox",
      archivedBy: "system:financial-inbox-handoff", archivedAt: provisionAt, statementTransactionId: provisionLedger.id }),
  ]);
  await provisionPrimary.update({ linkedProvisionId: "other-provision" });
  await expectProvisionRefusal(legacyProvisionReminder.id, provisionExpense.id, 1);
  await provisionPrimary.update({ linkedProvisionId: provision.id });
  const legacyProvisionEvidence = await readProvisionEvidence();
  const provedLegacyProvision = await linkProvisionReminder(legacyProvisionReminder.id);
  assert.equal(provedLegacyProvision.status, 200, await provedLegacyProvision.clone().text());
  const resolvedLegacyProvision = await legacyProvisionReminder.get();
  assert.equal(resolvedLegacyProvision.get("status"), "archived");
  assert.equal(resolvedLegacyProvision.get("resolution.financialState"), "reconciled");
  assert.equal(resolvedLegacyProvision.get("resolution.targetId"), provisionExpense.id);
  assert.equal(resolvedLegacyProvision.get("resolution.installmentNumber"), 1);
  assert.equal(resolvedLegacyProvision.get("linkedProvisionId"), provision.id);
  assert.equal(resolvedLegacyProvision.get("statementTransactionId"), provisionLedger.id);
  assert.equal((await provisionDebit.get()).exists, false);
  assert.equal((await provisionRequest.get()).get("interRequestId"), undefined);
  assert.deepEqual(await readProvisionEvidence(), legacyProvisionEvidence);

  const legacyQueueReminder = inbox.doc("inbox-provision-legacy-queue-confirmed");
  const badQueueProvision = inbox.doc("inbox-provision-legacy-queue-divergent-provision");
  const badQueueStatement = inbox.doc("inbox-provision-legacy-queue-divergent-statement");
  const queueWithoutProvision = inbox.doc("inbox-provision-legacy-queue-without-provision");
  const queueUnconfirmedTarget = inbox.doc("inbox-provision-legacy-queue-unconfirmed-target");
  await Promise.all([
    legacyQueueReminder.set(wholeExpenseReminder),
    badQueueProvision.set({ ...wholeExpenseReminder, linkedProvisionId: "other-provision" }),
    badQueueStatement.set({ ...wholeExpenseReminder, statementTransactionId: "other-statement",
      paymentRequestId: provisionRequest.id, paymentRequestSourceType: "financial_inbox" }),
    queueWithoutProvision.set({ ...wholeExpenseReminder, linkedProvisionId: null }),
    queueUnconfirmedTarget.set({ ...wholeExpenseReminder, status: "pending_review",
      resolution: { ...wholeExpenseReminder.resolution, status: "pending" } }),
  ]);
  const unchangedLegacyReminders = [
    archivedProvisionReminder, badQueueProvision, badQueueStatement, queueWithoutProvision, queueUnconfirmedTarget,
  ];
  const legacyReminderData = async () => (await Promise.all(unchangedLegacyReminders.map((reminder) => reminder.get())))
    .map((snapshot) => snapshot.data());
  const legacyQueueBefore = await legacyReminderData();
  await queueProvisionProjection();
  const appliedLegacyQueue = await project();
  assert.equal(appliedLegacyQueue.status, 200, await appliedLegacyQueue.clone().text());
  const projectedLegacyReminder = await legacyQueueReminder.get();
  assert.equal(projectedLegacyReminder.get("status"), "archived");
  assert.equal(projectedLegacyReminder.get("resolution.financialState"), "reconciled");
  assert.equal(projectedLegacyReminder.get("resolution.installmentNumber"), null);
  assert.equal(projectedLegacyReminder.get("linkedProvisionId"), provision.id);
  assert.equal(projectedLegacyReminder.get("statementTransactionId"), provisionLedger.id);
  assert.deepEqual(await legacyReminderData(), legacyQueueBefore);
  for (const reminder of unchangedLegacyReminders) assert.equal((await reminder.collection("events").get()).size, 0);
  assert.deepEqual(await readProvisionEvidence(), legacyProvisionEvidence);

  await provisionDebit.set({ ...expectedDebitBeforeLegacy, statementTransactionId: "other-statement" });
  const divergentDebitEvidence = await readProvisionEvidence();
  await queueProvisionProjection();
  const projectedDivergentDebit = await project();
  assert.equal(projectedDivergentDebit.status, 200, await projectedDivergentDebit.clone().text());
  assert.deepEqual(await legacyReminderData(), legacyQueueBefore);
  for (const reminder of unchangedLegacyReminders) assert.equal((await reminder.collection("events").get()).size, 0);
  assert.deepEqual(await readProvisionEvidence(), divergentDebitEvidence);
  await provisionDebit.delete();

  await bulkProvisionReminder.set({ ...wholeExpenseReminder, status: "reconciled", bankState: "reconciled",
    resolution: { ...wholeExpenseReminder.resolution, financialState: "reconciled" },
    obligationId: null, paymentRequestId: provisionRequest.id, paymentRequestSourceType: "financial_inbox",
    statementTransactionId: provisionLedger.id });
  const discarder = await user("inbox-discard-only", false, { financial: { view: true, inbox: { view: true, discard: true } } });
  const bulkArchiveProvision = () => fetch(`${origin}/api/financial/inbox/bulk-review`, {
    method: "POST", headers: { ...authHeaders, Authorization: `Bearer ${discarder}` },
    body: JSON.stringify({ ids: [bulkProvisionReminder.id], status: "archived" }),
  });
  const bulkProvisionBefore = (await bulkProvisionReminder.get()).data();
  const refusedBulkProvision = await bulkArchiveProvision();
  assert.equal(refusedBulkProvision.status, 409, await refusedBulkProvision.clone().text());
  assert.deepEqual((await bulkProvisionReminder.get()).data(), bulkProvisionBefore);
  assert.equal((await bulkProvisionReminder.collection("events").get()).size, 0);
  assert.deepEqual(await readProvisionEvidence(), legacyProvisionEvidence);

  const archivedProvisionBefore = (await archivedProvisionReminder.get()).data();
  const backfillState = financial.collection("financialSystemState").doc("inbox-payment-projection-v1");
  const statementEvidence = ["missing", "unilateral", "other-order", "reciprocal", "legacy-reciprocal",
    "legacy-missing", "legacy-other-order", "legacy-amount", "legacy-workspace", "legacy-conflicting-debit"];
  for (const evidence of statementEvidence) {
    const legacy = evidence.startsWith("legacy-");
    const suffix = `zz-backfill-${evidence}`;
    const expenseId = `${suffix}-expense`;
    const paymentRequestId = `${suffix}-request`;
    const statementTransactionId = `${suffix}-statement`;
    const primaryMessageId = `${suffix}-primary`;
    const reminderId = `${suffix}-reminder`;
    const classification = classifyFinancialEmail({ subject: "Boleto de teste" }).classification;
    const at = new Date().toISOString();
    const resolved = { targetType: "expense", targetId: expenseId, status: "identified", financialState: "open",
      installmentNumber: null, reasons: [] };
    await Promise.all([
      financial.collection("expenses").doc(expenseId).set({
        workspaceId: "coala", status: "paid", totalValue: 3000, paymentMethod: "single",
        financialInboxMessageId: primaryMessageId,
        linkedBankTransactionId: evidence === "unilateral" ? null : statementTransactionId,
        settlementSummary: { balanceAmountCents: 0, reconciliationStatus: "MATCHED" },
      }),
      financial.collection("bankPaymentRequests").doc(paymentRequestId).set({
        workspaceId: "coala", sourceType: "financial_inbox", sourceId: primaryMessageId, expenseId, amount: 3000,
        paymentRail: "barcode", status: "paid", statementReconciliationStatus: "matched", statementTransactionId,
      }),
      !legacy || evidence === "legacy-conflicting-debit"
        ? financial.collection("expectedBankDebits").doc(`request_${paymentRequestId}`).set({
          workspaceId: "coala", paymentRequestId, sourceType: "financial_inbox", expenseId, financialInboxMessageId: primaryMessageId,
          status: evidence === "legacy-conflicting-debit" ? "review" : "matched",
          principalAmountCents: 300000, amountCents: 300000, statementTransactionId, matchedAt: Timestamp.now(),
        })
        : null,
      inbox.doc(primaryMessageId).set({
        workspaceId: "coala", status: "identified", linkedExpenseId: expenseId, paymentRequestId,
        ...(evidence === "reciprocal" ? { linkedProvisionId: "fixture-primary-provision" } : {}),
        classification, attachments: [], subject: "Boleto de teste", createdAt: at, receivedAt: at, updatedAt: at,
        resolution: { ...resolved, kind: "new_charge" },
      }),
      inbox.doc(reminderId).set({
        workspaceId: "coala", status: "identified", paymentRequestId,
        classification, attachments: [], subject: "Boleto de teste", createdAt: at, receivedAt: at, updatedAt: at,
        resolution: { ...resolved, kind: "reminder" },
      }),
    ]);
    if (!evidence.endsWith("missing")) await financial.collection("transactions").doc(statementTransactionId).set({
      ...(!legacy || evidence === "legacy-workspace" ? { workspaceId: legacy ? "other" : "coala" } : {}),
      type: "expense_payment", expenseId, linkedExpenseId: expenseId, amount: evidence === "legacy-amount" ? 3001 : 3000,
      paymentRequestId: evidence.endsWith("other-order") ? "unrelated-payment" : paymentRequestId,
    });
  }
  await backfillState.set({ version: 1, complete: false, cursor: "zz-backfill" });
  const previewBackfill = await fetch(`${origin}/api/jobs/financial-inbox/maintenance`, {
    method: "POST", headers: { Authorization: "Bearer inbox-e2e-only", "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "dry-run" }),
  });
  assert.equal(previewBackfill.status, 200, `${await previewBackfill.clone().text()}\n${logs}`);
  assert.equal((await previewBackfill.json()).paymentProjection.archived, 3);
  assert.equal((await inbox.doc("zz-backfill-reciprocal-reminder").get()).get("status"), "identified");
  assert.deepEqual((await archivedProvisionReminder.get()).data(), archivedProvisionBefore);
  const backfilled = await project();
  assert.equal(backfilled.status, 200, `${await backfilled.clone().text()}\n${logs}`);
  assert.equal((await backfilled.json()).paymentProjection.archived, 3);
  assert.deepEqual((await archivedProvisionReminder.get()).data(), archivedProvisionBefore);
  assert.equal((await archivedProvisionReminder.collection("events").get()).size, 0);
  assert.deepEqual(await readProvisionEvidence(), legacyProvisionEvidence);

  await provisionDebit.set(expectedDebitBeforeLegacy);
  const bulkEvidenceWithDebit = await readProvisionEvidence();
  const appliedBulkProvision = await bulkArchiveProvision();
  assert.equal(appliedBulkProvision.status, 200, await appliedBulkProvision.clone().text());
  const bulkArchived = await bulkProvisionReminder.get();
  assert.equal(bulkArchived.get("status"), "archived");
  assert.equal(bulkArchived.get("linkedProvisionId"), provision.id);
  assert.equal(bulkArchived.get("resolution.installmentNumber"), null);
  assert.deepEqual(await readProvisionEvidence(), bulkEvidenceWithDebit);
  for (const evidence of statementEvidence) {
    for (const kind of ["primary", "reminder"]) {
      const saved = await inbox.doc(`zz-backfill-${evidence}-${kind}`).get();
      const settled = evidence === "reciprocal" || evidence === "legacy-reciprocal" && kind === "reminder";
      assert.equal(saved.get("status"), settled ? "archived" : "awaiting_statement");
      assert.equal(saved.get("resolution.financialState"), settled ? "reconciled" : "scheduled");
    }
  }
  for (const [evidence, expectedStatus] of [["missing", 409], ["reciprocal", 200], ["legacy-reciprocal", 200]]) {
    const suffix = `zz-backfill-${evidence}`;
    const reminderRef = inbox.doc(`${suffix}-reminder`);
    const expenseRef = financial.collection("expenses").doc(`${suffix}-expense`);
    const requestRef = financial.collection("bankPaymentRequests").doc(`${suffix}-request`);
    const transactionRef = financial.collection("transactions").doc(`${suffix}-statement`);
    const readEvidence = async () => (await Promise.all([expenseRef.get(), requestRef.get(), transactionRef.get()])).map((snapshot) => snapshot.data());
    const financialEvidenceBefore = await readEvidence();
    await reminderRef.update({ status: "reconciled", bankState: "reconciled", paymentRequestId: null,
      "resolution.status": "identified", "resolution.financialState": "reconciled" });
    assert.equal((await expenseRef.get()).get("paymentRequestId"), undefined);
    const archive = await fetch(`${origin}/api/financial/inbox/bulk-review`, {
      method: "POST", headers: authHeaders, body: JSON.stringify({ ids: [reminderRef.id], status: "archived" }),
    });
    assert.equal(archive.status, expectedStatus, await archive.clone().text());
    assert.equal((await reminderRef.get()).get("status"), expectedStatus === 200 ? "archived" : "reconciled");
    assert.deepEqual(await readEvidence(), financialEvidenceBefore);
  }
  for (const source of ["primary-missing", "primary-without-request", "primary-conflict", "only-origin-marker", "external"]) {
    const expenseId = `expense-origin-${source}`;
    const primaryId = `inbox-origin-${source}-primary`;
    const reminderId = `inbox-origin-${source}-reminder`;
    const expenseRef = financial.collection("expenses").doc(expenseId);
    const primaryRef = inbox.doc(primaryId);
    const reminderRef = inbox.doc(reminderId);
    await expenseRef.set({
      workspaceId: "coala", status: "paid", totalValue: 3000, paymentMethod: "single",
      settlementSummary: { reconciliationStatus: "MATCHED", balanceAmountCents: 0 },
      ...(source === "only-origin-marker" ? { originModule: "financial_inbox" }
        : source === "external" ? {} : { financialInboxMessageId: primaryId }),
    });
    if (source === "primary-without-request" || source === "primary-conflict") await primaryRef.set({
      workspaceId: "coala", status: "reconciled", linkedExpenseId: source === "primary-conflict" ? "other-expense" : expenseId,
    });
    const at = new Date().toISOString();
    await reminderRef.set({
      workspaceId: "coala", status: "reconciled", bankState: "reconciled", attachments: [],
      subject: "Lembrete sintético de despesa reconciliada", receivedAt: at, updatedAt: at,
      classification: classifyFinancialEmail({ subject: "Boleto de teste" }).classification,
      resolution: { status: "identified", kind: "reminder", targetType: "expense", targetId: expenseId,
        installmentNumber: null, financialState: "reconciled", reasons: [] },
    });
    const [beforeExpense, beforePrimary] = await Promise.all([expenseRef.get(), primaryRef.get()]);
    assert.equal(beforeExpense.get("paymentRequestId"), undefined, source);
    assert.equal(beforePrimary.get("paymentRequestId"), undefined, source);
    assert.equal((await reminderRef.get()).get("paymentRequestId"), undefined, source);
    const archive = await fetch(`${origin}/api/financial/inbox/bulk-review`, {
      method: "POST", headers: authHeaders, body: JSON.stringify({ ids: [reminderId], status: "archived" }),
    });
    assert.equal(archive.status, source === "external" ? 200 : 409, `${source}: ${await archive.clone().text()}`);
    assert.equal((await reminderRef.get()).get("status"), source === "external" ? "archived" : "reconciled", source);
    assert.equal((await reminderRef.collection("events").get()).size, source === "external" ? 1 : 0, source);
    assert.deepEqual((await expenseRef.get()).data(), beforeExpense.data());
    assert.deepEqual((await primaryRef.get()).data(), beforePrimary.data());
  }
  const legacyPrimary = inbox.doc("zz-backfill-legacy-reciprocal-primary");
  await legacyPrimary.update({ status: "reconciled", bankState: "reconciled", "resolution.financialState": "reconciled" });
  const refusedLegacyPrimary = await fetch(`${origin}/api/financial/inbox/bulk-review`, {
    method: "POST", headers: authHeaders, body: JSON.stringify({ ids: [legacyPrimary.id], status: "archived" }),
  });
  assert.equal(refusedLegacyPrimary.status, 409);
  assert.equal((await legacyPrimary.get()).get("status"), "reconciled");
  const legacyReminder = inbox.doc("zz-backfill-legacy-reciprocal-reminder");
  const legacyExpenseId = "zz-backfill-legacy-reciprocal-expense";
  const legacyRequestId = "zz-backfill-legacy-reciprocal-request";
  const expenseBeforeLegacyLink = (await financial.collection("expenses").doc(legacyExpenseId).get()).data();
  const requestBeforeLegacyLink = (await financial.collection("bankPaymentRequests").doc(legacyRequestId).get()).data();
  await legacyReminder.update({ status: "identified", "resolution.status": "identified", "resolution.financialState": "open",
    paymentRequestId: null, statementTransactionId: null });
  const legacyLink = await fetch(`${origin}/api/financial/inbox/${legacyReminder.id}/link`, {
    method: "POST", headers: inboxOperatorHeaders, body: JSON.stringify({ expenseId: legacyExpenseId, resolutionOnly: true }),
  });
  assert.equal(legacyLink.status, 200, `${await legacyLink.clone().text()}\n${logs}`);
  assert.equal((await legacyReminder.get()).get("resolution.financialState"), "reconciled");
  assert.equal((await financial.collection("expectedBankDebits").doc(`request_${legacyRequestId}`).get()).exists, false);
  assert.deepEqual((await financial.collection("expenses").doc(legacyExpenseId).get()).data(), expenseBeforeLegacyLink);
  assert.deepEqual((await financial.collection("bankPaymentRequests").doc(legacyRequestId).get()).data(), requestBeforeLegacyLink);

  // This E2E never calls submit: no bank credentials, browser or real transfer.
});
