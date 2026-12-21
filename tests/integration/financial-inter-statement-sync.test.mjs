import { readyInterLedgerIndex } from "../helpers/inter-statement-ledger-index.mjs";
import assert from "node:assert/strict";
import { randomUUID, X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import axios, { AxiosHeaders } from "axios";
import test from "node:test";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
import { enableServerOnlyTestImports } from "../helpers/server-only-runtime.mjs";

assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
enableServerOnlyTestImports("demo-coala-repository");

const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { registerEntry, buildSessionItem, syncInterStatement } = await import("../../src/features/financial/inter-statement-sync.server.ts");
const {
  interStatementStateId, beginStatementAttempt, finishStatementAttempt, interStatementRetryAt, statementLocalDate,
} = await import("../../src/features/financial/inter-statement-run.server.ts");
const {
  INTER_LEDGER_INDEX_VERSION, backfillInterLedgerIndexPage, creditDocuments, indexInterLedgerDocument,
  interCreditDecisionRef, interCreditReceiptRef, interLedgerCoverageRef, interLedgerIndexRef, indexNewInterCashDepositLedger,
  restartInterLedgerIndexVerification, sealInterLedgerIndex, verifyInterLedgerIndex,
} = await import("../../src/features/financial/inter-statement-ledger-index.server.ts");
const {
  normalizeInterStatementEntries, interStatementTransactionDocumentId, interStatementSessionDocumentId,
} = await import("../../src/lib/integrations/inter/statements.server.ts");

const accountName = "Inter sintético";
const movementDate = "2026-12-07";

function movement(changes = {}) {
  return {
    idTransacao: `statement-${randomUUID()}`, dataEntrada: movementDate, valor: 50.99,
    tipoOperacao: "CREDITO", tipoTransacao: "PIX", numeroDocumento: "sintetico",
    descricao: "Pix inicial", ...changes,
  };
}

async function fixture(t) {
  const accountId = `inter-synthetic-${randomUUID()}`;
  const state = db.collection("integrationState").doc(interStatementStateId(accountId));
  const account = db.collection("bankAccounts").doc(accountId);
  await account.create({ name: accountName, workspaceId: "coala" });
  await readyInterLedgerIndex(accountId);
  const previous = process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
  process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = accountId;
  t.after(async () => {
    if (previous === undefined) delete process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
    else process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = previous;
    const collections = [
      db.collection("bankStatementEvents"), db.collection("bankStatementIdentities"), db.collection("transactions"),
      db.collection("interStatementSyncRuns"), db.collection("interStatementLedgerIndex"),
      db.collection("interStatementLedgerCoverage"), db.collection("interCobrancas"), db.collection("interStatementCreditControl"), db.collection("interStatementCreditDecisions"),
    ];
    const snapshots = await Promise.all(collections.map((collection) => collection.where("accountId", "==", accountId).get()));
    const sessions = await db.collection("importDrafts").where("statementAccountId", "==", accountId).get();
    const refs = [...snapshots, sessions].flatMap((snapshot) => snapshot.docs.map((doc) => doc.ref));
    await Promise.all([account, state, ...refs].map((ref) => ref.delete()));
  });
  return { accountId, accountName, state };
}

async function rebuildSyntheticIndex(accountId) {
  await interLedgerCoverageRef(accountId).delete();
  await readyInterLedgerIndex(accountId);
}

async function seedProvenLedger(ref, data, { createProof = true } = {}) {
  const chargeId = `${ref.id}-charge`;
  const batchId = `${ref.id}-batch`;
  const ledger = {
    ...data, sourceType: "cash_deposit_batch", sourceId: batchId, cashDepositBatchId: batchId,
    interCobrancaId: chargeId, codigoSolicitacao: data.codigoSolicitacao ?? `request-${ref.id}`,
  };
  await db.runTransaction(async (transaction) => {
    transaction.create(ref, ledger);
    transaction.create(db.collection("interCobrancas").doc(chargeId), {
      accountId: data.accountId, ledgerTransactionId: ref.id, batchId, status: "paid", situacao: "RECEBIDO",
      recebidoManual: false, valorTotalRecebidoCents: Math.round(data.amount * 100),
      codigoSolicitacao: ledger.codigoSolicitacao,
    });
    if (createProof) indexNewInterCashDepositLedger(transaction, data.accountId, ref.id, ledger);
  });
}

async function seedLegacy({ accountId }, raw, overrides = {}) {
  const normalized = normalizeInterStatementEntries([raw])[0];
  const entry = { ...normalized, externalId: normalized.legacyExternalId };
  const transactionId = interStatementTransactionDocumentId(accountId, entry.externalId);
  const event = db.collection("bankStatementEvents").doc(transactionId);
  const ledger = db.collection("transactions").doc(transactionId);
  const session = db.collection("importDrafts").doc(interStatementSessionDocumentId(accountId, movementDate.slice(0, 7)));
  const bankFields = {
    accountId, externalTransactionId: entry.externalId, direction: entry.amount < 0 ? "out" : "in",
    amount: Math.abs(entry.amount), date: Timestamp.fromDate(new Date(`${entry.date}T12:00:00-03:00`)),
    description: entry.description, bankStatementData: entry.raw, bankReferences: entry.references,
    bankOperationType: entry.operationType, bankTransactionType: entry.transactionType,
  };
  await event.create({ ...bankFields, provider: "inter", linkedTransactionId: transactionId, reconciliationMode: "statement_entry" });
  await ledger.create({ ...bankFields, ...overrides, type: entry.amount < 0 ? "expense_payment" : "revenue", auditStatus: "resolved" });
  return { event, ledger, session, transactionId, entry };
}

test("atualiza os dois Pix legados pelo ID bancário e preserva ledger e auditoria", async (t) => {
  const context = await fixture(t);
  const debit = movement({ tipoOperacao: "DEBITO", dataEntrada: "2026-12-02" });
  const credit = movement();
  const oldDebit = await seedLegacy(context, debit);
  const oldCredit = await seedLegacy(context, credit);
  await oldDebit.session.create({
    statementAccountId: context.accountId,
    items: [oldDebit, oldCredit].map(({ entry, transactionId }) => ({
      ...buildSessionItem({ entry, transactionId, ...context }),
      status: "audited", auditHistory: [{ action: "reviewed" }],
      expenseDraft: { description: "Classificação humana" },
    })),
  });
  const entries = normalizeInterStatementEntries([
    { ...debit, descricao: "Pix enviado com detalhes", detalhes: { codigoSolicitacao: "solicitacao-1", endToEndId: "E00000000000000000000000000000001" } },
    { ...credit, descricao: "Pix recebido com detalhes", detalhes: { endToEndId: "E00000000000000000000000000000002" } },
  ]);
  const first = await syncInterStatement(async () => entries);
  assert.equal(first.updated, 2);
  assert.equal(first.inserted, 0);
  const replay = await syncInterStatement(async () => [...entries, ...normalizeInterStatementEntries([debit, credit])]);
  assert.equal(replay.updated, 0);
  assert.equal(replay.alreadyRegistered, 4);
  assert.equal(replay.status, "updated");
  const items = (await oldDebit.session.get()).get("items");
  assert.equal(items.length, 2);
  for (const item of items) {
    assert.equal(item.status, "audited");
    assert.deepEqual(item.auditHistory, [{ action: "reviewed" }]);
    assert.equal(item.expenseDraft.description, "Classificação humana");
  }
  assert.equal((await oldDebit.ledger.get()).get("bankStatementData.detalhes.codigoSolicitacao"), "solicitacao-1");
  assert.equal((await oldCredit.event.get()).get("bankStatementData.detalhes.endToEndId"), "E00000000000000000000000000000002");
});

test("pendências de identidade, divergência e ausência de vínculo conservam os registros", async (t) => {
  const context = await fixture(t);
  const raw = movement();
  const orphan = movement();
  const conflictingLedger = movement();
  const duplicate = await seedLegacy(context, raw);
  const duplicateOther = await seedLegacy(context, { ...raw, descricao: "Versão histórica adicional" });
  const broken = await seedLegacy(context, orphan);
  await broken.ledger.delete();
  await seedLegacy(context, conflictingLedger, { amount: 51.99 });
  const missingId = movement({ idTransacao: undefined, tipoOperacao: "DEBITO", tipoTransacao: "BOLETO",
    detalhes: { codigoSolicitacao: "apenas-uma-solicitacao" } });
  const [valid] = normalizeInterStatementEntries([movement()]);
  const entries = [...normalizeInterStatementEntries([raw, orphan, conflictingLedger, missingId,
    movement({ dataEntrada: "2026-02-31" })]), valid];
  const result = await syncInterStatement(async () => entries);
  assert.equal(result.received, 6);
  assert.equal(result.pendingReview, 4);
  assert.equal(result.failed, 1);
  assert.equal(result.inserted, 1);
  assert.equal(result.status, "partial");
  assert.equal((await context.state.get()).get("lastSuccessfulSyncAt"), undefined);
  assert.equal((await broken.ledger.get()).exists, false);
  assert.equal((await duplicate.event.get()).exists, true);
  assert.equal((await duplicateOther.event.get()).exists, true);
  assert.equal((await db.collection("interStatementSyncRuns").doc(result.runId).get()).get("reasons.missing_bank_identity"), 1);
});

test("dois pagamentos distintos de mesmo valor e favorecido permanecem separados em corrida", async (t) => {
  const context = await fixture(t);
  const first = movement({ tipoOperacao: "DEBITO" });
  const [bare, enriched, distinct] = normalizeInterStatementEntries([
    first,
    { ...first, descricao: "Pix enriquecido", detalhes: { endToEndId: "E00000000000000000000000000000001" } },
    { ...first, idTransacao: "outra-transacao", detalhes: { endToEndId: "E00000000000000000000000000000002" } },
  ]);
  const results = await Promise.all([bare, enriched, distinct].map((entry) => registerEntry({ ...context, entry })));
  assert.equal(results.filter((result) => result.inserted).length, 2);
  assert.equal(results[0].transactionId, results[1].transactionId);
  assert.notEqual(results[0].transactionId, results[2].transactionId);
  for (const change of [{ valor: 70 }, { tipoOperacao: "CREDITO" }, { dataEntrada: "2026-12-09" },
    { detalhes: { endToEndId: "E00000000000000000000000000000002" } }]) {
    const [entry] = normalizeInterStatementEntries([{ ...first, ...change }]);
    assert.equal((await registerEntry({ ...context, entry })).skipped, true);
  }
});

test("retomada automática do Inter respeita o intervalo de 15 minutos e o turno de Belém", async (t) => {
  const { accountId } = await fixture(t);
  const last = Date.parse("2026-12-18T23:45:00-03:00");
  const attempt = await beginStatementAttempt(accountId, true, last);
  assert.ok(attempt);
  await finishStatementAttempt(attempt, null, {}, { reason: "inter_timeout", retryable: true }, last + 2000);
  for (const at of ["2026-12-18T23:47", "2026-12-19T00:00", "2026-12-19T05:45"]) {
    assert.equal(await beginStatementAttempt(accountId, true, Date.parse(at + ":00-03:00")), null);
  }
  const scheduled = Date.parse("2026-12-19T06:00:00-03:00");
  assert.equal(await beginStatementAttempt(accountId, true, scheduled, scheduled - 900_000), null);
  assert.equal(await beginStatementAttempt(accountId, true, scheduled, NaN), null);
  const first = await beginStatementAttempt(accountId, true, scheduled + 60_000, scheduled);
  assert.deepEqual(first?.range, attempt.range);
  assert.equal(first?.number, 2);
  await finishStatementAttempt(first, null, {}, { reason: "inter_timeout", retryable: true }, scheduled + 62_000);
  assert.equal(await beginStatementAttempt(accountId, true, scheduled + 300_000, scheduled), null);
});

test("retries persistidos usam 1, 3 e 5 minutos e só sucesso integral avança o marco", async (t) => {
  const { accountId, state } = await fixture(t);
  const counts = { received: 1, inserted: 1, alreadyRegistered: 0, updated: 0, pendingReview: 0, failed: 0 };
  const now = Date.now();
  const first = await beginStatementAttempt(accountId, false, now);
  assert.equal(await beginStatementAttempt(accountId, false, now + 1), null);
  const transient = { reason: "inter_timeout", retryable: true };
  for (const [index, delay] of [60_000, 180_000, 300_000].entries()) {
    const number = index + 1;
    const attempt = index === 0 ? first : await beginStatementAttempt(accountId, false, (await state.get()).get("nextRetryAt"));
    assert.equal(attempt.number, number);
    const retry = await finishStatementAttempt(attempt, null, {}, transient, attempt.startedAt + 2_000);
    const run = await db.collection("interStatementSyncRuns").doc(attempt.id).get();
    assert.equal(retry.nextRetryAt, run.get("completedAt").toMillis() + delay);
    assert.equal(await beginStatementAttempt(accountId, false, retry.nextRetryAt - 1), null);
  }
  const fourth = await beginStatementAttempt(accountId, false, (await state.get()).get("nextRetryAt"));
  const exhausted = await finishStatementAttempt(fourth, null, {}, transient, fourth.startedAt + 2_000);
  assert.equal(exhausted.event, "retry_exhausted");
  assert.equal(exhausted.nextRetryAt, null);
  assert.equal((await state.get()).get("lastSuccessfulSyncAt"), undefined);
  const fifth = await beginStatementAttempt(accountId, false, now + 3_600_000);
  const resolved = await finishStatementAttempt(fifth, counts, {}, undefined, fifth.startedAt + 2_000);
  assert.equal(resolved.event, "normalized");
  assert.equal((await state.get()).get("lastCompleteThrough"), fifth.range.endDate);
  assert.equal(interStatementRetryAt(1, now, now + 240_000), now + 240_000);
});

test("a próxima execução cobre um novo dia com a revisão anterior pendente", async (t) => {
  const { accountId, state } = await fixture(t);
  const first = await beginStatementAttempt(accountId, false, Date.parse("2026-12-17T18:00:00Z"));
  await finishStatementAttempt(first, { received: 1, inserted: 0, alreadyRegistered: 0, updated: 0, pendingReview: 1, failed: 0 }, {});
  const next = await beginStatementAttempt(accountId, false, Date.parse("2026-12-18T18:00:00Z"));
  assert.equal(next.range.endDate, "2026-12-18");
  assert.equal(next.range.startDate, first.range.startDate);
  assert.equal((await state.get()).get("lastCompleteThrough"), undefined);
});

test("a página com conflito de identidade não cria nem concilia a primeira ocorrência", async (t) => {
  const context = await fixture(t);
  const raw = movement({ tipoOperacao: "DEBITO" });
  const entries = normalizeInterStatementEntries([raw, { ...raw, tipoOperacao: "CREDITO" }]);
  const result = await syncInterStatement(async () => entries);
  assert.equal(result.pendingReview, 2);
  assert.equal(result.inserted, 0);
  assert.equal(result.autoMatched, 0);
  const id = interStatementTransactionDocumentId(context.accountId, entries[0].externalId);
  assert.equal((await db.collection("transactions").doc(id).get()).exists, false);
  assert.equal((await db.collection("bankStatementEvents").doc(id).get()).exists, false);
});

test("janela do mês corrente alterna com pendência antiga no mesmo dia", async (t) => {
  const { accountId, state } = await fixture(t);
  const counts = { received: 1, inserted: 0, alreadyRegistered: 0, updated: 0, pendingReview: 1, failed: 0 };
  const old = await beginStatementAttempt(accountId, false, Date.parse("2026-06-05T18:00:00Z"));
  await finishStatementAttempt(old, counts, {}, undefined, old.startedAt + 2_000);
  const day = Date.parse("2026-12-18T18:00:00Z");
  const recover = await beginStatementAttempt(accountId, false, day);
  assert.equal(recover.range.startDate, "2026-06-01");
  await finishStatementAttempt(recover, counts, {}, undefined, recover.startedAt + 2_000);
  const current = await beginStatementAttempt(accountId, false, day + 900_000);
  assert.deepEqual(current.range, { startDate: "2026-12-01", endDate: "2026-12-18" });
  await finishStatementAttempt(current, { ...counts, inserted: 1, pendingReview: 0 }, {}, undefined, current.startedAt + 2_000);
  const nextRecovery = await beginStatementAttempt(accountId, false, day + 1_800_000);
  assert.equal(nextRecovery.range.startDate, "2026-08-30");
  await finishStatementAttempt(nextRecovery, counts, {}, undefined, nextRecovery.startedAt + 2_000);
  const secondCurrent = await beginStatementAttempt(accountId, false, day + 2_700_000);
  assert.deepEqual(secondCurrent.range, current.range);
  await finishStatementAttempt(secondCurrent, counts, {}, undefined, secondCurrent.startedAt + 2_000);
  const thirdRecovery = await beginStatementAttempt(accountId, false, day + 3_600_000);
  assert.deepEqual(thirdRecovery.range, { startDate: "2026-11-28", endDate: "2026-11-30" });
  const transient = await finishStatementAttempt(thirdRecovery, null, {}, { reason: "inter_timeout", retryable: true },
    thirdRecovery.startedAt + 2_000);
  const retry = await beginStatementAttempt(accountId, false, transient.nextRetryAt);
  assert.deepEqual(retry.range, thirdRecovery.range);
  await finishStatementAttempt(retry, counts, {}, undefined, retry.startedAt + 2_000);
  const thirdCurrent = await beginStatementAttempt(accountId, false, day + 4_500_000);
  assert.deepEqual(thirdCurrent.range, current.range);
  await finishStatementAttempt(thirdCurrent, counts, {}, undefined, thirdCurrent.startedAt + 2_000);
  const wrap = await beginStatementAttempt(accountId, false, day + 5_400_000);
  assert.deepEqual(wrap.range, recover.range);
  assert.equal((await state.get()).get("lastCompleteThrough"), undefined);
});

test("vínculo com ledger exige referência tipada única e confere data, valor e sentido na transação", async (t) => {
  const context = await fixture(t);
  const refs = (label) => db.collection("transactions").doc(`${context.accountId}-${label}`);
  const linked = refs("linked");
  const changed = refs("changed");
  const wrongType = refs("wrong-type");
  const requestOnly = refs("request-only");
  const one = refs("ambiguous-one");
  const two = refs("ambiguous-two");
  const ledger = {
    accountId: context.accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in",
    amount: 50.99, date: movementDate, description: "Ledger sintético",
  };
  await Promise.all([
    seedProvenLedger(linked, { ...ledger, codigoSolicitacao: "  cobranca-completa\t", endToEndId: " E001 " }),
    requestOnly.create({ ...ledger, codigoSolicitacao: "solicitacao-compartilhada" }),
    changed.create({ ...ledger, date: "2026-12-06", endToEndId: "E002" }),
    wrongType.create({ ...ledger, codigoSolicitacao: "E003" }),
    one.create({ ...ledger, endToEndId: "E004" }),
    two.create({ ...ledger, endToEndId: "E004" }),
  ]);
  await rebuildSyntheticIndex(context.accountId);
  const entries = normalizeInterStatementEntries([
    movement({ codigoSolicitacao: "cobranca-completa", endToEndId: "E001" }),
    movement({ endToEndId: "E002" }),
    movement({ endToEndId: "E003", valor: 65.99 }),
    movement({ endToEndId: "E004" }),
    movement({ endToEndId: "E005", codigoSolicitacao: "solicitacao-compartilhada" }),
    movement({ endToEndId: "E006", codigoSolicitacao: "solicitacao-compartilhada" }),
  ]);
  const result = await syncInterStatement(async () => entries);
  assert.equal(result.reconciledExisting, 1);
  assert.equal(result.inserted, 2);
  assert.equal(result.pendingReview, 4);
  const history = await db.collection("interStatementSyncRuns").doc(result.runId).get();
  assert.equal(history.get("reasons.unproven_ledger_settlement"), 2);
  assert.equal((await linked.get()).get("externalTransactionId"), entries[0].externalId);
  const [shortReplay] = normalizeInterStatementEntries([movement({ idTransacao: entries[0].raw.idTransacao })]);
  const replay = await syncInterStatement(async () => [shortReplay]);
  assert.equal(replay.pendingReview, 0);
  assert.equal(replay.inserted, 0);
  assert.equal(replay.failed, 0);
  assert.equal(replay.alreadyRegistered, 1);
  assert.equal(replay.reconciledExisting, 0);
  for (const ref of [changed, wrongType, one, two, requestOnly]) {
    assert.equal((await ref.get()).get("externalTransactionId"), undefined);
  }
});

test("job do extrato exige Bearer do serviço e respeita a trava da conta", async (t) => {
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../../src/app/api/jobs/inter/statements/sync/route.ts");
  const { accountId, state } = await fixture(t);
  const prior = process.env.INTER_RECONCILIATION_SECRET;
  const secret = randomUUID();
  t.after(() => {
    if (prior === undefined) delete process.env.INTER_RECONCILIATION_SECRET;
    else process.env.INTER_RECONCILIATION_SECRET = prior;
  });
  const invoke = (authorization) => POST(new NextRequest("http://localhost/api/jobs/inter/statements/sync", {
    method: "POST", headers: authorization ? { authorization } : {},
  }), { params: Promise.resolve({}) });
  delete process.env.INTER_RECONCILIATION_SECRET;
  assert.equal((await invoke("Bearer " + secret)).status, 401);
  process.env.INTER_RECONCILIATION_SECRET = secret;
  for (const value of ["", secret, "Bearer " + randomUUID()]) {
    const response = await invoke(value);
    assert.equal(response.status, 401);
    assert.ok(!(await response.text()).includes(secret));
  }
  assert.equal((await state.get()).exists, false);
  const attempt = await beginStatementAttempt(accountId, false);
  const accepted = await invoke("Bearer " + secret);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).status, "idle");
  assert.equal((await state.get()).get("activeAttempt.id"), attempt.id);
});

test("censo saturado mantém o marco integral e bloqueia novos lançamentos", async (t) => {
  const { accountId, state } = await fixture(t);
  const [registered, unknown, unrelated] = normalizeInterStatementEntries([
    movement(), movement({ endToEndId: "censo-saturado" }), movement(),
  ]);
  const first = await syncInterStatement(async () => [registered]);
  assert.equal(first.status, "updated");
  const previousMark = (await state.get()).get("lastSuccessfulSyncAt");
  const batch = db.batch();
  for (let index = 0; index < 125; index += 1) {
    batch.create(db.collection("transactions").doc(`${accountId}-candidate-${index}`), {
      accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in",
      amount: 50.99, date: index % 2 ? "2026-10-07" : movementDate, endToEndId: index % 2 ? " censo-saturado " : "\tcenso-saturado",
    });
  }
  await batch.commit();
  await rebuildSyntheticIndex(accountId);
  const result = await syncInterStatement(async () => [registered, unknown, unrelated]);
  assert.equal(result.status, "partial");
  assert.equal(result.alreadyRegistered, 1);
  assert.equal(result.pendingReview, 1);
  assert.equal(result.inserted, 1);
  assert.equal((await state.get()).get("lastSuccessfulSyncAt").toMillis(), previousMark.toMillis());
  const history = await db.collection("interStatementSyncRuns").doc(result.runId).get();
  assert.equal(history.get("diagnostic.reason"), "ledger_census_saturated");
  assert.equal(history.get("reasons.incomplete_ledger_census"), 1);
  const id = interStatementTransactionDocumentId(accountId, unknown.externalId);
  assert.equal((await db.collection("transactions").doc(id).get()).exists, false);
  assert.equal((await db.collection("bankStatementEvents").doc(id).get()).exists, false);
  const otherId = interStatementTransactionDocumentId(accountId, unrelated.externalId);
  assert.equal((await db.collection("bankStatementEvents").doc(otherId).get()).exists, true);
});

test("censo paginado ignora referências alheias e aceita Timestamp e offset no dia local", async (t) => {
  const { accountId } = await fixture(t);
  const [dateEntry, paidEntry, fresh] = normalizeInterStatementEntries([
    movement({ endToEndId: "current-date" }),
    movement({ endToEndId: "current-paidAt" }),
    movement({ valor: 69.99 }),
  ]);
  const collection = db.collection("transactions");
  const batch = db.batch();
  const canonical = {
    accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in", amount: 50.99,
  };
  for (let index = 0; index < 125; index += 1) {
    batch.create(collection.doc(`${accountId}-previous-${index}`), {
      ...canonical, date: movementDate, endToEndId: `unrelated-${index}`,
      externalTransactionId: `already-linked-${index}`,
    });
  }
  const byDate = collection.doc(`${accountId}-zz-by-date`);
  const byPaidAt = collection.doc(`${accountId}-zz-by-paid-at`);
  await batch.commit();
  await seedProvenLedger(byDate, { ...canonical, bankStatementData: { details: { endToEndId: "\tcurrent-date  " } },
    date: Timestamp.fromDate(new Date("2026-12-07T18:00:00Z")) });
  await seedProvenLedger(byPaidAt, { ...canonical, bankStatementData: { detalhes: { endToEndId: " current-paidAt\t" } },
    paidAt: "2026-12-06T23:30:00-04:00" });
  await rebuildSyntheticIndex(accountId);
  const result = await syncInterStatement(async () => [dateEntry, paidEntry, fresh]);
  assert.equal(result.status, "updated");
  assert.equal(result.inserted, 3);
  assert.equal(result.pendingReview, 0);
  assert.equal(result.reconciledExisting, 2);
  assert.equal((await byDate.get()).get("externalTransactionId"), dateEntry.externalId);
  assert.equal((await byPaidAt.get()).get("externalTransactionId"), paidEntry.externalId);
});

test("referências em outra data impedem duplicata, inclusive quando só a solicitação coincide", async (t) => {
  const { accountId, state } = await fixture(t);
  const ledger = db.collection("transactions");
  const data = {
    accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in",
    amount: 50.99, date: "2026-12-05",
  };
  const bySettlement = ledger.doc(`${accountId}-other-date-settlement`);
  const byRequest = ledger.doc(`${accountId}-other-date-request`);
  await Promise.all([
    bySettlement.create({ ...data, bankStatementData: { endToEndId: " settled-previously\t" } }),
    byRequest.create({ ...data, interRequestId: " request-previously-seen\t" }),
  ]);
  await rebuildSyntheticIndex(accountId);
  const entries = normalizeInterStatementEntries([
    movement({ endToEndId: "settled-previously" }),
    movement({ endToEndId: "current-new-id", codigoSolicitacao: "request-previously-seen" }),
  ]);
  const result = await syncInterStatement(async () => entries);
  assert.equal(result.status, "partial");
  assert.equal(result.pendingReview, 2);
  assert.equal(result.inserted, 0);
  assert.equal((await state.get()).get("lastCompleteThrough"), undefined);
  for (const entry of entries) {
    const id = interStatementTransactionDocumentId(accountId, entry.externalId);
    assert.equal((await ledger.doc(id).get()).exists, false);
    assert.equal((await db.collection("bankStatementEvents").doc(id).get()).exists, false);
  }
  for (const ref of [bySettlement, byRequest]) {
    assert.equal((await ref.get()).get("externalTransactionId"), undefined);
  }
});

test("falha na segunda página da carga impede novas inclusões e preserva o marco", async (t) => {
  const { accountId, state } = await fixture(t);
  const batch = db.batch();
  const ledger = db.collection("transactions");
  const candidate = {
    accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in",
    amount: 50.99, date: movementDate,
  };
  for (let index = 0; index < 125; index += 1) {
    batch.create(ledger.doc(`${accountId}-census-${index}`), { ...candidate, endToEndId: `other-${index}` });
  }
  const later = ledger.doc(`${accountId}-zz-sentinel`);
  await batch.create(later, { ...candidate, endToEndId: "later-page" }).commit();

  await interLedgerCoverageRef(accountId).delete();
  assert.deepEqual(await backfillInterLedgerIndexPage(accountId), { complete: false, scanned: 125, pageCount: 125, phase: "ledgers" });
  const prototype = await db.runTransaction((transaction) => Promise.resolve(Object.getPrototypeOf(transaction)), { readOnly: true });
  const read = prototype.get;
  let pagesReached = 0;
  t.mock.method(prototype, "get", async function (...args) {
    const snapshot = await read.apply(this, args);
    if (snapshot.docs?.some((document) => document.id.startsWith(`${accountId}-census-`))) pagesReached += 1;
    if (snapshot.docs?.some((document) => document.id === later.id)) {
      pagesReached += 1;
      throw new Error("Falha sintética na página seguinte do censo");
    }
    return snapshot;
  });

  await assert.rejects(backfillInterLedgerIndexPage(accountId), /Falha sintética/);
  const [entry] = normalizeInterStatementEntries([movement({ endToEndId: "later-page" })]);
  const result = await syncInterStatement(async () => [entry]);
  const id = interStatementTransactionDocumentId(accountId, entry.externalId);
  assert.equal(pagesReached, 1);
  assert.equal(result.status, "partial");
  assert.equal(result.pendingReview, 1);
  assert.equal((await interLedgerCoverageRef(accountId).get()).get("scanned"), 125);
  assert.equal(result.inserted, 0);
  assert.equal((await state.get()).get("lastCompleteThrough"), undefined);
  assert.equal((await ledger.doc(id).get()).exists, false);
  assert.equal((await db.collection("bankStatementEvents").doc(id).get()).exists, false);
  assert.equal((await later.get()).get("externalTransactionId"), undefined);
});

test("referências numéricas diretas usam a mesma identidade do extrato sem provar liquidação por solicitação", async (t) => {
  const { accountId } = await fixture(t);
  const ledger = db.collection("transactions");
  const data = {
    accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in",
    amount: 50.99, date: movementDate,
  };
  const keys = ["endToEndId", "codigoSolicitacao", "interRequestId"];
  const refs = keys.map((key) => ledger.doc(accountId + key));
  await seedProvenLedger(refs[0], { ...data, [keys[0]]: 850 });
  await Promise.all(refs.slice(1).map((ref, index) => ref.create({ ...data, [keys[index + 1]]: 851 + index })));
  await rebuildSyntheticIndex(accountId);
  const entries = normalizeInterStatementEntries([
    movement({ endToEndId: "850" }),
    movement({ endToEndId: "other-a", codigoSolicitacao: "851" }),
    movement({ endToEndId: "other-b", codigoSolicitacao: "852" }),
  ]);
  const result = await syncInterStatement(async () => entries);
  assert.equal(result.reconciledExisting, 1);
  assert.equal(result.pendingReview, 2);
  assert.equal(result.failed, 0);
  assert.equal((await refs[0].get()).get("externalTransactionId"), entries[0].externalId);
  for (const ref of refs.slice(1)) assert.equal((await ref.get()).get("externalTransactionId"), undefined);
  assert.equal((await ledger.where("accountId", "==", accountId).get()).size, 3);
  assert.equal((await db.collection("bankStatementEvents").where("accountId", "==", accountId).get()).size, 1);
});

test("carga retoma o cursor, detecta origens concorrentes e só libera cobertura após confrontar contagens", async (t) => {
  const { accountId } = await fixture(t);
  const ledger = db.collection("transactions");
  const data = { accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in", amount: 50.99, date: movementDate };
  const batch = db.batch();
  for (let i = 0; i <= 125; i += 1) batch.create(ledger.doc(`b-${accountId}-${i}`), {
    ...data, bankStatementData: { detalhes: { endToEndId: `previous-${i}` } },
  });
  await batch.commit();
  await interLedgerCoverageRef(accountId).delete();
  assert.deepEqual(await backfillInterLedgerIndexPage(accountId), { complete: false, scanned: 125, pageCount: 125, phase: "ledgers" });
  const concurrent = ledger.doc(`a-${accountId}-new`);
  await seedProvenLedger(concurrent, { ...data, endToEndId: "concurrent-confirmed" });
  assert.deepEqual(await backfillInterLedgerIndexPage(accountId), { complete: false, scanned: 126, pageCount: 1, phase: "credits" });
  while (!(await backfillInterLedgerIndexPage(accountId)).complete) {}
  assert.deepEqual(await backfillInterLedgerIndexPage(accountId), { complete: true, scanned: 126, pageCount: 0, phase: "complete" });
  assert.deepEqual(await verifyInterLedgerIndex(accountId), {
    complete: true, ready: false, source: 127, indexed: 127, matches: true, identityMatches: false, verified: 127, repaired: 1,
  });
  const [entry] = normalizeInterStatementEntries([movement({ endToEndId: "concurrent-confirmed" })]);
  assert.equal((await syncInterStatement(async () => [entry])).pendingReview, 1);
  assert.equal((await sealInterLedgerIndex(accountId)).ready, true);
  assert.equal((await syncInterStatement(async () => [entry])).reconciledExisting, 1);

  const missing = ledger.doc(`a-${accountId}-missed`);
  await missing.create({ ...data, endToEndId: "writer-missed" });
  assert.equal((await sealInterLedgerIndex(accountId)).ready, false);
  assert.equal((await interLedgerCoverageRef(accountId).get()).get("ready"), false);
  await readyInterLedgerIndex(accountId);
  assert.equal((await interLedgerIndexRef(accountId, missing.id).get()).exists, true);
  assert.equal((await verifyInterLedgerIndex(accountId)).ready, true);
});

test("registro protegido com ponteiro histórico e ID do cliente não comprova origem", async (t) => {
  const { accountId, state } = await fixture(t);
  const [forged, orphan] = normalizeInterStatementEntries([movement({ endToEndId: "synthetic-forgery" }), movement()]);
  const fake = db.collection("transactions").doc(`cash_deposit_inter_${accountId}`);
  await seedProvenLedger(fake, {
    accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in", amount: 50.99,
    date: movementDate, endToEndId: "synthetic-forgery",
  }, { createProof: false });
  const orphanId = interStatementTransactionDocumentId(accountId, orphan.externalId);
  const orphanRef = db.collection("transactions").doc(orphanId);
  await orphanRef.create({
    accountId, direction: "in", type: "revenue", amount: 50.99, date: movementDate,
    externalTransactionId: orphan.externalId, importSource: "inter_api", expenseId: "forged-expense",
  });
  await rebuildSyntheticIndex(accountId);
  assert.equal((await interLedgerIndexRef(accountId, fake.id).get()).get("proof"), undefined);
  const result = await syncInterStatement(async () => [forged, orphan]);
  assert.equal(result.pendingReview, 2);
  assert.equal(result.inserted, 0);
  assert.equal((await state.get()).get("lastCompleteThrough"), undefined);
  assert.equal((await fake.get()).get("auditStatus"), undefined);
  assert.equal((await db.collection("bankStatementEvents").doc(orphanId).get()).exists, false);
});

function envForDeposit(t, accountId) {
  const keys = ["INTER_COBRANCA_ENVIRONMENT", "INTER_COBRANCA_BANK_ACCOUNT_ID", "INTER_ENVIRONMENT"];
  const saved = keys.map((key) => [key, process.env[key]]);
  process.env.INTER_COBRANCA_ENVIRONMENT = "production";
  process.env.INTER_ENVIRONMENT = "production";
  process.env.INTER_COBRANCA_BANK_ACCOUNT_ID = accountId;
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

async function realDepositProducer(t, accountId, suffix = "", amountCents = 5099, settlementDay = movementDate) {
  envForDeposit(t, accountId);
  const { ensureCashDepositLedgerEntry } = await import("../../src/features/financial/cash-deposits/inter-service.server.ts");
  const id = `deposit-${accountId}${suffix}`;
  const codigoSolicitacao = randomUUID();
  const batch = { id: id + "-batch", interCobrancaId: id, workspaceId: "coala", totalCents: amountCents,
    closureIds: [], kioskId: "kiosk-test", kioskName: "Quiosque de teste", sequence: 1 };
  const cobranca = {
    id, accountId, workspaceId: "coala", status: "paid", situacao: "RECEBIDO", recebidoManual: false,
    valorTotalRecebidoCents: amountCents, valorNominalCents: amountCents,
    batchId: batch.id, codigoSolicitacao,
  };
  const charge = db.collection("interCobrancas").doc(id);
  const batchRef = db.collection("cashDepositBatches").doc(batch.id);
  await Promise.all([charge.create(cobranca), batchRef.create({ ...batch, status: "paid" })]);
  t.after(async () => {
    const events = await db.collection("interCobrancaEvents").where("interCobrancaId", "==", id).get();
    await Promise.all([batchRef, ...events.docs.map((doc) => doc.ref)].map((ref) => ref.delete()));
  });
  const detail = { cobranca: { codigoSolicitacao, seuNumero: id, dataSituacao: settlementDay, situacao: "RECEBIDO",
    origemRecebimento: "BOLETO", valorTotalRecebido: amountCents / 100, valorNominal: amountCents / 100 } };
  return { batchId: batch.id, batchRef, codigoSolicitacao, charge, detail, post: () => ensureCashDepositLedgerEntry({ cobranca, batch, detail }),
    ledger: db.collection("transactions").doc(`cash_deposit_inter_${id}`) };
}

for (const order of ["deposit-first", "statement-first", "concurrent"]) {
  test(`produtores reais mantêm uma contabilização do crédito em ${order}`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const [entry] = normalizeInterStatementEntries([movement({ endToEndId: "E1234567890123456789012345678901" })]);
    const run = () => syncInterStatement(async () => [entry]);
    let result;
    let deposited;
    if (order === "deposit-first") {
      deposited = await deposit.post();
      result = await run();
    } else if (order === "statement-first") {
      result = await run();
      deposited = await deposit.post();
    } else {
      [result, deposited] = await Promise.all([run(), deposit.post()]);
    }
    assert.equal(result.inserted + Number(Boolean(deposited)), 1);
    const counterpart = await db.collection("transactions").where("accountId", "==", accountId).get();
    assert.equal(counterpart.size, 1);
    assert.equal((await deposit.ledger.get()).exists, Boolean(deposited));
    const reviews = await db.collection("interStatementCreditControl").where("accountId", "==", accountId).where("kind", "==", "review").get();
    assert.equal(reviews.size, 1);
    assert.equal(reviews.docs[0].get("status"), "pending");
    // Replays of either origin cannot create a second ledger or transform the
    // relative review into an automatic match by equal amount.
    await run();
    await deposit.post();
    assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 1);
  });
}

test("a verificação repara chaves, índices faltantes e auxiliares órfãos mesmo com contagem igual", async (t) => {
  const { accountId } = await fixture(t);
  const ledgers = db.collection("transactions");
  const first = ledgers.doc(`${accountId}-first`);
  const second = ledgers.doc(`${accountId}-second`);
  const source = { accountId, createdBy: "bank-reconciliation", endToEndId: "unique-statement-ref" };
  await Promise.all([first.create(source), second.create({ ...source, endToEndId: "other-statement-ref" })]);
  await rebuildSyntheticIndex(accountId);
  const originalFirst = (await first.get()).data();
  const originalSecond = (await second.get()).data();
  const firstKey = (await interLedgerIndexRef(accountId, first.id).get()).get("keys");
  await interLedgerIndexRef(accountId, first.id).update({ keys: ["incorrect-key"] });
  await interLedgerIndexRef(accountId, second.id).delete();
  const orphan = interLedgerIndexRef(accountId, "missing-ledger");
  await orphan.create({ version: INTER_LEDGER_INDEX_VERSION, accountId, ledgerId: "missing-ledger", keys: ["invalid"] });
  assert.equal((await verifyInterLedgerIndex(accountId)).matches, true);
  assert.equal((await restartInterLedgerIndexVerification(accountId)).restarted, true);
  await readyInterLedgerIndex(accountId);
  assert.deepEqual((await interLedgerIndexRef(accountId, first.id).get()).get("keys"), firstKey);
  assert.equal((await interLedgerIndexRef(accountId, second.id).get()).exists, true);
  assert.equal((await orphan.get()).exists, false);
  assert.deepEqual((await first.get()).data(), originalFirst);
  assert.deepEqual((await second.get()).data(), originalSecond);
});

test("dois créditos do mesmo valor com EndToEndIds independentes comprovados permanecem separados", async (t) => {
  const { accountId } = await fixture(t);
  const amount = 50.99;
  const firstEndToEnd = "E1111111111111111111111111111111";
  const secondEndToEnd = "E2222222222222222222222222222222";
  await seedProvenLedger(db.collection("transactions").doc(`${accountId}-confirmed-deposit`), {
    accountId, amount, endToEndId: firstEndToEnd,
    createdBy: "inter-reconciliation", direction: "in", type: "transfer_in", date: movementDate,
  });
  await rebuildSyntheticIndex(accountId);
  const [distinct] = normalizeInterStatementEntries([movement({ endToEndId: secondEndToEnd })]);
  assert.equal((await syncInterStatement(async () => [distinct])).inserted, 1);
  const [ambiguous] = normalizeInterStatementEntries([movement()]);
  assert.equal((await syncInterStatement(async () => [ambiguous])).pendingReview, 1);
});

test("a carga reconhece o crédito do extrato que já existia antes da guarda", async (t) => {
  const { accountId } = await fixture(t);
  const [entry] = normalizeInterStatementEntries([movement({ endToEndId: "E3333333333333333333333333333333" })]);
  assert.equal((await syncInterStatement(async () => [entry])).inserted, 1);
  const controls = await db.collection("interStatementCreditControl").where("accountId", "==", accountId).get();
  await Promise.all(controls.docs.map(({ ref }) => ref.delete()));
  await rebuildSyntheticIndex(accountId);
  const deposit = await realDepositProducer(t, accountId);
  assert.equal(await deposit.post(), null);
  assert.equal((await deposit.charge.get()).get("ledgerReviewReason"), "conflicting_inter_credit");
  assert.equal((await deposit.ledger.get()).exists, false);
});

test("repetição e enriquecimento da mesma entrada preservam a pendência criada pelo produtor real", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  assert.ok(await deposit.post());
  const raw = movement({ idTransacao: undefined, codigoAutenticacao: "auth-stable" });
  const [initial, enriched] = normalizeInterStatementEntries([raw, { ...raw, idTransacao: "primary-new" }]);
  assert.notEqual(initial.externalId, enriched.externalId);
  for (const entry of [initial, initial, enriched, enriched]) {
    const result = await syncInterStatement(async () => [entry]);
    assert.equal(result.pendingReview, 1);
    assert.equal(result.inserted, 0);
  }
  const reviews = await db.collection("interStatementCreditControl").where("accountId", "==", accountId)
    .where("kind", "==", "review").get();
  assert.equal(reviews.size, 1);
  assert.equal(reviews.docs[0].get("occurrenceId"), interStatementTransactionDocumentId(accountId, initial.externalId));
  assert.equal(Object.keys(reviews.docs[0].get("referenceKeys")).length, 2);
  const [conflicting] = normalizeInterStatementEntries([{ ...raw, valor: 60.99 }]);
  const result = await syncInterStatement(async () => [conflicting]);
  assert.equal(result.pendingReview, 1);
  assert.equal(result.inserted, 0);
  assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 1);
});

test("prova individual posterior encerra uma pendência e a repetição pelo alias antigo encontra o evento", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = db.collection("transactions").doc(`${accountId}-proof-later`);
  await seedProvenLedger(deposit, {
    accountId, createdBy: "inter-reconciliation", direction: "in", type: "transfer_in", amount: 50.99, date: movementDate,
    endToEndId: "E4444444444444444444444444444444",
  });
  await rebuildSyntheticIndex(accountId);
  const raw = movement({ idTransacao: undefined, codigoAutenticacao: "old-auth" });
  const [initial, bridge, enriched, contradiction] = normalizeInterStatementEntries([raw,
    { ...raw, idTransacao: "new-primary" },
    movement({ idTransacao: "new-primary", endToEndId: "E5555555555555555555555555555555" }),
    movement({ idTransacao: "new-primary", codigoAutenticacao: "different-auth" }),
  ]);
  assert.equal((await syncInterStatement(async () => [initial])).pendingReview, 1);
  assert.equal((await syncInterStatement(async () => [bridge])).pendingReview, 1);
  assert.equal((await syncInterStatement(async () => [enriched])).inserted, 1);
  assert.equal((await syncInterStatement(async () => [contradiction])).pendingReview, 1);
  const replay = await syncInterStatement(async () => [initial]);
  assert.equal(replay.pendingReview, 0);
  assert.equal(replay.alreadyRegistered + replay.updated, 1);
  const review = (await db.collection("interStatementCreditControl").where("accountId", "==", accountId)
    .where("kind", "==", "review").get()).docs[0];
  assert.equal(review.get("resolvedEventId"), interStatementTransactionDocumentId(accountId, enriched.externalId));
  assert.equal(review.get("status"), "cleared_by_bank_evidence");
  assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 2);
});

test("reparo inverso remove postings órfãos e descarta chave de depósito sem prova na origem", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  assert.ok(await deposit.post());
  const prior = (await deposit.ledger.get()).data();
  const controls = db.collection("interStatementCreditControl");
  const postings = await controls.where("accountId", "==", accountId).where("kind", "==", "posting").get();
  assert.equal(postings.size, 1);
  const existing = postings.docs[0];
  await existing.ref.update({ endToEndKey: "incorrect-key", settlementVerified: true });
  const orphan = controls.doc(`${accountId}-orphan-posting`);
  await orphan.create({ ...existing.data(), origin: "deposit", occurrenceId: "deleted-ledger" });
  await restartInterLedgerIndexVerification(accountId);
  await readyInterLedgerIndex(accountId);
  assert.equal((await orphan.get()).exists, false);
  assert.equal((await existing.ref.get()).get("settlementVerified"), false);
  assert.equal((await existing.ref.get()).get("endToEndKey"), null);
  assert.deepEqual((await deposit.ledger.get()).data(), prior);

  const [entry] = normalizeInterStatementEntries([movement({ endToEndId: "E6666666666666666666666666666666" })]);
  assert.equal((await syncInterStatement(async () => [entry])).pendingReview, 1);
  assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 1);
});


test("postings sem conta ou de outra conta não interferem na consulta do crédito", async (t) => {
  const { accountId } = await fixture(t);
  await rebuildSyntheticIndex(accountId);
  const scope = interStatementTransactionDocumentId(accountId, "credit:5099");
  const refs = [0, 1].map(() => db.collection("interStatementCreditControl").doc());
  t.after(() => Promise.all(refs.map(ref => ref.delete())));
  const data = { scope, kind: "posting", origin: "deposit", settlementVerified: false };
  await refs[0].create(data);
  await refs[1].create({ ...data, accountId: accountId + "-other" });
  const [entry] = normalizeInterStatementEntries([movement()]);
  const result = await syncInterStatement(async () => [entry]);
  assert.equal(result.inserted, 1);
  assert.equal(result.pendingReview, 0);
});

function resolutionActor(context = {}) {
  return {
    decoded: { uid: "operator-inter" }, userDoc: { unitAccessScope: "all" }, workspace_id: "coala",
    authenticatedActor: { uid: "operator-inter" }, isDefaultAdmin: false, profileId: "finance",
    permissions: { financial: { view: true, audits: { view: true, effectuate: true }, cashDeposits: { view: true } } },
    ...context,
  };
}

async function resumePaidDepositFromRoute(t, deposit, { posted = true } = {}) {
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.match(authHost ?? "", /^(127\.0\.0\.1|localhost):[0-9]+$/);
  const { authAdmin, dbAdmin } = await import("../../src/lib/firebase-admin.ts");
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../../src/app/api/financial/cash-deposits/[batchId]/refresh/route.ts");
  const { clearInterTokenCache } = await import("../../src/lib/integrations/inter/client.server.ts");
  const tokens = [];
  for (const allowed of [true, false]) {
    const uid = `synthetic-inter-resume-${randomUUID()}`;
    const email = `${uid}@example.test`;
    const password = "demo-native-password";
    const user = dbAdmin.collection("users").doc(uid);
    const profile = dbAdmin.collection("profiles").doc(uid);
    t.after(() => Promise.all([authAdmin.deleteUser(uid), user.delete(), profile.delete()]));
    await authAdmin.createUser({ uid, email, password });
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await profile.set({ permissions: { financial: { view: true, cashDeposits: { view: true } } } });
    await user.set({ username: "Teste", email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: "selected", unitAccessUnitIds: [allowed ? "kiosk-test" : "other-unit"],
      profileCompliance: { status: "complete", policyVersion: 1 } });
    const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    assert.equal(response.ok, true);
    tokens.push((await response.json()).idToken);
  }

  const cert = rootCertificates.find((value) => Date.parse(new X509Certificate(value).validTo) > Date.now() + 90 * 86400_000);
  assert.ok(cert);
  const values = {
    INTER_CLIENT_ID: "fixture", INTER_CLIENT_SECRET: "fixture", INTER_CERTIFICATE_BASE64: Buffer.from(cert).toString("base64"),
    INTER_PRIVATE_KEY_BASE64: Buffer.from("fixture-private-key").toString("base64"),
  };
  const previous = Object.keys(values).map((key) => [key, process.env[key]]);
  const adapter = axios.defaults.adapter;
  let reads = 0;
  clearInterTokenCache();
  Object.assign(process.env, values);
  axios.defaults.adapter = async (config) => {
    const token = config.url?.endsWith("/oauth/v2/token");
    if (!token) {
      assert.equal(config.method, "get");
      assert.equal(config.url, `/cobrancas/${deposit.codigoSolicitacao}`);
      reads += 1;
    }
    return { config, data: token ? { access_token: "fixture", expires_in: 3600 } : deposit.detail,
      headers: new AxiosHeaders(), status: 200, statusText: "OK" };
  };
  const refresh = (token, body, query = "") => POST(new NextRequest(`http://localhost/api/financial/cash-deposits/${deposit.batchId}/refresh${query}`, {
    method: "POST", headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body,
  }), { params: Promise.resolve({ batchId: deposit.batchId }) });
  try {
    assert.equal((await refresh()).status, 401);
    assert.equal((await refresh(tokens[1])).status, 403);
    for (const body of ["[]", "null", "{", '{"extra":true}']) assert.equal((await refresh(tokens[0], body)).status, 400);
    assert.equal((await refresh(tokens[0], undefined, "?extra=true")).status, 400);
    assert.equal(reads, 0);
    for (const body of [undefined, "{}"]) {
      const response = await refresh(tokens[0], body);
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      assert.deepEqual(Object.keys(result), ["cobranca"]);
      assert.deepEqual(Object.keys(result.cobranca).sort(), ["ledgerTransactionId", "status"]);
      assert.equal(result.cobranca.ledgerTransactionId ?? null, posted ? deposit.ledger.id : null);
    }
    assert.equal(reads, 2);
  } finally {
    clearInterTokenCache();
    axios.defaults.adapter = adapter;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

for (const depositFirst of [true, false]) {
  test(`confirmar par exato preserva os outros pares de mesmo valor (${depositFirst ? "depósito primeiro" : "extrato primeiro"})`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const { listInterCreditCases, resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
    const [a, c, receipt] = normalizeInterStatementEntries([
      movement({ endToEndId: "E1111111111111111111111111111111", codigoAutenticacao: "statement-proof-alias-b" }),
      movement({ endToEndId: "E2222222222222222222222222222222" }),
      movement({ endToEndId: "E3333333333333333333333333333333", codigoAutenticacao: "receipt-proof-alias-b",
        codigoSolicitacao: deposit.codigoSolicitacao }),
    ]);
    const onlyA = (raw) => {
      const { codigoAutenticacao: _omitted, ...rest } = raw;
      return normalizeInterStatementEntries([rest])[0];
    };
    const onlyB = (raw) => {
      const { idTransacao: _initial, endToEndId: _end, ...rest } = raw;
      return normalizeInterStatementEntries([rest])[0];
    };
    const aFirst = onlyA(a.raw);
    const receiptFirst = onlyA(receipt.raw);
    const deps = {
      // A prévia comprova A+B. As importações seguintes podem trazer só uma das referências.
      list: async () => [a, c, receipt],
      charge: async () => ({ cobranca: { codigoSolicitacao: deposit.codigoSolicitacao,
        valorTotalRecebido: 50.99, situacao: "RECEBIDO", dataSituacao: movementDate } }),
    };
    if (depositFirst) {
      assert.ok(await deposit.post());
      assert.equal((await syncInterStatement(async () => [aFirst, c])).pendingReview, 2);
    } else {
      assert.equal((await syncInterStatement(async () => [aFirst, c])).inserted, 2);
      assert.equal(await deposit.post(), null);
    }
    const actor = resolutionActor();
    const list = await listInterCreditCases(actor, deposit.batchId);
    const firstId = interStatementTransactionDocumentId(accountId, a.externalId);
    const otherId = interStatementTransactionDocumentId(accountId, c.externalId);
    assert.deepEqual(list.cases.map((item) => item.statementOccurrenceId).sort(), [firstId, otherId].sort());
    await assert.rejects(listInterCreditCases(resolutionActor({ userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["kiosk-test"] } }), deposit.batchId));
    await assert.rejects(listInterCreditCases(resolutionActor({ workspace_id: "outro" }), deposit.batchId));
    const noEffectuate = resolutionActor();
    noEffectuate.permissions.financial.audits.effectuate = false;
    await assert.rejects(listInterCreditCases(noEffectuate, deposit.batchId));
    const pair = { batchId: deposit.batchId, statementId: firstId };
    const preview = await resolveInterCreditCase(actor, pair, deps);
    assert.equal(preview.status, "ready_to_confirm_distinct");
    assert.ok(preview.preview);
    assert.notEqual(preview.statementEvidence.fingerprint, preview.depositEvidence.fingerprint);
    assert.equal((await db.collection("interStatementCreditDecisions").where("accountId", "==", accountId).get()).size, 0);
    const reason = "Confrontadas duas ocorrências bancárias independentes.";
    const confirmed = await resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason }, deps);
    assert.equal(confirmed.status, "distinct_confirmed");
    const stored = (await db.collection("interStatementCreditDecisions").doc(confirmed.decisionId).get()).data();
    assert.equal(stored.actorId, "operator-inter");
    assert.equal(stored.effectiveActorId, "operator-inter");
    const { PERSON_SOURCES } = await import("../../src/features/privacy/person-inventory.ts");
    const { canViewPersonSourceRow } = await import("../../src/features/privacy/person-inventory.server.ts");
    const source = PERSON_SOURCES.find(({ id }) => id === "inter-credit-decision-actors");
    const discovered = await db.collection("interStatementCreditDecisions").where("workspaceId", "==", "coala")
      .where("actorId", "==", actor.decoded.uid).limit(20).get();
    const currentDecision = discovered.docs.find(({ id }) => id === confirmed.decisionId);
    assert.ok(currentDecision && source);
    assert.equal(await canViewPersonSourceRow(actor, source, currentDecision), true);
    assert.equal(await canViewPersonSourceRow(resolutionActor({ workspace_id: "outra" }), source, currentDecision), false);
    for (const evidence of [stored.statementEvidence, stored.depositEvidence]) {
      assert.ok(evidence.keys.endToEndId);
      assert.ok(evidence.keys.codigoAutenticacao);
    }
    assert.equal((await resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason }, deps)).decisionId, confirmed.decisionId);
    const otherPair = { batchId: deposit.batchId, statementId: otherId };
    if (depositFirst) {
      const depositBefore = (await deposit.ledger.get()).data();
      const next = await syncInterStatement(async () => [aFirst, c, receiptFirst]);
      assert.equal(next.inserted, 2);
      assert.equal(next.pendingReview, 1);
      assert.equal(next.reconciledExisting, 1);
      assert.deepEqual((await deposit.ledger.get()).data(), depositBefore);
      const secondProof = await resolveInterCreditCase(actor, otherPair, deps);
      await resolveInterCreditCase(actor, { ...otherPair, preview: secondProof.preview, reason }, deps);
    } else {
      assert.equal(await deposit.post(), null);
      const secondProof = await resolveInterCreditCase(actor, otherPair, deps);
      await deposit.charge.update({ ledgerReviewRequestedAt: Timestamp.now() });
      await assert.rejects(resolveInterCreditCase(actor, { ...otherPair, preview: secondProof.preview, reason }, deps));
      const fresh = await resolveInterCreditCase(actor, otherPair, deps);
      await resolveInterCreditCase(actor, { ...otherPair, preview: fresh.preview, reason }, deps);
      const tooEarly = await syncInterStatement(async () => [aFirst, c, receiptFirst]);
      assert.equal(tooEarly.pendingReview, 1);
      assert.equal(tooEarly.inserted, 0);
      assert.equal((await deposit.ledger.get()).exists, false);
      await resumePaidDepositFromRoute(t, deposit);
    }
    const deposited = (await deposit.ledger.get()).data();
    const complete = await syncInterStatement(async () => [aFirst, c, receiptFirst]);
    assert.equal(complete.status, "updated");
    assert.equal(complete.pendingReview, 0);
    const repeated = await syncInterStatement(async () => [onlyB(receipt.raw), c, onlyB(a.raw)]);
    assert.equal(repeated.alreadyRegistered, 3, JSON.stringify({
      inserted: repeated.inserted, updated: repeated.updated,
      pendingReview: repeated.pendingReview, failed: repeated.failed, reasons: repeated.reasons,
    }));
    assert.equal(repeated.status, "updated");
    const receiptId = interStatementTransactionDocumentId(accountId, receipt.externalId);
    const event = await db.collection("bankStatementEvents").doc(receiptId).get();
    assert.equal(event.get("linkedTransactionId"), deposit.ledger.id);
    assert.equal(event.get("reconciliationMode"), "approved_inter_receipt");
    assert.ok(event.get("interCreditDecisionIds").includes(confirmed.decisionId));
    assert.deepEqual((await deposit.ledger.get()).data(), deposited);
    assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 3);
    if (!depositFirst) assert.ok(deposited.interCreditDecisionIds.includes(confirmed.decisionId));

  });
}

test("rota de crédito Inter exige sessão autenticada para listar e confirmar", async () => {
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../../src/app/api/financial/inter-credit-decisions/route.ts");
  for (const action of ["list", "confirm"]) {
    const response = await POST(new NextRequest("http://localhost/api/financial/inter-credit-decisions", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, batchId: "fixture" }),
    }), { params: Promise.resolve({}) });
    assert.equal(response.status, 401);
  }
});

test("sessão autenticada confirma e redescobre o par suspenso com ambos os créditos contabilizados", async (t) => {
  const { accountId, state } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const rawStatement = movement();
  const rawReceipt = movement({ codigoSolicitacao: deposit.codigoSolicitacao });
  const [statement] = normalizeInterStatementEntries([rawStatement]);
  assert.equal((await syncInterStatement(async () => [statement])).inserted, 1);
  assert.equal(await deposit.post(), null);

  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.match(authHost ?? "", /^(127\.0\.0\.1|localhost):[0-9]+$/);
  const { authAdmin, dbAdmin } = await import("../../src/lib/firebase-admin.ts");
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../../src/app/api/financial/inter-credit-decisions/route.ts");
  const { clearInterTokenCache } = await import("../../src/lib/integrations/inter/client.server.ts");
  async function signIn(scope) {
    const uid = `synthetic-inter-decision-${randomUUID()}`;
    const email = `${uid}@example.test`;
    const password = "demo-native-password";
    const user = dbAdmin.collection("users").doc(uid);
    const profile = dbAdmin.collection("profiles").doc(uid);
    t.after(() => Promise.all([authAdmin.deleteUser(uid), user.delete(), profile.delete()]));
    await authAdmin.createUser({ uid, email, password });
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await profile.set({ permissions: { financial: { view: true, audits: { view: true, effectuate: true }, cashDeposits: { view: true } } } });
    await user.set({ username: "Teste", email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: scope, ...(scope === "selected" ? { unitAccessUnitIds: ["kiosk-test"] } : {}),
      profileCompliance: { status: "complete", policyVersion: 1 } });
    const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    assert.equal(response.ok, true);
    return { uid, token: (await response.json()).idToken };
  }
  const allowed = await signIn("all");
  const restricted = await signIn("selected");
  const certificate = rootCertificates.find((value) => Date.parse(new X509Certificate(value).validTo) > Date.now() + 90 * 86400_000);
  assert.ok(certificate);
  const settings = {
    INTER_CLIENT_ID: "fixture", INTER_CLIENT_SECRET: "fixture", INTER_CERTIFICATE_BASE64: Buffer.from(certificate).toString("base64"),
    INTER_PRIVATE_KEY_BASE64: Buffer.from("fixture-private-key").toString("base64"),
  };
  const previous = Object.keys(settings).map((key) => [key, process.env[key]]);
  const adapter = axios.defaults.adapter;
  let bankReads = 0;
  clearInterTokenCache();
  Object.assign(process.env, settings);
  axios.defaults.adapter = async (config) => {
    let data;
    if (config.url?.endsWith("/oauth/v2/token")) data = { access_token: "fixture", expires_in: 3600 };
    else {
      bankReads += 1;
      assert.equal(config.method, "get");
      if (config.url === `/cobrancas/${deposit.codigoSolicitacao}`) data = deposit.detail;
      else {
        assert.equal(config.url, "/extrato/completo");
        data = { transacoes: [rawStatement, rawReceipt], totalElementos: 2, totalPaginas: 1, ultimaPagina: true };
      }
    }
    return { config, data, headers: new AxiosHeaders(), status: 200, statusText: "OK" };
  };
  const post = (session, body) => POST(new NextRequest("http://localhost/api/financial/inter-credit-decisions", {
    method: "POST", headers: { Authorization: `Bearer ${session.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ batchId: deposit.batchId, ...body }),
  }), { params: Promise.resolve({}) });
  const statementId = interStatementTransactionDocumentId(accountId, statement.externalId);
  try {
    assert.equal((await post(restricted, { action: "list" })).status, 403);
    assert.equal((await post(restricted, { action: "preview", statementId })).status, 403);
    assert.equal(bankReads, 0);
    const list = await post(allowed, { action: "list" });
    assert.equal(list.status, 200);
    assert.ok((await list.json()).cases.some((item) => item.statementOccurrenceId === statementId));
    const previewResponse = await post(allowed, { action: "preview", statementId });
    const preview = await previewResponse.json();
    assert.equal(previewResponse.status, 200, JSON.stringify(preview));
    assert.equal(preview.status, "ready_to_confirm_distinct");
    const confirmation = { action: "confirm", statementId, confirmed: true, preview: preview.preview, reason: "Créditos distintos conferidos." };
    assert.equal((await post(restricted, confirmation)).status, 403);
    assert.equal(bankReads, 2);
    const confirmed = await post(allowed, confirmation);
    const result = await confirmed.json();
    assert.equal(confirmed.status, 200, JSON.stringify(result));
    assert.equal(result.status, "distinct_confirmed");
    const decision = await db.collection("interStatementCreditDecisions").doc(result.decisionId).get();
    assert.equal(decision.get("actorId"), allowed.uid);
    assert.equal(decision.get("effectiveActorId"), allowed.uid);
    assert.equal(bankReads, 4);
    assert.equal((await deposit.ledger.get()).exists, false);

    assert.ok(await deposit.post());
    const statementLedger = db.collection("transactions").doc(statementId);
    const ledgersBefore = (await db.getAll(statementLedger, deposit.ledger)).map((snapshot) => snapshot.data());
    assert.ok(ledgersBefore.every(Boolean));

    const today = statementLocalDate(Date.now());
    await state.update({ lastObservedThrough: today, pendingRanges: [] });
    await syncInterStatement(async () => { throw new Error("falha antes da aplicação da janela"); });
    await syncInterStatement(async () => []);
    const suspended = (await decision.ref.get()).data();
    assert.deepEqual(suspended.recoverySuspendedSides, ["receipt", "statement"]);
    const receipt = interCreditReceiptRef("coala", accountId, deposit.ledger.id);
    assert.equal((await receipt.get()).get("linkedEventId") ?? null, null);
    assert.equal((await post(restricted, { action: "list" })).status, 403);

    // Fill the receipt limit and overlap one pointer with a pending review.
    const otherIds = Array.from({ length: 19 }, () => interStatementTransactionDocumentId(accountId, randomUUID()));
    const extraDecisions = otherIds.map((id) => interCreditDecisionRef(accountId, id, deposit.ledger.id));
    const pendingIds = [otherIds[0], ...Array.from({ length: 20 }, () =>
      interStatementTransactionDocumentId(accountId, randomUUID()))];
    const pendingReviews = pendingIds.map((id) =>
      creditDocuments({ accountId, origin: "statement", amount: statement.amount, occurrenceId: id }));
    const additions = db.batch();
    extraDecisions.forEach((ref, index) => additions.create(ref, { ...suspended, statementOccurrenceId: otherIds[index] }));
    pendingReviews.forEach(({ review, data }) =>
      additions.create(review, { ...data, kind: "review", status: "pending", statementDate: movementDate }));
    additions.update(receipt, { decisionIds: [decision.id, ...extraDecisions.map(({ id }) => id)] });
    await additions.commit();

    const discoveryResponse = await post(allowed, { action: "list" });
    const discovery = await discoveryResponse.json();
    assert.equal(discoveryResponse.status, 200, JSON.stringify(discovery));
    assert.equal(discovery.cases.length, 20);
    assert.ok(discovery.cases.every((candidate) => candidate.status === "suspended" && candidate.revalidation));
    assert.ok(discovery.nextCursor);
    const discovered = discovery.cases.find((candidate) => candidate.decisionId === decision.id);
    assert.ok(discovered);
    const listed = discovery.cases.map(({ statementOccurrenceId }) => statementOccurrenceId);
    // Status changes between requests cannot move a pair to the ordinary list.
    await extraDecisions[0].update({ status: "confirmed", suspendedSides: [], recoverySuspendedSides: [] });
    const current = await (await post(allowed, { action: "list" })).json();
    assert.ok(current.cases.some((candidate) => candidate.decisionId === extraDecisions[0].id
      && candidate.status === "confirmed" && candidate.revalidation === false));
    let cursor = discovery.nextCursor;
    for (let pageIndex = 0; cursor && pageIndex < 2; pageIndex += 1) {
      const pageResponse = await post(allowed, { action: "list", cursor });
      const page = await pageResponse.json();
      assert.equal(pageResponse.status, 200, JSON.stringify(page));
      assert.ok(page.cases.every((candidate) => candidate.status === "statement_pending"));
      listed.push(...page.cases.map(({ statementOccurrenceId }) => statementOccurrenceId));
      cursor = page.nextCursor;
    }
    assert.equal(cursor, null);
    assert.equal(listed.length, 40);
    assert.equal(new Set(listed).size, listed.length);
    assert.ok(pendingIds.every((id) => listed.includes(id)));

    await extraDecisions[2].update({ status: "disputed" });
    await extraDecisions[1].update({ workspaceId: "another-workspace" });
    await db.collection("interStatementCreditDecisions").doc(extraDecisions[0].id).update({ workspaceId: "another-workspace" });
    const scopedList = await (await post(allowed, { action: "list" })).json();
    assert.ok(scopedList.cases.every((candidate) => candidate.decisionId !== extraDecisions[1].id));
    assert.ok(scopedList.cases.every((candidate) => !(candidate.decisionId === extraDecisions[2].id && candidate.revalidation)));
    let nextScoped = scopedList;
    do {
      assert.ok(nextScoped.cases.every((candidate) => ![otherIds[0], otherIds[1]].includes(candidate.statementOccurrenceId)));
      nextScoped = nextScoped.nextCursor ? await (await post(allowed, { action: "list", cursor: nextScoped.nextCursor })).json() : null;
    } while (nextScoped);
    const clearFixtures = db.batch();
    extraDecisions.forEach((ref) => clearFixtures.delete(ref));
    pendingReviews.forEach(({ review }) => clearFixtures.delete(review));
    clearFixtures.update(receipt, { decisionIds: [decision.id] });
    await clearFixtures.commit();

    const revalidationResponse = await post(allowed, { action: "preview", statementId: discovered.statementOccurrenceId });
    const revalidation = await revalidationResponse.json();
    assert.equal(revalidationResponse.status, 200, JSON.stringify(revalidation));
    assert.equal(revalidation.revalidation, true);
    const reconfirmResponse = await post(allowed, {
      action: "confirm", statementId: discovered.statementOccurrenceId, confirmed: true,
      preview: revalidation.preview, reason: "Provas atuais após interrupção da janela.",
    });
    const reconfirmed = await reconfirmResponse.json();
    assert.equal(reconfirmResponse.status, 200, JSON.stringify(reconfirmed));
    assert.equal(reconfirmed.decisionId, discovered.decisionId);
    assert.ok(reconfirmed.revalidationId);
    assert.equal((await decision.ref.get()).get("status"), "confirmed");
    assert.equal((await decision.ref.parent.doc(reconfirmed.revalidationId).get()).get("actorId"), allowed.uid);
    assert.deepEqual((await db.getAll(statementLedger, deposit.ledger)).map((snapshot) => snapshot.data()), ledgersBefore);
    assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 2);
  } finally {
    axios.defaults.adapter = adapter;
    clearInterTokenCache();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("recibo enriquecido em conflito antes da Cobrança revoga o uso da prova sem reescrever o extrato", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const raw = movement({ endToEndId: "E8888888888888888888888888888888" });
  const receipt = movement({ endToEndId: "E9999999999999999999999999999999", codigoSolicitacao: deposit.codigoSolicitacao });
  const [statement, bankReceipt, conflicted] = normalizeInterStatementEntries([
    raw, receipt, { ...receipt, codigoAutenticacao: raw.endToEndId },
  ]);
  assert.equal((await syncInterStatement(async () => [statement])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const actor = resolutionActor();
  const pair = { batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, statement.externalId) };
  const deps = {
    list: async () => [statement, bankReceipt],
    charge: async () => ({ cobranca: { codigoSolicitacao: deposit.codigoSolicitacao,
      valorTotalRecebido: 50.99, situacao: "RECEBIDO", dataSituacao: movementDate } }),
  };
  const preview = await resolveInterCreditCase(actor, pair, deps);
  await resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason: "Confrontadas duas ocorrências no extrato." }, deps);
  const existing = db.collection("transactions").doc(pair.statementId);
  const original = (await existing.get()).data();
  assert.equal((await syncInterStatement(async () => [conflicted])).pendingReview, 1);
  assert.equal(await deposit.post(), null);
  assert.equal((await deposit.ledger.get()).exists, false);
  assert.deepEqual((await existing.get()).data(), original);
});

function proofBank(deposit, entries, received = deposit.detail.cobranca.valorTotalRecebido) {
  return {
    list: async () => entries,
    charge: async () => ({ cobranca: { codigoSolicitacao: deposit.codigoSolicitacao,
      valorTotalRecebido: received, situacao: "RECEBIDO", dataSituacao: deposit.detail.cobranca.dataSituacao } }),
  };
}

test("contradição de recibo e crédito na mesma página disputa a prova antes de pular e bloqueia a API", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const rawA = movement({ endToEndId: "E1234567890123456789012345678901" });
  const rawX = movement({ endToEndId: "E9999999999999999999999999999999", codigoSolicitacao: deposit.codigoSolicitacao });
  const [a, x, contradicted] = normalizeInterStatementEntries([rawA, rawX, { ...rawX, codigoAutenticacao: rawA.endToEndId }]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const actor = resolutionActor();
  const pair = { batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, a.externalId) };
  const deps = proofBank(deposit, [a, x]);
  const preview = await resolveInterCreditCase(actor, pair, deps);
  const reason = "Conferidos ambos os créditos no extrato oficial.";
  await resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason }, deps);
  const conflict = await syncInterStatement(async () => [a, contradicted]);
  assert.equal(conflict.pendingReview, 2);
  await assert.rejects(resolveInterCreditCase(actor, pair, deps), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  await assert.rejects(resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason }, deps), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  assert.equal(await deposit.post(), null);
  assert.equal((await deposit.ledger.get()).exists, false);
});

test("contradição depois do vínculo do recibo não cria posting do extrato para o depósito", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const rawA = movement({ endToEndId: "E1234567890123456789012345678901" });
  const rawX = movement({ endToEndId: "E9999999999999999999999999999999", codigoSolicitacao: deposit.codigoSolicitacao });
  const [a, x, contradictory] = normalizeInterStatementEntries([rawA, rawX, { ...rawX, endToEndId: rawA.endToEndId }]);
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [a])).pendingReview, 1);
  const actor = resolutionActor();
  const pair = { batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, a.externalId) };
  const deps = proofBank(deposit, [a, x]);
  const preview = await resolveInterCreditCase(actor, pair, deps);
  await resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason: "Conferidos ambos os créditos no banco." }, deps);
  assert.equal((await syncInterStatement(async () => [a, x])).status, "updated");
  const original = (await deposit.ledger.get()).data();
  const result = await syncInterStatement(async () => [contradictory]);
  assert.equal(result.pendingReview, 1);
  await assert.rejects(resolveInterCreditCase(actor, pair, deps), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  const receiptId = interStatementTransactionDocumentId(accountId, x.externalId);
  const receiptPostings = await db.collection("interStatementCreditControl").where("accountId", "==", accountId)
    .where("occurrenceId", "==", receiptId).where("kind", "==", "posting").get();
  assert.equal(receiptPostings.empty, true);
  assert.deepEqual((await deposit.ledger.get()).data(), original);
});

async function proveSyntheticPair(deposit, accountId, statement, receipt) {
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const pair = { batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, statement.externalId) };
  const actor = resolutionActor();
  const deps = proofBank(deposit, [statement, receipt]);
  const preview = await resolveInterCreditCase(actor, pair, deps);
  assert.equal(preview.status, "ready_to_confirm_distinct");
  const confirm = () => resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason: "Conferidos os dois créditos no banco." }, deps);
  return { confirm, check: () => resolveInterCreditCase(actor, pair, deps) };
}

for (const target of ["statement", "receipt"]) {
  test(`a contradição de ${target === "statement" ? "tipo bancário no extrato" : "sentido do recibo"} impede novo lançamento`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const rawA = movement({ endToEndId: "E1111111111111111111111111111111" });
    const rawX = movement({ endToEndId: "E2222222222222222222222222222222", codigoSolicitacao: deposit.codigoSolicitacao });
    const [a, x, contradictory] = normalizeInterStatementEntries([
      rawA, rawX, target === "statement" ? movement({ codigoAutenticacao: rawA.endToEndId })
        : movement({ endToEndId: rawX.endToEndId, tipoOperacao: "DEBITO" }),
    ]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    assert.equal(await deposit.post(), null);
    const proof = await proveSyntheticPair(deposit, accountId, a, x);
    assert.equal((await proof.confirm()).status, "distinct_confirmed");
    const replay = await syncInterStatement(async () => [contradictory]);
    assert.equal(replay.inserted, 0);
    assert.equal(replay.pendingReview, 1);
    await assert.rejects(proof.check(), { code: target === "statement" ? "INTER_CREDIT_PAIR_SUSPENDED" : "INTER_CREDIT_RECEIPT_DISPUTED" });
    assert.equal(await deposit.post(), null);
    assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 1);
  });
}

test("aliases diferentes do mesmo recibo contraditório são barrados antes do primeiro vínculo", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x, good, wrong] = normalizeInterStatementEntries([
    movement(),
    movement({ codigoSolicitacao: deposit.codigoSolicitacao, endToEndId: "E2222222222222222222222222222222", codigoAutenticacao: "receipt-alias-b" }),
    { ...movement({ idTransacao: undefined }), endToEndId: "E2222222222222222222222222222222" },
    { ...movement({ idTransacao: undefined, valor: 51 }), codigoAutenticacao: "receipt-alias-b" },
  ]);
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [a])).pendingReview, 1);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  assert.equal((await proof.confirm()).status, "distinct_confirmed");
  const result = await syncInterStatement(async () => [good, wrong]);
  assert.equal(result.inserted, 0);
  assert.equal(result.pendingReview, 2);
  assert.equal((await db.collection("bankStatementEvents").where("accountId", "==", accountId)
    .where("linkedTransactionId", "==", deposit.ledger.id).get()).empty, true);
  await assert.rejects(proof.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
});

test("vínculos legados de outra conta ou sem conta não disputam o recibo comprovado", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao })]);
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [a])).pendingReview, 1);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  assert.equal((await proof.confirm()).status, "distinct_confirmed");
  for (const scope of [{ accountId: accountId + "-other" }, {}]) {
    const event = db.collection("bankStatementEvents").doc();
    await event.create({ ...scope, provider: "inter", linkedTransactionId: deposit.ledger.id });
    t.after(() => event.delete());
  }
  const result = await syncInterStatement(async () => [x]);
  assert.equal(result.reconciledExisting, 1);
  assert.equal(result.pendingReview, 0);
  assert.equal((await proof.check()).status, "distinct_confirmed");
});

test("a validação da janela serializa a confirmação e o crédito que depende dela", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao })]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  const empty = { received: 0, inserted: 0, alreadyRegistered: 0, updated: 0, pendingReview: 0, failed: 0 };
  const active = await beginStatementAttempt(accountId, false);
  assert.ok(active);
  await assert.rejects(proof.confirm(), { code: "INTER_CREDIT_STATEMENT_SYNC_BUSY" });
  await finishStatementAttempt(active, empty, {});
  await assert.rejects(proof.confirm(), { code: "INTER_CREDIT_PREVIEW_CHANGED" });
  const fresh = await proveSyntheticPair(deposit, accountId, a, x);
  assert.equal((await fresh.confirm()).status, "distinct_confirmed");
  const validating = await beginStatementAttempt(accountId, false);
  assert.ok(validating);
  assert.equal(await deposit.post(), null);
  assert.equal((await deposit.ledger.get()).exists, false);
  await finishStatementAttempt(validating, empty, {});
  assert.ok(await deposit.post());
});

test("documentos de favorecido contraditórios barram todo o componente de débito", async (t) => {
  const { accountId } = await fixture(t);
  const raw = movement({ tipoOperacao: "DEBITO" });
  const rows = normalizeInterStatementEntries([raw,
    { ...raw, detalhes: { cpfFavorecido: "00000000001" } },
    { ...raw, detalhes: { cpfFavorecido: "00000000002" } },
  ]);
  const english = normalizeInterStatementEntries([raw,
    { ...raw, details: { receiverDocument: "00000000001" } },
    { ...raw, details: { receiverDocument: "00000000002" } },
  ]);
  for (const entries of [rows, [...rows].reverse(), english, [...english].reverse(), [rows[0], english[1], rows[2]]]) {
    const result = await syncInterStatement(async () => entries);
    assert.equal(result.pendingReview, 3);
    assert.equal(result.inserted, 0);
    assert.equal(result.autoMatched, 0);
  }
  for (const collection of ["transactions", "bankStatementEvents"]) {
    assert.equal((await db.collection(collection).where("accountId", "==", accountId).get()).empty, true);
  }
});

test("um recibo aprovado espera pelo índice em reparo e preserva a prova", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao })]);
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [a])).pendingReview, 1);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  assert.equal((await proof.confirm()).status, "distinct_confirmed");
  assert.equal((await restartInterLedgerIndexVerification(accountId)).restarted, true);
  const waiting = await syncInterStatement(async () => [x]);
  assert.equal(waiting.pendingReview, 1);
  assert.equal(waiting.reconciledExisting, 0);
  await readyInterLedgerIndex(accountId);
  await assert.rejects(proof.check(), { code: "INTER_CREDIT_PAIR_SUSPENDED" });
  assert.equal((await syncInterStatement(async () => [x])).reconciledExisting, 1);
  assert.equal((await proof.check()).status, "distinct_confirmed");
});

test("reimportação exata do extrato conserva a autorização do outro recibo", async (t) => {
  const { accountId } = await fixture(t);
  const first = await realDepositProducer(t, accountId, "-first");
  const second = await realDepositProducer(t, accountId, "-second");
  const statement = movement();
  const firstReceipt = movement({ codigoSolicitacao: first.codigoSolicitacao });
  const [a, x, y, contradictory] = normalizeInterStatementEntries([
    statement, firstReceipt, movement({ codigoSolicitacao: second.codigoSolicitacao }),
    { ...firstReceipt, codigoAutenticacao: statement.idTransacao },
  ]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await first.post(), null);
  assert.equal(await second.post(), null);
  const one = await proveSyntheticPair(first, accountId, a, x);
  const stale = await proveSyntheticPair(second, accountId, a, y);
  assert.equal((await one.confirm()).status, "distinct_confirmed");
  await assert.rejects(stale.confirm(), { code: "INTER_CREDIT_PREVIEW_CHANGED" });
  const two = await proveSyntheticPair(second, accountId, a, y);
  assert.equal((await two.confirm()).status, "distinct_confirmed");
  assert.equal((await syncInterStatement(async () => [contradictory])).pendingReview, 1);
  await assert.rejects(one.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  const replay = await syncInterStatement(async () => [a]);
  assert.equal(replay.inserted, 0);
  assert.equal(replay.alreadyRegistered, 1);
  assert.equal(replay.pendingReview, 0);
  assert.equal((await two.check()).status, "distinct_confirmed");
  assert.ok(await second.post());
  assert.equal(await first.post(), null);
});

for (const otherCode of [false, true]) {
  test(`divergência no extrato disputa o par mesmo com código ${otherCode ? "de outro recibo" : "do próprio recibo"}`, async (t) => {
    const { accountId } = await fixture(t);
    const first = await realDepositProducer(t, accountId, "-first");
    const second = await realDepositProducer(t, accountId, "-second");
    const rawA = movement();
    const [a, b, x, y, wrong] = normalizeInterStatementEntries([
      rawA, movement(), movement({ codigoSolicitacao: first.codigoSolicitacao }),
      movement({ codigoSolicitacao: second.codigoSolicitacao }),
      { ...rawA, valor: 51, codigoSolicitacao: otherCode ? second.codigoSolicitacao : first.codigoSolicitacao },
    ]);
    assert.equal((await syncInterStatement(async () => [a, b])).inserted, 2);
    assert.equal(await first.post(), null);
    assert.equal(await second.post(), null);
    const one = await proveSyntheticPair(first, accountId, a, x);
    assert.equal((await one.confirm()).status, "distinct_confirmed");
    const two = await proveSyntheticPair(second, accountId, b, y);
    assert.equal((await two.confirm()).status, "distinct_confirmed");
    const rejected = await syncInterStatement(async () => [wrong]);
    assert.equal(rejected.pendingReview, 1);
    assert.equal(rejected.inserted, 0);
    await assert.rejects(one.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
    assert.equal((await two.check()).status, "distinct_confirmed");
    await syncInterStatement(async () => [x]);
    await assert.rejects(one.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
    assert.equal(await first.post(), null);
    assert.equal((await first.ledger.get()).exists, false);
  });
}

test("dois recibos já vinculados localizam suas decisões quando a linha mistura referências", async (t) => {
  const { accountId } = await fixture(t);
  const first = await realDepositProducer(t, accountId, "-first");
  const second = await realDepositProducer(t, accountId, "-second");
  const rawX = movement({ codigoSolicitacao: first.codigoSolicitacao, endToEndId: "E1111111111111111111111111111111" });
  const rawY = movement({ codigoSolicitacao: second.codigoSolicitacao, endToEndId: "E2222222222222222222222222222222" });
  const [a, b, x, y, conflict] = normalizeInterStatementEntries([
    movement(), movement(), rawX, rawY, { ...rawX, endToEndId: rawY.endToEndId, codigoSolicitacao: undefined },
  ]);
  assert.ok(await first.post());
  assert.ok(await second.post());
  assert.equal((await syncInterStatement(async () => [a, b])).pendingReview, 2);
  const one = await proveSyntheticPair(first, accountId, a, x);
  assert.equal((await one.confirm()).status, "distinct_confirmed");
  const two = await proveSyntheticPair(second, accountId, b, y);
  assert.equal((await two.confirm()).status, "distinct_confirmed");
  assert.equal((await syncInterStatement(async () => [x, y])).reconciledExisting, 2);
  const oldLedgers = await Promise.all([first.ledger, second.ledger].map(async (ledger) => (await ledger.get()).data()));
  const result = await syncInterStatement(async () => [conflict]);
  assert.equal(result.pendingReview, 1);
  assert.equal(result.inserted, 0);
  await assert.rejects(one.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  await assert.rejects(two.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  assert.deepEqual(await Promise.all([first.ledger, second.ledger].map(async (ledger) => (await ledger.get()).data())), oldLedgers);
});

for (const invalidFirst of [true, false]) {
  test(`fração de centavo identificada suspende o lado do extrato (${invalidFirst ? "linha inválida primeiro" : "linha válida primeiro"})`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const raw = movement();
    const [a, x, invalid] = normalizeInterStatementEntries([
      raw, movement({ codigoSolicitacao: deposit.codigoSolicitacao }), { ...raw, valor: "50.991" },
    ]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    assert.equal(await deposit.post(), null);
    const proof = await proveSyntheticPair(deposit, accountId, a, x);
    const { decisionId } = await proof.confirm();
    const decision = db.collection("interStatementCreditDecisions").doc(decisionId);
    const rejected = await syncInterStatement(async () => invalidFirst ? [invalid, a] : [a, invalid]);
    assert.equal(rejected.failed, 1);
    assert.equal(rejected.inserted, 0);
    assert.deepEqual((await decision.get()).get("suspendedSides"), ["statement"]);
    await syncInterStatement(async () => [x]);
    assert.deepEqual((await decision.get()).get("suspendedSides"), ["statement"]);
    assert.equal(await deposit.post(), null);
    assert.equal((await syncInterStatement(async () => [a])).alreadyRegistered, 1);
    assert.equal((await decision.get()).get("status"), "confirmed");
    assert.ok(await deposit.post());
  });
}

for (const withCode of [true, false]) {
  test(`recibo chega antes da confirmação com A contabilizado e D pendente (${withCode ? "com código" : "só referência forte"})`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const receipt = movement({ codigoSolicitacao: deposit.codigoSolicitacao });
    const [a, x, early] = normalizeInterStatementEntries([movement(), receipt,
      { ...receipt, codigoSolicitacao: withCode ? receipt.codigoSolicitacao : undefined },
    ]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    assert.equal(await deposit.post(), null);
    const held = await syncInterStatement(async () => [early]);
    assert.equal(held.pendingReview, 1);
    assert.equal(held.inserted, 0);
    const receiptId = interStatementTransactionDocumentId(accountId, early.externalId);
    assert.equal((await db.collection("bankStatementEvents").doc(receiptId).get()).exists, false);
    assert.equal((await db.collection("bankStatementIdentities").doc(receiptId).get()).exists, false);
    const proof = await proveSyntheticPair(deposit, accountId, a, x);
    assert.equal((await proof.confirm()).status, "distinct_confirmed");
    assert.ok(await deposit.post());
    assert.equal((await syncInterStatement(async () => [x])).reconciledExisting, 1);
    assert.equal((await db.collection("bankStatementEvents").doc(receiptId).get()).get("linkedTransactionId"), deposit.ledger.id);
    assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 2);
  });
}

test("código de Cobrança recebida protege o intervalo antes da abertura da revisão do depósito", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao })]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  const held = await syncInterStatement(async () => [x]);
  assert.equal(held.pendingReview, 1);
  assert.equal(held.inserted, 0);
  assert.equal(await deposit.post(), null);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  assert.equal((await proof.confirm()).status, "distinct_confirmed");
  assert.ok(await deposit.post());
});

test("referência cruzada forte suspende o segundo recibo mesmo com o primeiro identificado", async (t) => {
  const { accountId } = await fixture(t);
  const first = await realDepositProducer(t, accountId, "-first");
  const second = await realDepositProducer(t, accountId, "-second", 6099);
  const rawX = movement({ codigoSolicitacao: first.codigoSolicitacao });
  const rawY = movement({ valor: 60.99, codigoSolicitacao: second.codigoSolicitacao, endToEndId: "E2222222222222222222222222222222" });
  const [a, b, x, y, mixed] = normalizeInterStatementEntries([
    movement(), movement({ valor: 60.99 }), rawX, rawY, { ...rawX, codigoAutenticacao: rawY.endToEndId },
  ]);
  assert.equal((await syncInterStatement(async () => [a, b])).inserted, 2);
  assert.equal(await first.post(), null);
  assert.equal(await second.post(), null);
  const pairX = await proveSyntheticPair(first, accountId, a, x);
  await pairX.confirm();
  const pairY = await proveSyntheticPair(second, accountId, b, y);
  const { decisionId } = await pairY.confirm();
  assert.equal((await syncInterStatement(async () => [mixed])).pendingReview, 1);
  const affected = await db.collection("interStatementCreditDecisions").doc(decisionId).get();
  assert.equal(affected.get("status"), "suspended");
  assert.deepEqual(affected.get("suspendedSides"), ["receipt"]);
  await syncInterStatement(async () => [x, b]);
  await assert.rejects(pairY.check(), { code: "INTER_CREDIT_PAIR_SUSPENDED" });
  assert.equal(await second.post(), null);
});

test("confirmação considera os aliases cumulativos antes de verificar a janela e confere a versão do recibo", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const full = movement({ codigoSolicitacao: deposit.codigoSolicitacao, codigoAutenticacao: "receipt-cumulative-b" });
  const [a, b, receipt, short, hidden] = normalizeInterStatementEntries([
    movement(), movement(), full, { ...full, codigoAutenticacao: undefined },
    { ...full, idTransacao: undefined, codigoSolicitacao: undefined, valor: 51 },
  ]);
  assert.equal((await syncInterStatement(async () => [a, b])).inserted, 2);
  assert.equal(await deposit.post(), null);
  const first = await proveSyntheticPair(deposit, accountId, a, receipt);
  await first.confirm();
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const actor = resolutionActor();
  const input = { batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, b.externalId) };
  await assert.rejects(resolveInterCreditCase(actor, input, proofBank(deposit, [b, short, hidden])),
    { code: "INTER_CREDIT_DISTINCTION_UNPROVEN" });

  const deps = proofBank(deposit, [b, short]);
  const preview = await resolveInterCreditCase(actor, input, deps);
  const receiptRef = interCreditReceiptRef("coala", accountId, deposit.ledger.id);
  const confirmation = { ...input, preview: preview.preview, reason: "Verificadas as duas ocorrências." };
  await assert.rejects(resolveInterCreditCase(actor, confirmation, {
    ...deps, list: async () => {
      // A versão da prova muda entre a consulta externa e a transação.
      await receiptRef.update({ touchedAt: Timestamp.now() });
      return [b, short];
    },
  }), { code: "INTER_CREDIT_PREVIEW_CHANGED" });
  const fresh = await resolveInterCreditCase(actor, input, deps);
  const confirmed = await resolveInterCreditCase(actor, { ...confirmation, preview: fresh.preview }, deps);
  assert.ok((await db.collection("interStatementCreditDecisions").doc(confirmed.decisionId).get())
    .get("depositEvidence.keys.codigoAutenticacao"));
});

test("a confirmação de outro par não reabre uma decisão suspensa do mesmo recibo", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, b, receipt, inconclusive] = normalizeInterStatementEntries([
    movement(), movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao }),
    movement({ codigoSolicitacao: deposit.codigoSolicitacao, idTransacao: undefined, endToEndId: "E3333333333333333333333333333333" }),
  ]);
  assert.equal((await syncInterStatement(async () => [a, b])).inserted, 2);
  assert.equal(await deposit.post(), null);
  const one = await proveSyntheticPair(deposit, accountId, a, receipt);
  await one.confirm();
  await syncInterStatement(async () => [inconclusive]);
  await assert.rejects(one.check(), { code: "INTER_CREDIT_PAIR_SUSPENDED" });
  const two = await proveSyntheticPair(deposit, accountId, b, receipt);
  assert.equal((await two.confirm()).status, "distinct_confirmed");
  await assert.rejects(one.check(), { code: "INTER_CREDIT_PAIR_SUSPENDED" });
  assert.equal(await deposit.post(), null);
  await syncInterStatement(async () => [receipt]);
  assert.equal((await one.check()).status, "distinct_confirmed");
});

test("falha no bloco de disputa preserva diário e bloqueia apenas as decisões afetadas até a retomada", async (t) => {
  const { accountId, state } = await fixture(t);
  const first = await realDepositProducer(t, accountId, "-first");
  const second = await realDepositProducer(t, accountId, "-second", 6099);
  const rawA = movement();
  const [a, b, x, y, wrong] = normalizeInterStatementEntries([
    rawA, movement({ valor: 60.99 }), movement({ codigoSolicitacao: first.codigoSolicitacao }),
    movement({ valor: 60.99, codigoSolicitacao: second.codigoSolicitacao }), { ...rawA, valor: 51 },
  ]);
  assert.equal((await syncInterStatement(async () => [a, b])).inserted, 2);
  assert.equal(await first.post(), null);
  assert.equal(await second.post(), null);
  const one = await proveSyntheticPair(first, accountId, a, x);
  const { decisionId } = await one.confirm();
  const two = await proveSyntheticPair(second, accountId, b, y);
  await two.confirm();

  const transactionPrototype = await db.runTransaction(async (transaction) => Object.getPrototypeOf(transaction), { readOnly: true });
  const update = transactionPrototype.update;
  const fault = t.mock.method(transactionPrototype, "update", function (ref, patch, ...args) {
    if (ref.path === `interStatementCreditDecisions/${decisionId}` && patch?.status === "disputed") {
      throw new Error("falha sintética ao materializar a disputa");
    }
    return update.call(this, ref, patch, ...args);
  });
  let initialRange;
  let rejected;
  try {
    rejected = await syncInterStatement(async (...range) => { initialRange = range; return [wrong]; });
  } finally {
    fault.mock.restore();
  }
  assert.equal(rejected.failed, 1);
  const interrupted = await state.get();
  assert.equal(interrupted.get("activeAttempt"), null);
  assert.equal(interrupted.get("creditValidation.phase"), "applying");
  assert.equal((await db.collection("interStatementCreditDecisions").doc(decisionId).get()).get("status"), "confirmed");
  await assert.rejects(one.check(), { code: "INTER_CREDIT_STATEMENT_SYNC_BUSY" });
  assert.equal(await first.post(), null);
  assert.ok(await second.post());

  let resumedRange;
  await syncInterStatement(async (...range) => { resumedRange = range; return [a]; });
  assert.deepEqual(resumedRange, initialRange);
  assert.equal((await state.get()).get("creditValidation"), undefined);
  await assert.rejects(one.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  assert.equal(await first.post(), null);
});

test("falha no primeiro lote suspende a prova anterior quando a reconsulta omite a contradição", async (t) => {
  const { accountId, state } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const raw = movement();
  const [a, x, wrong] = normalizeInterStatementEntries([
    raw, movement({ codigoSolicitacao: deposit.codigoSolicitacao }), { ...raw, valor: 51 },
  ]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  const { decisionId } = await proof.confirm();
  const decision = db.collection("interStatementCreditDecisions").doc(decisionId);

  const transactionPrototype = await db.runTransaction(async (transaction) => Object.getPrototypeOf(transaction), { readOnly: true });
  const set = transactionPrototype.set;
  const fault = t.mock.method(transactionPrototype, "set", function (ref, data, ...args) {
    if (data?.kind === "credit_window_observation") throw new Error("falha sintética na primeira gravação do diário");
    return set.call(this, ref, data, ...args);
  });
  try {
    assert.equal((await syncInterStatement(async () => [wrong])).failed, 1);
  } finally {
    fault.mock.restore();
  }
  assert.equal((await state.get()).get("creditValidation.phase"), "reading");
  assert.equal((await decision.get()).get("status"), "confirmed");
  assert.equal(await deposit.post(), null);
  await syncInterStatement(async () => [x]);
  assert.equal((await state.get()).get("creditValidation"), undefined);
  assert.deepEqual((await decision.get()).get("suspendedSides"), ["statement"]);
  assert.equal(await deposit.post(), null);

  assert.equal((await syncInterStatement(async () => [a])).alreadyRegistered, 1);
  assert.equal((await decision.get()).get("status"), "confirmed");
  assert.ok(await deposit.post());
});

test("retomada paginada de diário parcial descarta confirmações antigas sem apagar contradições", async (t) => {
  const { accountId, state } = await fixture(t);
  const first = await realDepositProducer(t, accountId, "-first");
  const second = await realDepositProducer(t, accountId, "-second", 6099);
  const [a, b, x, y] = normalizeInterStatementEntries([
    movement(), movement({ valor: 60.99 }), movement({ codigoSolicitacao: first.codigoSolicitacao }),
    movement({ valor: 60.99, codigoSolicitacao: second.codigoSolicitacao }),
  ]);
  assert.equal((await syncInterStatement(async () => [a, b])).inserted, 2);
  assert.equal(await first.post(), null);
  assert.equal(await second.post(), null);
  const one = await proveSyntheticPair(first, accountId, a, x);
  const two = await proveSyntheticPair(second, accountId, b, y);
  const pairA = { id: (await one.confirm()).decisionId,
    statementId: interStatementTransactionDocumentId(accountId, a.externalId), depositId: first.ledger.id };
  const pairB = { id: (await two.confirm()).decisionId,
    statementId: interStatementTransactionDocumentId(accountId, b.externalId), depositId: second.ledger.id };
  const fillers = Array.from({ length: 124 }, () => ({
    statementId: randomUUID(), depositId: `cash_deposit_inter_${randomUUID()}`,
  }));
  const writes = db.batch();
  const pageRecords = fillers.map(({ statementId, depositId }, index) => {
    const decision = interCreditDecisionRef(accountId, statementId, depositId);
    writes.create(decision, { accountId, workspaceId: "coala", statementOccurrenceId: statementId, depositOccurrenceId: depositId,
      status: index === 0 ? "disputed" : "confirmed", suspendedSides: [] });
    return { id: decision.id, statementId, depositId, sides: { receipt: index === 1 ? "contradictory" : "consistent" } };
  });
  await writes.commit();
  const { stageInterCreditWindow } = await import("../../src/features/financial/inter-credit-window.server.ts");
  const begin = Date.now();
  const attempt = await beginStatementAttempt(accountId, false, begin, begin, true);
  assert.ok(attempt?.creditValidation);
  const transactionPrototype = await db.runTransaction(async (transaction) => Object.getPrototypeOf(transaction), { readOnly: true });
  const set = transactionPrototype.set;
  const truncated = t.mock.method(transactionPrototype, "set", function (ref, data, ...args) {
    if (data?.kind === "credit_window_observation" && data.id === pairA.id) throw new Error("falha sintética no 126º registro");
    return set.call(this, ref, data, ...args);
  });
  try {
    await assert.rejects(stageInterCreditWindow(accountId, attempt.id, attempt.creditValidation, [
      ...pageRecords, { ...pairB, sides: { receipt: "consistent" } }, { ...pairA, sides: { statement: "contradictory" } },
    ]), /126º registro/);
  } finally {
    truncated.mock.restore();
  }
  await finishStatementAttempt(attempt, null, {}, { reason: "coala_internal", retryable: false });
  const journal = db.collection("interStatementCreditControl").where("accountId", "==", accountId).where("kind", "==", "credit_window_observation");
  assert.equal((await journal.get()).size, 125);
  assert.equal((await state.get()).get("creditValidation.phase"), "reading");
  assert.equal(await first.post(), null);

  const update = transactionPrototype.update;
  const interrupted = t.mock.method(transactionPrototype, "update", function (ref, patch, ...args) {
    if (ref.path === state.path && patch?.["creditValidation.recoveryCursor"] === null) {
      throw new Error("falha sintética na última página da proteção");
    }
    return update.call(this, ref, patch, ...args);
  });
  try {
    let consulted = false;
    const retry = await syncInterStatement(async () => { consulted = true; return [b, x]; });
    assert.equal(retry.status, "outdated");
    assert.equal(consulted, false);
  } finally {
    interrupted.mock.restore();
  }
  assert.equal(typeof (await state.get()).get("creditValidation.recoveryCursor"), "string");
  assert.equal((await journal.get()).size, 125);
  assert.equal(await second.post(), null);

  await syncInterStatement(async () => [b, x]);
  assert.equal((await state.get()).get("creditValidation"), undefined);
  assert.equal((await journal.get()).empty, true);
  const decisions = db.collection("interStatementCreditDecisions");
  assert.equal((await decisions.doc(pageRecords[0].id).get()).get("status"), "disputed");
  assert.equal((await decisions.doc(pageRecords[1].id).get()).get("status"), "disputed");
  assert.deepEqual((await decisions.doc(pageRecords[2].id).get()).get("suspendedSides"), ["receipt", "statement"]);
  assert.deepEqual((await decisions.doc(pairA.id).get()).get("suspendedSides"), ["statement"]);
  assert.deepEqual((await decisions.doc(pairB.id).get()).get("suspendedSides"), ["receipt"]);
  assert.equal(await first.post(), null);
  assert.equal(await second.post(), null);

  await syncInterStatement(async () => [a, y]);
  assert.ok(await first.post());
  assert.ok(await second.post());
});

test("expiração não libera decisões antes de a janela interrompida ser relida", async (t) => {
  const { accountId, state } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao })]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  await proof.confirm();
  const before = Date.now() - 600_000;
  const abandoned = await beginStatementAttempt(accountId, false, before, before, true);
  assert.ok(abandoned);
  await state.update({ reviewSample: { items: [], unsampled: 1 } });
  assert.equal(await beginStatementAttempt(accountId, false), null);
  assert.equal((await state.get()).get("reviewSample"), null);
  assert.equal((await state.get()).get("activeAttempt"), null);
  assert.equal((await state.get()).get("creditValidation.phase"), "reading");
  assert.equal(await deposit.post(), null);

  let resumed;
  await syncInterStatement(async (startDate, endDate) => { resumed = { startDate, endDate }; return [a, x]; });
  assert.deepEqual(resumed, abandoned.range);
  assert.equal((await state.get()).get("creditValidation"), undefined);
  assert.ok(await deposit.post());
});

for (const timing of ["during-preview", "during-confirmation", "between"]) {
  test(`janela concluída ${timing} invalida a prova anterior mesmo sem alterar os documentos do par`, async (t) => {
    const { accountId, state } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const raw = movement();
    const [a, x, wrong] = normalizeInterStatementEntries([
      raw, movement({ codigoSolicitacao: deposit.codigoSolicitacao }), { ...raw, valor: 51 },
    ]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    assert.equal(await deposit.post(), null);
    const statementId = interStatementTransactionDocumentId(accountId, a.externalId);
    const actor = resolutionActor();
    const input = { batchId: deposit.batchId, statementId };
    const refs = [db.collection("bankStatementEvents").doc(statementId), db.collection("transactions").doc(statementId), deposit.charge];
    const before = await Promise.all(refs.map(async (ref) => (await ref.get()).updateTime));
    const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
    const deps = proofBank(deposit, [a, x]);
    const finishWindow = async () => {
      const finished = await syncInterStatement(async () => [wrong]);
      assert.equal(finished.pendingReview, 1);
      assert.equal((await state.get()).get("activeAttempt"), null);
    };
    const stale = { ...deps, list: async () => { await finishWindow(); return [a, x]; } };
    if (timing === "during-preview") {
      // An absent state document is itself a version. The new window creates it.
      await state.delete();
      await assert.rejects(resolveInterCreditCase(actor, input, stale), { code: "INTER_CREDIT_PREVIEW_CHANGED" });
    } else {
      const preview = await resolveInterCreditCase(actor, input, deps);
      if (timing === "between") await finishWindow();
      await assert.rejects(resolveInterCreditCase(actor, {
        ...input, preview: preview.preview, reason: "Ocorrências confrontadas pelo operador.",
      }, timing === "during-confirmation" ? stale : deps), { code: "INTER_CREDIT_PREVIEW_CHANGED" });
    }
    assert.deepEqual(await Promise.all(refs.map(async (ref) => (await ref.get()).updateTime)), before);
    assert.equal((await db.collection("interStatementCreditDecisions").where("accountId", "==", accountId).get()).empty, true);
    assert.equal(await deposit.post(), null);
  });
}

test("par histórico suspenso na recuperação pode ser revalidado por novo atestado e autorização explícita", async (t) => {
  const { accountId, state } = await fixture(t);
  const historicalDay = "2026-06-02";
  const today = statementLocalDate(Date.now());
  assert.ok(today > historicalDay);
  const deposit = await realDepositProducer(t, accountId, "-historical", 5099, historicalDay);
  const raw = movement({ dataEntrada: historicalDay });
  const [a, x] = normalizeInterStatementEntries([
    raw, movement({ dataEntrada: historicalDay, codigoSolicitacao: deposit.codigoSolicitacao }),
  ]);
  await state.set({ accountId, lastObservedThrough: today, pendingRanges: [{ startDate: historicalDay, endDate: historicalDay }] });
  assert.equal((await syncInterStatement(async (start, end) => {
    assert.equal(start, historicalDay);
    assert.equal(end, historicalDay);
    return [a];
  })).inserted, 1);
  assert.equal(await deposit.post(), null);
  const initial = await proveSyntheticPair(deposit, accountId, a, x);
  const { decisionId } = await initial.confirm();
  const decision = db.collection("interStatementCreditDecisions").doc(decisionId);
  const original = (await decision.get()).data();
  const statementId = interStatementTransactionDocumentId(accountId, a.externalId);
  const originalLedger = db.collection("transactions").doc(statementId);
  const ledgerBefore = (await originalLedger.get()).data();

  await state.update({ pendingRanges: [], lastObservedThrough: today });
  await syncInterStatement(async (start, end) => {
    assert.ok(start > historicalDay && end >= start);
    throw new Error("falha sintética em uma janela atual");
  });
  await syncInterStatement(async (start, end) => {
    assert.ok(start > historicalDay && end >= start);
    return [];
  });
  assert.deepEqual((await decision.get()).get("recoverySuspendedSides"), ["receipt", "statement"]);
  assert.equal(await deposit.post(), null);

  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const actor = resolutionActor({ decoded: { uid: "operator-revalidating" }, authenticatedActor: { uid: "operator-revalidating" } });
  const input = { batchId: deposit.batchId, statementId };
  await assert.rejects(resolveInterCreditCase(actor, input, proofBank(deposit, [a])), { code: "INTER_CREDIT_DISTINCTION_UNPROVEN" });
  const deps = {
    ...proofBank(deposit, [a, x]),
    list: async (start, end) => {
      assert.equal(start, historicalDay);
      assert.equal(end, historicalDay);
      return [a, x];
    },
  };
  const preview = await resolveInterCreditCase(actor, input, deps);
  assert.equal(preview.status, "ready_to_confirm_distinct");
  assert.equal(preview.revalidation, true);
  assert.equal((await decision.get()).get("status"), "suspended");
  assert.equal(await deposit.post(), null);
  const reason = "Novas provas bancárias verificadas para os dois créditos.";
  await assert.rejects(resolveInterCreditCase(actor, { ...input, preview: preview.preview, reason }, deps),
    { code: "INTER_CREDIT_PREVIEW_CHANGED" });
  const fresh = await resolveInterCreditCase(actor, input, deps);
  const explicit = { ...input, preview: fresh.preview, reason };
  const confirmed = await resolveInterCreditCase(actor, explicit, deps);
  assert.ok(confirmed.revalidationId);
  assert.equal((await resolveInterCreditCase(actor, explicit, deps)).revalidationId, confirmed.revalidationId);
  const after = (await decision.get()).data();
  for (const key of ["reason", "actorId", "effectiveActorId", "confirmedAt", "preview", "statementEvidence", "depositEvidence"]) {
    assert.deepEqual(after[key], original[key]);
  }
  const attestation = (await db.collection("interStatementCreditDecisions").doc(confirmed.revalidationId).get()).data();
  assert.equal(attestation.decisionId, decisionId);
  assert.equal(attestation.actorId, actor.decoded.uid);
  assert.equal(attestation.effectiveActorId, actor.decoded.uid);
  assert.equal(attestation.reason, explicit.reason);
  assert.deepEqual(attestation.recoveredSides, ["receipt", "statement"]);
  assert.deepEqual((await originalLedger.get()).data(), ledgerBefore);
  assert.ok(await deposit.post());

  const [contradictory] = normalizeInterStatementEntries([{ ...raw, valor: 51 }]);
  await state.update({ pendingRanges: [{ startDate: historicalDay, endDate: historicalDay }], lastAttemptKind: "regular" });
  assert.equal((await syncInterStatement(async () => [contradictory])).pendingReview, 1);
  await assert.rejects(resolveInterCreditCase(actor, explicit, deps), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  assert.deepEqual((await db.collection("interStatementCreditDecisions").doc(confirmed.revalidationId).get()).data(), attestation);
});

test("recibo de Cobrança ainda emitida aguarda a consulta ativa sem virar receita", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao })]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  await Promise.all([
    deposit.charge.update({ status: "issued", situacao: "A_RECEBER", valorTotalRecebidoCents: null }),
    deposit.batchRef.update({ status: "issued" }),
  ]);
  const held = await syncInterStatement(async () => [x]);
  assert.equal(held.inserted, 0);
  assert.equal(held.pendingReview, 1);
  assert.equal((await db.collection("bankStatementEvents").where("accountId", "==", accountId).get()).size, 1);
  await resumePaidDepositFromRoute(t, deposit, { posted: false });
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  await proof.confirm();
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [x])).reconciledExisting, 1);
});

test("contradição exclusiva de A preserva B quando ambos têm decisão com o mesmo recibo", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const rawA = movement();
  const [a, b, x, wrong] = normalizeInterStatementEntries([
    rawA, movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao }), { ...rawA, valor: 51 },
  ]);
  assert.equal((await syncInterStatement(async () => [a, b])).inserted, 2);
  assert.equal(await deposit.post(), null);
  const pairA = await proveSyntheticPair(deposit, accountId, a, x);
  const decisionA = await pairA.confirm();
  const pairB = await proveSyntheticPair(deposit, accountId, b, x);
  const decisionB = await pairB.confirm();
  assert.equal((await syncInterStatement(async () => [wrong])).pendingReview, 1);
  await assert.rejects(pairA.check(), { code: "INTER_CREDIT_RECEIPT_DISPUTED" });
  assert.equal((await pairB.check()).status, "distinct_confirmed");
  assert.equal((await db.collection("interStatementCreditDecisions").doc(decisionA.decisionId).get()).get("status"), "disputed");
  assert.equal((await db.collection("interStatementCreditDecisions").doc(decisionB.decisionId).get()).get("status"), "confirmed");
  const replay = await syncInterStatement(async () => [b]);
  assert.equal(replay.alreadyRegistered, 1);
  assert.equal(replay.pendingReview, 0);
  assert.equal(await deposit.post(), null);
});

test("contradição posterior por alias enriquecido disputa o par original", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const rawA = movement();
  const alias = "E2222222222222222222222222222222";
  const [a, x, enriched, wrong] = normalizeInterStatementEntries([
    rawA, movement({ codigoSolicitacao: deposit.codigoSolicitacao }), { ...rawA, endToEndId: alias },
    { ...rawA, idTransacao: undefined, endToEndId: alias, valor: 51 },
  ]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const pair = await proveSyntheticPair(deposit, accountId, a, x);
  const confirmed = await pair.confirm();
  assert.equal((await syncInterStatement(async () => [enriched])).updated, 1);
  const decision = db.collection("interStatementCreditDecisions").doc(confirmed.decisionId);
  assert.equal((await decision.get()).get("statementEvidence.identity.endToEndId"), undefined);
  assert.equal((await syncInterStatement(async () => [wrong])).pendingReview, 1);
  assert.equal((await decision.get()).get("status"), "disputed");
  assert.equal(await deposit.post(), null);
});

test("recibo sem referência forte comum suspende e pode restabelecer a decisão por prova original", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x, incomplete] = normalizeInterStatementEntries([
    movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao }),
    movement({ idTransacao: undefined, codigoSolicitacao: deposit.codigoSolicitacao, endToEndId: "E3333333333333333333333333333333" }),
  ]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const pair = await proveSyntheticPair(deposit, accountId, a, x);
  const confirmed = await pair.confirm();
  const decision = db.collection("interStatementCreditDecisions").doc(confirmed.decisionId);
  assert.equal((await syncInterStatement(async () => [incomplete])).pendingReview, 1);
  assert.equal((await decision.get()).get("status"), "suspended");
  assert.deepEqual((await decision.get()).get("suspendedSides"), ["receipt"]);
  assert.equal(await deposit.post(), null);
  // A prova de A não substitui a observação do recibo.
  assert.equal((await syncInterStatement(async () => [a])).alreadyRegistered, 1);
  assert.equal((await decision.get()).get("status"), "suspended");
  assert.equal((await syncInterStatement(async () => [x])).pendingReview, 1);
  assert.equal((await decision.get()).get("status"), "confirmed");
  assert.ok(await deposit.post());
});

for (const reference of ["request", "crossed"]) {
  test(`enriquecimento de evento existente não incorpora referência ${reference === "request" ? "da Cobrança" : "cruzada"} de outro lançamento sem evento`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const raw = movement({ valor: 60 });
    const [a, enriched] = normalizeInterStatementEntries([raw, reference === "request"
      ? { ...raw, codigoSolicitacao: deposit.codigoSolicitacao } : { ...raw, codigoAutenticacao: "older-credit-crossed" }]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    if (reference === "request") assert.ok(await deposit.post());
    else {
      const historic = db.collection("transactions").doc();
      const data = { accountId, createdBy: "inter-reconciliation", sourceType: "cash_deposit_batch", type: "transfer_in",
        direction: "in", amount: 50.99, date: "2026-08-01", bankStatementData: { details: { endToEndId: " older-credit-crossed " } } };
      await db.runTransaction(async (transaction) => {
        transaction.create(historic, data);
        indexInterLedgerDocument(transaction, accountId, historic.id, data);
      });
    }
    const id = interStatementTransactionDocumentId(accountId, a.externalId);
    const ledger = db.collection("transactions").doc(id);
    const event = db.collection("bankStatementEvents").doc(id);
    const before = [(await ledger.get()).data(), (await event.get()).data()];
    const replay = await syncInterStatement(async () => [enriched]);
    assert.equal(replay.pendingReview, 1);
    assert.equal(replay.updated, 0);
    assert.deepEqual([(await ledger.get()).data(), (await event.get()).data()], before);
  });
}

for (const [field, value] of [["direction", "out"], ["type", "expense"], ["amount", 51], ["accountId", "other-account"]]) {
  test(`refresh revalida ${field} no lançamento do par confirmado`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao })]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    assert.equal(await deposit.post(), null);
    const pair = await proveSyntheticPair(deposit, accountId, a, x);
    assert.equal((await pair.confirm()).status, "distinct_confirmed");
    const statement = db.collection("transactions").doc(interStatementTransactionDocumentId(accountId, a.externalId));
    const original = (await statement.get()).get(field);
    await statement.update({ [field]: value });
    if (field === "type") await resumePaidDepositFromRoute(t, deposit, { posted: false });
    else assert.equal(await deposit.post(), null);
    assert.equal((await deposit.ledger.get()).exists, false);
    await statement.update({ [field]: original });
    assert.ok(await deposit.post());
  });
}

test("conta recriada bloqueia também a reimportação e o enriquecimento de crédito", async (t) => {
  const { accountId } = await fixture(t);
  const raw = movement();
  const [prior, enriched] = normalizeInterStatementEntries([raw, { ...raw, endToEndId: "E4444444444444444444444444444444" }]);
  assert.equal((await syncInterStatement(async () => [prior])).inserted, 1);
  const id = interStatementTransactionDocumentId(accountId, prior.externalId);
  const refs = [db.collection("bankStatementEvents").doc(id), db.collection("transactions").doc(id), interLedgerIndexRef(accountId, id)];
  const before = await Promise.all(refs.map(async (ref) => (await ref.get()).data()));
  const account = db.collection("bankAccounts").doc(accountId);
  await account.delete();
  await account.create({ name: accountName, workspaceId: "coala" });
  const direct = await registerEntry({ entry: enriched, accountId, accountName });
  assert.equal(direct.reason, "inter_credit_account_identity_unavailable");
  const result = await syncInterStatement(async () => [enriched]);
  assert.equal(result.pendingReview, 1);
  assert.equal(result.updated, 0);
  assert.deepEqual(await Promise.all(refs.map(async (ref) => (await ref.get()).data())), before);
});

for (const crossed of [false, true]) {
  test(`histórico sem evento impede confirmação com referência ${crossed ? "cruzada" : "tipada"}`, async (t) => {
    const { accountId } = await fixture(t);
    const deposit = await realDepositProducer(t, accountId);
    const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao,
      codigoAutenticacao: "indexed-historic-receipt" })]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    assert.equal(await deposit.post(), null);
    const old = db.collection("transactions").doc();
    const fields = crossed ? { details: { endToEndId: " indexed-historic-receipt	" } } : { codigoAutenticacao: "indexed-historic-receipt" };
    await old.create({ accountId, createdBy: "system:inter-statement", type: "revenue", direction: "in", amount: 50.99,
      importSource: "inter_api", date: "2026-01-01", bankStatementData: fields });
    await rebuildSyntheticIndex(accountId);
    const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
    await assert.rejects(resolveInterCreditCase(resolutionActor(), {
      batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, a.externalId),
    }, proofBank(deposit, [a, x])), { code: "INTER_CREDIT_HISTORY_OVERLAP" });
    assert.equal((await deposit.ledger.get()).exists, false);
    assert.equal((await old.get()).exists, true);
  });
}

test("refresh revalida histórico cruzado que surgiu depois da confirmação", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: deposit.codigoSolicitacao,
    codigoAutenticacao: "receipt-appeared-in-history" })]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await deposit.post(), null);
  const proof = await proveSyntheticPair(deposit, accountId, a, x);
  assert.equal((await proof.confirm()).status, "distinct_confirmed");
  const old = db.collection("transactions").doc();
  const original = { accountId, createdBy: "inter-reconciliation", type: "transfer_in", direction: "in", amount: 50.99,
    sourceType: "cash_deposit_batch", date: "2026-01-01", endToEndId: "receipt-appeared-in-history" };
  await db.runTransaction(async (transaction) => {
    transaction.create(old, original);
    indexInterLedgerDocument(transaction, accountId, old.id, original);
  });
  await resumePaidDepositFromRoute(t, deposit, { posted: false });
  assert.equal((await deposit.charge.get()).get("ledgerReviewReason"), "inter_credit_history_overlap");
  assert.equal((await deposit.ledger.get()).exists, false);
  assert.equal((await proof.check()).status, "distinct_confirmed");
  assert.deepEqual((await old.get()).data(), original);
});

test("vigésima confirmação cabe na ocorrência e a próxima não chega ao banco", async (t) => {
  const { accountId } = await fixture(t);
  const first = await realDepositProducer(t, accountId, "-first");
  const second = await realDepositProducer(t, accountId, "-second");
  const [a, x] = normalizeInterStatementEntries([movement(), movement({ codigoSolicitacao: first.codigoSolicitacao })]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await first.post(), null);
  assert.equal(await second.post(), null);
  const statementId = interStatementTransactionDocumentId(accountId, a.externalId);
  const posting = creditDocuments({ accountId, amount: a.amount, origin: "statement", occurrenceId: statementId }).posting;
  await posting.update({ decisionIds: Array.from({ length: 19 }, () => randomUUID()) });
  const proof = await proveSyntheticPair(first, accountId, a, x);
  assert.equal((await proof.confirm()).status, "distinct_confirmed");
  assert.equal((await posting.get()).get("decisionIds").length, 20);
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  await assert.rejects(resolveInterCreditCase(resolutionActor(), { batchId: second.batchId, statementId }, {
    list: async () => assert.fail("consulta após atingir o limite"), charge: async () => assert.fail("consulta após atingir o limite"),
  }), { code: "INTER_CREDIT_DECISION_CAPACITY" });
});

test("prévia não aceita lançamento sem prova do produtor ou conta sem workspace explícito", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const [a] = normalizeInterStatementEntries([movement()]);
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [a])).pendingReview, 1);
  const actor = resolutionActor();
  const input = { batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, a.externalId) };
  const deps = { list: async () => assert.fail("consulta fora da elegibilidade"), charge: async () => assert.fail("consulta fora da elegibilidade") };
  const account = db.collection("bankAccounts").doc(accountId);
  await account.update({ workspaceId: FieldValue.delete() });
  await assert.rejects(resolveInterCreditCase(actor, input, deps), { code: "INTER_CREDIT_ACCOUNT_UNAVAILABLE" });
  await account.update({ workspaceId: "coala" });
  await interLedgerIndexRef(accountId, deposit.ledger.id).update({ proof: FieldValue.delete() });
  await assert.rejects(resolveInterCreditCase(actor, input, deps), { code: "INTER_CREDIT_DEPOSIT_ORIGIN_UNPROVEN" });
});

test("créditos aguardam vínculo protegido e a recriação da conta não altera a âncora", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const account = db.collection("bankAccounts").doc(accountId);
  const coverage = interLedgerCoverageRef(accountId);
  const original = (await coverage.get()).get("accountIdentity");
  const [a, b] = normalizeInterStatementEntries([movement(), movement()]);
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [a])).pendingReview, 1);
  const chargeBefore = (await deposit.charge.get()).data();
  const batchBefore = (await deposit.batchRef.get()).data();
  const transactionBefore = (await deposit.ledger.get()).data();
  const { listInterCreditCases } = await import("../../src/features/financial/inter-credit-decisions.server.ts");

  await coverage.update({ accountIdentity: FieldValue.delete() });
  assert.equal((await verifyInterLedgerIndex(accountId)).identityMatches, false);
  assert.equal((await syncInterStatement(async () => [b])).pendingReview, 1);
  await assert.rejects(deposit.post(), /vínculo protegido/);
  await assert.rejects(listInterCreditCases(resolutionActor(), deposit.batchId), { code: "INTER_CREDIT_ACCOUNT_UNAVAILABLE" });
  assert.equal((await sealInterLedgerIndex(accountId)).identityMatches, true);

  await account.delete();
  await account.create({ name: accountName, workspaceId: "coala" });
  assert.deepEqual((await coverage.get()).get("accountIdentity"), original);
  assert.equal((await sealInterLedgerIndex(accountId)).identityMatches, false);
  assert.equal((await syncInterStatement(async () => [b])).pendingReview, 1);
  await assert.rejects(deposit.post(), /vínculo protegido/);
  await assert.rejects(listInterCreditCases(resolutionActor(), deposit.batchId), { code: "INTER_CREDIT_ACCOUNT_UNAVAILABLE" });
  assert.deepEqual((await deposit.charge.get()).data(), chargeBefore);
  assert.deepEqual((await deposit.batchRef.get()).data(), batchBefore);
  assert.deepEqual((await deposit.ledger.get()).data(), transactionBefore);
});

test("a próxima decisão reusa o alias cumulativo guardado no posting do extrato", async (t) => {
  const { accountId } = await fixture(t);
  const first = await realDepositProducer(t, accountId, "-first");
  const second = await realDepositProducer(t, accountId, "-second");
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const rawA = movement();
  const [a, expanded, x, y, conflict] = normalizeInterStatementEntries([
    rawA, { ...rawA, codigoAutenticacao: "protected-cumulative-alias" },
    movement({ codigoSolicitacao: first.codigoSolicitacao }), movement({ codigoSolicitacao: second.codigoSolicitacao }),
    movement({ codigoSolicitacao: second.codigoSolicitacao, identificador: "protected-cumulative-alias" }),
  ]);
  assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
  assert.equal(await first.post(), null);
  assert.equal(await second.post(), null);
  const actor = resolutionActor();
  const statementId = interStatementTransactionDocumentId(accountId, a.externalId);
  const reason = "Conferidos os créditos separados no banco.";
  const pair = { batchId: first.batchId, statementId };
  const deps = proofBank(first, [expanded, x]);
  const preview = await resolveInterCreditCase(actor, pair, deps);
  const one = await resolveInterCreditCase(actor, { ...pair, preview: preview.preview, reason }, deps);
  const next = { batchId: second.batchId, statementId };

  await assert.rejects(resolveInterCreditCase(actor, next, proofBank(second, [a, conflict])),
    { code: "INTER_CREDIT_DISTINCTION_UNPROVEN" });
  const nextDeps = proofBank(second, [a, y]);
  const nextPreview = await resolveInterCreditCase(actor, next, nextDeps);
  const two = await resolveInterCreditCase(actor, { ...next, preview: nextPreview.preview, reason }, nextDeps);
  const stored = await db.collection("interStatementCreditDecisions").doc(two.decisionId).get();
  assert.ok(stored.get("statementEvidence.keys.codigoAutenticacao"));
  assert.equal((await db.collection("interStatementCreditDecisions").doc(one.decisionId).get())
    .get("statementEvidence.keys.codigoAutenticacao"), stored.get("statementEvidence.keys.codigoAutenticacao"));
});

for (const sharedRequestOnly of [true, false]) {
  test(`evidência inconclusiva por ${sharedRequestOnly ? "código da Cobrança" : "referências cruzadas de recibos"} suspende o par`, async (t) => {
    const { accountId } = await fixture(t);
    const first = await realDepositProducer(t, accountId, "-first");
    const second = await realDepositProducer(t, accountId, "-second");
    const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
    const rawX = movement({ endToEndId: "E1111111111111111111111111111111", codigoSolicitacao: first.codigoSolicitacao });
    const rawY = movement({ endToEndId: "E2222222222222222222222222222222", codigoSolicitacao: second.codigoSolicitacao });
    const [a, x, y, inconsistent] = normalizeInterStatementEntries([
      movement(), rawX, rawY, sharedRequestOnly
        ? movement({ codigoSolicitacao: first.codigoSolicitacao, endToEndId: "E3333333333333333333333333333333" })
        : movement({ codigoAutenticacao: rawX.idTransacao, identificador: rawY.endToEndId }),
    ]);
    assert.equal((await syncInterStatement(async () => [a])).inserted, 1);
    const actor = resolutionActor();
    const statementId = interStatementTransactionDocumentId(accountId, a.externalId);
    const reason = "Conferidos ambos os créditos no banco.";
    for (const [deposit, receipt] of [[first, x], [second, y]]) {
      assert.equal(await deposit.post(), null);
      const input = { batchId: deposit.batchId, statementId };
      const deps = proofBank(deposit, [a, receipt]);
      const preview = await resolveInterCreditCase(actor, input, deps);
      assert.equal((await resolveInterCreditCase(actor, { ...input, preview: preview.preview, reason }, deps)).status, "distinct_confirmed");
    }
    const contradictory = await syncInterStatement(async () => [inconsistent]);
    assert.equal(contradictory.pendingReview, 1);
    assert.equal(contradictory.inserted, 0);
    for (const [deposit, receipt] of [[first, x], ...sharedRequestOnly ? [] : [[second, y]]]) {
      await assert.rejects(resolveInterCreditCase(actor, { batchId: deposit.batchId, statementId }, proofBank(deposit, [a, receipt])),
        { code: "INTER_CREDIT_PAIR_SUSPENDED" });
      assert.equal(await deposit.post(), null);
    }
    assert.equal((await db.collection("transactions").where("accountId", "==", accountId).get()).size, 1);
  });
}

test("referência histórica de outro tipo fora da janela impede prova do recibo", async (t) => {
  const { accountId } = await fixture(t);
  const deposit = await realDepositProducer(t, accountId);
  const { resolveInterCreditCase } = await import("../../src/features/financial/inter-credit-decisions.server.ts");
  const rawX = movement({ idTransacao: "historical-cross-value", codigoSolicitacao: deposit.codigoSolicitacao });
  const [a, x] = normalizeInterStatementEntries([movement(), rawX]);
  assert.ok(await deposit.post());
  assert.equal((await syncInterStatement(async () => [a])).pendingReview, 1);
  await db.collection("bankStatementEvents").doc(`${accountId}-historical-cross`).create({
    provider: "inter", accountId, direction: "in", amount: 50.99, date: "2026-08-11",
    bankReferences: ["other-id", "historical-cross-value"],
    bankStatementData: { idTransacao: "other-id", codigoAutenticacao: "historical-cross-value" },
    reconciliationMode: "statement_entry",
  });
  const input = { batchId: deposit.batchId, statementId: interStatementTransactionDocumentId(accountId, a.externalId) };
  await assert.rejects(resolveInterCreditCase(resolutionActor(), input, proofBank(deposit, [a, x])),
    { code: "INTER_CREDIT_DEPOSIT_ALREADY_BOOKED" });
});

test("crédito fracionário histórico não trava a carga e mantém os centavos adjacentes em análise", async (t) => {
  const { accountId } = await fixture(t);
  const ledger = db.collection("transactions").doc(`${accountId}-fractional-credit`);
  const initial = {
    accountId, createdBy: "inter-reconciliation", sourceType: "cash_deposit_batch", direction: "in", type: "transfer_in",
    amount: 50.991, date: movementDate,
  };
  await ledger.create(initial);
  await rebuildSyntheticIndex(accountId);
  const markers = await db.collection("interStatementCreditControl").where("accountId", "==", accountId)
    .where("kind", "==", "posting").get();
  assert.equal(markers.docs.filter((doc) => doc.get("uncertainAmount") === true).length, 2);
  const entries = normalizeInterStatementEntries([movement({ valor: 50.99 }), movement({ valor: 51 }), movement({ valor: 60 })]);
  const result = await syncInterStatement(async () => entries);
  assert.equal(result.pendingReview, 2);
  assert.equal(result.inserted, 1);
  assert.deepEqual((await ledger.get()).data(), initial);
});

test("diagnóstico de pendências distingue motivos, acompanha referências e não altera a conciliação", async t => {
  const context = await fixture(t);
  const raws = Array.from({ length: 9 }, () => movement());
  const records = [];
  for (const raw of raws) records.push(await seedLegacy(context, raw));
  await records[0].ledger.delete();
  await records[1].event.update({ linkedTransactionId: null });
  await records[2].event.update({ linkedTransactionId: "invalid/path" });
  await records[3].event.update({ reconciliationMode: "existing_statement_transaction" });
  await records[4].event.update({ externalTransactionId: null });
  await seedLegacy(context, { ...raws[5], descricao: "Outro evento sintético" });
  await records[6].event.update({ linkedTransactionId: false });
  await records[7].event.update({ linkedTransactionId: 0 });
  await records[8].event.update({ linkedTransactionId: "" });
  const entries = normalizeInterStatementEntries(raws);
  const expected = ["missing_transaction", "missing_link", "malformed_link", "legacy_statement_link",
    "missing_external_id", "events_distinct_pointers", "malformed_link", "malformed_link", "malformed_link"].sort();
  const snapshots = async () => Promise.all(records.map(async ({ ledger, event }) =>
    [(await ledger.get()).data(), (await event.get()).data()]));
  const before = await snapshots();
  let tokens;
  for (const batch of [entries, [...entries].reverse()]) {
    const result = await syncInterStatement(async () => batch);
    const history = await db.collection("interStatementSyncRuns").doc(result.runId).get();
    const sample = (await context.state.get()).get("reviewSample");
    assert.deepEqual(sample.items.map(item => item.detail).sort(), expected);
    assert.equal(sample.unsampled, 0);
    assert.equal(result.pendingReview, 9);
    assert.equal(result.failed + result.inserted + result.updated, 0);
    assert.deepEqual(history.get("reasons"), { invalid_ledger_pointer: 7, unproven_ledger_origin: 1, multiple_bank_events: 1 });
    assert.equal(history.get("reviewSample"), undefined);
    assert.equal(result.reviewSample, undefined);
    for (const item of sample.items) {
      assert.deepEqual(Object.keys(item).sort(), item.detail === "events_distinct_pointers"
        ? ["detail", "events", "reason", "seenInPreviousSample", "token"]
        : ["detail", "reason", "seenInPreviousSample", "token"]);
      assert.match(item.token, /^[0-9a-f]{32}$/);
      assert.equal(item.seenInPreviousSample, Boolean(tokens));
    }
    const current = sample.items.map(item => item.token).sort();
    assert.equal(new Set(current).size, 9);
    if (tokens) assert.deepEqual(current, tokens);
    tokens = current;
    assert.deepEqual(await snapshots(), before);
  }
  await syncInterStatement(async () => []);
  assert.equal((await context.state.get()).get("reviewSample"), null);
});

test("amostra de revisão limita o tamanho, separa contas e não usa dados de fallback", async () => {
  const { summarizeStatementReviews } = await import("../../src/features/financial/inter-statement-review.server.ts");
  const item = { externalId: "bank-v2-" + "1".repeat(40), detail: "different_account" };
  const first = summarizeStatementReviews("A", 1, [item], null);
  const second = summarizeStatementReviews("B", 1, [item], first);
  assert.notEqual(second.items[0].token, first.items[0].token);
  assert.equal(second.items[0].seenInPreviousSample, false);
  assert.equal(summarizeStatementReviews("A", 3, [{ ...item, externalId: "bank-" + "1".repeat(40) },
    { ...item, externalId: "fallback-" + "1".repeat(40) },
    { ...item, detail: "untrusted" }], null).items.length, 0);
  const capped = summarizeStatementReviews("A", 70, Array(70).fill(item), null);
  assert.equal(capped.items.length, 64);
  assert.equal(capped.unsampled, 6);
});

test("vínculos em revisão diferenciam conta, prova e ponteiros sem alterar os eventos", async t => {
  const ctx = await fixture(t);
  const raw = movement();
  const row = await seedLegacy(ctx, raw);
  const entries = normalizeInterStatementEntries([raw]);
  const inspect = async expected => {
    const before = await Promise.all([row.event.get(), row.ledger.get()]);
    const outcome = await syncInterStatement(async () => entries);
    assert.equal(outcome.pendingReview, 1);
    assert.equal(outcome.failed + outcome.inserted + outcome.updated, 0);
    const sample = (await ctx.state.get()).get("reviewSample");
    assert.deepEqual(sample.items.map(item => item.detail), [expected]);
    for (const snapshot of before) assert.deepEqual((await snapshot.ref.get()).data(), snapshot.data());
  };
  t.after(() => row.ledger.delete());
  for (const [accountId, detail] of [[FieldValue.delete(), "account_missing"], [false, "account_malformed"],
    [" " + ctx.accountId, "account_whitespace"], ["another", "different_account"]]) {
    await row.ledger.update({ accountId });
    await inspect(detail);
  }
  await row.ledger.update({ accountId: ctx.accountId });
  await row.event.update({ reconciliationMode: "existing_inter_ledger" });
  await inspect("index_absent");
  const index = interLedgerIndexRef(ctx.accountId, row.ledger.id);
  await index.set({ accountId: ctx.accountId });
  await inspect("proof_absent");
  await index.update({ proof: { origin: "other" } });
  await inspect("proof_invalid");
  await index.update({ proof: { origin: "inter_cash_deposit", settlementKeys: [] } });
  await inspect("proof_keys_missing");
  await index.update({ "proof.settlementKeys": ["unrelated"] });
  await inspect("proof_keys_mismatch");
  const other = await seedLegacy(ctx, { ...raw, descricao: "Segunda referência sintética" });
  await other.event.update({ linkedTransactionId: row.ledger.id });
  await inspect("events_same_pointer");
  await other.event.update({ linkedTransactionId: null });
  await inspect("events_unknown_pointer");
});

test("diagnóstico de conflitos confere alvos sem expor chaves e recusa mudança de evento ou de escopo", async t => {
  const { readStatementDiagnostic } = await import("../../src/features/financial/inter-statement-diagnostic.server.ts");
  const ctx = await fixture(t);
  const raw = movement();
  const first = await seedLegacy(ctx, raw);
  const other = await seedLegacy(ctx, { ...raw, descricao: "Conflito sintético" });
  const entries = normalizeInterStatementEntries([raw]);
  const result = await syncInterStatement(async () => entries);
  assert.equal(result.pendingReview, 1);
  const admin = { isDefaultAdmin: true, profileId: "demo", decoded: { isDefaultAdmin: true }, workspace_id: "coala" };
  const inspect = async expected => {
    const state = await ctx.state.get();
    const legacy = await readStatementDiagnostic(admin);
    assert.deepEqual(legacy.items, [{ reference: 1, detail: "events_distinct_pointers", repeated: false }]);
    const response = await readStatementDiagnostic(admin, true);
    assert.equal(response.available, true);
    assert.deepEqual(response.items, [{ reference: 1, detail: "events_distinct_pointers", repeated: false, conflict: expected }]);
    assert.deepEqual((await ctx.state.get()).data(), state.data());
    assert.equal(JSON.stringify(response).includes("inter_"), false);
  };
  const dates = Timestamp.now();
  await first.ledger.update({ date: dates });
  await other.ledger.update({ date: dates });
  const full = { targets: 2, existing: 2, reversed: 0, eligible: 2 };
  await inspect(full);
  await other.ledger.update({ reversed: true });
  await inspect({ ...full, reversed: 1, eligible: 1 });
  await other.ledger.update({ reversed: false, auditStatus: "reversed" });
  await inspect({ ...full, reversed: 1, eligible: 1 });
  await other.ledger.update({ auditStatus: "resolved", type: "transfer_out" });
  await inspect({ ...full, eligible: 1 });
  await other.ledger.update({ type: "revenue", date: Timestamp.fromMillis(0) });
  await inspect({ ...full, eligible: 1 });
  await other.ledger.update({ workspaceId: "elsewhere" });
  await inspect(null);
  await other.ledger.update({ workspaceId: "coala", accountId: "another" });
  await inspect(null);
  await other.ledger.delete();
  await inspect({ targets: 2, existing: 1, reversed: 0, eligible: 1 });
  await other.event.update({ linkedTransactionId: first.ledger.id });
  await inspect(null);
  await other.event.delete();
  await inspect(null);
  await ctx.state.update({ "reviewSample.items": [{ ...(await ctx.state.get()).get("reviewSample.items")[0], events: null }] });
  await inspect(null);
});

test("amostra de conflito limita chaves internas e não aceita grupos incompletos", async () => {
  const { checkedConflictEvents, summarizeStatementReviews } = await import("../../src/features/financial/inter-statement-review.server.ts");
  const events = Array.from({ length: 9 }, (_, i) => ({ key: "inter_" + String(i).repeat(48), seconds: 1, nanos: 0 }));
  assert.equal(checkedConflictEvents(events), null);
  assert.equal(checkedConflictEvents([events[0],events[0]]), null);
  assert.equal(checkedConflictEvents([events[0],{ ...events[1], key: "invalid" }]), null);
  const item = { externalId: "bank-v2-" + "a".repeat(40), detail: "events_distinct_pointers" };
  const state = summarizeStatementReviews("A", 2, [{...item, events: events.slice(0, 7)}, {...item, events: events.slice(7)}], null);
  assert.equal(state.items[0].events.length, 7);
  assert.equal(state.items[1].events, undefined);
});
