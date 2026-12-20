import { adjacentCreditCents } from "@/lib/integrations/inter/statement-money";
import { createHash } from "node:crypto";
import { FieldPath, FieldValue, Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import {
  interStatementTransactionDocumentId, statementReferenceText,
  statementIdentity, statementReferenceExternalId,
} from "@/lib/integrations/inter/statements.server";

import {
  combineCreditIdentity, creditIdentity, creditKeys, creditLocatorKeys, distinctCreditIdentity,
  readCanonicalCredit, readCreditIdentity, readCumulativeStatementCreditIdentity, strictCreditCents, verifyCanonicalCredit, type InterCreditIdentity,
} from "./lib/inter-credit-identity";

export const INTER_LEDGER_INDEX_VERSION = 5;
export const INTER_STATEMENT_ACTOR = "system:inter-statement";
const LEDGER_PAGE_SIZE = 125;
const REFERENCE_LIMIT = 125;
const SOURCES = ["bank-reconciliation", "inter-reconciliation", INTER_STATEMENT_ACTOR];

const index = () => financialDbAdmin.collection("interStatementLedgerIndex");
const ledgers = (accountId: string) => financialDbAdmin.collection("transactions")
  .where("accountId", "==", accountId).where("createdBy", "in", SOURCES);
const creditEvents = (accountId: string) => financialDbAdmin.collection("bankStatementEvents")
  .where("accountId", "==", accountId).where("provider", "==", "inter").where("direction", "==", "in");

export function configuredInterStatementAccount() {
  return process.env.INTER_STATEMENT_BANK_ACCOUNT_ID?.trim() || process.env.INTER_COBRANCA_BANK_ACCOUNT_ID?.trim() || "";
}

type CreditOrigin = "statement" | "deposit";
type CreditOccurrence = {
  accountId: string;
  amount: number;
  origin: CreditOrigin;
  occurrenceId: string;
  endToEndId?: string;
  reviewId?: string;
  statementDate?: string;
  references?: Record<string, string>;
  requestCode?: string;
  uncertainAmount?: true;
};

const creditControl = () => financialDbAdmin.collection("interStatementCreditControl");

export function interStatementCreditReviewRef(accountId: string, occurrenceId: string) {
  return creditControl().doc(interStatementTransactionDocumentId(accountId, `credit:review:statement:${occurrenceId}`));
}

export function creditDocuments(occurrence: CreditOccurrence) {
  const { accountId, amount, origin, occurrenceId, endToEndId } = occurrence;
  const cents = strictCreditCents(amount);
  if (cents === null) throw new Error("Valor fora do contrato de crédito Inter.");
  const scope = interStatementTransactionDocumentId(accountId, `credit:${cents}`);
  const idFor = (kind: "posting" | "review") =>
    interStatementTransactionDocumentId(accountId, `credit:${kind}:${origin}:${occurrenceId}${kind === "posting" && occurrence.uncertainAmount ? `:uncertain:${cents}` : ""}`);
  const endToEndKey = endToEndId && /^E[A-Za-z0-9]{20,40}$/.test(endToEndId)
    ? interStatementTransactionDocumentId(accountId, statementReferenceExternalId("endToEndId", endToEndId)) : null;
  return {
    scope, origin, posting: creditControl().doc(idFor("posting")),
    review: origin === "statement" ? interStatementCreditReviewRef(accountId, occurrence.reviewId ?? occurrenceId) : creditControl().doc(idFor("review")),
    guard: creditControl().doc(scope),
    data: { accountId, scope, origin, occurrenceId, endToEndKey, settlementVerified: endToEndKey !== null,
      ...(occurrence.uncertainAmount ? { uncertainAmount: true } : {}) },
  };
}

export function interCreditEvidenceKeys(accountId: string, references: Record<string, string>) {
  return creditKeys(creditIdentity(accountId, references));
}

function creditReviewKeys(occurrence: CreditOccurrence) {
  return interCreditEvidenceKeys(occurrence.accountId, occurrence.references ?? {});
}

export function interCreditDecisionRef(accountId: string, statementId: string, depositId: string) {
  return financialDbAdmin.collection("interStatementCreditDecisions")
    .doc(interStatementTransactionDocumentId(accountId, JSON.stringify([statementId, depositId])));
}

export function interCreditReceiptRef(workspaceId: string, accountId: string, depositId: string) {
  return financialDbAdmin.collection("interStatementCreditDecisions")
    .doc(interStatementTransactionDocumentId(accountId, JSON.stringify(["receipt", workspaceId, depositId])));
}

export function interCreditReceiptAliasRef(accountId: string, key: string) {
  return financialDbAdmin.collection("interStatementCreditDecisions")
    .doc(interStatementTransactionDocumentId(accountId, `receipt-alias:${key}`));
}

export function interCreditLedgerMatches(
  data: Record<string, unknown> | undefined, accountId: string, amountCents: number, origin: CreditOrigin,
) {
  return data?.accountId === accountId && data.direction === "in" && strictCreditCents(data.amount) === amountCents
    && (origin === "statement" ? data.createdBy === INTER_STATEMENT_ACTOR && data.type === "revenue" : data.type === "transfer_in");
}

async function acknowledgedCreditPairs(
  transaction: FirebaseFirestore.Transaction, occurrence: CreditOccurrence, scope: string,
  postings: FirebaseFirestore.QueryDocumentSnapshot[], pendingReview: FirebaseFirestore.DocumentSnapshot,
  workspaceId: string,
) {
  if (postings.some((posting) => posting.get("uncertainAmount") === true)) return null;
  const statementIncoming = occurrence.origin === "statement";
  const pairs = postings.map((posting) => {
    const postedId = posting.get("occurrenceId");
    if (!validDocumentId(postedId)) return null;
    const statementId = statementIncoming ? occurrence.reviewId ?? occurrence.occurrenceId : postedId;
    const depositId = statementIncoming ? postedId : occurrence.occurrenceId;
    if (!depositId.startsWith("cash_deposit_inter_")) return null;
    return { statementId, depositId, chargeId: depositId.slice("cash_deposit_inter_".length) };
  });
  if (pairs.some((pair) => !pair || !validDocumentId(pair.chargeId))) return null;
  const valid = pairs.filter((pair) => pair !== null);
  const accountId = occurrence.accountId;
  const receiptRefs = new Map(valid.map(({ depositId }) => [depositId, interCreditReceiptRef(workspaceId, accountId, depositId)]));
  const [decisions, sources, receipts, ledgers] = await Promise.all([
    transaction.getAll(...valid.map(({ statementId, depositId }) => interCreditDecisionRef(accountId, statementId, depositId))),
    transaction.getAll(...valid.map(({ statementId, chargeId }) => statementIncoming
      ? financialDbAdmin.collection("interCobrancas").doc(chargeId)
      : financialDbAdmin.collection("bankStatementEvents").doc(statementId))),
    transaction.getAll(...receiptRefs.values()),
    transaction.getAll(...valid.map(({ depositId, statementId }) =>
      financialDbAdmin.collection("transactions").doc(statementIncoming ? depositId : statementId))),
  ]);
  const receiptsById = new Map(receipts.map((doc) => [doc.id, doc.data()]));
  const matched = valid.every(({ statementId, depositId, chargeId }, index) => {
    const decision = decisions[index].data();
    const source = sources[index].data();
    const receiptRef = receiptRefs.get(depositId);
    const receipt = receiptRef && receiptsById.get(receiptRef.id);
    if (!decision || !source || !receipt || decision.accountId !== accountId || decision.workspaceId !== workspaceId || decision.scope !== scope
      || decision.statementOccurrenceId !== statementId || decision.depositOccurrenceId !== depositId
      || decision.chargeId !== chargeId || decision.status !== "confirmed"
      || receipt.accountId !== accountId || receipt.chargeId !== chargeId || receipt.depositId !== depositId
      || receipt.batchId !== decision.batchId || receipt.workspaceId !== decision.workspaceId
      || !Array.isArray(receipt.decisionIds) || !receipt.decisionIds.includes(decisions[index].id)) return false;
    const statement = readCanonicalCredit(decision.statementEvidence);
    const approvedDeposit = readCanonicalCredit(decision.depositEvidence);
    const observedDeposit = readCanonicalCredit(receipt.evidence);
    const deposit = approvedDeposit && observedDeposit && verifyCanonicalCredit(approvedDeposit, observedDeposit);
    if (!statement || !deposit) return false;
    const known = readCumulativeStatementCreditIdentity(accountId, {
      event: statementIncoming ? undefined : source,
      auxiliaries: [statementIncoming ? pendingReview.data() : postings[index].data()],
      incoming: statementIncoming ? occurrence.references : undefined,
    });
    const complete = known && combineCreditIdentity(known, statement.identity);
    const exact = strictCreditCents(occurrence.amount);
    const liveRequestCode = statementIncoming ? statementReferenceText(source.codigoSolicitacao) : occurrence.requestCode;
    const liveRequest = liveRequestCode ? creditIdentity(accountId, { codigoSolicitacao: liveRequestCode }).codigoSolicitacao?.key : null;
    const oppositeStillValid = statementIncoming
      ? source.workspaceId === decision.workspaceId && source.status === "paid" && source.situacao === "RECEBIDO"
        && source.recebidoManual === false && source.ledgerTransactionId === depositId
        && source.batchId === decision.batchId && source.valorTotalRecebidoCents === exact
      : source.provider === "inter" && source.accountId === accountId && source.direction === "in"
        && source.linkedTransactionId === statementId && strictCreditCents(source.amount) === exact;
    const ledger = ledgers[index].data();
    const origin = statementIncoming ? "deposit" : "statement";
    return Boolean(oppositeStillValid && exact !== null && interCreditLedgerMatches(ledger, accountId, exact, origin)
      && exact === statement.amountCents && exact === deposit.amountCents
      && liveRequest && liveRequest === deposit.identity.codigoSolicitacao?.key && known && complete
      && (statementIncoming ? occurrence.statementDate === statement.date : occurrence.statementDate === deposit.date)
      && verifyCanonicalCredit({ amountCents: exact, date: statement.date, identity: known }, statement)
      && distinctCreditIdentity(complete, deposit.identity));
  });
  return matched ? [...new Set(decisions.map(({ id }) => id))].sort() : null;
}

export function matchesCreditReview(review: FirebaseFirestore.DocumentSnapshot, occurrence: CreditOccurrence) {
  const previous = asRecord(review.get("referenceKeys"));
  return review.get("accountId") === occurrence.accountId && review.get("scope") === creditDocuments(occurrence).scope
    && review.get("origin") === occurrence.origin
    && (occurrence.origin !== "statement" || review.get("statementDate") === occurrence.statementDate)
    && Boolean(combineCreditIdentity(readCreditIdentity(review.get("creditIdentity")), creditIdentity(occurrence.accountId, occurrence.references ?? {})))
    && Object.entries(creditReviewKeys(occurrence)).every(([type, key]) => previous[type] === undefined || previous[type] === key);
}

async function hasPendingInterDeposit(
  transaction: FirebaseFirestore.Transaction, occurrence: CreditOccurrence, scope: string, workspaceId: string,
) {
  const pending = await transaction.get(creditControl().where("accountId", "==", occurrence.accountId)
    .where("scope", "==", scope).where("kind", "==", "review").where("origin", "==", "deposit")
    .where("status", "==", "pending").limit(1));
  if (!pending.empty) return true;

  // A bank query can mark the charge paid before the deposit producer opens a
  // review. Protect that interval too, without treating a request code as proof.
  const request = statementReferenceText(occurrence.references?.codigoSolicitacao);
  if (!request || process.env.INTER_COBRANCA_BANK_ACCOUNT_ID?.trim() !== occurrence.accountId) return false;
  const charges = await transaction.get(financialDbAdmin.collection("interCobrancas")
    .where("workspaceId", "==", workspaceId).where("codigoSolicitacao", "==", request).limit(2));
  if (charges.size > 1) return true;
  const charge = charges.docs[0];
  if (!charge || charge.get("ledgerTransactionId")
    || !["issued", "requested", "marked_received", "paid"].includes(String(charge.get("status")))) return false;
  const batchId = charge.get("batchId");
  if (!validDocumentId(batchId)) return true;
  const batch = await transaction.get(financialDbAdmin.collection("cashDepositBatches").doc(batchId));
  return batch.get("workspaceId") === workspaceId && batch.get("interCobrancaId") === charge.id
    && ["issuing", "issued", "paid"].includes(String(batch.get("status")));
}

export async function prepareInterCredit(transaction: FirebaseFirestore.Transaction, occurrence: CreditOccurrence) {
  const { accountId, origin } = occurrence;
  // The live Cobrança response does not carry an independently verified
  // settlement ID. Only the repair pass derives one from protected proof.
  const docs = creditDocuments(origin === "deposit" ? { ...occurrence, endToEndId: undefined } : occurrence);
  const opposite = creditControl().where("accountId", "==", accountId).where("scope", "==", docs.scope).where("kind", "==", "posting")
    .where("origin", "==", origin === "statement" ? "deposit" : "statement");
  // Different authenticated end-to-end IDs establish distinct payments. Only
  // an unproven or identical opposing occurrence can block a verified credit.
  const conflicts = docs.data.endToEndKey
    ? [opposite.where("settlementVerified", "==", false), opposite.where("endToEndKey", "==", docs.data.endToEndKey)]
    : [opposite];
  const [coverage, account, , priorReview, ...postings] = await Promise.all([
    transaction.get(interLedgerCoverageRef(accountId)),
    transaction.get(financialDbAdmin.collection("bankAccounts").doc(accountId)),
    transaction.get(docs.guard),
    transaction.get(docs.review),
    ...conflicts.map((query) => transaction.get(query.limit(REFERENCE_LIMIT))),
  ]);
  if (!coverageReady(coverage, accountId)) return { reason: "ledger_index_incomplete" as const };
  const workspace = boundInterLedgerAccountWorkspace(account, coverage, accountId);
  if (!workspace) return { reason: "inter_credit_account_identity_unavailable" as const };
  if (origin === "statement" && await hasPendingInterDeposit(transaction, occurrence, docs.scope, workspace)) {
    return { reason: "inter_credit_pending_deposit" as const };
  }
  const keys = creditReviewKeys(occurrence);
  const previousKeys = asRecord(priorReview.get("referenceKeys"));
  if (priorReview.exists && !matchesCreditReview(priorReview, occurrence)) {
    return { reason: "credit_review_identity_mismatch" as const };
  }
  const blockers = [...new Map(postings.flatMap(({ docs }) => docs.map((doc) => [doc.id, doc] as const))).values()];
  const decisionIds = !blockers.length ? [] : postings.some((posting) => posting.size >= REFERENCE_LIMIT)
    ? null : await acknowledgedCreditPairs(transaction, occurrence, docs.scope, blockers, priorReview, workspace);
  if (!decisionIds) {
    return { reason: "conflicting_inter_credit" as const, recordReview: () => {
      transaction.set(docs.review, {
        ...docs.data, occurrenceId: occurrence.reviewId ?? occurrence.occurrenceId,
        ...(occurrence.statementDate ? { statementDate: occurrence.statementDate, referenceKeys: { ...previousKeys, ...keys },
          creditIdentity: combineCreditIdentity(readCreditIdentity(priorReview.get("creditIdentity")),
            creditIdentity(accountId, occurrence.references ?? {})) ?? {} } : {}),
        kind: "review", status: "pending", reason: "overlapping_inter_credit",
      }, { merge: true });
    } };
  }
  return { reason: null, decisionIds, claim: () => {
    transaction.set(docs.guard, { accountId, kind: "guard", touchedAt: Timestamp.now() }, { merge: true });
    transaction.set(docs.posting, { ...docs.data, kind: "posting", ...(decisionIds.length ? { decisionIds: FieldValue.arrayUnion(...decisionIds) } : {}) }, { merge: true });
    if (priorReview.exists && origin === "deposit") {
      transaction.update(docs.review, { status: "cleared_by_bank_evidence", reviewedAt: Timestamp.now(), decisionIds });
    }
  } };
}

export function updateStatementCreditEvidence(
  transaction: FirebaseFirestore.Transaction, occurrence: Omit<CreditOccurrence, "origin">,
) {
  const docs = creditDocuments({ ...occurrence, origin: "statement" });
  if (docs.data.settlementVerified) {
    transaction.set(docs.guard, { accountId: occurrence.accountId, kind: "guard", touchedAt: Timestamp.now() }, { merge: true });
    transaction.set(docs.posting, { ...docs.data, kind: "posting" }, { merge: true });
  }
}

export function interLedgerCoverageRef(accountId: string) {
  return financialDbAdmin.collection("interStatementLedgerCoverage")
    .doc(interStatementTransactionDocumentId(accountId, "ledger-index-coverage"));
}

export function boundInterLedgerAccountWorkspace(
  account: FirebaseFirestore.DocumentSnapshot, coverage: FirebaseFirestore.DocumentSnapshot, accountId: string,
) {
  const identity = asRecord(coverage.get("accountIdentity"));
  return coverage.get("accountId") === accountId
    && account.id === accountId
    && account.exists && account.get("active") !== false && account.get("workspaceId") === WORKSPACE_ID
    && account.createTime && identity.workspaceId === WORKSPACE_ID && identity.createTime instanceof Timestamp
    && account.createTime.isEqual(identity.createTime) ? WORKSPACE_ID : null;
}

export async function readInterLedgerAccountWorkspace(
  reader: Pick<FirebaseFirestore.Transaction, "get">, accountId: string,
) {
  const [account, coverage] = await Promise.all([
    reader.get(financialDbAdmin.collection("bankAccounts").doc(accountId)),
    reader.get(interLedgerCoverageRef(accountId)),
  ]);
  return boundInterLedgerAccountWorkspace(account, coverage, accountId);
}

export function interLedgerIndexRef(accountId: string, ledgerId: string) {
  return index().doc(interStatementTransactionDocumentId(accountId, `ledger-index:${ledgerId}`));
}

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function ledgerIdentity(data: Record<string, unknown>) {
  const identity = statementIdentity(asRecord(data.bankStatementData), true);
  const direct = statementIdentity(data, true).observed;
  const request = statementReferenceText(data.interRequestId);
  if (request) direct.codigoSolicitacao = [...(direct.codigoSolicitacao ?? []), request];
  for (const [type, observed] of Object.entries(direct)) {
    const values = [...new Set([...(identity.observed[type] ?? []), ...observed])];
    identity.observed[type] = values;
    if (values.length === 1) identity.references[type] = values[0];
    else {
      delete identity.references[type];
      identity.conflict = true;
    }
  }
  return identity;
}

export function interLedgerReferenceKeys(accountId: string, data: Record<string, unknown>) {
  return [...new Set(Object.entries(ledgerIdentity(data).observed).flatMap(([type, values]) =>
    values.flatMap((value) => creditLocatorKeys(creditIdentity(accountId, { [type]: value }), true))))].sort();
}

function originFingerprint(ledgerId: string, data: Record<string, unknown>) {
  const movementDate = data.date ?? data.paidAt;
  const date = movementDate instanceof Timestamp ? movementDate.toMillis()
    : movementDate instanceof Date ? movementDate.getTime() : movementDate;
  return createHash("sha256").update(JSON.stringify([
    ledgerId, data.accountId, data.createdBy, data.type, data.direction, data.amount, date, data.sourceType, data.sourceId,
    data.cashDepositBatchId, data.interCobrancaId, data.expenseId ?? null, data.linkedExpenseId ?? null,
    statementReferenceText(data.codigoSolicitacao),
  ])).digest("hex");
}

function indexPayload(accountId: string, ledgerId: string, data: Record<string, unknown>) {
  return { version: INTER_LEDGER_INDEX_VERSION, accountId, ledgerId, keys: interLedgerReferenceKeys(accountId, data) };
}

export function indexInterLedgerDocument(
  transaction: FirebaseFirestore.Transaction, accountId: string, ledgerId: string, data: Record<string, unknown>,
) {
  transaction.set(interLedgerIndexRef(accountId, ledgerId), indexPayload(accountId, ledgerId, data), { merge: true });
}

// Only the producer that creates the deposit and records the bank observation
// may create this proof, in the same transaction as the ledger creation.
export function indexNewInterCashDepositLedger(
  transaction: FirebaseFirestore.Transaction, accountId: string, ledgerId: string, data: Record<string, unknown>,
) {
  const producerReferences = ledgerIdentity(data).references;
  const settlementKeys = Object.entries(producerReferences).filter(([type]) => type !== "codigoSolicitacao")
    .map(([type, value]) => interStatementTransactionDocumentId(accountId, statementReferenceExternalId(type, value)));
  transaction.create(interLedgerIndexRef(accountId, ledgerId), {
    ...indexPayload(accountId, ledgerId, data),
    proof: { origin: "inter_cash_deposit", fingerprint: originFingerprint(ledgerId, data), settlementKeys },
  });
}

export async function proveCashDepositLedger(
  transaction: Pick<FirebaseFirestore.Transaction, "get">,
  accountId: string,
  ledgerId: string,
  data: Record<string, unknown>,
  proofValue: unknown,
  options: { allowMissingChargeLedgerLink?: boolean } = {},
) {
  const proof = asRecord(proofValue);
  if (proof.origin !== "inter_cash_deposit" || proof.fingerprint !== originFingerprint(ledgerId, data)
    || data.accountId !== accountId || data.createdBy !== "inter-reconciliation"
    || data.sourceType !== "cash_deposit_batch" || data.expenseId || data.linkedExpenseId || data.paymentRequestId
    || !statementReferenceText(data.codigoSolicitacao)
    || typeof data.interCobrancaId !== "string" || !data.interCobrancaId || data.interCobrancaId.includes("/")) return false;
  const charge = await transaction.get(financialDbAdmin.collection("interCobrancas").doc(data.interCobrancaId));
  return (charge.get("ledgerTransactionId") === ledgerId
      || (options.allowMissingChargeLedgerLink && !charge.get("ledgerTransactionId")))
    && charge.get("batchId") === data.cashDepositBatchId && data.cashDepositBatchId === data.sourceId
    && charge.get("status") === "paid" && charge.get("situacao") === "RECEBIDO" && charge.get("recebidoManual") === false
    && charge.get("valorTotalRecebidoCents") === strictCreditCents(data.amount)
    && statementReferenceText(charge.get("codigoSolicitacao")) === statementReferenceText(data.codigoSolicitacao);
}

export async function proveInterCashDepositOrigin(
  transaction: FirebaseFirestore.Transaction, accountId: string, ledgerId: string, data: Record<string, unknown>,
  proofValue: unknown, sharedSettlement: Array<[string, string]>,
) {
  const keys = asRecord(proofValue).settlementKeys;
  return Array.isArray(keys) && sharedSettlement.some(([type, value]) => keys.includes(creditIdentity(accountId, { [type]: value })[type].key))
    && await proveCashDepositLedger(transaction, accountId, ledgerId, data, proofValue);
}

export function coverageReady(state: FirebaseFirestore.DocumentSnapshot, accountId: string) {
  return state.get("version") === INTER_LEDGER_INDEX_VERSION && state.get("accountId") === accountId
    && state.get("ready") === true;
}

type IndexReader = Pick<FirebaseFirestore.Transaction, "get">;

async function readInterLedgerKeys(reader: IndexReader, accountId: string, keys: string[]) {
  const state = await reader.get(interLedgerCoverageRef(accountId));
  if (!coverageReady(state, accountId)) return { complete: false, truncated: false, candidates: [] };
  const query = index().where("accountId", "==", accountId).where("version", "==", INTER_LEDGER_INDEX_VERSION);
  const hits = await Promise.all(keys.map((key) => reader.get(query.where("keys", "array-contains", key).limit(REFERENCE_LIMIT))));
  if (hits.some(({ size }) => size >= REFERENCE_LIMIT)) return { complete: true, truncated: true, candidates: [] };
  const unique = new Map(hits.flatMap(({ docs }) => docs.map((doc) => [doc.id, doc.data()] as const)));
  return { complete: true, truncated: false, candidates: [...unique.values()] };
}

export function readInterLedgerIndex(
  reader: IndexReader, accountId: string, references: Record<string, string>,
) {
  return readInterLedgerKeys(reader, accountId, creditLocatorKeys(creditIdentity(accountId, references), true));
}

export async function checkInterCreditHistory(
  reader: IndexReader, accountId: string, identity: InterCreditIdentity, verifiedLedgerId?: string, includeRequest = true,
) {
  const keys = creditLocatorKeys(identity, includeRequest);
  const result = await readInterLedgerKeys(reader, accountId, keys);
  if (!result.complete || result.truncated) return "incomplete";
  const other = result.candidates.filter((row) => row.ledgerId !== verifiedLedgerId);
  if (other.some((row) => !validDocumentId(row.ledgerId))) return "incomplete";
  const originals = await Promise.all(other.map((row) => reader.get(financialDbAdmin.collection("transactions").doc(row.ledgerId))));
  if (originals.some((original) => {
    const data = original.data();
    return !data || data.accountId !== accountId || !SOURCES.includes(String(data.createdBy))
      || !interLedgerReferenceKeys(accountId, data).some((key) => keys.includes(key));
  })) return "incomplete";
  return originals.length ? "overlap" : "clear";
}

const PHASES = ["ledgers", "credits", "verifyLedgers", "verifyIndex", "verifyCredits", "verifyPostings", "complete"] as const;
type BackfillPhase = typeof PHASES[number];

async function creditOccurrencesForRow(
  transaction: FirebaseFirestore.Transaction, accountId: string, occurrenceId: string,
  data: Record<string, unknown>, origin: CreditOrigin,
): Promise<CreditOccurrence[]> {
  if (data.accountId !== accountId  || data.direction !== "in") return [];
  if (origin === "deposit" && (data.createdBy !== "inter-reconciliation" || data.sourceType !== "cash_deposit_batch")) return [];
  if (origin === "statement" && (data.provider !== "inter" || ["existing_inter_ledger", "approved_inter_receipt"].includes(String(data.reconciliationMode)))) return [];
  const cents = strictCreditCents(data.amount);
  if (cents === null) return adjacentCreditCents(data.amount).map((candidate) => ({
    accountId, occurrenceId, origin, amount: candidate / 100, uncertainAmount: true,
  }));
  const bankIdentity = origin === "statement"
    ? statementIdentity(asRecord(data.bankStatementData), true) : ledgerIdentity(data);
  let endToEndId = bankIdentity.conflict ? undefined : bankIdentity.references.endToEndId;
  if (origin === "deposit" && endToEndId) {
    const proof = (await transaction.get(interLedgerIndexRef(accountId, occurrenceId))).get("proof");
    if (!await proveInterCashDepositOrigin(transaction, accountId, occurrenceId, data, proof, [["endToEndId", endToEndId]])) {
      endToEndId = undefined;
    }
  }
  return [{ accountId, occurrenceId, origin, amount: cents / 100, endToEndId }];
}

function postingMatches(actual: Record<string, unknown> | undefined, expected: ReturnType<typeof creditDocuments>["data"]) {
  return actual?.kind === "posting" && Object.entries(expected).every(([key, value]) => actual[key] === value);
}

async function reverseCreditPostingPage(
  transaction: FirebaseFirestore.Transaction, accountId: string, page: FirebaseFirestore.QuerySnapshot,
) {
  const candidates = page.docs.flatMap((row) => {
    const occurrenceId = row.get("occurrenceId");
    const origin = row.get("origin");
    if (!validDocumentId(occurrenceId) || (origin !== "statement" && origin !== "deposit")) return [];
    const ref = origin === "statement" ? financialDbAdmin.collection("bankStatementEvents").doc(occurrenceId)
      : financialDbAdmin.collection("transactions").doc(occurrenceId);
    return [{ row, origin: origin as CreditOrigin, occurrenceId, ref }];
  });
  const refs = new Map(candidates.map(({ ref }) => [ref.path, ref]));
  const originals = refs.size ? await transaction.getAll(...refs.values()) : [];
  const sources = new Map(originals.map((original) => [original.ref.path, original]));
  const confirmed = new Map((await Promise.all(candidates.map(async ({ row, origin, occurrenceId, ref }) => {
    const data = sources.get(ref.path)?.data();
    const occurrences = data ? await creditOccurrencesForRow(transaction, accountId, occurrenceId, data, origin) : [];
    return [row.id, occurrences.map(creditDocuments).find(({ posting }) => posting.id === row.id)] as const;
  }))));
  let repaired = 0;
  for (const row of page.docs) {
    const expected = confirmed.get(row.id);
    if (!expected || expected.posting.id !== row.id) {
      transaction.delete(row.ref);
      repaired += 1;
    } else if (!postingMatches(row.data(), expected.data)) {
      transaction.set(row.ref, { ...expected.data, kind: "posting",
        ...(Array.isArray(row.get("decisionIds")) ? { decisionIds: row.get("decisionIds") } : {}),
        ...(row.get("creditIdentity") ? { creditIdentity: row.get("creditIdentity") } : {}) });
      repaired += 1;
    }
  }
  return repaired;
}

function expectedIndexMatches(actual: Record<string, unknown> | undefined, expected: ReturnType<typeof indexPayload>) {
  const keys = actual?.keys;
  return actual?.accountId === expected.accountId && actual.ledgerId === expected.ledgerId
    && actual.version === expected.version && Array.isArray(keys)
    && keys.length === expected.keys.length && expected.keys.every((key, position) => keys[position] === key);
}

function validDocumentId(value: unknown): value is string {
  return typeof value === "string" && !!value && !value.includes("/");
}

export async function backfillInterLedgerIndexPage(accountId: string) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const stateRef = interLedgerCoverageRef(accountId);
    const state = await transaction.get(stateRef);
    const version = state.get("version");
    if (version !== undefined && version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== INTER_LEDGER_INDEX_VERSION) {
      throw new Error("Versão incompatível do índice do Inter.");
    }
    const initialized = version === INTER_LEDGER_INDEX_VERSION;
    const phase = (initialized ? state.get("phase") : undefined) as BackfillPhase | undefined ?? "ledgers";
    const scanned = initialized ? Number(state.get("scanned") ?? 0) : 0;
    if (phase === "complete") return { complete: true, scanned, pageCount: 0, phase };

    const ledgerPhase = phase === "ledgers" || phase === "verifyLedgers";
    const list = ledgerPhase ? ledgers(accountId) : phase === "verifyIndex" ? index().where("accountId", "==", accountId)
      : phase === "verifyPostings" ? creditControl().where("accountId", "==", accountId).where("kind", "==", "posting")
        : creditEvents(accountId);
    const cursor = initialized ? state.get("cursor") : undefined;
    const listing = list.orderBy(FieldPath.documentId()).limit(LEDGER_PAGE_SIZE);
    const page = await transaction.get(validDocumentId(cursor) ? listing.startAfter(cursor) : listing);
    let repaired = Number(initialized ? state.get("repaired") ?? 0 : 0);
    let verified = Number(initialized ? state.get("verified") ?? 0 : 0);

    if (phase === "verifyIndex") {
      const rows = page.docs.flatMap((row) => {
        const ledgerId = row.get("ledgerId");
        return validDocumentId(ledgerId) && interLedgerIndexRef(accountId, ledgerId).id === row.id ? [{ row, ledgerId }] : [];
      });
      const originalRefs = rows.map(({ ledgerId }) => financialDbAdmin.collection("transactions").doc(ledgerId));
      const originals = originalRefs.length ? await transaction.getAll(...originalRefs) : [];
      const expectedById = new Map(originals.flatMap((original) => {
        const data = original.data();
        return data && data.accountId === accountId && SOURCES.includes(String(data.createdBy))
          ? [[interLedgerIndexRef(accountId, original.id).id, indexPayload(accountId, original.id, data)] as const] : [];
      }));
      for (const row of page.docs) {
        const expected = expectedById.get(row.id);
        if (!expected) {
          transaction.delete(row.ref);
          repaired += 1;
        } else if (!expectedIndexMatches(row.data(), expected)) {
          transaction.set(row.ref, expected, { merge: true });
          repaired += 1;
        }
      }
    } else if (phase === "verifyPostings") {
      repaired += await reverseCreditPostingPage(transaction, accountId, page);
    } else {
      const origin = ledgerPhase ? "deposit" : "statement";
      const occurrences = await Promise.all(page.docs.map((row) => creditOccurrencesForRow(transaction, accountId, row.id, row.data(), origin)));
      const postings = occurrences.flat().map(creditDocuments);
      const sidecars = phase === "verifyLedgers" ? page.docs.map((row) => interLedgerIndexRef(accountId, row.id)) : [];
      const verifyCredits = phase === "verifyLedgers" || phase === "verifyCredits";
      const checks = [...sidecars, ...postings.map(({ posting }) => posting)];
      const current = new Map(checks.length ? (await transaction.getAll(...checks)).map((row) => [row.ref.path, row]) : []);
      if (ledgerPhase) for (const row of page.docs) {
        const ref = interLedgerIndexRef(accountId, row.id);
        const expected = indexPayload(accountId, row.id, row.data());
        if (phase === "verifyLedgers") verified += 1;
        if (phase === "ledgers" || !expectedIndexMatches(current.get(ref.path)?.data(), expected)) {
          transaction.set(ref, expected, { merge: true });
          if (phase === "verifyLedgers") repaired += 1;
        }
      }
      for (const { posting, data } of postings) {
        if (!postingMatches(current.get(posting.path)?.data(), data)) {
          transaction.set(posting, { ...data, kind: "posting",
            ...(Array.isArray(current.get(posting.path)?.get("decisionIds")) ? { decisionIds: current.get(posting.path)?.get("decisionIds") } : {}),
            ...(current.get(posting.path)?.get("creditIdentity") ? { creditIdentity: current.get(posting.path)?.get("creditIdentity") } : {}) });
          if (verifyCredits) repaired += 1;
        }
      }
    }
    const next = page.size < LEDGER_PAGE_SIZE ? PHASES[PHASES.indexOf(phase) + 1] : phase;
    const nextScanned = scanned + (phase === "ledgers" ? page.size : 0);
    transaction.set(stateRef, {
      version: INTER_LEDGER_INDEX_VERSION, accountId, phase: next, ready: false,
      scanned: nextScanned, verified, repaired,
      cursor: next === phase ? page.docs.at(-1)?.id ?? null : null,
      updatedAt: Timestamp.now(),
    }, { merge: true });
    return { complete: next === "complete", scanned: nextScanned, pageCount: page.size, phase: next };
  });
}

async function coverageTotals(transaction: FirebaseFirestore.Transaction, accountId: string) {
  const stateRef = interLedgerCoverageRef(accountId);
  const [state, account, sourceCount, indexCount] = await Promise.all([
    transaction.get(stateRef),
    transaction.get(financialDbAdmin.collection("bankAccounts").doc(accountId)),
    transaction.get(ledgers(accountId).count()),
    transaction.get(index().where("accountId", "==", accountId).where("version", "==", INTER_LEDGER_INDEX_VERSION).count()),
  ]);
  const source = sourceCount.data().count;
  const indexed = indexCount.data().count;
  const complete = state.get("version") === INTER_LEDGER_INDEX_VERSION && state.get("phase") === "complete";
  const verified = Number(state.get("verified") ?? 0);
  const identityMatches = Boolean(boundInterLedgerAccountWorkspace(account, state, accountId));
  const pin = state.get("accountIdentity") === undefined && account.exists && account.get("active") !== false
    && account.get("workspaceId") === WORKSPACE_ID && account.createTime
    ? { workspaceId: WORKSPACE_ID, createTime: account.createTime } : null;
  return { stateRef, pin, complete, ready: complete && state.get("ready") === true, source, indexed,
    matches: source === indexed, identityMatches, verified, repaired: Number(state.get("repaired") ?? 0) };
}

export async function verifyInterLedgerIndex(accountId: string) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const { stateRef: _stateRef, pin: _pin, ...result } = await coverageTotals(transaction, accountId);
    return result;
  }, { readOnly: true });
}

export async function sealInterLedgerIndex(accountId: string) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const { stateRef, pin, ...result } = await coverageTotals(transaction, accountId);
    if (!result.complete) return { ...result, ready: false };
    if (!result.matches) {
      // Keep the index closed and allow the next --page to rebuild it from
      // the sources without editing or deleting any of the original rows.
      transaction.update(stateRef, { ready: false, phase: "ledgers", cursor: null, scanned: 0, verified: 0, repaired: 0,
        verificationFailedAt: Timestamp.now() });
      return { ...result, complete: false, ready: false };
    }
    if (!result.ready || pin) transaction.update(stateRef, {
      ready: true, verifiedAt: Timestamp.now(), ...(pin ? { accountIdentity: pin } : {}),
    });
    return { ...result, ready: true, identityMatches: result.identityMatches || Boolean(pin) };
  });
}

export async function restartInterLedgerIndexVerification(accountId: string) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const ref = interLedgerCoverageRef(accountId);
    const state = await transaction.get(ref);
    if (state.get("version") !== INTER_LEDGER_INDEX_VERSION || state.get("phase") !== "complete") {
      return { restarted: false, ready: false };
    }
    transaction.update(ref, { ready: false, phase: "ledgers", cursor: null, scanned: 0, verified: 0, repaired: 0 });
    return { restarted: true, ready: false };
  });
}
