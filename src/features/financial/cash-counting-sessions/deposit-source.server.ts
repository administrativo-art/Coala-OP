import "server-only";
import { createHash } from "node:crypto";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import type { CashCountingSessionOperator, CashCountingSession } from "./types";
import type { ServerUserContext } from "@/lib/auth-server";
import { assertCashCountingSessionClosureAccess, canManageCashCountingSessionsOfOthers } from "./access.server";

export const COUNT_KEYS = "cashCountingOperatorKeys";
export const PDV_OPERATOR_NAMESPACE = "pdvlegal.usuariopdv" as const;
export type CountingScope = { workspaceId: string; kioskId: string; refDate: string; operatorId: string };
export type CountingClaim = CountingScope & { operatorNamespace: typeof PDV_OPERATOR_NAMESPACE; source: "manual_deposit" | "legacy_approval";
  sessionId: string | null; sessionOperatorId: string | null; version: number; state: "active" | "legacy_bound" };
export const countKey = (scope: CountingScope) => createHash("sha256").update(JSON.stringify([
  scope.workspaceId, scope.kioskId, scope.refDate, PDV_OPERATOR_NAMESPACE, scope.operatorId,
])).digest("hex");
export function countingFailure(code: string, safeMessage: string, kind: "CONFLICT" | "VALIDATION" | "AUTHORIZATION" | "NOT_FOUND" = "CONFLICT"): never {
  throw new AppError({ code: `DEPOSIT_COUNT_${code}`, kind, safeMessage });
}
export function assertClaimScope(claim: CountingClaim, scope: CountingScope) {
  if (claim.workspaceId !== scope.workspaceId || claim.kioskId !== scope.kioskId || claim.refDate !== scope.refDate
    || claim.operatorId !== scope.operatorId || claim.operatorNamespace !== PDV_OPERATOR_NAMESPACE) countingFailure("CLAIM_INVALID", "Vínculo financeiro inconsistente; confira esta contagem.");
}
export async function readCountingClaim(tx: FirebaseFirestore.Transaction, scope: CountingScope) {
  const ref = db.collection(COUNT_KEYS).doc(countKey(scope)), snapshot = await tx.get(ref);
  const claim = snapshot.exists ? snapshot.data() as CountingClaim : null;
  if (claim) assertClaimScope(claim, scope);
  return { ref, claim };
}
export function authorizeCountingSourceSession(session: Pick<CashCountingSession, "workspaceId" | "kioskIds" | "openedBy"> | undefined,
  context: ServerUserContext | undefined, permission: "view" | "approve" | "reopen" = "view", manage = false) {
  if (!context || !session || session.workspaceId !== context.workspace_id || !Array.isArray(session.kioskIds) || !session.kioskIds.length)
    countingFailure("SESSION_FORBIDDEN", "Sessão de origem fora do escopo autorizado.", "AUTHORIZATION");
  try { assertCashCountingSessionClosureAccess(context, permission, session); }
  catch { countingFailure("SESSION_FORBIDDEN", "Sem acesso a todas as unidades da sessão de origem.", "AUTHORIZATION"); }
  if (manage && session.openedBy !== context.decoded.uid && !canManageCashCountingSessionsOfOthers(context))
    countingFailure("SESSION_FORBIDDEN", "Sem gestão da sessão de origem.", "AUTHORIZATION");
}
export async function readIndependentCount(tx: FirebaseFirestore.Transaction, scope: CountingScope,
  context?: ServerUserContext, permission: "view" | "approve" | "reopen" = "view", manage = false) {
  const key = await readCountingClaim(tx, scope);
  if (!key.claim || key.claim.source !== "manual_deposit") return { ...key, record: null };
  const claim = key.claim;
  if (!claim.sessionId || !claim.sessionOperatorId) countingFailure("CLAIM_INVALID", "Contagem vinculada sem sessão identificada.");
  const sessionRef = db.collection("cashCountingSessions").doc(claim.sessionId!);
  const session = await tx.get(sessionRef);
  authorizeCountingSourceSession(session.data() as CashCountingSession | undefined, context, permission, manage);
  const ref = sessionRef.collection("operators").doc(claim.sessionOperatorId!);
  const snapshot = await tx.get(ref), record = snapshot.data() as CashCountingSessionOperator | undefined;
  if (!record || record.source !== "manual_deposit" || record.sessionId !== claim.sessionId || record.id !== claim.sessionOperatorId || record.countKey !== key.ref.id || record.version !== claim.version
    || record.workspaceId !== scope.workspaceId || record.kioskId !== scope.kioskId || record.refDate !== scope.refDate
    || record.operatorId !== scope.operatorId || record.operatorNamespace !== PDV_OPERATOR_NAMESPACE
    || !Number.isSafeInteger(record.countedCashCents) || record.countedCashCents < 0
    || !record.countedBy || record.countedBy.startsWith("system:") || !record.countedAt) countingFailure("CLAIM_INVALID", "A evidência humana desta contagem está inconsistente.");
  return { ...key, record: record!, recordRef: ref };
}

/** Legacy producers READ this key in their financial transaction; their existing canonical writes serialize with manual preflight. */
export async function prepareLegacyCountingClaim(tx: FirebaseFirestore.Transaction, scope: CountingScope, link: { sessionId?: string; sessionOperatorId?: string } = {}) {
  const key = await readCountingClaim(tx, scope);
  if (key.claim?.source === "manual_deposit") countingFailure("INDEPENDENT_SOURCE", "O numerário já tem contagem independente; a auditoria não pode alocá-lo novamente.");
  // Defensive compatibility only: no new legacy reservation is created by this version.
  if (key.claim?.sessionId && link.sessionId && key.claim.sessionId !== link.sessionId) countingFailure("LEGACY_BOUND", "A contagem já está vinculada a outra sessão.");
  return { ref: key.ref, value: key.claim };
}

/** Exact bounded preflight. No truncated page, missing reference or unattributed item means free money. */
export async function inspectLegacyDepositSource(tx: FirebaseFirestore.Transaction, scope: CountingScope, context?: ServerUserContext, permission: "view" | "approve" = "approve") {
  const closureId = `${scope.kioskId}_${scope.refDate}`, closureRef = db.collection("cashClosures").doc(closureId);
  const operatorIdPart = scope.operatorId.trim().replaceAll("/", "%2F");
  const [closure, operator, cash, previous, items, adjustments] = await Promise.all([
    tx.get(closureRef), tx.get(closureRef.collection("cashClosureOperators").doc(operatorIdPart)),
    tx.get(closureRef.collection("lines").doc(`${operatorIdPart}_cash`)),
    tx.get(db.collectionGroup("operators").where("workspaceId", "==", scope.workspaceId).where("kioskId", "==", scope.kioskId)
      .where("closureDate", "==", scope.refDate).where("operatorId", "==", scope.operatorId).limit(2).select("sessionId")),
    tx.get(db.collectionGroup("items").where("workspaceId", "==", scope.workspaceId).where("closureId", "==", closureId).limit(101).select("batchId")),
    tx.get(db.collection("cashDepositAdjustments").where("workspaceId", "==", scope.workspaceId).where("closureId", "==", closureId).limit(101)),
  ]);
  if (previous.size > 1 || items.size > 100 || adjustments.size > 100) countingFailure("LEGACY_LIMIT", "Histórico excede o limite ou tem vínculos duplicados; confira esta chave.");
  if (closure.exists && (closure.get("workspaceId") !== scope.workspaceId || closure.get("kioskId") !== scope.kioskId || closure.get("date") !== scope.refDate)) countingFailure("LEGACY_SCOPE", "Fechamento fora do escopo da contagem.");
  const sessionIds = new Set<string>(), batchIds = new Set<string>(), billIds = new Set<string>(), ledgerIds = new Set<string>(), adjustmentIds = new Set<string>();
  let financial = previous.size > 0 || adjustments.size > 0;
  const id = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 500 && !value.includes("/");
  const add = (set: Set<string>, value: unknown) => { if (value == null || value === "") return; if (!id(value)) countingFailure("LEGACY_REFERENCE", "Referência financeira inválida."); set.add(value as string); };
  const visit = (data: FirebaseFirestore.DocumentData) => {
    add(sessionIds, data.countingSessionId); add(batchIds, data.batchId); add(adjustmentIds, data.adjustmentId);
    for (const field of ["manualSplitBatchIds", "targetBatchIds", "batchIds"]) {
      if (data[field] != null && !Array.isArray(data[field])) countingFailure("LEGACY_REFERENCE", "Lista de vínculos financeiros inválida.");
      for (const value of data[field] ?? []) add(batchIds, value);
    }
    if (data.interCobrancaIds != null && !Array.isArray(data.interCobrancaIds)) countingFailure("LEGACY_REFERENCE", "Lista de cobranças inválida.");
    add(billIds, data.interCobrancaId); for (const value of data.interCobrancaIds ?? []) add(billIds, value);
    add(ledgerIds, data.ledgerTransactionId);
  };
  const header = closure.data(), target = operator.data();
  if (header) { visit(header); if (header.cashDeposit) visit(header.cashDeposit); }
  if (target) {
    visit(target); if (target.cashDeposit) visit(target.cashDeposit);
    if (target.status === "approved" || target.countingSessionId || target.cashDeposit?.allocationReason
      || target.cashDeposit?.status && target.cashDeposit.status !== "not_eligible") financial = true;
  }
  const headerBound = !!header && (header.status === "approved" || header.countingSessionId || header.cashDeposit?.batchId
    || header.cashDeposit?.allocationReason || header.cashDeposit?.status && header.cashDeposit.status !== "not_eligible");
  for (const row of previous.docs) {
    const parent = row.ref.parent.parent;
    if (!parent || parent.parent.id !== "cashCountingSessions" || row.ref.path.split("/").length !== 4) countingFailure("LEGACY_PARENT", "Registro de contagem com parent desconhecido.");
    add(sessionIds, parent.id);
  }
  for (const row of items.docs) {
    const parent = row.ref.parent.parent;
    if (!parent || parent.parent.id !== "cashDepositBatches" || row.ref.path.split("/").length !== 4) countingFailure("LEGACY_PARENT", "Item financeiro com parent desconhecido.");
    add(batchIds, parent.id); // Authorization of this batch precedes loading its personal item body.
  }
  for (const row of adjustments.docs) { adjustmentIds.add(row.id); visit(row.data()); }
  let refs = 0, batchItemReads = 0, closureAttributedCents = 0;
  const seen = new Set<string>();
  const read = async (collection: "cashCountingSessions" | "cashDepositBatches" | "interCobrancas" | "transactions" | "cashDepositAdjustments", value: string) => {
    const path = `${collection}/${value}`; if (seen.has(path)) return null; seen.add(path);
    if (++refs > 100) countingFailure("LEGACY_LIMIT", "Mais de100 referências financeiras para esta chave.");
    const collections = { cashCountingSessions: db.collection("cashCountingSessions"), cashDepositBatches: db.collection("cashDepositBatches"),
      interCobrancas: db.collection("interCobrancas"), transactions: db.collection("transactions"), cashDepositAdjustments: db.collection("cashDepositAdjustments") };
    const snapshot = await tx.get(collections[collection].doc(value));
    if (!snapshot.exists || snapshot.get("workspaceId") !== scope.workspaceId) countingFailure("LEGACY_REFERENCE", "Vínculo financeiro ausente ou fora do workspace.");
    return snapshot;
  };
  // Every referenced batch must have a complete authorized item set, including session/split/adjustment chains.
  let previousRefs = -1;
  while (refs !== previousRefs) {
    previousRefs = refs;
    for (const value of sessionIds) {
      const snapshot = await read("cashCountingSessions", value); if (!snapshot) continue;
      const data = snapshot.data()!;
      authorizeCountingSourceSession(data as CashCountingSession, context, permission);
      if (!data.kioskIds.includes(scope.kioskId) || !Array.isArray(data.batchIds) || data.batchIds.length === 0 && previous.empty) countingFailure("LEGACY_AMBIGUOUS", "Sessão vinculada sem composição completamente atribuída.");
      visit(data);
    }
    for (const value of batchIds) {
      const snapshot = await read("cashDepositBatches", value); if (!snapshot) continue;
      const data = snapshot.data()!;
      const kioskIds = Array.isArray(data.kioskIds) && data.kioskIds.length ? data.kioskIds : [data.kioskId];
      authorizeCountingSourceSession({ workspaceId: data.workspaceId, kioskIds, openedBy: "" }, context, permission);
      if (!Number.isSafeInteger(data.itemCount) || data.itemCount < 1) countingFailure("LEGACY_AMBIGUOUS", "Lote vinculado sem quantidade de itens comprovada.");
      const remaining = 100 - batchItemReads;
      if (data.itemCount > remaining) countingFailure("LEGACY_LIMIT", "Mais de100 itens na cadeia financeira desta chave.");
      const children = await tx.get(snapshot.ref.collection("items").limit(remaining + 1));
      batchItemReads += children.size;
      if (children.size !== data.itemCount || batchItemReads > 100) countingFailure("LEGACY_AMBIGUOUS", "Itens do lote não conferem com sua composição completa.");
      for (const item of children.docs) {
        const fact = item.data(), breakdown = Array.isArray(fact.operatorBreakdown) ? fact.operatorBreakdown : [];
        if (fact.workspaceId !== scope.workspaceId || fact.batchId && fact.batchId !== value
          || fact.operatorId != null && (typeof fact.operatorId !== "string" || !fact.operatorId)
          || !fact.operatorId && breakdown.length === 0
          || breakdown.some((entry: { operatorId?: unknown } | null) => !entry || typeof entry.operatorId !== "string" || !entry.operatorId)) countingFailure("LEGACY_AMBIGUOUS", "Composição sem atribuição completa por operador.");
        if (!Number.isSafeInteger(fact.amountCents)) countingFailure("LEGACY_AMBIGUOUS", "Valor de item financeiro não comprovado.");
        if (fact.closureId === closureId && (Object.hasOwn(fact, "kioskId") && (typeof fact.kioskId !== "string" || fact.kioskId !== scope.kioskId)
          || Object.hasOwn(fact, "closureDate") && (typeof fact.closureDate !== "string" || fact.closureDate !== scope.refDate))) countingFailure("LEGACY_AMBIGUOUS", "Unidade ou data do item contradiz o fechamento vinculado.");
        const matchesOperator = fact.operatorId === scope.operatorId || breakdown.some((entry: { operatorId: string }) => entry.operatorId === scope.operatorId);
        const knownOtherScope = typeof fact.kioskId === "string" && typeof fact.closureDate === "string"
          && (fact.kioskId !== scope.kioskId || fact.closureDate !== scope.refDate) && !String(fact.closureId).startsWith("counting-session:");
        if (matchesOperator && !knownOtherScope) financial = true;
        if (fact.closureId === closureId) closureAttributedCents += fact.amountCents;
        visit(fact);
      }
      if (data.status === "issuing") financial = true; // Uncertain issuance is never evidence of a free key.
      visit(data);
    }
    for (const value of adjustmentIds) {
      const snapshot = await read("cashDepositAdjustments", value); if (!snapshot) continue;
      const data = snapshot.data()!;
      if (data.closureId !== closureId) countingFailure("LEGACY_REFERENCE", "Ajuste vinculado fora do fechamento.");
      financial = true; visit(data);
    }
    for (const value of billIds) {
      const snapshot = await read("interCobrancas", value); if (!snapshot) continue;
      const data = snapshot.data()!;
      if (!id(data.batchId)) countingFailure("LEGACY_AMBIGUOUS", "Cobrança sem vínculo explícito com o lote.");
      visit(data);
    }
    for (const value of ledgerIds) {
      const snapshot = await read("transactions", value); if (!snapshot) continue;
      const data = snapshot.data()!;
      if (data.sourceType !== "cash_deposit_batch" || !id(data.cashDepositBatchId) || data.sourceId !== data.cashDepositBatchId) countingFailure("LEGACY_AMBIGUOUS", "Ledger sem vínculo explícito com o lote.");
      add(batchIds, data.cashDepositBatchId); visit(data);
    }
  }
  const aggregateEligibleCents = header?.cashDeposit?.eligibleCents;
  if (previous.empty && headerBound && (!Number.isSafeInteger(aggregateEligibleCents)
    || aggregateEligibleCents !== closureAttributedCents)) countingFailure("LEGACY_AMBIGUOUS", "Agregado financeiro não reconciliado integralmente aos itens atribuídos.");
  const financiallyBound = financial || header?.status === "approved" || Boolean(headerBound && batchIds.size === 0);
  const previousRow = previous.docs[0];
  let legacyRecord: CashCountingSessionOperator | null = null;
  if (previousRow) {
    const parent = previousRow.ref.parent.parent!, session = await tx.get(parent);
    authorizeCountingSourceSession(session.data() as CashCountingSession | undefined, context, permission, permission === "approve");
    const full = await tx.get(previousRow.ref);
    if (full.get("source") === "manual_deposit") countingFailure("CLAIM_INVALID", "Contagem independente sem reserva durável correspondente.");
    legacyRecord = { ...full.data(), id: full.id, source: "legacy_approval", sessionId: parent.id } as CashCountingSessionOperator;
  }
  const line = cash.data();
  if (line && (line.workspaceId !== scope.workspaceId || line.kioskId !== scope.kioskId || line.date !== scope.refDate || line.operatorId !== scope.operatorId)) countingFailure("LEGACY_SCOPE", "Linha física fora da identidade da contagem.");
  const draft = line && line.countedCents !== null && Number.isSafeInteger(line.countedCents) && line.countedBy && !String(line.countedBy).startsWith("system:")
    ? { closureId, lineId: cash.id, countedCashCents: line.countedCents as number, countedBy: String(line.countedBy), countedAt: String(line.countedAt ?? ""),
      fingerprint: createHash("sha256").update(JSON.stringify([closureId, cash.id, line.countedCents, line.countedBy, line.countedAt])).digest("hex") } : null;
  return { financiallyBound, legacyRecord, closureId: closure.exists ? closureId : null, draft, reads: 6 + previous.size + items.size + adjustments.size + refs + batchItemReads };
}

/** Closure-wide legacy adjustments have no operator attribution: every canonical key must be reserved. */
export async function prepareLegacyClosureClaims(tx: FirebaseFirestore.Transaction, closureId: string) {
  const ref = db.collection("cashClosures").doc(closureId), [head, rows] = await Promise.all([tx.get(ref), tx.get(ref.collection("cashClosureOperators").limit(51))]);
  if (!head.exists || rows.empty || rows.size > 50) countingFailure("LEGACY_AMBIGUOUS", "Ajuste legado sem conjunto canônico completo de operadores.");
  const data = head.data()!;
  const claims = [];
  for (const row of rows.docs) claims.push(await prepareLegacyCountingClaim(tx, { workspaceId: data.workspaceId, kioskId: data.kioskId, refDate: data.date, operatorId: String(row.get("operatorId")) }));
  return claims;
}
