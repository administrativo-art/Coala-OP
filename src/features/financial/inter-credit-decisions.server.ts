import { createHash } from "node:crypto";
import { FieldPath, FieldValue, Timestamp } from "firebase-admin/firestore";
import { authenticatedActorId, type ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { interStatementTransactionDocumentId, listInterStatementEntries, statementIdentity, type InterStatementEntry } from "@/lib/integrations/inter/statements.server";
import { retrieveCobranca } from "@/lib/integrations/inter/cobrancas";
import { getInterCobrancaLedgerSettings, getInterEnvironment } from "@/lib/integrations/inter/config.server";
import { AppError } from "@/lib/observability";
import { resolveUnitAccess } from "@/lib/unit-access";
import { assertCashDepositBatchAccess } from "./cash-closures/access.server";
import { normalizeCashDepositBatch, type CashDepositBatch } from "./cash-deposits/types";
import { creditIdentity, creditKeys, creditLocatorKeys, readCanonicalCredit, readCumulativeStatementCreditIdentity, strictCreditCents, verifyCanonicalCredit, type InterCreditIdentity } from "./lib/inter-credit-identity";
import { MAX_INTER_CREDIT_DECISIONS, reserveInterCreditReceipt } from "./inter-credit-receipt.server";
import {
  configuredInterStatementAccount, creditDocuments, interCreditDecisionRef,
  interCreditReceiptRef, interLedgerIndexRef, proveCashDepositLedger,
  boundInterLedgerAccountWorkspace, checkInterCreditHistory, coverageReady, interCreditLedgerMatches, interLedgerCoverageRef,
} from "./inter-statement-ledger-index.server";

import { verifyDistinctInterRows } from "./lib/inter-credit-evidence";
import { interCreditWindowBlocks } from "./inter-credit-window.server";
import { interStatementStateRef } from "./inter-statement-run.server";
import { interCreditRecoveryEligible } from "./lib/inter-credit-pair";

const safeId = /^[a-zA-Z0-9_-]{1,200}$/;
const MAX_CASES = 20;
const statementOccurrenceIdPattern = /^inter_[a-f0-9]{48}$/;
const FIRST_STATEMENT_CASES_PAGE = "statement-cases-start";
const FINANCIAL_ACCOUNT = "inter_credit";
const control = () => financialDbAdmin.collection("interStatementCreditControl");
const batches = () => financialDbAdmin.collection("cashDepositBatches");
const charges = () => financialDbAdmin.collection("interCobrancas");
const events = () => financialDbAdmin.collection("bankStatementEvents");
type Reader = Pick<FirebaseFirestore.Transaction, "get">;
type BankDependencies = { list: typeof listInterStatementEntries; charge: typeof retrieveCobranca };
const bank: BankDependencies = { list: listInterStatementEntries, charge: retrieveCobranca };
type CaseInput = { batchId: string; statementId: string };

function fail(code: string, message: string, kind: "AUTHORIZATION" | "CONFLICT" | "NOT_FOUND" = "CONFLICT"): never {
  throw new AppError({ code, kind, safeMessage: message, reportable: false });
}

export function assertInterCreditScope(actor: ServerUserContext, batch?: CashDepositBatch) {
  const audits = actor.permissions.financial?.audits;
  if (actor.viewAs || authenticatedActorId(actor) !== actor.decoded.uid
    || (!actor.isDefaultAdmin && (!actor.permissions.financial?.view || !audits?.view || !audits.effectuate
      || !actor.permissions.financial?.cashDeposits?.view))
    || !resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits) {
    fail("INTER_CREDIT_SCOPE_FORBIDDEN", "A conciliação exige acesso efetivo à auditoria e ao extrato da conta inteira.", "AUTHORIZATION");
  }
  if (batch) {
    if (batch.workspaceId !== actor.workspace_id) fail("INTER_CREDIT_CASE_NOT_FOUND", "Ocorrência Inter indisponível.", "NOT_FOUND");
    try { assertCashDepositBatchAccess(actor, "view", batch); }
    catch { fail("INTER_CREDIT_SCOPE_FORBIDDEN", "O perfil não pode consultar todas as unidades do malote.", "AUTHORIZATION"); }
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function object(value: unknown): Record<string, string> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, string> : {};
}

function localDay(value: unknown) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Timestamp ? value.toDate() : typeof value === "string" ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem", dateStyle: "short" }).format(date) : "";
}

export async function loadInterCreditBatch(batchId: string, actor: ServerUserContext) {
  assertInterCreditScope(actor);
  const doc = await batches().doc(batchId).get();
  if (!doc.exists || doc.get("workspaceId") !== actor.workspace_id) {
    return fail("INTER_CREDIT_CASE_NOT_FOUND", "Ocorrência Inter indisponível.", "NOT_FOUND");
  }
  return normalizeCashDepositBatch({ ...doc.data(), id: doc.id } as CashDepositBatch);
}

async function depositContext(reader: Reader, actor: ServerUserContext, batchId: string) {
  assertInterCreditScope(actor);
  const accountId = configuredInterStatementAccount();
  const configuredDeposit = getInterCobrancaLedgerSettings();
  if (!safeId.test(accountId) || !configuredDeposit.enabled || getInterEnvironment() !== "production"
    || configuredDeposit.bankAccountId !== accountId) {
    fail("INTER_CREDIT_ACCOUNT_UNAVAILABLE", "A conta do extrato e a conta da Cobrança precisam coincidir.");
  }
  const batchDoc = await reader.get(batches().doc(batchId));
  if (!batchDoc.exists || batchDoc.get("workspaceId") !== actor.workspace_id) {
    fail("INTER_CREDIT_CASE_NOT_FOUND", "Ocorrência Inter indisponível.", "NOT_FOUND");
  }
  const batch = normalizeCashDepositBatch({ id: batchId, ...batchDoc.data() } as CashDepositBatch);
  assertInterCreditScope(actor, batch);
  const chargeId = batch.interCobrancaId;
  if (!chargeId || !safeId.test(chargeId)) fail("INTER_CREDIT_NO_CHARGE", "O malote não possui Cobrança Inter identificada.");
  const [charge, account, coverage] = await Promise.all([
    reader.get(charges().doc(chargeId)), reader.get(financialDbAdmin.collection("bankAccounts").doc(accountId)),
    reader.get(interLedgerCoverageRef(accountId)),
  ]);
  if (boundInterLedgerAccountWorkspace(account, coverage, accountId) !== actor.workspace_id || !coverageReady(coverage, accountId)) {
    fail("INTER_CREDIT_ACCOUNT_UNAVAILABLE", "A cobertura da conta do Inter está indisponível.");
  }
  const requestCode = charge.get("codigoSolicitacao");
  if (batch.status !== "paid" || charge.get("workspaceId") !== actor.workspace_id || charge.get("batchId") !== batchId
    || charge.get("status") !== "paid" || charge.get("situacao") !== "RECEBIDO" || charge.get("recebidoManual") !== false
    || !Number.isSafeInteger(batch.totalCents) || batch.totalCents <= 0 || charge.get("valorTotalRecebidoCents") !== batch.totalCents
    || typeof requestCode !== "string" || !requestCode.trim()) {
    fail("INTER_CREDIT_DEPOSIT_UNPROVEN", "O recebimento protegido da Cobrança está indisponível.");
  }
  const depositId = `cash_deposit_inter_${chargeId}`;
  const docs = creditDocuments({ accountId, amount: batch.totalCents / 100, occurrenceId: depositId, origin: "deposit" });
  const [posting, review, ledger, origin, receipt] = await Promise.all([
    reader.get(docs.posting), reader.get(docs.review), reader.get(financialDbAdmin.collection("transactions").doc(depositId)),
    reader.get(interLedgerIndexRef(accountId, depositId)), reader.get(interCreditReceiptRef(actor.workspace_id, accountId, depositId)),
  ]);
  const knownReceipt = readCanonicalCredit(receipt.get("evidence"));
  if (receipt.exists && (!knownReceipt || receipt.get("kind") !== "deposit_receipt" || receipt.get("accountId") !== accountId
    || receipt.get("workspaceId") !== actor.workspace_id || receipt.get("depositId") !== depositId
    || receipt.get("batchId") !== batchId || receipt.get("chargeId") !== chargeId
    || knownReceipt.amountCents !== batch.totalCents
    || knownReceipt.identity.codigoSolicitacao?.key !== creditIdentity(accountId, { codigoSolicitacao: requestCode.trim() }).codigoSolicitacao.key)) {
    fail("INTER_CREDIT_RECEIPT_UNPROVEN", "A prova cumulativa do recibo está indisponível.");
  }
  const posted = posting.exists && posting.get("kind") === "posting" && posting.get("accountId") === accountId
    && posting.get("scope") === docs.scope && posting.get("origin") === "deposit" && posting.get("occurrenceId") === depositId
    && ledger.exists && ledger.get("accountId") === accountId && ledger.get("interCobrancaId") === chargeId
    && ledger.get("sourceId") === batchId && charge.get("ledgerTransactionId") === depositId
    && strictCreditCents(ledger.get("amount")) === batch.totalCents;
  if (posted && (!localDay(ledger.get("date"))
    || !await proveCashDepositLedger(reader, accountId, depositId, ledger.data() ?? {}, origin.get("proof")))) {
    fail("INTER_CREDIT_DEPOSIT_ORIGIN_UNPROVEN", "O lançamento existente requer análise de origem antes da confirmação.");
  }
  const pending = !posting.exists && !ledger.exists && !charge.get("ledgerTransactionId") && review.get("kind") === "review"
    && review.get("status") === "pending" && review.get("accountId") === accountId && review.get("scope") === docs.scope
    && review.get("origin") === "deposit" && review.get("occurrenceId") === depositId;
  if (!posted && !pending) fail("INTER_CREDIT_DEPOSIT_STATE", "O depósito não tem uma contabilização ou pendência verificável.");
  return { accountId, batchId, chargeId, depositId, requestCode: requestCode.trim(), amountCents: batch.totalCents,
    unitIds: batch.kioskIds?.length ? batch.kioskIds : [batch.kioskId], posted, depositLedgerDate: localDay(ledger.get("date")), receipt, knownReceipt: knownReceipt ?? undefined, scope: docs.scope,
    snapshots: [batchDoc, charge, account, coverage, posting, review, ledger, origin, receipt] };
}

export async function listInterCreditCases(actor: ServerUserContext, batchId: string, cursor?: string) {
  const reader = { get: (ref: FirebaseFirestore.DocumentReference) => ref.get() } as Reader;
  const deposit = await depositContext(reader, actor, batchId);
  const storedPointers: unknown = deposit.receipt.get("decisionIds");
  const receiptPointers = Array.isArray(storedPointers) && storedPointers.length <= MAX_INTER_CREDIT_DECISIONS
    ? new Set(storedPointers.filter((value): value is string => typeof value === "string" && statementOccurrenceIdPattern.test(value)))
    : new Set<string>();
  function listedDecision(decision: FirebaseFirestore.DocumentSnapshot) {
    if (!receiptPointers.has(decision.id)) return null;
    const stored = decision.data();
    const statementId = stored?.statementOccurrenceId;
    if (!stored || typeof statementId !== "string" || !statementOccurrenceIdPattern.test(statementId)
      || stored.accountId !== deposit.accountId || stored.workspaceId !== actor.workspace_id || stored.batchId !== batchId
      || stored.scope !== deposit.scope || stored.chargeId !== deposit.chargeId || stored.depositOccurrenceId !== deposit.depositId
      || interCreditDecisionRef(deposit.accountId, statementId, deposit.depositId).id !== decision.id
      || !["suspended", "confirmed", "disputed"].includes(stored.status)) return null;
    const revalidation = interCreditRecoveryEligible({ status: stored.status, suspendedSides: stored.suspendedSides,
      recoverySuspendedSides: stored.recoverySuspendedSides });
    const evidence = readCanonicalCredit(stored.statementEvidence);
    if (!evidence || evidence.amountCents !== deposit.amountCents) return null;
    return {
      statementOccurrenceId: statementId, statementDate: evidence.date, status: stored.status,
      decisionId: decision.id, revalidation,
    };
  }

  const receiptDecisions = !cursor && receiptPointers.size
    ? await financialDbAdmin.getAll(...Array.from(receiptPointers, (id) =>
      financialDbAdmin.collection("interStatementCreditDecisions").doc(id))) : [];
  const receiptCases = receiptDecisions.flatMap((decision) => {
    const candidate = listedDecision(decision);
    return candidate ? [candidate] : [];
  });
  const remaining = MAX_CASES - receiptCases.length;
  let query = control().where("accountId", "==", deposit.accountId).where("scope", "==", deposit.scope)
    .where("origin", "==", "statement").where("kind", "==", deposit.posted ? "review" : "posting")
    .orderBy(FieldPath.documentId()).limit(remaining + 1);
  if (cursor && cursor !== FIRST_STATEMENT_CASES_PAGE) query = query.startAfter(cursor);
  const page = await query.get();
  const docs = page.docs.slice(0, remaining);
  const cases = docs.flatMap((doc) => {
    const statementId = doc.get("occurrenceId");
    return (!deposit.posted || doc.get("status") === "pending") && typeof statementId === "string"
      && statementOccurrenceIdPattern.test(statementId) ? [{ doc, statementId }] : [];
  });
  const decisions = cases.length ? await financialDbAdmin.getAll(...cases.map(({ statementId }) =>
    interCreditDecisionRef(deposit.accountId, statementId, deposit.depositId))) : [];
  return {
    batchId, depositOccurrenceId: deposit.depositId, amountCents: deposit.amountCents,
    cases: [...receiptCases, ...cases.flatMap(({ doc, statementId }, index) => {
      const decision = decisions[index];
      // Membership is determined by the protected pair, not by its changing
      // status. Never expose a decision missing from the scoped receipt.
      if (receiptPointers.has(decision.id) || decision.exists) return [];
      return [{
        statementOccurrenceId: statementId, statementDate: doc.get("statementDate") ?? null,
        status: deposit.posted ? "statement_pending" : "deposit_pending",
        decisionId: null,
      }];
    })],
    nextCursor: page.size > remaining ? docs.at(-1)?.id ?? FIRST_STATEMENT_CASES_PAGE : null,
  };
}

function snapshotRevision(doc: FirebaseFirestore.DocumentSnapshot) {
  return [doc.ref.path, doc.updateTime?.seconds ?? null, doc.updateTime?.nanoseconds ?? null];
}

async function readCase(reader: Reader, actor: ServerUserContext, input: CaseInput) {
  const deposit = await depositContext(reader, actor, input.batchId);
  const refs = creditDocuments({ accountId: deposit.accountId, amount: deposit.amountCents / 100,
    origin: "statement", occurrenceId: input.statementId });
  const [decision, statement, review, posting, syncState] = await Promise.all([
    reader.get(interCreditDecisionRef(deposit.accountId, input.statementId, deposit.depositId)),
    reader.get(events().doc(input.statementId)), reader.get(refs.review), reader.get(refs.posting),
    reader.get(interStatementStateRef(deposit.accountId)),
  ]);
  const stored = decision.data();
  const revalidation = Boolean(stored && interCreditRecoveryEligible({
    status: stored.status, suspendedSides: stored.suspendedSides, recoverySuspendedSides: stored.recoverySuspendedSides,
  }));
  const common = (doc: FirebaseFirestore.DocumentSnapshot) => doc.get("accountId") === deposit.accountId
    && doc.get("scope") === deposit.scope && doc.get("origin") === "statement" && doc.get("occurrenceId") === input.statementId;
  const pending = (deposit.posted || revalidation) && common(review) && review.get("kind") === "review" && review.get("status") === "pending"
    && !statement.exists && !posting.exists;
  const statementLedger = (!deposit.posted || revalidation) && statement.get("linkedTransactionId") === input.statementId
    ? await reader.get(financialDbAdmin.collection("transactions").doc(input.statementId)) : null;
  const recorded = (!deposit.posted || revalidation) && interCreditLedgerMatches(statementLedger?.data(), deposit.accountId, deposit.amountCents, "statement")
    && common(posting) && posting.get("kind") === "posting"
    && statement.get("provider") === "inter" && statement.get("accountId") === deposit.accountId
    && statement.get("direction") === "in" && strictCreditCents(statement.get("amount")) === deposit.amountCents
    && !["existing_inter_ledger", "approved_inter_receipt"].includes(String(statement.get("reconciliationMode")));
  const statementDate = recorded ? localDay(statement.get("date")) : localDay(review.get("statementDate"));
  if ((!decision.exists || revalidation) && ((!pending && !recorded) || !statementDate)) {
    fail("INTER_CREDIT_PAIR_INVALID", "O par não está pendente ou diverge do estado atual.");
  }
  const statementSources = pending ? [review] : [review, posting];
  const knownIdentity = readCumulativeStatementCreditIdentity(deposit.accountId, {
    event: statement.data(), auxiliaries: statementSources.map((source) => source.data()),
  });
  if ((!decision.exists || revalidation) && (!knownIdentity || !Object.keys(knownIdentity).length)) {
    fail("INTER_CREDIT_PAIR_INVALID", "A identidade protegida da ocorrência está em conflito.");
  }
  if (revalidation) {
    const originalStatement = readCanonicalCredit(stored?.statementEvidence);
    const originalDeposit = readCanonicalCredit(stored?.depositEvidence);
    if (stored?.workspaceId !== actor.workspace_id || stored.accountId !== deposit.accountId
      || stored.scope !== deposit.scope || stored.statementOccurrenceId !== input.statementId
      || stored.depositOccurrenceId !== deposit.depositId || stored.batchId !== deposit.batchId || stored.chargeId !== deposit.chargeId
      || !originalStatement || originalStatement.date !== statementDate
      || originalStatement.amountCents !== deposit.amountCents || !originalDeposit
      || !deposit.knownReceipt || !verifyCanonicalCredit(originalDeposit, deposit.knownReceipt)
      || !knownIdentity || !verifyCanonicalCredit(originalStatement, {
        date: statementDate, amountCents: deposit.amountCents, identity: knownIdentity,
      }) || !Array.isArray(deposit.receipt.get("decisionIds")) || !deposit.receipt.get("decisionIds").includes(decision.id)) {
      fail("INTER_CREDIT_PAIR_INVALID", "O par suspenso já não corresponde às ocorrências originalmente comprovadas.");
    }
  }
  const relatedIds = new Set<unknown>([
    ...statementSources.flatMap((source) => Array.isArray(source.get("decisionIds")) ? source.get("decisionIds") : []),
    ...(Array.isArray(statement.get("interCreditDecisionIds")) ? statement.get("interCreditDecisionIds") : []),
  ]);
  if (!decision.exists && (relatedIds.size >= MAX_INTER_CREDIT_DECISIONS
    || (Array.isArray(deposit.receipt.get("decisionIds")) && deposit.receipt.get("decisionIds").length >= MAX_INTER_CREDIT_DECISIONS))) {
    fail("INTER_CREDIT_DECISION_CAPACITY", "A ocorrência atingiu o limite de confirmações que podem ser verificadas integralmente.");
  }
  return {
    ...deposit, decision, statementDate, knownKeys: creditKeys(knownIdentity ?? {}), knownIdentity: knownIdentity ?? {},
    statementPosting: recorded ? posting.ref : null, statementReview: pending ? review.ref : null,
    resolvedReview: recorded && common(review) && review.get("resolvedEventId") === input.statementId,
    revalidation, syncState,
    versions: [...deposit.snapshots, decision, statement, review, posting, ...(statementLedger ? [statementLedger] : []), syncState]
      .map(snapshotRevision),
  };
}

async function assertDepositEvidenceNotSeparatelyBooked(
  reader: Reader, context: Awaited<ReturnType<typeof readCase>>, references: Record<string, string>,
) {
  const strongKeys = creditLocatorKeys(creditIdentity(context.accountId, references));
  const strong = Object.entries(references).filter(([type]) => type !== "codigoSolicitacao");
  const [pointers, legacy] = await Promise.all([
    Promise.all(strongKeys.map((key) => reader.get(financialDbAdmin.collection("bankStatementIdentities").doc(key)))),
    reader.get(events().where("accountId", "==", context.accountId)
      .where("bankReferences", "array-contains-any", [...new Set(strong.map(([, value]) => value))]).limit(8)),
  ]);
  if (legacy.size >= 8 || pointers.some((pointer) => pointer.exists
    && (pointer.get("accountId") !== context.accountId || pointer.get("pendingCreditId") !== undefined
      || typeof pointer.get("eventId") !== "string" || !safeId.test(pointer.get("eventId"))))) {
    fail("INTER_CREDIT_DEPOSIT_ALREADY_BOOKED", "O histórico da evidência da Cobrança está inconclusivo.");
  }
  const eventIds = [...new Set(pointers.map((pointer) => pointer.get("eventId")).filter((id): id is string =>
    typeof id === "string" && safeId.test(id)))];
  const stored = legacy.docs.filter((doc) => {
    const raw = doc.get("bankStatementData");
    const observed = statementIdentity(raw && typeof raw === "object" ? raw : {}, true).observed;
    const storedReferences = doc.get("bankReferences");
    const strongValues = Object.entries(observed).filter(([field]) => field !== "codigoSolicitacao").flatMap(([, values]) => values);
    return doc.get("provider") === "inter" && strong.some(([, value]) =>
      strongValues.includes(value) || (Array.isArray(storedReferences) && storedReferences.includes(value)
        && !observed.codigoSolicitacao?.includes(value)));
  });
  const current = [...new Map([...await Promise.all(eventIds.map((id) => reader.get(events().doc(id)))), ...stored]
    .map((doc) => [doc.id, doc] as const)).values()];
  if (current.some((event) => !event.exists || event.get("accountId") !== context.accountId
    || !context.posted || event.get("linkedTransactionId") !== context.depositId
    || !["existing_inter_ledger", "approved_inter_receipt"].includes(String(event.get("reconciliationMode"))))) {
    fail("INTER_CREDIT_DEPOSIT_ALREADY_BOOKED", "A evidência da Cobrança já aponta para outro registro de extrato.");
  }
}

async function assertIndexedCreditHistory(
  reader: Reader, context: Awaited<ReturnType<typeof readCase>>,
  statementId: string, proof: Pick<NonNullable<ReturnType<typeof verifyDistinctInterRows>>, "statementEvidence" | "depositEvidence">,
) {
  const [statement, deposit] = await Promise.all([
    checkInterCreditHistory(reader, context.accountId, proof.statementEvidence.identity, context.statementPosting ? statementId : undefined),
    checkInterCreditHistory(reader, context.accountId, proof.depositEvidence.identity, context.posted ? context.depositId : undefined),
  ]);
  if (statement === "incomplete" || deposit === "incomplete") {
    fail("INTER_CREDIT_HISTORY_UNAVAILABLE", "A cobertura histórica do índice do Inter está inconclusiva.");
  }
  if (statement === "overlap" || deposit === "overlap") {
    fail("INTER_CREDIT_HISTORY_OVERLAP", "Uma referência bancária já consta em outro lançamento da conta.");
  }
}

async function statementAliasPlan(
  transaction: FirebaseFirestore.Transaction, context: Awaited<ReturnType<typeof readCase>>,
  occurrenceId: string, identity: InterCreditIdentity,
) {
  const ids = creditLocatorKeys(identity);
  const refs = ids.map((id) => financialDbAdmin.collection("bankStatementIdentities").doc(id));
  const aliases = refs.length ? await transaction.getAll(...refs) : [];
  if (!refs.length || aliases.some((alias) => alias.exists && (alias.get("accountId") !== context.accountId
    || (context.statementReview ? alias.get("pendingCreditId") !== occurrenceId
      : alias.get("eventId") !== occurrenceId && !(context.resolvedReview && alias.get("pendingCreditId") === occurrenceId))))) {
    return fail("INTER_CREDIT_STATEMENT_IDENTITY_CONFLICT", "A referência bancária já pertence a outra ocorrência.");
  }
  return () => {
    for (const alias of aliases) if (!alias.exists) transaction.create(alias.ref, {
      accountId: context.accountId, ...(context.statementReview ? { pendingCreditId: occurrenceId } : { eventId: occurrenceId }),
    });
  };
}

function revalidationAttestationRef(decision: FirebaseFirestore.DocumentSnapshot, accountId: string, preview: string) {
  return decision.ref.parent.doc(interStatementTransactionDocumentId(accountId, JSON.stringify(["revalidation", decision.id, preview])));
}

async function assertDecisionReplay(
  reader: Reader, context: Awaited<ReturnType<typeof readCase>>, uid: string, input: { preview?: string; reason?: string },
) {
  const original = context.decision.data();
  if (!original || original.status !== "confirmed") fail("INTER_CREDIT_DECISION_CONFLICT", "O estado da confirmação do par mudou.");
  if (!Array.isArray(context.receipt.get("decisionIds")) || !context.receipt.get("decisionIds").includes(context.decision.id)) {
    fail("INTER_CREDIT_RECEIPT_UNPROVEN", "A confirmação não possui uma prova ativa para este depósito.");
  }
  if (!input.preview || (input.preview === original.preview && input.reason === original.reason && uid === original.actorId)) {
    return { proof: original, revalidationId: undefined };
  }
  const ref = revalidationAttestationRef(context.decision, context.accountId, input.preview);
  const attestation = original.lastRevalidationId === ref.id ? (await reader.get(ref)).data() : undefined;
  if (attestation?.kind !== "pair_revalidation" || attestation.decisionId !== context.decision.id
    || attestation.preview !== input.preview || attestation.reason !== input.reason || attestation.actorId !== uid) {
    fail("INTER_CREDIT_DECISION_CONFLICT", "Já existe uma confirmação protegida para este par.");
  }
  return { proof: attestation, revalidationId: ref.id };
}

function publicDecisionEvidence(proof: Record<string, unknown>) {
  const statement = object(proof.statementEvidence);
  const deposit = object(proof.depositEvidence);
  return { statementEvidence: { date: statement.date, fingerprint: statement.fingerprint },
    depositEvidence: { date: deposit.date, fingerprint: deposit.fingerprint } };
}

export async function resolveInterCreditCase(
  actor: ServerUserContext, input: CaseInput & { preview?: string; reason?: string }, deps: BankDependencies = bank,
) {
  const reader = { get: (ref: FirebaseFirestore.DocumentReference) => ref.get() } as Reader;
  const context = await readCase(reader, actor, input);
  const uid = authenticatedActorId(actor);
  const windowScope = { statementId: input.statementId, depositId: context.depositId };
  const status = context.decision.get("status");
  if (status === "disputed") fail("INTER_CREDIT_RECEIPT_DISPUTED", "A confirmação deste par está em disputa.");
  if (status === "suspended" && !context.revalidation) {
    fail("INTER_CREDIT_PAIR_SUSPENDED", "O par aguarda observação bancária compatível.");
  }
  if (await interCreditWindowBlocks(reader, context.accountId, windowScope, context.syncState)) {
    fail("INTER_CREDIT_STATEMENT_SYNC_BUSY", "Aguarde a conclusão da validação do extrato antes de confirmar.");
  }
  if (context.decision.exists && !context.revalidation) {
    const replay = await assertDecisionReplay(reader, context, uid, input);
    return { status: "distinct_confirmed", decisionId: context.decision.id, ...publicDecisionEvidence(replay.proof),
      ...(replay.revalidationId ? { revalidationId: replay.revalidationId } : {}) };
  }
  let evidence: ReturnType<typeof verifyDistinctInterRows>;
  try {
    const detail = await deps.charge(context.requestCode);
    const depositDate = localDay(detail.cobranca.dataSituacao);
    if (!depositDate || detail.cobranca.codigoSolicitacao !== context.requestCode || detail.cobranca.situacao !== "RECEBIDO"
      || strictCreditCents(detail.cobranca.valorTotalRecebido) !== context.amountCents
      || (context.posted && depositDate !== context.depositLedgerDate)) {
      return fail("INTER_CREDIT_DEPOSIT_UNPROVEN", "A consulta bancária não confirmou o recebimento da Cobrança.");
    }
    const dates = [context.statementDate, depositDate].sort();
    const age = (Date.parse(dates[1]) - Date.parse(dates[0])) / 86_400_000;
    if (!Number.isInteger(age) || age < 0 || age >= 90) {
      return fail("INTER_CREDIT_WINDOW_UNAVAILABLE", "A janela integral do extrato excede a cobertura desta consulta.");
    }
    const rows = await deps.list(dates[0], dates[1]);
    if (rows.some((entry) => entry.date && (entry.date < dates[0] || entry.date > dates[1]))) {
      return fail("INTER_CREDIT_WINDOW_UNAVAILABLE", "O banco respondeu fora da janela integral solicitada.");
    }
    evidence = verifyDistinctInterRows(context.accountId, { ...context, depositDate }, rows);
  } catch (error) {
    if (error instanceof AppError && ["INTER_CREDIT_DEPOSIT_UNPROVEN", "INTER_CREDIT_WINDOW_UNAVAILABLE"].includes(error.code)) throw error;
    throw new AppError({ code: "INTER_CREDIT_BANK_EVIDENCE_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL",
      safeMessage: "Não foi possível verificar as duas evidências bancárias.", reportable: false });
  }
  if (!evidence) return fail("INTER_CREDIT_DISTINCTION_UNPROVEN",
    "O extrato não demonstrou dois créditos distintos para este par.");
  const { depositReferences, ...proof } = evidence;
  await assertDepositEvidenceNotSeparatelyBooked(reader, context, depositReferences);
  await assertIndexedCreditHistory(reader, context, input.statementId, proof);
  const syncStateAfterBank = await reader.get(interStatementStateRef(context.accountId));
  if (await interCreditWindowBlocks(reader, context.accountId, windowScope, syncStateAfterBank)) {
    fail("INTER_CREDIT_STATEMENT_SYNC_BUSY", "Aguarde a conclusão da validação do extrato antes de confirmar.");
  }
  if (digest(snapshotRevision(syncStateAfterBank)) !== digest(snapshotRevision(context.syncState))) {
    fail("INTER_CREDIT_PREVIEW_CHANGED", "A sincronização do extrato mudou. Faça uma nova prévia.");
  }
  const preview = digest([uid, actor.workspace_id, input.batchId, input.statementId, context.revalidation, context.versions, proof]);
  const publicEvidence = publicDecisionEvidence(proof);
  if (!input.preview) return { status: "ready_to_confirm_distinct", preview, batchId: input.batchId,
    statementOccurrenceId: input.statementId, depositOccurrenceId: context.depositId, ...publicEvidence,
    amountCents: context.amountCents, ...(context.revalidation ? { revalidation: true } : {}) };
  if (input.preview !== preview || !input.reason) return fail("INTER_CREDIT_PREVIEW_CHANGED", "A evidência mudou. Faça uma nova prévia.");
  return financialDbAdmin.runTransaction(async (transaction) => {
    const current = await readCase(transaction, actor, input);
    if (await interCreditWindowBlocks(transaction, current.accountId, windowScope, current.syncState)) {
      return fail("INTER_CREDIT_STATEMENT_SYNC_BUSY", "Aguarde a conclusão da validação do extrato antes de confirmar.");
    }
    if (current.decision.exists && !current.revalidation) {
      const replay = await assertDecisionReplay(transaction, current, uid, input);
      return { status: "distinct_confirmed", decisionId: current.decision.id, ...publicDecisionEvidence(replay.proof),
        ...(replay.revalidationId ? { revalidationId: replay.revalidationId } : {}) };
    }
    if (digest(current.versions) !== digest(context.versions) || current.revalidation !== context.revalidation) {
      return fail("INTER_CREDIT_PREVIEW_CHANGED", "O estado mudou. Faça uma nova prévia.");
    }
    await assertDepositEvidenceNotSeparatelyBooked(transaction, current, depositReferences);
    await assertIndexedCreditHistory(transaction, current, input.statementId, proof);
    const assignAliases = await statementAliasPlan(transaction, current, input.statementId, proof.statementEvidence.identity);
    if (!await reserveInterCreditReceipt(transaction, {
      accountId: current.accountId, depositId: current.depositId, batchId: current.batchId, chargeId: current.chargeId,
      workspaceId: actor.workspace_id, decisionId: current.decision.id, posted: current.posted, evidence: proof.depositEvidence,
      statementEvidence: proof.statementEvidence,
    })) return fail("INTER_CREDIT_RECEIPT_CONFLICT", "A prova do recibo conflita com uma decisão ou ocorrência existente.");
    assignAliases();
    const statementSource = current.statementPosting ?? current.statementReview;
    if (statementSource) transaction.update(statementSource, {
      decisionIds: FieldValue.arrayUnion(current.decision.id), creditIdentity: proof.statementEvidence.identity,
      ...(current.statementReview ? { referenceKeys: creditKeys(proof.statementEvidence.identity) } : {}),
    });
    const recorded = {
      ...proof, workspaceId: actor.workspace_id, accountId: current.accountId, scope: current.scope,
      batchId: input.batchId, unitIds: current.unitIds, chargeId: current.chargeId, statementOccurrenceId: input.statementId,
      depositOccurrenceId: current.depositId, actorId: uid, effectiveActorId: actor.decoded.uid,
      profileId: actor.profileId ?? null, reason: input.reason, preview, confirmedAt: Timestamp.now(), source: FINANCIAL_ACCOUNT,
    };
    if (current.revalidation) {
      const attestation = revalidationAttestationRef(current.decision, current.accountId, preview);
      transaction.create(attestation, {
        ...recorded, kind: "pair_revalidation", decisionId: current.decision.id, recoveredSides: current.decision.get("suspendedSides"),
      });
      transaction.update(current.decision.ref, { status: "confirmed", suspendedSides: [], recoverySuspendedSides: [],
        lastRevalidationId: attestation.id, revalidatedAt: recorded.confirmedAt });
      return { status: "distinct_confirmed", decisionId: current.decision.id, revalidationId: attestation.id, ...publicEvidence };
    }
    transaction.create(current.decision.ref, { ...recorded, status: "confirmed", suspendedSides: [] });
    return { status: "distinct_confirmed", decisionId: current.decision.id, ...publicEvidence };
  });
}
