import { readyInterLedgerIndex } from "../helpers/inter-statement-ledger-index.mjs";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { after } from "node:test";
import { FieldValue } from "firebase-admin/firestore";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
import { enableServerOnlyTestImports } from "../helpers/server-only-runtime.mjs";

assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
enableServerOnlyTestImports("demo-coala-repository");
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { interStatementStateId } = await import("../../src/features/financial/inter-statement-run.server.ts");
const { registerEntry, buildSessionItem, syncInterStatement } = await import("../../src/features/financial/inter-statement-sync.server.ts");
const { supplierPixSourceFingerprint } = await import("../../src/features/financial/payment-requests/expense-supplier-pix.server.ts");
const { sanitizeStatementSessionItemForFirestore } = await import("../../src/features/financial/lib/inter-statement-reconciliation.ts");
const { interStatementSessionDocumentId, interStatementTransactionDocumentId, normalizeInterStatementEntries } = await import("../../src/lib/integrations/inter/statements.server.ts");

const document = "12345678000195";
const hash = createHash("sha256").update(document).digest("hex");
const amount = 265;
const date = "2026-11-28";
const createdRefs = [];

after(async () => {
  const batch = db.batch();
  for (const ref of createdRefs) batch.delete(ref);
  await batch.commit();
});

async function fixture(overrides = {}, options = {}) {
  const key = randomUUID();
  const accountId = `account-${key}`;
  const accountName = "Banco Inter";
  const requestId = `request-${key}`;
  const expenseId = `expense-${key}`;
  const interRequestId = randomUUID();
  const endToEndId = `E${key.replaceAll("-", "").slice(0, 31)}`;
  const entry = normalizeInterStatementEntries([{
    dataEntrada: date, valor: amount, tipoOperacao: "DEBITO", tipoTransacao: "PIX",
    descricao: "PIX ENVIADO", detalhes: { codigoSolicitacao: interRequestId, endToEndId, cpfCnpjRecebedor: document },
  }])[0];
  const externalId = entry.externalId;
  const installment = { number: 1, value: amount, status: "paid", paidAt: `${date}T12:00:00Z`, paymentRequestId: requestId };
  const standaloneId = interStatementTransactionDocumentId(accountId, externalId);
  const canonicalId = `inter_${requestId}`;
  const sessionId = interStatementSessionDocumentId(accountId, "2026-11");
  const expense = {
    workspaceId: "coala", supplierId: `entity-${key}`, billingIdentity: { supplierTaxId: document },
    unitId: "unit-test", competenceDate: "2026-11-01", totalValue: 530,
    paymentMethod: "installments", installments: [{ ...installment, ...overrides.installment },
      { number: 2, value: amount, status: "paid", paidAt: `${date}T12:00:00Z`, paymentRequestId: "other-request" }],
    ...overrides.expense,
  };
  const request = {
    workspaceId: "coala", sourceType: "expense_supplier_pix", status: "paid", bankStatus: "PAGO",
    expenseId, sourceId: expenseId, installmentNumber: 1, amount, interRequestId, endToEndId,
    beneficiaryReference: { sourceType: "entity", sourceId: expense.supplierId },
    beneficiarySnapshot: { sourceType: "entity", sourceId: expense.supplierId, documentHash: hash },
    supplierPixSourceFingerprint: supplierPixSourceFingerprint(expense),
  };
  const refs = {
    request: db.collection("bankPaymentRequests").doc(requestId),
    expense: db.collection("expenses").doc(expenseId),
    payment: db.collection("payments").doc(canonicalId),
    canonical: db.collection("transactions").doc(canonicalId),
    standalone: db.collection("transactions").doc(standaloneId),
    event: db.collection("bankStatementEvents").doc(standaloneId),
    session: db.collection("importDrafts").doc(sessionId),
    ...(options.syncFirst ? {
      account: db.collection("bankAccounts").doc(accountId),
      integrationState: db.collection("integrationState").doc(interStatementStateId(accountId)),
    } : {}),
  };
  createdRefs.push(...Object.values(refs));
  const sync = async (candidate = entry) => {
    const previous = process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
    process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = accountId;
    try { return await syncInterStatement(typeof candidate === "function" ? candidate : async () => [candidate]); }
    finally {
      if (previous === undefined) delete process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
      else process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = previous;
    }
  };
  const bankAccount = db.collection("bankAccounts").doc(accountId);
  await bankAccount.set({ name: accountName, paymentMethods: [], workspaceId: "coala" });
  if (!options.syncFirst) createdRefs.push(bankAccount);
  await readyInterLedgerIndex(accountId);
  if (options.syncFirst) {
    await sync();
  } else {
    await registerEntry({ entry, accountId, accountName });
    const item = sanitizeStatementSessionItemForFirestore(buildSessionItem({ entry, transactionId: standaloneId, accountId, accountName }));
    await refs.session.set({ origin: "bank_statement", statementAccountId: accountId, status: "open", items: [{ ...item, ...overrides.item }] });
  }
  const seedPaid = () => Promise.all([
    refs.request.set({ ...request, ...overrides.request }),
    refs.expense.set(expense),
    refs.payment.set({ createdBy: "bank-reconciliation", expenseId, paymentRequestId: requestId, installmentNumber: 1, totalPaid: amount, ...overrides.payment }),
    refs.canonical.set({ createdBy: "bank-reconciliation", type: "expense", expenseId, paymentRequestId: requestId, installmentNumber: 1, amount, date, ...overrides.canonical }),
    ...(overrides.standalone ? [refs.standalone.set(overrides.standalone, { merge: true })] : []),
    ...(overrides.event ? [refs.event.set(overrides.event, { merge: true })] : []),
  ]);
  if (!options.deferPaid) await seedPaid();
  const run = (candidate = entry) => registerEntry({ entry: candidate, accountId, accountName });
  return { refs, run, sync, seedPaid, entry, request, standaloneId, canonicalId, sessionId };
}

test("ciclo real do sync: importa pendente, recupera após baixa, repete e concorre sem duplicar", async () => {
  const data = await fixture({}, { syncFirst: true, deferPaid: true });
  assert.equal((await data.refs.event.get()).get("reconciliationMode"), "statement_entry");
  assert.equal((await data.refs.standalone.get()).get("auditStatus"), "pending");
  assert.equal((await data.refs.session.get()).get("items")[0].status, "pending");
  await data.seedPaid();
  const competingId = randomUUID();
  const competing = {
    expected: db.collection("expectedBankDebits").doc(`competing-${competingId}`),
    request: db.collection("bankPaymentRequests").doc(`competing-${competingId}`),
    expense: db.collection("expenses").doc(`competing-${competingId}`),
    payment: db.collection("payments").doc(`competing-${competingId}`),
  };
  createdRefs.push(...Object.values(competing));
  const otherRequest = { sourceType: "expense_boleto", sourceId: competing.expense.id,
    expenseId: competing.expense.id, paymentRail: "barcode", amount, status: "awaiting_statement",
    barcodeSnapshot: { dueDate: date, code: "12345678901234567890123456789012345678901234567" } };
  const otherExpense = { workspaceId: "coala", status: "pending", supplier: "Outro fornecedor",
    totalValue: amount, installments: [{ number: 1, value: amount, status: "pending" }] };
  await Promise.all([
    competing.expected.set({ status: "active", sourceType: "expense_boleto", amountCents: 26500,
      principalAmountCents: 26500, expectedDate: date, paymentRequestId: competing.request.id,
      expenseId: competing.expense.id, bankTransactionCode: "REFERENCIA_DIFERENTE", counterpartyName: "Outro fornecedor" }),
    competing.request.set(otherRequest), competing.expense.set(otherExpense),
  ]);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = data.sync(async () => {
    started.resolve();
    await release.promise;
    return [data.entry];
  });
  await started.promise;
  try {
    const concurrent = await data.sync();
    assert.equal(concurrent.status, "idle");
    assert.equal(concurrent.received, 0);
  } finally {
    release.resolve();
  }
  assert.equal((await first).received, 1);
  assert.equal((await data.refs.standalone.get()).exists, false);
  assert.equal((await data.refs.event.get()).get("linkedTransactionId"), data.canonicalId);
  assert.equal((await data.refs.session.get()).get("items")[0].status, "completed");
  assert.equal((await data.refs.session.get()).get("summary").completed, 1);
  assert.equal((await data.refs.payment.get()).get("totalPaid"), amount);
  assert.equal((await competing.expected.get()).get("status"), "active");
  assert.deepEqual((await competing.request.get()).data(), otherRequest);
  assert.deepEqual((await competing.expense.get()).data(), otherExpense);
  assert.equal((await competing.payment.get()).exists, false);
  await data.sync();
  assert.equal((await data.refs.event.get()).get("linkedTransactionId"), data.canonicalId);
  assert.equal((await data.refs.session.get()).get("items")[0].linkedBankTransactionId, data.canonicalId);
  assert.equal((await competing.expected.get()).get("status"), "active");
  assert.deepEqual((await competing.request.get()).data(), otherRequest);
  assert.deepEqual((await competing.expense.get()).data(), otherExpense);
  assert.equal((await competing.payment.get()).exists, false);
  await Promise.all(Object.values(competing).map((ref) => ref.delete()));
});

test("reconcilia Pix pago sem outra baixa, preservando backup e sessão; retry e corrida são idempotentes", async () => {
  const data = await fixture();
  assert.equal((await data.refs.request.get()).get("paymentRail"), undefined);
  const results = await Promise.all([data.run(), data.run()]);
  assert.ok(results.every((result) => result.transactionId === data.canonicalId));
  assert.equal((await data.refs.standalone.get()).exists, false);
  const event = (await data.refs.event.get()).data();
  assert.equal(event.linkedTransactionId, data.canonicalId);
  assert.equal(event.reconciliationMode, "paid_pix_ledger_recovered");
  assert.equal(event.reconciliationBackup.standaloneId, data.standaloneId);
  assert.equal(event.reconciliationBackup.standalone.amount, amount);
  assert.equal(event.reconciliationBackup.event.linkedTransactionId, data.standaloneId);
  assert.deepEqual(event.reconciliationBackup.event.bankReferences, data.entry.references);
  assert.equal(event.reconciliationBackup.sessionItem.status, "pending");
  assert.equal((await data.refs.canonical.get()).get("auditStatus"), "resolved");
  assert.equal((await data.refs.session.get()).get("items")[0].status, "completed");
  assert.equal((await data.refs.session.get()).get("items")[0].linkedBankTransactionId, data.canonicalId);
  assert.equal((await data.refs.payment.get()).get("totalPaid"), amount);
  assert.equal((await data.refs.expense.get()).get("installments")[1].paymentRequestId, "other-request");
  assert.equal((await data.run()).transactionId, data.canonicalId);
});

test("retry após recuperação preserva evento, ledger, backup e sessão diante de identidade divergente ou não Pix", async () => {
  const data = await fixture({}, { syncFirst: true });
  await data.sync();
  const before = {
    event: (await data.refs.event.get()).data(),
    ledger: (await data.refs.canonical.get()).data(),
    session: (await data.refs.session.get()).data(),
  };
  assert.equal(before.event.reconciliationMode, "paid_pix_ledger_recovered");
  const changes = [
    { ...data.entry, raw: { ...data.entry.raw, detalhes: { ...data.entry.raw.detalhes,
      cpfCnpjRecebedor: "98765432000100" } } },
    { ...data.entry, references: [randomUUID()] },
    { ...data.entry, transactionType: "TED" },
  ];
  for (const changed of changes) {
    await data.sync(changed);
    assert.deepEqual((await data.refs.event.get()).data(), before.event);
    assert.deepEqual((await data.refs.canonical.get()).data(), before.ledger);
    assert.deepEqual((await data.refs.session.get()).data(), before.session);
    assert.equal((await data.refs.standalone.get()).exists, false);
  }
});

test("recusa identidade ambígua, valor, favorecido e vínculos divergentes", async () => {
  const variants = [
    { request: { amount: amount + 1 } },
    { request: { beneficiarySnapshot: { documentHash: "wrong" } } },
    { payment: { installmentNumber: 2 } },
    { canonical: { expenseId: "other-expense" } },
    { installment: { paymentRequestId: "other-request" } },
    { standalone: { accountId: "other-account" } },
    { standalone: { auditStatus: "resolved", effectuationId: "human-effectuation" } },
    { request: { sourceId: "other-expense" } },
    { request: { paymentRail: "barcode" } },
    { canonical: { amount: -amount } },
    { item: { status: "audited", auditHistory: [{ actorId: "human" }] } },
  ];
  for (const overrides of variants) {
    const data = await fixture(overrides);
    await data.run();
    assert.equal((await data.refs.standalone.get()).exists, true);
    assert.equal((await data.refs.event.get()).get("linkedTransactionId"), data.standaloneId);
  }
  const ambiguous = await fixture();
  const otherRequest = db.collection("bankPaymentRequests").doc(`other-${randomUUID()}`);
  createdRefs.push(otherRequest);
  await otherRequest.set({ ...ambiguous.request, expenseId: "other" });
  await ambiguous.run();
  assert.equal((await ambiguous.refs.standalone.get()).exists, true);
});

test("rascunho pending editado sem auditoria e identidade bancária original divergente não são apagados", async () => {
  for (const draft of ["expenseDraft", "financialDraft"]) {
    const data = await fixture();
    const items = (await data.refs.session.get()).get("items");
    items[0][draft] = { ...items[0][draft], description: "Classificação humana" };
    await data.refs.session.update({ items });
    await data.run();
    assert.equal((await data.refs.standalone.get()).exists, true);
    assert.equal((await data.refs.session.get()).get("items")[0][draft].description, "Classificação humana");
  }
  for (const source of ["event", "standalone"]) {
    const data = await fixture();
    await data.refs[source].update({ "bankStatementData.detalhes.cpfCnpjRecebedor": "98765432000100" });
    await data.run();
    assert.equal((await data.refs.standalone.get()).exists, true);
    assert.equal((await data.refs[source].get()).get("bankStatementData.detalhes.cpfCnpjRecebedor"), "98765432000100");
  }
  const missing = await fixture();
  await missing.refs.standalone.update({ bankStatementData: FieldValue.delete() });
  await missing.run();
  assert.equal((await missing.refs.standalone.get()).exists, true);
  const references = await fixture();
  await references.refs.event.update({ bankReferences: [randomUUID()] });
  await references.run();
  assert.equal((await references.refs.event.get()).get("linkedTransactionId"), references.standaloneId);
  const changedBank = await fixture();
  const altered = { ...changedBank.entry, raw: { ...changedBank.entry.raw,
    detalhes: { ...changedBank.entry.raw.detalhes, cpfCnpjRecebedor: "98765432000100" } } };
  await changedBank.run(altered);
  assert.equal((await changedBank.refs.standalone.get()).exists, true);
  assert.equal((await changedBank.refs.event.get()).get("bankStatementData.detalhes.cpfCnpjRecebedor"), document);
});

test("sync mensal preserva draft pending humano sem audit antes e depois da baixa", async () => {
  const data = await fixture({}, { syncFirst: true, deferPaid: true });
  const items = (await data.refs.session.get()).get("items");
  items[0].expenseDraft.description = "Despesa conferida por operador";
  items[0].financialDraft.notes = "Nota humana";
  await data.refs.session.update({ items });
  await data.sync();
  assert.equal((await data.refs.session.get()).get("items")[0].expenseDraft.description, "Despesa conferida por operador");
  await data.seedPaid();
  await data.sync();
  const item = (await data.refs.session.get()).get("items")[0];
  assert.equal(item.status, "pending");
  assert.equal(item.expenseDraft.description, "Despesa conferida por operador");
  assert.equal(item.financialDraft.notes, "Nota humana");
  assert.equal((await data.refs.standalone.get()).exists, true);
});

test("censo bloqueia ponteiros financeiros diretos e outro item da sessão corrente", async () => {
  const fields = [
    ["financialInboxMessages", "statementTransactionId"],
    ["financialInboxMessages", "bankTransactionId"],
    ["financialInboxMessages", "existingSettlement.transactionId"],
    ["financialInboxMessages", "existingBankPayment.transactionId"],
    ["financialInboxMessages", "existingExpenseSuggestion.existingSettlement.transactionId"],
    ["financialInboxMessages", "existingExpenseSuggestion.existingBankPayment.transactionId"],
    ["expenses", "bankTransactionId"],
    ["transactions", "sourceBankTransactionId"],
    ["expectedBankDebits", "statementTransactionId"],
    ["obligationPaymentLinks", "bankTransactionId"],
    ["paymentAdjustments", "bankTransactionId"],
    ["paymentAdjustments", "supersededByBankTransactionId"],
  ];
  for (const [collection, field] of fields) {
    const data = await fixture();
    const ref = db.collection(collection).doc(`cross-${randomUUID()}`);
    createdRefs.push(ref);
    await ref.set(field.split(".").reverse().reduce((value, key) => ({ [key]: value }), data.standaloneId));
    await data.run();
    assert.equal((await data.refs.standalone.get()).exists, true, `${collection}.${field}`);
  }
  const other = await fixture();
  const items = (await other.refs.session.get()).get("items");
  items.push({ id: "other", externalTransactionId: "other", linkedBankTransactionId: other.standaloneId, status: "pending" });
  await other.refs.session.update({ items });
  await other.run();
  assert.equal((await other.refs.standalone.get()).exists, true);
});

test("recusa referência em outra sessão e censo truncado", async () => {
  const reused = await fixture();
  const otherSession = db.collection("importDrafts").doc(`other-${randomUUID()}`);
  createdRefs.push(otherSession);
  await otherSession.set({
    origin: "bank_statement", items: [{ id: "other", linkedBankTransactionId: reused.standaloneId, status: "pending" }],
  });
  await reused.run();
  assert.equal((await reused.refs.standalone.get()).exists, true);
  const truncated = await fixture();
  const batch = db.batch();
  for (let index = 0; index < 100; index++) {
    const ref = db.collection("importDrafts").doc(`census-${randomUUID()}`);
    createdRefs.push(ref);
    batch.set(ref, { origin: "bank_statement", items: [] });
  }
  await batch.commit();
  await truncated.run();
  assert.equal((await truncated.refs.standalone.get()).exists, true);
  assert.equal((await truncated.refs.event.get()).get("linkedTransactionId"), truncated.standaloneId);
});
