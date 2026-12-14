import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { getStorage } from "firebase-admin/storage";
import { readFile } from "node:fs/promises";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, deleteDoc } from "firebase/firestore";
import { sourceById } from "../../src/features/privacy/person-inventory";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

const projectId = "demo-coala-boleto";
assertFirestoreEmulatorSafety({ projectId });
for (const key of ["FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_STORAGE_EMULATOR_HOST"]) assert.match(process.env[key] ?? "", /^(127\.0\.0\.1|localhost):\d+$/);
const app = initializeApp({ projectId }, "expense-invoice-file-link-e2e");
const db = getFirestore(app, "coala"), financial = getFirestore(app, "coala-financeiro"), auth = getAuth(app);
const bucket = getStorage(app).bucket(`${projectId}.firebasestorage.app`);
const origin = "http://127.0.0.1:3113";

test("API E2E: nota adicional em despesa paga preserva obrigação, valida origem e acesso", { timeout: 240000 }, async (t) => {
  const server = spawn("node_modules/.bin/next", ["dev", "--hostname", "127.0.0.1", "--port", "3113"], { env: { ...process.env, NODE_ENV: "development" }, stdio: ["ignore", "pipe", "pipe"] });
  let logs = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => { logs = (logs + chunk).slice(-4000); });
  t.after(async () => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill("SIGTERM"); await exited;
  });
  for (let index = 0; index < 90; index++) {
    if (server.exitCode !== null || server.signalCode !== null) throw new Error(`Servidor local não iniciou: ${logs}`);
    try { await fetch(`${origin}/login`); break; } catch { await new Promise((resolve) => setTimeout(resolve, 1000)); }
  }
  async function user(uid: string, admin: boolean, permissions: Record<string, unknown> = {}) {
    await auth.createUser({ uid, email: `${uid}@coala.test`, password: "test-only-password" });
    await auth.setCustomUserClaims(uid, { isDefaultAdmin: admin, profileId: uid });
    await db.collection("profiles").doc(uid).set({ name: uid, isDefaultAdmin: admin, permissions });
    const now = new Date().toISOString();
    await db.collection("users").doc(uid).set({ username: uid, email: `${uid}@coala.test`, profileId: uid, isActive: true, phone: "5598999999999", birthDate: "1990-01-01", profileCompliance: { status: "complete", policyVersion: 1, missingFields: [], invalidFields: [], evaluatedAt: now, completedAt: now, lastConfirmedAt: now, nextReviewAt: "2099-01-01T00:00:00Z" } });
    const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${uid}@coala.test`, password: "test-only-password", returnSecureToken: true }) });
    assert.equal(response.status, 200); return (await response.json()).idToken as string;
  }
  const token = await user("invoice-admin", true), restricted = await user("invoice-restricted", false);
  const expenseReader = await user("invoice-expense-reader", false, { financial: { view: true, expenses: { view: true } } });
  const expenseId = "paid-expense-invoice-e2e", messageId = "additional-invoice-e2e", fileId = "invoice-pdf";
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF");
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const storagePath = `financial-inbox/coala/${messageId}/${fileId}.pdf`;
  await bucket.file(storagePath).save(pdf, { metadata: { contentType: "application/pdf", metadata: { sha256 } } });
  const expense = { workspaceId: "coala", status: "paid", provisionType: "actual", competenceMonth: "2026-11",
    financialInboxMessageId: "previous-message", paymentMethod: "single", boletoAttachment: { fileId: "old-boleto" },
    paymentState: "paid", obligationId: "old-obligation", totalValue: 356,
    invoice: { number: "164" } };
  const message = { workspaceId: "coala", provider: "resend", status: "pending_review", linkedExpenseId: null, obligationId: null,
    classification: { documentType: "other" }, attachments: [{ id: fileId, filename: "documento.pdf", contentType: "application/pdf", size: pdf.length,
      storagePath, sha256, archiveStatus: "stored" }], rawArchiveState: "original" };
  const expenseRef = financial.collection("expenses").doc(expenseId), messageRef = financial.collection("financialInboxMessages").doc(messageId);
  await expenseRef.set(expense); await messageRef.set(message);
  const path = `/api/financial/expenses/${expenseId}/invoice-files`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const body = { messageId, fileId, expectedSha256: sha256, docType: "invoice", confirmed: true, invoiceNumber: "337", dpsNumber: "47331", fiscalCompetence: "2026-12" };
  const denied = await fetch(origin + path, { method: "POST", headers: { ...headers, Authorization: `Bearer ${restricted}` }, body: JSON.stringify(body) });
  assert.equal(denied.status, 403);
  const invalid = await fetch(origin + path, { method: "POST", headers, body: JSON.stringify({ ...body, docType: "boleto" }) });
  assert.equal(invalid.status, 400);
  const wrongHash = await fetch(origin + path, { method: "POST", headers, body: JSON.stringify({ ...body, expectedSha256: "a".repeat(64) }) });
  assert.equal(wrongHash.status, 409);
  await messageRef.update({ workspaceId: "other-workspace" });
  const wrongWorkspace = await fetch(origin + path, { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal(wrongWorkspace.status, 404);
  await messageRef.update({ workspaceId: "coala" });
  await bucket.file(storagePath).save(Buffer.from("%PDF-1.4\nchanged bytes"), { metadata: { contentType: "application/pdf", metadata: { sha256 } } });
  const corrupted = await fetch(origin + path, { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal(corrupted.status, 409);
  assert.equal((await expenseRef.collection("invoiceFiles").get()).size, 0);
  await bucket.file(storagePath).save(pdf, { metadata: { contentType: "application/pdf", metadata: { sha256 } } });
  const [first, second] = await Promise.all([fetch(origin + path, { method: "POST", headers, body: JSON.stringify(body) }), fetch(origin + path, { method: "POST", headers, body: JSON.stringify(body) })]);
  assert.equal(first.status, 200, `${await first.text()}\n${logs}`); assert.equal(second.status, 200, `${await second.text()}\n${logs}`);
  const currentExpense = (await expenseRef.get()).data()!;
  assert.deepEqual(currentExpense, expense);
  const privateLinks = await expenseRef.collection("invoiceFiles").where("docType", "==", "invoice").get();
  assert.equal(privateLinks.size, 1);
  assert.equal(privateLinks.docs[0].get("invoiceNumber"), "337");
  assert.equal(privateLinks.docs[0].get("linkedByNamespace"), "main.users");
  assert.equal(sourceById("financial-expense-invoice-link-actors")?.role, "actor");
  const actorLinks = await financial.collectionGroup("invoiceFiles").where("linkedBy", "==", "invoice-admin").get();
  assert.equal(actorLinks.size, 1);
  const currentMessage = (await messageRef.get()).data()!;
  const { attachments, ...messageState } = currentMessage;
  const originalMessageState = Object.fromEntries(Object.entries(message).filter(([key]) => key !== "attachments"));
  assert.deepEqual(messageState, originalMessageState);
  assert.equal(attachments[0].expenseInvoiceRefs.length, 1);
  assert.equal((await messageRef.collection("events").where("type", "==", "EXPENSE_INVOICE_FILE_LINKED").get()).size, 1);
  const list = await fetch(origin + path, { headers });
  assert.equal(list.status, 200); assert.equal((await list.json()).references.length, 1);
  const deniedMetadata = await fetch(origin + path, { headers: { Authorization: `Bearer ${expenseReader}` } });
  assert.equal(deniedMetadata.status, 403);
  const downloadPath = `${path}/${messageId}/${fileId}`;
  const downloaded = await fetch(origin + downloadPath, { headers });
  assert.equal(downloaded.status, 200); assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), pdf);
  await bucket.file(storagePath).save(Buffer.from("%PDF-1.4\nreplacement after linking"), { metadata: { contentType: "application/pdf", metadata: { sha256 } } });
  const replacedVersion = await fetch(origin + downloadPath, { headers });
  if (replacedVersion.status === 200) assert.deepEqual(Buffer.from(await replacedVersion.arrayBuffer()), pdf);
  else assert.ok([404, 409].includes(replacedVersion.status), `Unexpected version status ${replacedVersion.status}`);
  const deniedFile = await fetch(origin + downloadPath, { headers: { Authorization: `Bearer ${restricted}` } });
  assert.equal(deniedFile.status, 403);
  const discardIntent = await fetch(`${origin}/api/financial/inbox/${messageId}/files/${fileId}/destination`, { method: "POST", headers,
    body: JSON.stringify({ kind: "non_asset_invoice", assetIds: [], expectedSha256: sha256 }) });
  assert.equal(discardIntent.status, 409);
  await messageRef.update({ attachments: [{ ...attachments[0], destination: { kind: "non_asset_invoice", assetIds: [], version: 1,
    sha256, confirmedAt: new Date().toISOString(), confirmedBy: "invoice-admin" } }] });
  const discard = await fetch(`${origin}/api/financial/inbox/${messageId}/files/${fileId}/destination`, { method: "DELETE", headers,
    body: JSON.stringify({ expectedSha256: sha256, expectedVersion: 1, confirmed: true }) });
  assert.equal(discard.status, 409, `${await discard.text()}\n${logs}`);
  await messageRef.update({ attachments: [attachments[0]] });
  await messageRef.update({ workspaceId: "other-workspace" });
  const inaccessible = await fetch(origin + downloadPath, { headers });
  assert.equal(inaccessible.status, 404);

  const raceExpenseId = "paid-expense-race", raceMessageId = "invoice-race";
  const raceStoragePath = `financial-inbox/coala/${raceMessageId}/${fileId}.pdf`;
  await bucket.file(raceStoragePath).save(pdf, { metadata: { contentType: "application/pdf", metadata: { sha256 } } });
  const raceExpense = financial.collection("expenses").doc(raceExpenseId);
  const raceMessage = financial.collection("financialInboxMessages").doc(raceMessageId);
  await raceExpense.set(expense);
  await raceMessage.set({ ...message, attachments: [{ ...message.attachments[0], storagePath: raceStoragePath }] });
  const [raceLink, raceDiscard] = await Promise.all([
    fetch(`${origin}/api/financial/expenses/${raceExpenseId}/invoice-files`, { method: "POST", headers, body: JSON.stringify({ ...body, messageId: raceMessageId }) }),
    fetch(`${origin}/api/financial/inbox/${raceMessageId}/files/${fileId}/destination`, { method: "POST", headers, body: JSON.stringify({ kind: "non_asset_invoice", assetIds: [], expectedSha256: sha256 }) }),
  ]);
  assert.deepEqual([raceLink.status, raceDiscard.status].sort(), [200, 409]);
  const raceFile = (await raceMessage.get()).get("attachments")[0];
  const raceStoredExpense = (await raceExpense.get()).data()!;
  const raceReferences = await raceExpense.collection("invoiceFiles").where("docType", "==", "invoice").get();
  assert.deepEqual(raceStoredExpense, expense);
  if (raceLink.status === 200) {
    assert.equal(raceReferences.size, 1);
    assert.equal(raceFile.destination, undefined);
  } else {
    assert.equal(raceReferences.size, 0);
    assert.equal(raceFile.destination.kind, "non_asset_invoice");
    assert.equal(raceFile.expenseInvoiceRefs, undefined);
  }
});

test("regras: leitor de despesas não acessa metadados privados de notas", async () => {
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(":");
  const env = await initializeTestEnvironment({ projectId: "demo-invoice-private-rules", firestore: {
    host, port: Number(port), rules: await readFile("firestore.financial.rules", "utf8"),
  } });
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const store = context.firestore();
      await setDoc(doc(store, "users/expense-reader"), { active: true, sessionVersion: 0,
        permissions: { view: true, expenses: { view: true, delete: true } } });
      await setDoc(doc(store, "expenses/paid"), { workspaceId: "coala", status: "paid" });
      await setDoc(doc(store, "expenses/unlinked"), { workspaceId: "coala", status: "pending" });
      await setDoc(doc(store, "expenses/paid/invoiceFiles/private"), { invoiceNumber: "337", linkedBy: "operator" });
      await setDoc(doc(store, "expenses/paid/invoiceFiles/_link-state"), { hasDocuments: true });
    });
    const store = env.authenticatedContext("expense-reader", { sessionVersion: 0 }).firestore();
    await assertSucceeds(getDoc(doc(store, "expenses/paid")));
    await assertFails(getDoc(doc(store, "expenses/paid/invoiceFiles/private")));
    await assertFails(setDoc(doc(store, "expenses/paid/invoiceFiles/forged"), { invoiceNumber: "forged" }));
    await assertSucceeds(deleteDoc(doc(store, "expenses/unlinked")));
    await assertFails(deleteDoc(doc(store, "expenses/paid")));
  } finally { await env.cleanup(); }
});
