import "server-only";
import { randomUUID } from "node:crypto";
import { FieldValue, Timestamp, type Transaction } from "firebase-admin/firestore";
import type { ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { financialExpenseAccountingFields } from "../lib/expense-accounting-contract";
import { sourceSettlementSummary } from "../lib/source-settlement";
import { FINANCIAL_COLLECTIONS } from "../lib/constants";
import { canUseCashClosure } from "./access.server";
import { canEditCashClosure } from "./state-machine";
import type { CashClosure, CashClosureLine, CashClosureOperator, BuiltCashClosure } from "./types";
import { evidenceHash } from "./import-snapshot";
import { cashClosureLineId } from "./persistence";
import { AppBridgeBudget, AppBridgeDeferred, APP_BRIDGE_LIMITS, type AppBridgeContinuation, type AppBridgeUnitCheckpoint } from "./app-bridge-budget.server";
import { isWithdrawalClassifiableAccount, WITHDRAWAL_STOCK_ACCOUNT_PARENT_IDS } from "./withdrawal-account-policy";
import {
  MAX_WITHDRAWALS, assertEligibleWithdrawalExpense, assertWithdrawalSourceIntegrity,
  selectChangeSupplyEvidence, preLinkedChangeCents, sourceExpenseGuard, withdrawalClassificationSchema, withdrawalDocumentIdSchema,
  withdrawalFailure, withdrawalSources,
  type WithdrawalClassification, type WithdrawalSource,
} from "./withdrawal-classification";
import { classifyAutomaticCashFund } from "./supply-classification";
import { changeSupplyDigest, cashChangeReservations } from "./change-supply-proof.server";
import { normalizeCashClosureWithLines } from "./persistence";
import { buildCashClosureOperators, withCashClosureOperatorAggregate } from "./operators";
import { operatorPdvReviewIsStale } from "./operator-source-review.server";
import { assertCashAuditAuthority, auditFailure, type CashAuditAuthority } from "../cash-audit/authority.server";
import { auditedStockChangeCents, hashAudit, matchesCashWithdrawalDocumentAmount, type CashAuditRule } from "../cash-audit/contract";
import { CASH_AUDIT_EXECUTOR_ID, cashAuditPostedInboxPatch, cashAuditReversedInboxPatch } from "../cash-audit/inbox-resolution";
import type { AuditedEvidence } from "../cash-audit/evidence.server";
import { proveCashAuditPurchase, proveFiscalIssuer, type ProvenPurchaseLine } from "../cash-audit/purchase-proof";
import { matchesOccurrenceBinding, revalidateOccurrence } from "../cash-audit/occurrence.server";
import { hashOccurrence, occurrencePolicyVersion, type AuditTreatment, type OccurrenceBinding } from "../cash-audit/occurrence";
import { readWithdrawalFinancialOrigin } from "./withdrawal-evidence-origin.server";
import { findUniqueCountEntry, recheckCountEntry } from "@/features/stock-count/count-entry-proof.server";
import type { CountEntryProof } from "@/features/stock-count/count-entry-proof";
import { dbAdmin } from "@/lib/firebase-admin";
import { isLocalPurchaseStockProduct } from "@/features/purchasing/local-purchase-stock";
import { mobileCountDisplayUnit } from "@/features/stock-count/mobile-count";

const COLLECTION = FINANCIAL_COLLECTIONS.sourceSettlements;
export const LOCAL_PURCHASE_WITHDRAWAL_LINKS = "localPurchaseWithdrawalLinks";
const MUTATED_FIELDS = ["workspaceId", "installments", "status", "paidAt", "paymentState", "settlementSummary", "plannedPaymentMethodType", "plannedPaymentMethodLabel", "sourceSettlement"];
type Raw = Record<string, any>;
const closureRef = (id: string) => db.collection("cashClosures").doc(id);
const claimRef = (id: string) => db.collection(COLLECTION).doc(id);
const value = <T>(doc: FirebaseFirestore.DocumentSnapshot) => ({ ...doc.data(), id: doc.id }) as T;

/**
 * `app-pre-link` é a conciliação automática: o operador escolheu a sangria no aplicativo e o
 * sistema só confirma esse vínculo. Não exige permissão financeira de quem dispara, mas também
 * não permite criar despesa, desvincular nem ligar qualquer outra despesa.
 */
export type WithdrawalAuthorization = "user" | "app-pre-link";
type ConfirmedAppScope = { workspaceId: string; kioskId: string; date: string; fresh: FreshConfirmedAppSource; budget: AppBridgeBudget };
type CashAuditScope = { kind: "cash-audit"; authority: CashAuditAuthority; ruleId: string | null; evidence: AuditedEvidence; occurrence?: OccurrenceBinding;
  source?: WithdrawalSource; occurrenceTreatment?: AuditTreatment;
  purchase?: { lines: ProvenPurchaseLine[]; countProofs: CountEntryProof[]; ocrHash: string } };
export type FreshConfirmedAppSource = { fingerprint: string; sources: WithdrawalSource[]; movementBindings: Record<string, string> };
function appMovementBinding(lines: CashClosureLine[], operatorId: string) {
  return evidenceHash(lines.filter(line => line.channel === "cash" && line.operatorId === operatorId).flatMap(line => line.metadata.cashMovements ?? [])
    .map(row => [row.id,row.identitySource,row.kind,row.amountCents,row.occurredAt,row.date,row.operatorId,row.terminalId,row.paymentMethodId,row.isCash,row.cancelled])
    .sort((left,right) => evidenceHash(left).localeCompare(evidenceHash(right))));
}
export function freshConfirmedAppSource(candidate: BuiltCashClosure): FreshConfirmedAppSource {
  const lines = candidate.lines.map(line => ({ ...line, id: cashClosureLineId(line.operatorId, line.channel) })) as unknown as CashClosureLine[];
  const parsed = withdrawalSources({ ...candidate, id: `${candidate.kioskId}_${candidate.date}` } as unknown as CashClosure, lines);
  assertWithdrawalSourceIntegrity(parsed);
  const cash = lines.filter(line => line.channel === "cash");
  if (!candidate.importSnapshot?.movementDates.includes(candidate.date) || candidate.source.integrityWarnings.length
    || parsed.sources.some(source => !source.identityVerified) || cash.some(line => !line.importEvidence?.windows.length
      || line.importEvidence.windows.some(window => !window.complete))) withdrawalFailure("SOURCE_INCOMPLETE", "Coleta fresca não comprova a cobertura da origem.");
  const fingerprint = evidenceHash({ workspaceId: candidate.workspaceId, unitId: candidate.kioskId, date: candidate.date,
    sources: parsed.sources.map(source => [source.sourceId, source.fingerprint]).sort(), movementHash: candidate.importSnapshot.movementMonetaryHash });
  return { fingerprint, sources: parsed.sources, movementBindings: Object.fromEntries([...new Set(parsed.sources.map(source => source.operatorId))].map(operatorId => [operatorId,appMovementBinding(lines,operatorId)])) };
}

export function assertWithdrawalAccess(context: ServerUserContext, closure: CashClosure, action: "view" | "create" | "link" | "unlink", authorization: WithdrawalAuthorization = "user") {
  if (closure.workspaceId !== context.workspace_id) withdrawalFailure("WORKSPACE", "Fechamento fora do workspace.", "AUTHORIZATION");
  if (authorization === "app-pre-link") {
    if (action !== "link") withdrawalFailure("FORBIDDEN", "A conciliação automática só confirma o vínculo feito no aplicativo.", "AUTHORIZATION");
    return;
  }
  if (!canUseCashClosure(context, action === "view" ? "view" : "edit", closure.kioskId)) {
    withdrawalFailure("FORBIDDEN", "Sem permissão para classificar sangrias nesta unidade.", "AUTHORIZATION");
  }
  const expenses = context.permissions.financial?.expenses;
  if (!context.isDefaultAdmin && (!expenses?.view || action !== "view" &&
    (!expenses.pay || (action === "create" ? !expenses.create : !expenses.edit)))) {
    withdrawalFailure("EXPENSE_FORBIDDEN", "A operação exige acesso a despesas e permissão de criar/editar e registrar pagamento, conforme a ação.", "AUTHORIZATION");
  }
}

function assertCatalogWorkspace(data: Raw, workspaceId: string) {
  // Legacy catalogs are single-tenant and belong only to the configured workspace.
  if ((data.workspaceId ?? WORKSPACE_ID) !== workspaceId) withdrawalFailure("CATALOG_SCOPE", "Cadastro fora do workspace.", "AUTHORIZATION");
}

export async function readClassificationCatalog(transaction: Transaction, source: Pick<WithdrawalSource, "workspaceId" | "unitId">,
  accountId: string, centerId: string, auditKind?: "direct_expense" | "stock_purchase") {
  if (!withdrawalDocumentIdSchema.safeParse(accountId).success || !withdrawalDocumentIdSchema.safeParse(centerId).success) {
    withdrawalFailure("CATALOG_INVALID", "Selecione conta e centro de resultado válidos.", "VALIDATION");
  }
  const [accountSnap, childSnap, centerSnap] = await Promise.all([
    transaction.get(db.collection("accounts").doc(accountId)),
    transaction.get(db.collection("accounts").where("parentId", "==", accountId).limit(1)),
    transaction.get(db.collection("resultCenters").doc(centerId)),
  ]);
  const account = accountSnap.data();
  const center = centerSnap.data();
  if (!account || !isWithdrawalClassifiableAccount(account) || !childSnap.empty) {
    withdrawalFailure("ACCOUNT_INVALID", "Selecione uma conta-folha ativa de despesa ou compra de insumo para estoque.", "VALIDATION");
  }
  if (auditKind === "stock_purchase" && (account.is_dre_account !== false
    || !WITHDRAWAL_STOCK_ACCOUNT_PARENT_IDS.has(account.parentId ?? ""))
    || auditKind === "direct_expense" && account.is_dre_account !== true) {
    withdrawalFailure("ACCOUNT_RULE_MISMATCH", "A conta aprovada não corresponde à natureza desta regra de auditoria.", "VALIDATION");
  }
  assertCatalogWorkspace(account, source.workspaceId);
  if (!center || center.active === false || !Array.isArray(center.unitIds) || center.unitIds.length !== 1 || center.unitIds[0] !== source.unitId) {
    withdrawalFailure("CENTER_INVALID", "Selecione um centro de resultado ativo e exclusivo da unidade da sangria.", "VALIDATION");
  }
  assertCatalogWorkspace(center, source.workspaceId);
  return { accountPlanId: accountId, accountPlanName: String(account.name || accountId),
    resultCenterId: centerId, resultCenterName: String(center.name || centerId) };
}

/** Reject evidence owned by another settlement process, including pending requests. */
export async function assertNoOtherSettlement(transaction: Transaction, expenseId: string, expense: Raw) {
  const obligationId = String(expense.obligationId || `obl_${expenseId}`);
  if (!withdrawalDocumentIdSchema.safeParse(obligationId).success) withdrawalFailure("EXPENSE_INELIGIBLE", "Obrigação inválida.");
  const checks = await Promise.all([
    transaction.get(db.collection("financialObligations").doc(obligationId)),
    transaction.get(db.collection("payments").where("expenseId", "==", expenseId).limit(1)),
    transaction.get(db.collection("payments").where("obligationId", "==", obligationId).limit(1)),
    transaction.get(db.collection("obligationPaymentLinks").where("expenseId", "==", expenseId).limit(1)),
    transaction.get(db.collection("paymentAdjustments").where("obligationId", "==", obligationId).limit(1)),
    transaction.get(db.collection("transactions").where("expenseId", "==", expenseId).limit(1)),
    transaction.get(db.collection("bankPaymentRequests").where("expenseId", "==", expenseId).limit(1)),
  ]);
  if (checks.some(snapshot => "exists" in snapshot ? snapshot.exists : !snapshot.empty)) {
    withdrawalFailure("OTHER_SETTLEMENT", "A despesa possui obrigação, pagamento, transação ou solicitação em outro fluxo. Resolva esse vínculo antes de usar a sangria.");
  }
}

async function assertLocalPurchaseCandidate(transaction: Transaction, expenseId: string, expense: Raw, source: WithdrawalSource, changeReturnedCents: number, confirmedActor?: string) {
  if (expense.originModule !== "local_purchase") return null;
  const localPurchaseId = expense.localPurchaseId;
  if (typeof localPurchaseId !== "string" || localPurchaseId !== expenseId || !withdrawalDocumentIdSchema.safeParse(localPurchaseId).success) {
    withdrawalFailure("LOCAL_PURCHASE_INVALID", "A compra local não possui uma identidade financeira válida.");
  }
  const snapshot = await transaction.get(db.collection("localPurchases").doc(localPurchaseId));
  const purchase = snapshot.data();
  if (!snapshot.exists || purchase?.workspaceId !== source.workspaceId || purchase?.unitId !== source.unitId
    || purchase?.status !== "awaiting_cash_withdrawal" || purchase?.fundingSource !== "cash_withdrawal"
    || purchase?.withdrawalPreLink && purchase.withdrawalPreLink.sourceId !== source.sourceId
    || !purchase?.withdrawalPreLink && purchase?.purchaseDate !== source.settledOn
    || purchase?.totalCents !== source.amountCents - changeReturnedCents) {
    withdrawalFailure("LOCAL_PURCHASE_STALE", "A compra local não está mais disponível para esta sangria.");
  }
  if (confirmedActor) {
    const link = purchase.withdrawalPreLink;
    if (!link || link.sourceId !== source.sourceId || link.linkedBy !== confirmedActor || link.movementId !== source.movementId
      || link.date !== source.settledOn || link.operatorId !== source.operatorId || link.amountCents !== source.amountCents
      || link.occurredAt !== source.occurredAt || link.fingerprint !== undefined && link.fingerprint !== source.fingerprint)
      withdrawalFailure("APP_CONFIRMATION_INVALID", "Identidade da sangria confirmada no aplicativo mudou.");
  }
  return snapshot.ref;
}

function assertOpenOperator(closure: CashClosure, operators: CashClosureOperator[], operatorId: string) {
  if (!canEditCashClosure(closure.status) || operators.some(operator => operator.operatorId === operatorId && operator.status === "approved")) {
    withdrawalFailure("REOPEN_REQUIRED", "Reabra a contagem deste operador antes de alterar a classificação da sangria.");
  }
}

async function loadTransactionClosure(transaction: Transaction, id: string, context: ServerUserContext | undefined, action: "view" | "create" | "link" | "unlink", authorization: WithdrawalAuthorization = "user", serviceScope?: ConfirmedAppScope | CashAuditScope) {
  const ref = closureRef(id);
  const header = await transaction.get(ref);
  if (!header.exists) withdrawalFailure("NOT_FOUND", "Fechamento não encontrado.", "NOT_FOUND");
  if (context) assertWithdrawalAccess(context, value<CashClosure>(header), action, authorization);
  else if (!serviceScope || ("kind" in serviceScope ? action !== "create" || header.get("workspaceId") !== serviceScope.authority.workspaceId
    || header.get("kioskId") !== serviceScope.authority.unitId || header.get("date") < serviceScope.authority.window.from
    || header.get("date") >= serviceScope.authority.window.through
    : action !== "link" || authorization !== "app-pre-link" || header.get("workspaceId") !== serviceScope.workspaceId
      || header.get("kioskId") !== serviceScope.kioskId || header.get("date") !== serviceScope.date))
    withdrawalFailure("FORBIDDEN", "Autoridade de serviço fora da origem exata.", "AUTHORIZATION");
  const [lines, operators, classifications] = await Promise.all([
    transaction.get(ref.collection("lines").limit(351)),
    transaction.get(ref.collection("cashClosureOperators").limit(51)),
    transaction.get(ref.collection("withdrawals").limit(MAX_WITHDRAWALS + 1)),
  ]);
  if (lines.size > 350 || operators.size > 50 || classifications.size > MAX_WITHDRAWALS) {
    withdrawalFailure("LIMIT", "Fechamento acima do limite operacional de classificação.");
  }
  return { closure: value<CashClosure>(header), lines: lines.docs.map(row => value<CashClosureLine>(row)),
    operators: operators.docs.map(row => value<CashClosureOperator>(row)),
    classifications: classifications.docs.map(row => row.data() as WithdrawalClassification) };
}

function publicClassification(row: WithdrawalClassification) {
  return { sourceId: row.source.sourceId, fingerprint: row.source.fingerprint, expenseId: row.expenseId,
    operatorId: row.source.operatorId, amountCents: row.source.amountCents,
    accountPlanId: row.accountPlanId, accountPlanName: row.accountPlanName,
    resultCenterId: row.resultCenterId, resultCenterName: row.resultCenterName,
    description: row.description, active: row.active, createdExpense: row.createdExpense,
    localPurchaseId: row.localPurchaseId ?? null,
    localPurchaseSupplierName: row.localPurchaseSupplierName ?? null,
    changeReturnedCents: row.changeReturnedCents ?? 0,
    revision: row.revision, updatedAt: row.updatedAt };
}

/** Purchases the operator attached to a sangria in the app; a suggestion until the closure links it. */
async function listWithdrawalPreLinks(sources: WithdrawalSource[]) {
  if (!sources.length) return [];
  const snapshots = await db.getAll(...sources.map(source => db.collection(LOCAL_PURCHASE_WITHDRAWAL_LINKS).doc(source.sourceId)));
  return snapshots.flatMap(snapshot => {
    const source = sources.find(row => row.sourceId === snapshot.id);
    if (!snapshot.exists || !source || snapshot.get("workspaceId") !== source.workspaceId || snapshot.get("unitId") !== source.unitId) return [];
    const totalCents = Number(snapshot.get("totalCents"));
    return [{ sourceId: snapshot.id, expenseId: String(snapshot.get("purchaseId")),
      supplierName: String(snapshot.get("supplierName") || "Compra local"),
      resultCenterId: String(snapshot.get("resultCenterId") || ""),
      totalCents, changeCents: source.amountCents - totalCents }];
  });
}

// A late photo can have been reconciled against a manual expense that is now being reversed.
async function findPostedWithdrawalReceipt(transaction: Transaction, source: WithdrawalSource, expenseId: string) {
  const evidence = await transaction.get(db.collection("cashWithdrawalEvidence").doc(source.sourceId));
  const submissions = evidence.get("submissionIds");
  if (evidence.get("workspaceId") !== source.workspaceId || evidence.get("unitId") !== source.unitId
    || evidence.get("businessDate") !== source.settledOn || evidence.get("source.fingerprint") !== source.fingerprint
    || !Array.isArray(submissions) || submissions.length !== 1 || !withdrawalDocumentIdSchema.safeParse(submissions[0]).success) return null;
  const receipt = await transaction.get(db.collection("financialInboxMessages").doc(submissions[0]));
  if (receipt.get("workspaceId") !== source.workspaceId || receipt.get("unitId") !== source.unitId
    || receipt.get("withdrawalEvidence.sourceId") !== source.sourceId
    || receipt.get("withdrawalEvidence.fingerprint") !== source.fingerprint
    || receipt.get("cashAuditStatus") !== "financial_applied" || receipt.get("linkedExpenseId") !== expenseId) return null;
  return receipt;
}

export async function listWithdrawalClassifications(id: string, context: ServerUserContext) {
  if (!withdrawalDocumentIdSchema.safeParse(id).success) withdrawalFailure("ID_INVALID", "Fechamento inválido.", "VALIDATION");
  // Read-only transaction provides a coherent view without a GET write.
  const listed = await db.runTransaction(async transaction => {
    const current = await loadTransactionClosure(transaction, id, context, "view");
    const result = withdrawalSources(current.closure, current.lines);
    return { closureId: id, sources: result.sources, issues: result.issues,
      classifications: current.classifications.map(publicClassification),
      limits: { withdrawals: MAX_WITHDRAWALS, candidatesPerPage: 25 },
    };
  }, { readOnly: true });
  return { ...listed, preLinks: await listWithdrawalPreLinks(listed.sources) };
}

export async function classifyCashWithdrawal(id: string, raw: unknown, context: ServerUserContext, authorization: WithdrawalAuthorization = "user") {
  return executeWithdrawalClassification(id, raw, context, authorization);
}
/** Private product executor; public routes cannot construct this authority. */
export async function classifyAuditedWithdrawal(scope: CashAuditScope, sourceId: string, fingerprint: string,
  recheck: typeof recheckCountEntry = recheckCountEntry) {
  const config = await db.collection("cashAuditConfigs").doc(scope.authority.workspaceId).get();
  const message = await db.collection("financialInboxMessages").doc(scope.evidence.messageId).get();
  const recurring = (config.get("config.approvedRules") as CashAuditRule[] | undefined)?.find(row => row.id === scope.ruleId);
  const original = scope.source;
  if (scope.occurrence && (scope.ruleId !== null || !original || original.sourceId !== sourceId
    || original.fingerprint !== fingerprint || original.unitId !== scope.authority.unitId
    || original.workspaceId !== scope.authority.workspaceId)) auditFailure("OCCURRENCE_SOURCE_CHANGED");
  const occurrenceTreatment = scope.occurrence && original
    ? await revalidateOccurrence(scope.authority, original, scope.evidence, scope.occurrence, message) : undefined;
  const rule = occurrenceTreatment ?? recurring;
  if (!rule) auditFailure("RULE_MISSING");
  let prepared: CashAuditScope = { ...scope, occurrenceTreatment, purchase: undefined };
  if (rule.kind === "stock_purchase") {
    const ocr = message.get("mobilePurchaseAnalysis") ?? null;
    const lines = proveCashAuditPurchase(rule, scope.evidence.analysis, ocr, message.get("ocrSnapshot.text") ?? null);
    if (!lines || !scope.evidence.analysis.purchaseDate) auditFailure("PURCHASE_NOT_PROVEN");
    const products = await dbAdmin.getAll(...lines.map(line => dbAdmin.collection("products").doc(line.productId)));
    if (products.some((doc, index) => !doc.exists || (doc.get("workspaceId") ?? scope.authority.workspaceId) !== scope.authority.workspaceId
      || !isLocalPurchaseStockProduct(doc.data()) || (doc.get("defaultCountingUnit") ?? "package") !== "package"
      || mobileCountDisplayUnit(doc.data() as never, undefined) !== lines[index].quantityUnit)) auditFailure("PRODUCT_INACTIVE");
    const countProofs = await Promise.all(lines.map(line => findUniqueCountEntry({ workspaceId: scope.authority.workspaceId,
      unitId: scope.authority.unitId, operationalDate: scope.evidence.analysis.purchaseDate!, productId: line.productId,
      quantity: line.countQuantity, quantityUnit: line.quantityUnit })));
    if (countProofs.some(proof => !proof) || new Set(countProofs.map(proof => proof!.movementId)).size !== lines.length)
      auditFailure("COUNT_ENTRY_NOT_UNIQUE");
    prepared = { ...prepared, purchase: { lines, countProofs: countProofs as CountEntryProof[], ocrHash: hashAudit(ocr) } };
  }
  const result = await executeWithdrawalClassification(`${scope.authority.unitId}_${scope.evidence.analysis.purchaseDate ?? "invalid"}`,
    { action: "create", sourceId, fingerprint, accountPlanId: rule.accountPlanId, resultCenterId: rule.resultCenterId,
      description: rule.description }, undefined, "user", prepared);
  if (prepared.purchase) {
    const valid = await Promise.all(prepared.purchase.countProofs.map(proof => recheck(scope.authority.workspaceId, proof)));
    if (valid.some(value => !value)) {
      await db.runTransaction(async tx => {
        const sagaRef = db.collection("cashAuditSagas").doc(sourceId);
        const saga = await tx.get(sagaRef);
        if (saga.get("expenseId") === result.classification.expenseId && saga.get("status") === "stock_recheck_required")
          tx.update(sagaRef, { status: "uncertain", reason: "COUNT_RECHECK_UNCERTAIN", version: 1,
            updatedAt: new Date().toISOString() });
      });
      auditFailure("COUNT_RECHECK_UNCERTAIN");
    }
    await db.runTransaction(async tx => {
      const sagaRef = db.collection("cashAuditSagas").doc(sourceId);
      const saga = await tx.get(sagaRef);
      if (saga.get("expenseId") !== result.classification.expenseId || saga.get("workspaceId") !== scope.authority.workspaceId
        || saga.get("unitId") !== scope.authority.unitId) auditFailure("SAGA_CHANGED");
      const purchaseRef = db.collection("localPurchases").doc(result.classification.expenseId);
      const purchase = await tx.get(purchaseRef);
      if (purchase.get("withdrawalSettlement.sourceId") !== sourceId) auditFailure("PURCHASE_CHANGED");
      const allocations = await Promise.all(prepared.purchase!.countProofs.map(proof => tx.get(db.collection("cashAuditCountAllocations").doc(proof.movementId))));
      if (allocations.some((row, index) => row.get("sourceId") !== sourceId
        || JSON.stringify(row.get("proof")) !== JSON.stringify(prepared.purchase!.countProofs[index]))) auditFailure("ALLOCATION_CHANGED");
      const receipt = await tx.get(message.ref);
      if (receipt.get("workspaceId") !== scope.authority.workspaceId || receipt.get("unitId") !== scope.authority.unitId
        || receipt.get("withdrawalEvidence.sourceId") !== sourceId || receipt.get("linkedExpenseId") !== result.classification.expenseId) {
        auditFailure("EVIDENCE_CHANGED");
      }
      const now = new Date().toISOString();
      if (saga.get("status") !== "verified") {
        tx.update(sagaRef, { status: "verified", version: Number(saga.get("version") ?? 0) + 1, verifiedAt: now, updatedAt: now });
        tx.update(purchaseRef, { cashAuditSagaStatus: "verified", updatedAt: now });
        for (const proof of prepared.purchase!.countProofs) tx.update(db.collection("cashAuditCountAllocations").doc(proof.movementId), { status: "verified", verifiedAt: now });
      }
      if (!["archived", "ignored", "reconciled"].includes(receipt.get("status"))) {
        tx.update(receipt.ref, cashAuditPostedInboxPatch(result.classification.expenseId, now, receipt.get("status")));
      }
    });
  }
  return result;
}

async function executeWithdrawalClassification(id: string, raw: unknown, context: ServerUserContext | undefined, authorization: WithdrawalAuthorization, serviceScope?: ConfirmedAppScope | CashAuditScope) {
  const parsed = withdrawalClassificationSchema.safeParse(raw);
  if (!withdrawalDocumentIdSchema.safeParse(id).success || !parsed.success) {
    withdrawalFailure("INPUT_INVALID", "Dados de classificação inválidos.", "VALIDATION");
  }
  const input = parsed.data;
  if (input.action === "link" && authorization === "user") {
    withdrawalFailure("LINK_DISABLED", "A sangria deve criar uma nova despesa; vincular uma despesa existente está desativado.", "VALIDATION");
  }
  const execute = async (transaction: Transaction) => {
    const current = await loadTransactionClosure(transaction, id, context, input.action, authorization, serviceScope);
    const { closure } = current;
    let actor = context ? { userId: context.decoded.uid, userName: String(context.userDoc.username || "Usuário") } : null;
    let confirmedPreLink: Raw | null = null;
    let auditRule: AuditTreatment | null = null;
    let fiscalClaim: FirebaseFirestore.DocumentReference | null = null;
    let fiscalClaimExisting: Raw | null = null;
    let auditMessage: FirebaseFirestore.DocumentSnapshot | null = null;
    let countAllocations: FirebaseFirestore.DocumentReference[] = [];
    if (serviceScope && "kind" in serviceScope) {
      const audit = serviceScope;
      const config = await assertCashAuditAuthority(transaction, audit.authority, closure.date);
      const recurring = config.approvedRules.find(rule => rule.id === audit.ruleId);
      auditRule = audit.occurrenceTreatment ?? recurring ?? null;
      const proof = audit.evidence;
      if (!auditRule || input.action !== "create"
        || (recurring && (recurring.unitId !== closure.kioskId || recurring.kind === "direct_expense" && recurring.sourceId !== input.sourceId))
        || input.accountPlanId !== auditRule.accountPlanId || input.resultCenterId !== auditRule.resultCenterId
        || input.description !== auditRule.description || proof.analysis.supplierTaxId !== auditRule.supplierTaxId
        || proof.analysis.purchaseDate !== closure.date || !proof.fiscalProtocol) auditFailure("RULE_NOT_PROVEN");
      if (auditRule.kind === "stock_purchase" && (!audit.purchase || audit.purchase.lines.length !== auditRule.items.length
        || audit.purchase.countProofs.length !== audit.purchase.lines.length)
        || auditRule.kind === "direct_expense" && audit.purchase) auditFailure("PURCHASE_NOT_PROVEN");
      const [sourceEvidence, message, archive] = await Promise.all([
        transaction.get(db.collection("cashWithdrawalEvidence").doc(input.sourceId)),
        transaction.get(db.collection("financialInboxMessages").doc(proof.messageId)),
        transaction.get(db.collection("cashWithdrawalDocuments").doc(proof.archiveId)),
      ]);
      auditMessage = message;
      if (sourceEvidence.get("workspaceId") !== closure.workspaceId || sourceEvidence.get("unitId") !== closure.kioskId
        || sourceEvidence.get("businessDate") !== closure.date || sourceEvidence.get("source.fingerprint") !== input.fingerprint
        || JSON.stringify(sourceEvidence.get("submissionIds")) !== JSON.stringify([proof.messageId])
        || message.get("workspaceId") !== closure.workspaceId || message.get("unitId") !== closure.kioskId
        || message.get("withdrawalEvidence.fingerprint") !== input.fingerprint
        || message.get("cashEvidenceIdentity") !== archive.get("cashEvidenceIdentity")
        || archive.get("workspaceId") !== closure.workspaceId || archive.get("unitId") !== closure.kioskId
        || archive.get("businessDate") !== closure.date
        || message.get("cashAuditAnalysis.analysisHash") !== proof.analysisHash
        || hashAudit(proof.analysis) !== proof.analysisHash || message.get("cashAuditAnalysis.fiscalProtocol") !== proof.fiscalProtocol
        || message.get("cashAuditAnalysis.sha256") !== proof.sha256
        || message.get("cashAuditAnalysis.verificationMethod") !== "dual_multimodal"
        || JSON.stringify(message.get("cashAuditAnalysis.verificationReceiptSha256s")) !== JSON.stringify([proof.sha256])
        || archive.get("sha256") !== proof.sha256
        || archive.get("status") !== "stored" || archive.get("sourceId") !== input.sourceId) auditFailure("EVIDENCE_CHANGED");
      if (audit.occurrence && (config.classificationPolicy !== occurrencePolicyVersion
        || !matchesOccurrenceBinding(audit.authority, { sourceId: input.sourceId, fingerprint: input.fingerprint }, proof, audit.occurrence, message)))
        auditFailure("OCCURRENCE_EVIDENCE_CHANGED");
      if (audit.purchase && (hashAudit(message.get("mobilePurchaseAnalysis") ?? null) !== audit.purchase.ocrHash
        || !proveCashAuditPurchase(auditRule, proof.analysis, message.get("mobilePurchaseAnalysis") ?? null,
          message.get("ocrSnapshot.text") ?? null))) auditFailure("PURCHASE_CHANGED");
      if (!proveFiscalIssuer(proof.analysis.supplierTaxId, message.get("ocrSnapshot.text") ?? null))
        auditFailure("ISSUER_IDENTITY_NOT_PROVEN");
      if (audit.purchase) {
        countAllocations = audit.purchase.countProofs.map(row => db.collection("cashAuditCountAllocations").doc(row.movementId));
        const allocations = await Promise.all(countAllocations.map(ref => transaction.get(ref)));
        if (allocations.some((row, index) => row.exists && (row.get("sourceId") !== input.sourceId
          || JSON.stringify(row.get("proof")) !== JSON.stringify(audit.purchase!.countProofs[index])))) auditFailure("COUNT_ALREADY_ALLOCATED");
      }
      // Protocol numbers are scoped by the proven issuer and fiscal model. The extractor does not
      // expose a verified series/number or access key, so those fields cannot be inferred here.
      if (!/^\d{14}$/.test(proof.analysis.supplierTaxId ?? "")
        || !["nfe_or_danfe", "nfce"].includes(proof.analysis.purchaseDocumentKind)
        || !/^\d{15}$/.test(proof.fiscalProtocol)) auditFailure("FISCAL_IDENTITY_INCOMPLETE");
      fiscalClaim = db.collection("cashAuditFiscalClaims").doc(hashAudit([
        closure.workspaceId, proof.analysis.supplierTaxId, proof.analysis.purchaseDocumentKind, proof.fiscalProtocol]));
      const fiscal = await transaction.get(fiscalClaim);
      if (fiscal.exists && fiscal.get("sourceId") !== input.sourceId) auditFailure("DOCUMENT_DUPLICATE");
      fiscalClaimExisting = fiscal.data() ?? null;
      actor = { userId: CASH_AUDIT_EXECUTOR_ID, userName: "Auditoria automática do caixa" };
    } else if (!context) {
      if (input.action !== "link") withdrawalFailure("FORBIDDEN", "Serviço não cria nem desfaz despesas.", "AUTHORIZATION");
      const preLink = await transaction.get(db.collection(LOCAL_PURCHASE_WITHDRAWAL_LINKS).doc(input.sourceId));
      confirmedPreLink = preLink.data() ?? null;
      if (!confirmedPreLink || confirmedPreLink.workspaceId !== closure.workspaceId || confirmedPreLink.unitId !== closure.kioskId
        || confirmedPreLink.sourceId !== input.sourceId || confirmedPreLink.purchaseId !== input.existingExpenseId
        || confirmedPreLink.withdrawalDate !== closure.date || typeof confirmedPreLink.createdBy !== "string" || !confirmedPreLink.createdBy.trim())
        withdrawalFailure("APP_CONFIRMATION_INVALID", "Pré-vínculo confirmado do aplicativo não comprovado.");
      actor = { userId: confirmedPreLink.createdBy, userName: "Confirmação no aplicativo" };
    }
    if (!actor) withdrawalFailure("FORBIDDEN", "Autor da confirmação não comprovado.", "AUTHORIZATION");
    const reference = closureRef(id).collection("withdrawals").doc(input.sourceId);
    const previous = current.classifications.find(row => row.source.sourceId === input.sourceId);
    if (fiscalClaimExisting && (!previous?.active || previous.expenseId !== fiscalClaimExisting.expenseId)) auditFailure("DOCUMENT_ALREADY_CLAIMED");
    const claimSnapshot = await transaction.get(claimRef(input.sourceId));
    const claim = claimSnapshot.data() as WithdrawalClassification | undefined;
    if (claim?.active && claim.source.closureId !== id) withdrawalFailure("CLAIM_CONFLICT", "A sangria já está vinculada em outro fechamento. Desfaça o vínculo anterior antes de classificar a origem corrigida.");
    const now = new Date().toISOString();
    const audit = db.collection("cashClosureAuditLogs").doc(randomUUID());
    const writeAudit = (action: string, expenseId: string) => transaction.set(audit, {
      id: audit.id, workspaceId: closure.workspaceId, closureId: id, action,
      sourceId: input.sourceId, expenseId, userId: actor.userId,
      userName: actor.userName, createdAt: now, reason: input.reason ?? null,
      ...(!context ? { executor: serviceScope && "kind" in serviceScope ? "cash-closure-audit-v1" : "confirmed-app-pre-link-v1",
        actorNamespace: serviceScope && "kind" in serviceScope ? "system.executors" : "main.users" } : {}),
    });
    if (input.action === "unlink") {
      if (previous && !previous.active && claim?.source.closureId === id && !claim.active) {
        return { classification: publicClassification(previous), idempotent: true };
      }
      if (!previous?.active || !claim?.active) withdrawalFailure("NOT_LINKED", "Esta sangria não possui vínculo ativo.");
      assertOpenOperator(closure, current.operators, previous.source.operatorId);
      if (claim.expenseGuard !== previous.expenseGuard || claim.expenseId !== previous.expenseId) withdrawalFailure("CLAIM_CONFLICT", "O vínculo foi alterado; atualize a consulta.");
      const expenseRef = db.collection("expenses").doc(previous.expenseId);
      const snapshot = await transaction.get(expenseRef);
      if (!snapshot.exists || sourceExpenseGuard(snapshot.data()!) !== previous.expenseGuard) {
        withdrawalFailure("EXPENSE_CHANGED", "A despesa foi alterada por outro processo. Não é seguro desfazer automaticamente.");
      }
      if (snapshot.get("cashAuditProof")) withdrawalFailure("AUDIT_CORRECTION_REQUIRED", "A compra auditada exige correção financeira acompanhada antes de desfazer o vínculo.");
      await assertNoOtherSettlement(transaction, previous.expenseId, snapshot.data()!);
      const localPurchaseRef = snapshot.get("originModule") === "local_purchase"
        ? db.collection("localPurchases").doc(String(snapshot.get("localPurchaseId")))
        : null;
      if (localPurchaseRef && !(await transaction.get(localPurchaseRef)).exists) {
        withdrawalFailure("LOCAL_PURCHASE_STALE", "A compra local vinculada não foi encontrada.");
      }
      const receipt = await findPostedWithdrawalReceipt(transaction, previous.source, previous.expenseId);
      const inactive = { ...previous, active: false, updatedAt: now, updatedBy: actor.userId };
      if (previous.createdExpense) {
        // Keep the protected origin and audit. A correction creates a new revision.
        transaction.update(expenseRef, { status: "cancelled", updatedAt: Timestamp.now(),
          sourceSettlementReversal: { reason: input.reason, reversedAt: now, reversedBy: actor.userId } });
      } else {
        const restore: Raw = { ...previous.previousFields, updatedAt: Timestamp.now() };
        for (const key of previous.previousMissingFields) restore[key] = FieldValue.delete();
        transaction.update(expenseRef, restore);
        if (localPurchaseRef) {
          transaction.update(localPurchaseRef, {
            status: "awaiting_cash_withdrawal",
            withdrawalSettlement: FieldValue.delete(),
            updatedAt: now,
          });
        }
      }
      transaction.set(reference, inactive);
      transaction.set(claimRef(input.sourceId), inactive);
      if (receipt) transaction.update(receipt.ref, cashAuditReversedInboxPatch(now, receipt.get("status")));
      transaction.update(closureRef(id), { withdrawalRevision: FieldValue.increment(1), updatedAt: now });
      writeAudit("withdrawal_unlinked", previous.expenseId);
      return { classification: publicClassification(inactive), idempotent: false };
    }

    const result = withdrawalSources(closure, current.lines);
    assertWithdrawalSourceIntegrity(result);
    const source = result.sources.find(row => row.sourceId === input.sourceId);
    if (!source || !source.identityVerified) withdrawalFailure("IDENTITY_UNVERIFIED", "A sangria precisa de um identificador confirmado pelo PDV. Sincronize novamente; se o PDV não o fornecer, corrija a origem.");
    if (serviceScope && "kind" in serviceScope && operatorPdvReviewIsStale(closure, current.lines, source.operatorId))
      auditFailure("PDV_SOURCE_REVIEW_REQUIRED");
    if (source.fingerprint !== input.fingerprint) withdrawalFailure("SOURCE_CHANGED", "A sangria mudou desde a consulta. Atualize antes de classificar.");
    if (serviceScope && "fresh" in serviceScope && !serviceScope.fresh.sources.some(fresh => fresh.sourceId === source.sourceId && fresh.fingerprint === source.fingerprint
      && fresh.workspaceId === source.workspaceId && fresh.unitId === source.unitId && fresh.settledOn === source.settledOn))
      withdrawalFailure("SOURCE_CHANGED", "Movimento fresco difere da origem persistida; vínculo mantido pendente.");
    if (serviceScope && "fresh" in serviceScope && serviceScope.fresh.movementBindings[source.operatorId] !== appMovementBinding(current.lines,source.operatorId))
      withdrawalFailure("SOURCE_CHANGED", "Movimentos ou devolução de troco diferem da coleta fresca; vínculo mantido pendente.");
    if (confirmedPreLink && (confirmedPreLink.withdrawalAmountCents !== source.amountCents || !Number.isSafeInteger(confirmedPreLink.totalCents)
      || confirmedPreLink.totalCents <= 0 || confirmedPreLink.totalCents > source.amountCents)) withdrawalFailure("APP_CONFIRMATION_INVALID", "Valores do pré-vínculo não correspondem à sangria.");
    const cashAudit = serviceScope && "kind" in serviceScope ? serviceScope : null;
    const documentCents = cashAudit?.evidence.analysis.amountCents ?? null;
    if (cashAudit && (documentCents === null || !Number.isSafeInteger(documentCents) || documentCents <= 0
      || ((documentCents > source.amountCents || auditRule?.kind === "direct_expense")
        && !matchesCashWithdrawalDocumentAmount(documentCents, source.amountCents))
      || cashAudit.evidence.analysis.purchaseDate !== source.settledOn
      || cashAudit.evidence.analysis.supplierTaxId !== auditRule?.supplierTaxId)) {
      auditFailure("AMOUNT_OR_SOURCE_MISMATCH");
    }
    if (serviceScope && "kind" in serviceScope && !previous?.active && !claim?.active
      && (await readWithdrawalFinancialOrigin({ ...source, date: source.settledOn }, transaction)).kind !== "open")
      auditFailure("EXISTING_FINANCIAL_ORIGIN_UNPROVEN");
    if (previous?.active || claim?.active) {
      const same = previous?.active && claim?.active && previous.source.fingerprint === source.fingerprint
        && previous.expenseGuard === claim.expenseGuard && previous.expenseId === claim.expenseId
        && (input.action === "link" ? !previous.createdExpense && previous.expenseId === input.existingExpenseId
          : previous.createdExpense && previous.accountPlanId === input.accountPlanId && previous.resultCenterId === input.resultCenterId && previous.description === input.description);
      if (!same) withdrawalFailure("UNLINK_FIRST", "Desvincule com uma justificativa antes de corrigir a classificação ou a origem desta sangria.");
      const expense = await transaction.get(db.collection("expenses").doc(previous!.expenseId));
      if (!expense.exists || sourceExpenseGuard(expense.data()!) !== previous!.expenseGuard) withdrawalFailure("EXPENSE_CHANGED", "A despesa vinculada foi alterada; confira o vínculo.");
      return { classification: publicClassification(previous!), idempotent: true };
    }
    assertOpenOperator(closure, current.operators, source.operatorId);
    if ((previous || claim) && !input.reason) withdrawalFailure("REASON_REQUIRED", "Informe o motivo para refazer esta classificação.", "VALIDATION");
    if (!previous && current.classifications.length >= MAX_WITHDRAWALS) withdrawalFailure("LIMIT", "Limite de sangrias por fechamento atingido.");
    const revision = Math.max(previous?.revision ?? 0, claim?.revision ?? 0) + 1;
    const expenseId = input.action === "link" ? input.existingExpenseId : `cash_withdrawal_${source.sourceId}_${revision}`;
    const expenseRef = db.collection("expenses").doc(expenseId);
    const expenseSnapshot = await transaction.get(expenseRef);
    const oldExpense = expenseSnapshot.data() ?? {};
    const auditedStockDocumentCents = cashAudit?.purchase ? documentCents : null;
    const expectedChangeCents = input.action === "link" ? preLinkedChangeCents(oldExpense, source)
      : auditedStockDocumentCents !== null ? Math.max(0, source.amountCents - auditedStockDocumentCents) : 0;
    const changeSupplyEvidence = selectChangeSupplyEvidence(current.lines, source, expectedChangeCents, current.classifications,
      cashChangeReservations(current.classifications.filter(row => row.source.sourceId !== source.sourceId), current.lines.flatMap(line => line.metadata.cashMovements ?? [])),
      Boolean(cashAudit))
      ?.map(row => ({ ...row, movementFingerprint: changeSupplyDigest(row.movementFingerprint) }));
    const changeReturnedCents = auditedStockDocumentCents === null ? expectedChangeCents
      : auditedStockChangeCents(auditedStockDocumentCents, source.amountCents, Boolean(changeSupplyEvidence?.length));
    if (changeReturnedCents === null) auditFailure("CHANGE_NOT_EXCLUSIVE");
    if (input.action === "link") {
      if (!expenseSnapshot.exists) withdrawalFailure("EXPENSE_NOT_FOUND", "Despesa não encontrada.", "NOT_FOUND");
      if (authorization === "app-pre-link" && (oldExpense.originModule !== "local_purchase" || oldExpense.localPurchaseWithdrawalSourceId !== source.sourceId)) {
        withdrawalFailure("FORBIDDEN", "A conciliação automática só confirma o vínculo feito no aplicativo.", "AUTHORIZATION");
      }
      if (changeReturnedCents > 0 && !changeSupplyEvidence) {
        withdrawalFailure("CHANGE_NOT_RETURNED", `A nota é menor que a sangria: falta no PDV, neste dia, um suprimento de ${(changeReturnedCents / 100).toFixed(2).replace(".", ",")} devolvendo o troco ao caixa.`);
      }
      assertEligibleWithdrawalExpense(oldExpense, source, WORKSPACE_ID, changeReturnedCents);
      await assertNoOtherSettlement(transaction, expenseId, oldExpense);
      await assertLocalPurchaseCandidate(transaction, expenseId, oldExpense, source, changeReturnedCents, !context ? actor.userId : undefined);
      if (confirmedPreLink && confirmedPreLink.totalCents !== source.amountCents - changeReturnedCents)
        withdrawalFailure("APP_CONFIRMATION_INVALID", "Valor da compra difere do pré-vínculo confirmado.");
    } else if (expenseSnapshot.exists) withdrawalFailure("EXPENSE_COLLISION", "Já existe um registro para esta revisão; confira o vínculo.");
    const catalog = await readClassificationCatalog(transaction, source,
      input.action === "create" ? input.accountPlanId : String(oldExpense.accountPlan || oldExpense.accountId || ""),
      input.action === "create" ? input.resultCenterId : String(oldExpense.resultCenterId || ""), auditRule?.kind);
    if (serviceScope && "kind" in serviceScope && serviceScope.occurrence
      && hashOccurrence({ account: catalog.accountPlanName, center: catalog.resultCenterName }) !== serviceScope.occurrence.selectionHash)
      auditFailure("OCCURRENCE_CATALOG_CHANGED");
    const date = Timestamp.fromDate(new Date(`${source.settledOn}T12:00:00.000Z`));
    const patch: Raw = { workspaceId: source.workspaceId, status: "paid", paidAt: date, paymentState: "paid",
      plannedPaymentMethodType: "cash", plannedPaymentMethodLabel: "Dinheiro — sangria do PDV",
      // The expense is what was actually spent; returned change is cash that went back to the till.
      settlementSummary: sourceSettlementSummary(source.amountCents - changeReturnedCents), sourceSettlement: source };
    if (oldExpense.installments?.length === 1) {
      patch.installments = [{ ...oldExpense.installments[0], status: "paid", paidAt: date }];
    }
    const expense: Raw = input.action === "link" ? { ...oldExpense, ...patch, updatedAt: Timestamp.now() } : {
      ...patch, workspaceId: source.workspaceId, kioskId: source.unitId,
      description: input.description, totalValue: (source.amountCents - changeReturnedCents) / 100,
      competenceDate: date, dueDate: date, ...financialExpenseAccountingFields({ competenceMonth: source.competenceMonth }),
      accountPlan: catalog.accountPlanId, accountId: catalog.accountPlanId, accountPlanName: catalog.accountPlanName,
      resultCenter: catalog.resultCenterName, resultCenterId: catalog.resultCenterId, resultCenterName: catalog.resultCenterName,
      referenceResultCenterId: catalog.resultCenterId, referenceResultCenterName: catalog.resultCenterName,
      paymentMethod: "single", isApportioned: false, hasAccountAllocations: false, hasPersonAllocations: false,
      originModule: serviceScope && "kind" in serviceScope && serviceScope.purchase ? "local_purchase" : "cash_closure",
      ...(serviceScope && "kind" in serviceScope && serviceScope.purchase ? { localPurchaseId: expenseId,
        localPurchaseDate: source.settledOn, localPurchaseFundingSource: "cash_withdrawal", localPurchaseWithdrawalSourceId: source.sourceId } : {}),
      supplier: serviceScope && "kind" in serviceScope ? String(serviceScope.evidence.analysis.supplierName || "") : "",
      ...(serviceScope && "kind" in serviceScope ? { cashAuditProof: { ruleId: serviceScope.ruleId, ruleVersion: serviceScope.authority.rulesVersion,
        decisionOrigin: serviceScope.occurrence ? "documented_occurrence" : "approved_rule",
        ...(serviceScope.occurrence ? { policy: serviceScope.occurrence.policy, model: serviceScope.occurrence.model, planHash: serviceScope.occurrence.planHash,
          catalogHash: serviceScope.occurrence.catalogHash } : {}),
        evidenceId: serviceScope.evidence.archiveId, evidenceSha256: serviceScope.evidence.sha256,
        fiscalProtocol: serviceScope.evidence.fiscalProtocol, documentAmountCents: documentCents } } : {}),
      createdBy: actor.userId, ...(serviceScope && "kind" in serviceScope ? { createdByNamespace: "system.executors" } : {}),
      createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    };
    const localPurchaseId = input.action === "link" && oldExpense.originModule === "local_purchase"
      && typeof oldExpense.localPurchaseId === "string" ? oldExpense.localPurchaseId
      : serviceScope && "kind" in serviceScope && serviceScope.purchase ? expenseId : undefined;
    const classification: WithdrawalClassification = { source, expenseId, ...catalog,
      description: String(expense.description), createdExpense: input.action === "create", changeReturnedCents, active: true, revision,
      ...(serviceScope && "kind" in serviceScope ? { auditEvidence: { messageId: serviceScope.evidence.messageId,
        archiveId: serviceScope.evidence.archiveId, sha256: serviceScope.evidence.sha256, ruleVersion: serviceScope.authority.rulesVersion,
        ...(serviceScope.occurrence ? { planHash: serviceScope.occurrence.planHash, policy: serviceScope.occurrence.policy } : {}) } } : {}),
      ...(localPurchaseId ? { localPurchaseId, localPurchaseSupplierName: String(expense.supplier || expense.description || "Compra local") } : {}),
      ...(changeReturnedCents > 0 && changeSupplyEvidence ? { changeSupplyEvidence } : {}),
      updatedAt: now, updatedBy: actor.userId, expenseGuard: sourceExpenseGuard(expense),
      previousFields: Object.fromEntries(MUTATED_FIELDS.filter(key => key in oldExpense).map(key => [key, oldExpense[key]])),
      previousMissingFields: MUTATED_FIELDS.filter(key => !(key in oldExpense)) };
    transaction.set(expenseRef, expense);
    if (serviceScope && "kind" in serviceScope && serviceScope.purchase) {
      const purchase = serviceScope.purchase;
      transaction.create(db.collection("localPurchases").doc(expenseId), {
        id: expenseId, workspaceId: closure.workspaceId, unitId: closure.kioskId,
        sourceMessageId: serviceScope.evidence.messageId, submissionId: serviceScope.evidence.messageId,
        supplierName: String(serviceScope.evidence.analysis.supplierName || ""), supplierTaxId: serviceScope.evidence.analysis.supplierTaxId,
        purchaseDate: source.settledOn, competenceMonth: source.competenceMonth, totalCents: source.amountCents - changeReturnedCents,
        fundingSource: "cash_withdrawal", accountPlanId: catalog.accountPlanId, accountPlanName: catalog.accountPlanName,
        resultCenterId: catalog.resultCenterId, resultCenterName: catalog.resultCenterName,
        items: purchase.lines.map((line, index) => ({ ...line, resolutionStatus: "resolved", countEntryReference: purchase.countProofs[index] })),
        stockLines: [], stockEntryStatus: "not_needed", countEntryReferences: purchase.countProofs,
        withdrawalSettlement: { sourceId: source.sourceId, closureId: source.closureId, expenseId,
          settledOn: source.settledOn, amountCents: source.amountCents - changeReturnedCents, changeReturnedCents },
        status: "reconciled", cashAuditSagaStatus: "stock_recheck_required", createdBy: actor.userId,
        createdByNamespace: "system.executors", createdAt: now, updatedAt: now,
      });
      for (const [index, ref] of countAllocations.entries()) transaction.set(ref, {
        workspaceId: closure.workspaceId, unitId: closure.kioskId, operationalDate: source.settledOn,
        movementId: purchase.countProofs[index].movementId, sourceId: source.sourceId, purchaseId: expenseId,
        proof: purchase.countProofs[index], status: "reserved", createdAt: now,
      });
      transaction.set(db.collection("cashAuditSagas").doc(source.sourceId), { workspaceId: closure.workspaceId,
        unitId: closure.kioskId, sourceId: source.sourceId, expenseId, status: "stock_recheck_required",
        countMovementIds: purchase.countProofs.map(row => row.movementId), version: 0, updatedAt: now });
    }
    if (input.action === "link" && oldExpense.originModule === "local_purchase"
      && typeof oldExpense.localPurchaseId === "string"
      && withdrawalDocumentIdSchema.safeParse(oldExpense.localPurchaseId).success) {
      transaction.update(db.collection("localPurchases").doc(oldExpense.localPurchaseId), {
        status: "reconciled",
        withdrawalSettlement: {
          sourceId: source.sourceId,
          closureId: source.closureId,
          expenseId,
          settledOn: source.settledOn,
          amountCents: source.amountCents - changeReturnedCents,
          changeReturnedCents,
        },
        updatedAt: now,
      });
    }
    transaction.set(reference, classification);
    transaction.set(claimRef(source.sourceId), classification);
    if (auditMessage) {
      transaction.update(auditMessage.ref, cashAudit?.purchase
        ? { cashAuditStatus: "financial_applied", linkedExpenseId: expenseId, updatedAt: now }
        : cashAuditPostedInboxPatch(expenseId, now, auditMessage.get("status")));
    }
    if (fiscalClaim && serviceScope && "kind" in serviceScope) transaction.set(fiscalClaim, { workspaceId: closure.workspaceId,
      unitId: closure.kioskId, sourceId: source.sourceId, expenseId, evidenceId: serviceScope.evidence.archiveId,
      sha256: serviceScope.evidence.sha256, issuerTaxId: serviceScope.evidence.analysis.supplierTaxId,
      fiscalModel: serviceScope.evidence.analysis.purchaseDocumentKind, fiscalProtocol: serviceScope.evidence.fiscalProtocol,
      ruleVersion: serviceScope.authority.rulesVersion, createdAt: now });
    const reservations = cashChangeReservations([...current.classifications.filter(row => row.source.sourceId !== source.sourceId), classification], current.lines.flatMap(line => line.metadata.cashMovements ?? []));
    const targetLine = current.lines.find(line => line.id === source.lineId)!;
    const supplyClassifications = classifyAutomaticCashFund({ workspaceId: closure.workspaceId, date: closure.date,
      operatorId: source.operatorId, now, existing: targetLine.metadata.supplyClassifications,
      movements: targetLine.metadata.cashMovements, reservations });
    if (JSON.stringify(supplyClassifications) !== JSON.stringify(targetLine.metadata.supplyClassifications ?? [])) {
      const normalized = normalizeCashClosureWithLines(closure, current.lines.map(line => line.id === targetLine.id
        ? { ...line, metadata: { ...line.metadata, supplyClassifications } } : line));
      const projected = buildCashClosureOperators({ ...normalized, existingOperators: current.operators, now });
      projected.operators = projected.operators.map(operator => current.operators.find(existing => existing.operatorId === operator.operatorId && existing.status === "approved") ?? operator);
      const next = withCashClosureOperatorAggregate(normalized.closure, projected.operators, now);
      transaction.set(closureRef(id).collection("lines").doc(targetLine.id), normalized.lines.find(line => line.id === targetLine.id)!);
      const operator = projected.operators.find(row => row.operatorId === source.operatorId);
      if (operator) transaction.set(closureRef(id).collection("cashClosureOperators").doc(operator.id), operator);
      transaction.set(closureRef(id), { ...next, withdrawalRevision: FieldValue.increment(1), updatedAt: now });
    } else transaction.update(closureRef(id), { withdrawalRevision: FieldValue.increment(1), updatedAt: now });
    writeAudit(input.action === "create" ? "withdrawal_expense_created"
      : authorization === "app-pre-link" ? "withdrawal_expense_linked_by_app" : "withdrawal_expense_linked", expenseId);
    return { classification: publicClassification(classification), idempotent: false };
  };
  return serviceScope && "budget" in serviceScope ? serviceScope.budget.transaction(db, execute) : db.runTransaction(execute);
}

/** Called BEFORE all writes in every finalization path, legacy included. */
export async function assertWithdrawalsClassified(transaction: Transaction, closure: CashClosure, lines: CashClosureLine[], operatorId?: string) {
  const result = withdrawalSources(closure, lines);
  assertWithdrawalSourceIntegrity(result);
  const snapshot = await transaction.get(closureRef(closure.id).collection("withdrawals").limit(MAX_WITHDRAWALS + 1));
  if (snapshot.size > MAX_WITHDRAWALS) withdrawalFailure("LIMIT", "Limite operacional de sangrias excedido.");
  const active = snapshot.docs.map(doc => doc.data() as WithdrawalClassification).filter(row => row.active && (!operatorId || row.source.operatorId === operatorId));
  const sources = result.sources.filter(row => !operatorId || row.operatorId === operatorId);
  if (active.some(row => !sources.some(source => source.sourceId === row.source.sourceId))) {
    withdrawalFailure("ORPHAN_CLASSIFICATION", "Há uma despesa de sangria removida ou alterada na origem. Desvincule-a com justificativa antes de finalizar.");
  }
  for (const source of sources) {
    const classification = active.find(row => row.source.sourceId === source.sourceId);
    if (!source.identityVerified || !classification || classification.source.fingerprint !== source.fingerprint) {
      withdrawalFailure("CLASSIFICATION_REQUIRED", "Classifique todas as sangrias deste operador com os dados atuais do PDV antes de finalizar.");
    }
    const [claim, expense] = await Promise.all([
      transaction.get(claimRef(source.sourceId)), transaction.get(db.collection("expenses").doc(classification.expenseId)),
    ]);
    if (!claim.data()?.active || claim.data()?.source?.fingerprint !== source.fingerprint
      || claim.data()?.source?.closureId !== closure.id || claim.data()?.expenseId !== classification.expenseId
      || !expense.exists || expense.data()?.status !== "paid" || expense.data()?.workspaceId !== closure.workspaceId
      || sourceExpenseGuard(expense.data()!) !== classification.expenseGuard) {
      withdrawalFailure("CLASSIFICATION_STALE", "O vínculo financeiro de uma sangria mudou. Confira a classificação antes de finalizar.");
    }
    if (expense.get("cashAuditProof") && classification.localPurchaseId) {
      const saga = await transaction.get(db.collection("cashAuditSagas").doc(source.sourceId));
      if (saga.get("status") !== "verified" || saga.get("expenseId") !== classification.expenseId)
        withdrawalFailure("AUDIT_STOCK_PENDING", "A referência à entrada da contagem ainda não foi confirmada.");
    }
    if (classification.auditEvidence) {
      const [evidence, archive] = await Promise.all([
        transaction.get(db.collection("cashWithdrawalEvidence").doc(source.sourceId)),
        transaction.get(db.collection("cashWithdrawalDocuments").doc(classification.auditEvidence.archiveId)),
      ]);
      if (evidence.get("source.fingerprint") !== source.fingerprint
        || JSON.stringify(evidence.get("submissionIds")) !== JSON.stringify([classification.auditEvidence.messageId])
        || archive.get("sha256") !== classification.auditEvidence.sha256 || archive.get("status") !== "stored")
        withdrawalFailure("AUDIT_EVIDENCE_CHANGED", "A prova documental da sangria mudou; confira antes de finalizar.");
    }
    await readClassificationCatalog(transaction, source, classification.accountPlanId, classification.resultCenterId);
  }
}

/**
 * Conciliação automática: transforma em vínculo definitivo cada pré-vínculo feito no aplicativo
 * que o fechamento do dia já consegue comprovar. O que não passar (operador já aprovado, troco sem
 * suprimento, sangria alterada) fica como está, para o financeiro resolver no painel.
 */
export async function autoLinkAppPreLinks(closureId: string, context: ServerUserContext) {
  return executeAppPreLinks(closureId, context);
}

/** Job-only domain executor: no synthetic user context; actor comes from the confirmed app record. */
type PreparedAppBridge = { scope: ConfirmedAppScope; fingerprint: string; rows: Array<{ source: WithdrawalSource; expenseId: string }> };
async function prepareAppBridge(scope: ConfirmedAppScope): Promise<PreparedAppBridge> {
  return scope.budget.readUnit(async read => {
    const id = `${scope.kioskId}_${scope.date}`, ref = closureRef(id), header = await read(() => ref.get());
    if (!header.exists || header.get("workspaceId") !== scope.workspaceId || header.get("kioskId") !== scope.kioskId || header.get("date") !== scope.date)
      withdrawalFailure("SOURCE_CHANGED", "Cabeçalho da origem fresca não está disponível.");
    if (header.get("status") === "approved") return { scope, rows: [], fingerprint: evidenceHash([scope.kioskId, scope.fresh.fingerprint, "approved"]) };
    const [lines, classifications] = await Promise.all([
      read(() => ref.collection("lines").limit(351).get()), read(() => ref.collection("withdrawals").limit(MAX_WITHDRAWALS + 1).get()),
    ]);
    if (lines.size > 350 || classifications.size > MAX_WITHDRAWALS) withdrawalFailure("LIMIT", "Limite do bridge excedido.");
    const parsed = withdrawalSources(value<CashClosure>(header), lines.docs.map(row => value<CashClosureLine>(row))); assertWithdrawalSourceIntegrity(parsed);
    const active = new Set(classifications.docs.filter(row => row.get("active") === true).map(row => row.id));
    const sources = parsed.sources.filter(source => source.identityVerified && !active.has(source.sourceId));
    const snapshots = sources.length ? await read(() => db.getAll(...sources.map(source => db.collection(LOCAL_PURCHASE_WITHDRAWAL_LINKS).doc(source.sourceId)),
      { fieldMask: ["sourceId", "workspaceId", "unitId", "purchaseId"] })) : [];
    const rows = snapshots.filter(snapshot => snapshot.exists).map(snapshot => ({ source: sources.find(source => source.sourceId === snapshot.id)!,
      expenseId: snapshot.get("workspaceId") === scope.workspaceId && snapshot.get("unitId") === scope.kioskId && typeof snapshot.get("purchaseId") === "string" ? snapshot.get("purchaseId") as string : "" }))
      .sort((left, right) => left.source.sourceId.localeCompare(right.source.sourceId));
    return { scope, rows, fingerprint: evidenceHash({ unitId: scope.kioskId, fresh: scope.fresh.fingerprint,
      links: snapshots.filter(row => row.exists).map(row => [row.id, row.updateTime?.toMillis()]).sort() }) };
  });
}
export type AppBridgeResult = { kioskId: string; state: "complete" | "pending" | "deferred" | "uncertain";
  reason?: "unit_budget" | "fresh_source_unavailable" | "deadline" | "read_budget" | "link_budget" | "source_not_proven" | "verify_commit" | "proof_pending"; linked: number; pending: number | null };
export async function runConfirmedAppBridge(input: {
  workspaceId: string; date: string; units: { id: string; fresh?: FreshConfirmedAppSource }[];
  deadlineAt: number; continuation?: AppBridgeContinuation; checkpoints?: Record<string, AppBridgeUnitCheckpoint>; now?: () => number;
}) {
  const budget = new AppBridgeBudget(input.deadlineAt, input.now), contexts: PreparedAppBridge[] = [], results: AppBridgeResult[] = [];
  const selected = [...input.units].sort((a, b) => a.id.localeCompare(b.id));
  for (const [index, unit] of selected.entries()) {
    if (index >= APP_BRIDGE_LIMITS.units) { results.push({ kioskId: unit.id, state: "deferred", reason: "unit_budget", linked: 0, pending: null }); continue; }
    if (!unit.fresh) { results.push({ kioskId: unit.id, state: "pending", reason: "fresh_source_unavailable", linked: 0, pending: null }); continue; }
    try { contexts.push(await prepareAppBridge({ workspaceId: input.workspaceId, kioskId: unit.id, date: input.date, fresh: unit.fresh, budget })); }
    catch (error) { results.push({ kioskId: unit.id, state: error instanceof AppBridgeDeferred ? "deferred" : "pending", reason: error instanceof AppBridgeDeferred ? error.reason : "source_not_proven", linked: 0, pending: null }); }
  }
  const fingerprint = evidenceHash(contexts.map(context => [context.scope.kioskId, context.fingerprint]).sort());
  const previous = input.continuation?.version === 1 && input.continuation.orderedSetFingerprint === fingerprint ? input.continuation : undefined;
  const continuation: AppBridgeContinuation = { version: 1, orderedSetFingerprint: fingerprint, afterByUnit: {}, uncertainByUnit: {} };
  for (const context of contexts) {
    const unitId = context.scope.kioskId, checkpoint = input.checkpoints?.[unitId];
    const after = checkpoint?.fingerprint === context.fingerprint ? checkpoint?.after : previous?.afterByUnit?.[unitId];
    if (typeof after === "string" && /^[a-f0-9]{64}$/.test(after)) continuation.afterByUnit[unitId] = after;
    const uncertain = checkpoint?.uncertain ?? previous?.uncertainByUnit?.[unitId];
    if (typeof uncertain === "string" && context.rows.some(row => row.source.sourceId === uncertain)) {
      continuation.uncertainByUnit[unitId] = uncertain; results.push({ kioskId: unitId, state: "uncertain", reason: "verify_commit", linked: 0, pending: context.rows.length }); continue;
    }
    const next = context.rows.find(row => !after || row.source.sourceId > after);
    if (!next) { results.push({ kioskId: unitId, state: context.rows.length ? "pending" : "complete", ...(context.rows.length ? { reason: "proof_pending" as const } : {}), linked: 0, pending: context.rows.length }); continue; }
    try {
      await executeWithdrawalClassification(`${unitId}_${input.date}`, { action: "link", sourceId: next.source.sourceId, fingerprint: next.source.fingerprint, existingExpenseId: next.expenseId }, undefined, "app-pre-link", context.scope);
      continuation.afterByUnit[unitId] = next.source.sourceId;
      results.push({ kioskId: unitId, state: context.rows.length > 1 ? "deferred" : "complete", ...(context.rows.length > 1 ? { reason: "link_budget" as const } : {}), linked: 1, pending: context.rows.length - 1 });
    } catch (error) {
      if (error instanceof AppBridgeDeferred) results.push({ kioskId: unitId, state: "deferred", reason: error.reason, linked: 0, pending: context.rows.length });
      else {
        let known = false; try { const code = Object.getOwnPropertyDescriptor(error, "code")?.value; known = typeof code === "string" && code.startsWith("CASH_WITHDRAWAL_"); } catch { /* Never inspect SDK/provider messages. */ }
        if (known) continuation.afterByUnit[unitId] = next.source.sourceId; else continuation.uncertainByUnit[unitId] = next.source.sourceId;
        results.push({ kioskId: unitId, state: known ? "pending" : "uncertain", reason: known ? "proof_pending" : "verify_commit", linked: 0, pending: context.rows.length });
      }
    }
  }
  const checkpoints = Object.fromEntries(contexts.map(context => {
    const unitId = context.scope.kioskId;
    return [unitId, { fingerprint: context.fingerprint,
      ...(continuation.afterByUnit[unitId] ? { after: continuation.afterByUnit[unitId] } : {}),
      ...(continuation.uncertainByUnit[unitId] ? { uncertain: continuation.uncertainByUnit[unitId] } : {}) }];
  }));
  return { results, continuation, checkpoints, budget: budget.stats() };
}
export async function autoLinkConfirmedAppPreLinks(scope: Omit<ConfirmedAppScope, "budget"> & { deadlineAt?: number }) {
  return runConfirmedAppBridge({ workspaceId: scope.workspaceId, date: scope.date, units: [{ id: scope.kioskId, fresh: scope.fresh }], deadlineAt: scope.deadlineAt ?? Date.now() + 30_000 });
}

async function executeAppPreLinks(closureId: string, context?: ServerUserContext, serviceScope?: ConfirmedAppScope) {
  if (!withdrawalDocumentIdSchema.safeParse(closureId).success) return { linked: [] as string[], pending: [] as string[] };
  const header = await closureRef(closureId).get();
  if (!header.exists || header.get("workspaceId") !== (context?.workspace_id ?? serviceScope?.workspaceId)) return { linked: [], pending: [] };
  if (!context && (!serviceScope || header.get("kioskId") !== serviceScope.kioskId || header.get("date") !== serviceScope.date))
    withdrawalFailure("FORBIDDEN", "Pré-vínculo fora do escopo de serviço.", "AUTHORIZATION");
  if (header.get("status") === "approved") return { linked: [], pending: [] };
  const [lines, classifications] = await Promise.all([
    closureRef(closureId).collection("lines").limit(351).get(),
    closureRef(closureId).collection("withdrawals").limit(MAX_WITHDRAWALS + 1).get(),
  ]);
  if (lines.size > 350 || classifications.size > MAX_WITHDRAWALS) withdrawalFailure("LIMIT", "Limite de pré-vínculos excedido.");
  const { sources } = withdrawalSources(value<CashClosure>(header), lines.docs.map(row => value<CashClosureLine>(row)));
  const active = new Set(classifications.docs.filter(row => row.get("active") === true).map(row => row.id));
  const open = sources.filter(source => source.identityVerified && !active.has(source.sourceId));
  const preLinks = await listWithdrawalPreLinks(open);
  const linked: string[] = [];
  const pending: string[] = [];
  for (const preLink of preLinks) {
    const source = open.find(row => row.sourceId === preLink.sourceId)!;
    await executeWithdrawalClassification(closureId, { action: "link", sourceId: source.sourceId, fingerprint: source.fingerprint, existingExpenseId: preLink.expenseId }, context, "app-pre-link", serviceScope)
      .then(() => linked.push(preLink.expenseId))
      .catch(() => pending.push(preLink.expenseId));
  }
  return { linked, pending };
}
