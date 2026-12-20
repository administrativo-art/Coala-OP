import { financialSourceTransition } from "./financial-source";
import "server-only";
import { projectCashClosureAudit } from "./audit-disposition";
import { cashChangeReservations } from "./change-supply-proof.server";
import { electronicChannelAudits } from "./electronic-audit.server";
import { readIndependentCount, prepareLegacyCountingClaim, countingFailure } from "../cash-counting-sessions/deposit-source.server";
import { projectIndependentCashCount, loadIndependentCashCounts, readIndependentCashCountsForOperators } from "../cash-counting-sessions/audit-evidence.server";

import { randomUUID } from "node:crypto";
import type { Transaction } from "firebase-admin/firestore";
import type { ServerUserContext } from "@/lib/auth-server";
import { assertCashClosureAccess, assertCashClosureDivergenceApproval } from "./access.server";
import { assertWithdrawalsClassified } from "./withdrawal-classification.server";
import { hasIncompleteCashImport } from "./daily-conference";
import { cashSyncUnitRef } from "./daily-sync-attempts.server";
import { auditElectronicBinding } from "../cash-audit/electronic-close.server";
import { assertCashAuditAuthority, type CashAuditAuthority } from "../cash-audit/authority.server";
import { withdrawalFailure, MAX_WITHDRAWALS, type WithdrawalClassification } from "./withdrawal-classification";
import {
  cashSupplyMovementFingerprint,
  cashSupplyMovements,
  cashSupplyClassificationSummary,
  requiresCashSupplyClassification,
  classifyAutomaticCashFund,
} from "./supply-classification";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { isPdvAutoCountedChannel } from "./channel-normalization";
import {
  CASH_DEPOSIT_PERIOD_POLICIES,
  cashDepositPeriodPolicyId,
  cashDepositPolicyFromDocument,
} from "./deposit-policy";
import {
  cashClosureId,
  emptyChannelTotals,
  mergeBuiltClosureForPersistence,
  normalizeCashClosureWithLines,
  recalculateCountedLine,
  recalculateExpectedLine,
  recalculateReportedLine,
  recomputeCashClosureFromLines,
  restoreCalculatedExpectedLine,
  withPdvAutomaticClosureTotals,
} from "./persistence";
import { assertCashClosureTransition, canEditCashClosure } from "./state-machine";
import {
  buildCashClosureOperators as buildUnboundedCashClosureOperators,
  emptyCashClosureDepositState,
  withCashClosureOperatorAggregate,
} from "./operators";
import { refreshCashClosureSummaries } from "./summaries.server";
import { applyNativeConference, missingNativeConference, newNativeConferenceLine, nativeConferenceHash, nativeConferenceLines, parseNativeConferences } from "./native-conference";
import { importedSourceReference, officialSourceReference, approvalSourceReference } from "./daily-conference";
import { CONFERENCE_LIMITS, evidenceHash } from "./import-snapshot";
import { operatorCandidate, operatorPdvSourceHash, operatorSourceReviews, pdvApprovalSourceVersion, projectOperatorCandidate,
  rejectPendingOperatorSource, stageOperatorCandidate, validOperatorCandidate } from "./operator-source-review.server";
import { applyNativeProjection, seedNativeOperatorTemplates } from "./native-projection";
import type { CashConferenceDiagnostic } from "./conference-types";
import type { StoneCashCollection } from "./stone-cash-service.server";
import { prepareStoneCashDay, stoneCashMappingFingerprint, stoneCashStateHash, stoneRefundFingerprint } from "./stone-cash-day";
import { STONE_COUNT_ACTOR, stoneNativeFingerprint } from "./stone-count-proof";
import { readPixRefundChecks } from "../sales-reconciliation/pix-refunds.server";
import { readPixSalesSource } from "../sales-reconciliation/pix-source.server";
import { resolveFinancialAgentMapping, MAX_AGENT_MAPPINGS } from "../agent/mapping";
import { AppError } from "@/lib/observability/app-error";
import {
  assertOpenCashCountingSessionScope,
  prepareCashCountingSessionOperatorAttachment,
} from "@/features/financial/cash-counting-sessions/repository.server";
import type {
  BuiltCashClosure,
  CashClosure,
  CashClosureActor,
  CashClosureAuditAction,
  CashClosureAuditLog,
  CashClosureDraftLineInput,
  CashClosureExpectedAdjustmentInput,
  CashClosureLine,
  CashClosureOperator,
  CashClosureSource,
  CashClosureStatus,
  CashClosureWithLines,
  CashSupplyClassificationKind,
} from "./types";

const CLOSURES = "cashClosures";
const AUDIT_LOGS = "cashClosureAuditLogs";
const OPERATORS = "cashClosureOperators";
const MAX_CASH_CLOSURE_LINES = 350;
const MAX_CASH_CLOSURE_OPERATORS = 50;

function closureRef(id: string) {
  return financialDbAdmin.collection(CLOSURES).doc(id);
}

function auditRef() {
  return financialDbAdmin.collection(AUDIT_LOGS).doc(randomUUID());
}

function snapshotValue<T extends { id: string }>(snapshot: FirebaseFirestore.DocumentSnapshot) {
  return { id: snapshot.id, ...snapshot.data() } as T;
}

function assertCashClosureCollectionLimits(
  lineSnapshot: FirebaseFirestore.QuerySnapshot,
  operatorSnapshot: FirebaseFirestore.QuerySnapshot,
) {
  if (lineSnapshot.size > MAX_CASH_CLOSURE_LINES) {
    throw new Error("O fechamento ultrapassa o limite operacional de linhas.");
  }
  if (operatorSnapshot.size > MAX_CASH_CLOSURE_OPERATORS) {
    throw new Error("O fechamento ultrapassa o limite operacional de operadores.");
  }
}

function buildBoundedCashClosureOperators(
  input: Parameters<typeof buildUnboundedCashClosureOperators>[0],
) {
  const result = buildUnboundedCashClosureOperators(input);
  if (input.lines.length > MAX_CASH_CLOSURE_LINES || result.operators.length > MAX_CASH_CLOSURE_OPERATORS) {
    throw new Error("O fechamento ultrapassa o limite operacional de linhas ou operadores.");
  }
  return result;
}

function auditPayload(input: {
  id: string;
  workspaceId: string;
  closureId: string;
  action: CashClosureAuditAction;
  actor: CashClosureActor;
  createdAt: string;
  lineId?: string;
  operatorId?: string;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
}): CashClosureAuditLog {
  return {
    id: input.id,
    workspaceId: input.workspaceId,
    closureId: input.closureId,
    action: input.action,
    userId: input.actor.userId,
    userName: input.actor.userName,
    ...(input.actor.namespace ? { actorNamespace: input.actor.namespace } : {}),
    createdAt: input.createdAt,
    ...(input.lineId ? { lineId: input.lineId } : {}),
    ...(input.operatorId ? { operatorId: input.operatorId } : {}),
    ...(input.previousValue !== undefined ? { previousValue: input.previousValue } : {}),
    ...(input.newValue !== undefined ? { newValue: input.newValue } : {}),
    ...(input.reason !== undefined ? { reason: input.reason } : {}),
  };
}

function writeAudit(
  transaction: Transaction,
  input: Omit<Parameters<typeof auditPayload>[0], "id">,
) {
  const ref = auditRef();
  transaction.set(ref, auditPayload({ ...input, id: ref.id }));
}

export async function getCashClosureHeader(id: string) {
  const snapshot = await closureRef(id).get();
  return snapshot.exists ? snapshotValue<CashClosure>(snapshot) : null;
}

export async function getCashClosure(id: string, options: { includeIndependent?: boolean; authorizationContext?: ServerUserContext } = {}): Promise<CashClosureWithLines | null> {
  const ref = closureRef(id);
  const [closureSnapshot, lineSnapshot, operatorSnapshot] = await Promise.all([
    ref.get(),
    ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1).get(),
    ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1).get(),
  ]);
  if (!closureSnapshot.exists) return null;
  assertCashClosureCollectionLimits(lineSnapshot, operatorSnapshot);
  const normalized = normalizeCashClosureWithLines(
    snapshotValue<CashClosure>(closureSnapshot),
    lineSnapshot.docs
      .map((document) => snapshotValue<CashClosureLine>(document))
      .sort(
        (left, right) =>
          left.operatorName.localeCompare(right.operatorName, "pt-BR") || left.channel.localeCompare(right.channel),
      ),
  );
  const depositCountEvidence = options.includeIndependent ? await loadIndependentCashCounts(normalized.closure, options.authorizationContext) : [];
  const displayLines = normalized.lines.map(line => projectIndependentCashCount(line, depositCountEvidence.find(record => record.operatorId === line.operatorId)));
  const operators = buildBoundedCashClosureOperators({
    closure: normalized.closure,
    lines: displayLines,
    existingOperators: operatorSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document)),
    now: normalized.closure.updatedAt,
  }).operators;
  return {
    closure: withCashClosureOperatorAggregate(recomputeCashClosureFromLines(normalized.closure, displayLines, normalized.closure.updatedAt), operators),
    lines: displayLines,
    operators: operators.map(operator => {
      const review = normalized.closure.pdvOperatorSourceReviews?.find(row => row.operatorId === operator.operatorId);
      if (!review?.observedHash || review.appliedHash !== review.observedHash) return operator;
      const hash = operatorPdvSourceHash(normalized.lines, operator.operatorId);
      return review.observedHash === hash
        ? { ...operator, pdvApprovalSourceVersion: pdvApprovalSourceVersion(normalized.closure, operator.operatorId, hash) } : operator;
    }),
    depositCountEvidence,
    electronicChannels: electronicChannelAudits(displayLines),
  };
}

export async function getCashClosureByDate(kioskId: string, date: string) {
  return getCashClosure(cashClosureId(kioskId, date));
}

/** Raw evidence reader: never infers historical coupon sales from native expectedCents. */
export async function readCashConferenceBase(id: string) {
  const ref = closureRef(id);
  const [closure, rows, operatorRows] = await Promise.all([ref.get(), ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1).get(), ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1).get()]);
  if (!closure.exists) return null;
  assertCashClosureCollectionLimits(rows, operatorRows);
  const current = snapshotValue<CashClosure>(closure);
  const head = await financialDbAdmin.collection(AUDIT_LOGS).doc(cashDiagnosticHeadId(current.workspaceId, id)).get();
  const value = head.data()?.newValue as { fingerprint?: string; versionId?: string } | undefined;
  let diagnostic: CashConferenceDiagnostic | null = null;
  if (head.exists && head.get("workspaceId") === current.workspaceId && head.get("closureId") === id
    && typeof value?.versionId === "string" && /^conference-version-[a-f0-9]{64}$/.test(value.versionId)) {
    const version = await financialDbAdmin.collection(AUDIT_LOGS).doc(value.versionId).get();
    const saved = version.data()?.newValue?.diagnostic as CashConferenceDiagnostic | undefined;
    if (version.get("workspaceId") === current.workspaceId && version.get("closureId") === id && saved?.fingerprint === value.fingerprint) diagnostic = saved ?? null;
  }
  return { closure: current, lines: rows.docs.map(row => snapshotValue<CashClosureLine>(row)), operators: operatorRows.docs.map(row => snapshotValue<CashClosureOperator>(row)), diagnostic };
}
function cashDiagnosticHeadId(workspaceId: string, id: string) { return `conference-state-${evidenceHash([workspaceId, id])}`; }

/** Diagnostic-only CAS: no financial fields, rows, summaries, audit states or timestamps are rewritten. */
export async function persistCashConferenceDiagnostic(input: {
  id: string; scope: { workspaceId: string; kioskId: string; filialId: string; date: string };
  expectedBinding: string; expectedOfficialBinding: string; expectedApprovalBinding: string; previousDiagnostic: string | null;
  diagnostic: CashConferenceDiagnostic; context?: ServerUserContext; actor: CashClosureActor;
}) {
  const ref = closureRef(input.id);
  return financialDbAdmin.runTransaction(async transaction => {
    const headRef = financialDbAdmin.collection(AUDIT_LOGS).doc(cashDiagnosticHeadId(input.scope.workspaceId, input.id));
    const [document, rows, operatorRows, head] = await Promise.all([transaction.get(ref), transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)), transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)), transaction.get(headRef)]);
    if (!document.exists) throw new Error("Fechamento não encontrado.");
    assertCashClosureCollectionLimits(rows, operatorRows);
    const closure = snapshotValue<CashClosure>(document), lines = rows.docs.map(row => snapshotValue<CashClosureLine>(row));
    if (closure.workspaceId !== input.scope.workspaceId || closure.kioskId !== input.scope.kioskId || closure.pdvFilialId !== input.scope.filialId || closure.date !== input.scope.date) throw new Error("Escopo do diagnóstico mudou.");
    if (input.context) {
      if (input.context.workspace_id !== closure.workspaceId) throw new Error("Diagnóstico fora do workspace.");
      assertCashClosureAccess(input.context, "resync", closure.kioskId);
    }
    if (input.diagnostic.binding !== input.expectedBinding || input.diagnostic.basisOfficialBinding !== input.expectedOfficialBinding || input.diagnostic.basisApprovalBinding !== input.expectedApprovalBinding) throw new Error("Vínculo de diagnóstico inválido.");
    if (importedSourceReference(closure, lines).binding !== input.expectedBinding || officialSourceReference(lines) !== input.expectedOfficialBinding
      || approvalSourceReference(closure, operatorRows.docs.map(row => snapshotValue<CashClosureOperator>(row))) !== input.expectedApprovalBinding) return { status: "superseded" as const };
    const previous = head.data()?.newValue?.fingerprint ?? null;
    if (previous === input.diagnostic.fingerprint) return { status: "unchanged" as const };
    if (previous !== input.previousDiagnostic) return { status: "superseded" as const };
    if (Buffer.byteLength(JSON.stringify(input.diagnostic)) > CONFERENCE_LIMITS.documentBytes - 2000) throw new Error("Diagnóstico excede o limite documental.");
    const versionRef = financialDbAdmin.collection(AUDIT_LOGS).doc(`conference-version-${evidenceHash([input.scope.workspaceId, input.id, input.diagnostic.fingerprint])}`);
    const version = await transaction.get(versionRef);
    const audit = { workspaceId: closure.workspaceId, closureId: input.id, actor: input.actor, createdAt: input.diagnostic.observedAt };
    if (version.exists && (version.get("workspaceId") !== closure.workspaceId || version.get("closureId") !== input.id
      || version.get("newValue.diagnostic.fingerprint") !== input.diagnostic.fingerprint)) throw new Error("Versão de diagnóstico inválida.");
    if (!version.exists) transaction.create(versionRef, auditPayload({ ...audit, id: versionRef.id, action: "cash_conference_diagnosed", newValue: { diagnostic: input.diagnostic } }));
    transaction.set(headRef, auditPayload({ ...audit, id: headRef.id, action: "cash_conference_state", newValue: { fingerprint: input.diagnostic.fingerprint, versionId: versionRef.id } }));
    return { status: "stored" as const };
  });
}

/** No generic sync, transitions, session finalization or expense auto-linking. */
export async function applyStoneCashDay(collected: StoneCashCollection, expectedPreviewHash: string, context: ServerUserContext) {
  const conflict = () => { throw new AppError({ code: "CASH_STONE_SOURCE_CHANGED", kind: "CONFLICT",
    safeMessage: "A prévia ou a fonte mudou. Consulte novamente antes de aplicar." }); };
  if (collected.prepared.preview.previewHash !== expectedPreviewHash) conflict();
  const ref = closureRef(`${collected.request.kioskId}_${collected.request.referenceDate}`);
  const output = await financialDbAdmin.runTransaction(async transaction => {
    const [parent, lineSnapshot, operatorSnapshot, review, mappings] = await Promise.all([
      transaction.get(ref), transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
      transaction.get(financialDbAdmin.collection("dailySalesReviews").doc(collected.prepared.preview.reviewId)),
      transaction.get(financialDbAdmin.collection("stoneMerchantMappings").where("workspaceId", "==", context.workspace_id)
        .where("stoneCodes", "array-contains", collected.request.stoneCode).limit(MAX_AGENT_MAPPINGS + 1)),
    ]);
    if (!parent.exists) conflict();
    assertCashClosureCollectionLimits(lineSnapshot, operatorSnapshot);
    const normalized = normalizeCashClosureWithLines(snapshotValue<CashClosure>(parent), lineSnapshot.docs.map(row => snapshotValue<CashClosureLine>(row)));
    const now = new Date().toISOString();
    const existingOperators = operatorSnapshot.docs.map(row => snapshotValue<CashClosureOperator>(row));
    const current = { ...normalized, operators: buildBoundedCashClosureOperators({ ...normalized, existingOperators, now: normalized.closure.updatedAt }).operators };
    if (!context.isDefaultAdmin || current.closure.workspaceId !== context.workspace_id) conflict();
    assertCashClosureAccess(context, "approve", current.closure.kioskId);
    assertCashClosureAccess(context, "resync", current.closure.kioskId);
    if (stoneCashStateHash(current) !== collected.prepared.stateHash) conflict();
    const binding = resolveFinancialAgentMapping(mappings.docs.map(row => ({ ...row.data(), id: row.id })),
      { ...collected.request, intent: "review_anticipations", prioritizeWithAi: false }, context.workspace_id);
    const rawMapping = mappings.docs.find(row => row.id === binding.id);
    if (!rawMapping || stoneCashMappingFingerprint(rawMapping.id, rawMapping.data()) !== collected.mappingFingerprint
      || review.data()?.sourceFingerprint !== collected.prepared.sourceFingerprint || review.data()?.revision !== collected.review?.revision) conflict();
    const e2eIds = [...collected.refundChecks.keys()];
    if (collected.prepared.targets.some(target => target.line.channel === "pix")) {
      const pix = await readPixSalesSource(collected.result.scope, transaction);
      if (pix.status !== "available" || pix.coverage !== "complete" || pix.sourceHash !== collected.pixSaleSourceHash) conflict();
    }
    const checks = await readPixRefundChecks({ scope: collected.result.scope, through: collected.refundThrough,
      e2eIds, saleSourceHash: collected.pixSaleSourceHash }, transaction);
    if (stoneRefundFingerprint(checks) !== stoneRefundFingerprint(collected.refundChecks)) conflict();
    const prepared = prepareStoneCashDay({ current, result: collected.result, attribution: collected.attribution, rawNative: collected.rawNative,
      review: collected.review, mappingFingerprint: collected.mappingFingerprint, refundChecks: checks, now });
    if (prepared.preview.previewHash !== expectedPreviewHash) conflict();
    const changedTargets = prepared.targets.filter(target => {
      const saved = current.lines.find(line => line.id === target.line.id);
      return saved?.stoneCountProof?.evidenceHash !== target.proof.evidenceHash || saved.stoneCountProof.status !== "valid"
        || saved.countedBy !== STONE_COUNT_ACTOR || saved.countedCents !== target.proof.grossAmountCents;
    });
    const changedInvalidations = prepared.invalidations.filter(line => {
      const raw = lineSnapshot.docs.find(row => row.id === line.id)?.data() as CashClosureLine | undefined;
      return !raw || raw.countedCents !== null || raw.countedBy !== null || raw.stoneCountProof?.status !== "stale"
        || raw.stoneCountProof.evidenceHash !== line.stoneCountProof?.evidenceHash || stoneNativeFingerprint(raw) !== stoneNativeFingerprint(line);
    });
    if (!changedTargets.length && !changedInvalidations.length) return { closure: current.closure, preview: prepared.preview, changed: false,
      appliedLineIds: [] as string[], invalidatedLineIds: [] as string[] };
    const changedOps = new Set([...changedTargets.map(target => target.line.operatorId), ...changedInvalidations.map(line => line.operatorId)]);
    const byId = new Map(current.lines.map(line => [line.id, line]));
    for (const operatorId of changedOps) for (const line of prepared.nativeByOperator.get(operatorId) ?? []) byId.set(line.id, line);
    for (const target of changedTargets) {
      const next = recalculateCountedLine(target.line, target.proof.grossAmountCents, target.line.note, STONE_COUNT_ACTOR, now);
      byId.set(next.id, { ...next, stoneCountProof: target.proof });
    }
    for (const line of changedInvalidations) byId.set(line.id, line);
    const nextLines = [...byId.values()];
    const sourceHash = financialSourceTransition(current.closure, current.lines, current.closure, nextLines).hash;
    const nextBase = { ...recomputeCashClosureFromLines({ ...current.closure, sourceHash, nativeConferenceUpdatedAt: now }, nextLines, now),
      pdvChangedAfterApproval: current.closure.pdvChangedAfterApproval };
    const operators = buildBoundedCashClosureOperators({ closure: nextBase, lines: nextLines, existingOperators, now }).operators;
    const nextClosure = withCashClosureOperatorAggregate(nextBase, operators, now);
    // Every changed row is bounded; no embedded raw provider payloads.
    for (const line of nextLines.filter(line => changedOps.has(line.operatorId))) {
      if (Buffer.byteLength(JSON.stringify(line)) > 600_000) conflict();
      transaction.set(ref.collection("lines").doc(line.id), line);
    }
    for (const operator of operators.filter(operator => changedOps.has(operator.operatorId))) transaction.set(ref.collection(OPERATORS).doc(operator.id), operator);
    transaction.set(ref, nextClosure);
    const previousValue = { lines: [...changedTargets.map(target => target.line.id), ...changedInvalidations.map(line => line.id)]
      .map(id => ({ id, proof: current.lines.find(line => line.id === id)?.stoneCountProof ?? null })) };
    if (Buffer.byteLength(JSON.stringify(previousValue)) > 600_000) conflict();
    writeAudit(transaction, { workspaceId: current.closure.workspaceId, closureId: ref.id, action: "stone_count_applied",
      actor: { userId: context.decoded.uid, userName: context.decoded.email ?? context.decoded.uid }, createdAt: now, previousValue,
      newValue: { previewHash: expectedPreviewHash, automaticActor: STONE_COUNT_ACTOR,
        invalidatedLineIds: changedInvalidations.map(line => line.id),
        lines: changedTargets.map(target => ({ id: target.line.id, evidenceHash: target.proof.evidenceHash, amountCents: target.proof.grossAmountCents })) } });
    return { closure: nextClosure, preview: prepared.preview, changed: true, appliedLineIds: changedTargets.map(target => target.line.id),
      invalidatedLineIds: changedInvalidations.map(line => line.id) };
  });
  if (output.changed) await refreshCashClosureSummaries(output.closure);
  return { preview: output.preview, changed: output.changed, appliedLineIds: output.appliedLineIds, invalidatedLineIds: output.invalidatedLineIds };
}

/** Imports only original PDV/Caixa totals; never reconciles withdrawals or changes physical counts. */
export async function importNativeCashConference(input: {
  id: string; operatorId: string; raw: unknown; context: ServerUserContext;
  scope: { kioskId: string; date: string; pdvFilialId: string };
}) {
  const ref = closureRef(input.id);
  const result = await financialDbAdmin.runTransaction(async transaction => {
    const [closureSnapshot, lineSnapshot, operatorSnapshot] = await Promise.all([
      transaction.get(ref), transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    assertCashClosureCollectionLimits(lineSnapshot, operatorSnapshot);
    const rawLines = lineSnapshot.docs.map(document => snapshotValue<CashClosureLine>(document));
    const normalized = normalizeCashClosureWithLines(snapshotValue<CashClosure>(closureSnapshot), rawLines);
    const { closure, lines } = normalized;
    if (closure.workspaceId !== input.context.workspace_id || closure.kioskId !== input.scope.kioskId || closure.date !== input.scope.date || closure.pdvFilialId !== input.scope.pdvFilialId) {
      throw new Error("Escopo do fechamento mudou durante a consulta.");
    }
    assertCashClosureAccess(input.context, "resync", closure.kioskId);
    const existingOperators = operatorSnapshot.docs.map(document => snapshotValue<CashClosureOperator>(document));
    if (closure.status === "approved" || existingOperators.some(operator => operator.operatorId === input.operatorId && operator.status === "approved")) {
      throw new Error("Operador finalizado; reabra antes de atualizar a origem.");
    }
    const now = new Date().toISOString();
    const sources = nativeConferenceLines(input.raw, closure, lines, input.operatorId, now);
    if (!sources) return { closure, lines, operators: existingOperators, available: false, changed: false };
    const nextLines = lines.map(line => {
      if (line.operatorId !== input.operatorId) return line;
      const source = sources.get(line.channel);
      const rawLine = rawLines.find(item => item.id === line.id);
      const original = rawLine && typeof rawLine.countedCents === "number" && rawLine.countedBy && !rawLine.countedBy.startsWith("system:")
        ? { ...line, countedCents: rawLine.countedCents, countedBy: rawLine.countedBy, countedAt: rawLine.countedAt, note: rawLine.note }
        : line;
      return source ? applyNativeConference(original, source, now) : missingNativeConference(original, now);
    });
    const template = lines.find(line => line.operatorId === input.operatorId)!;
    for (const [channel, source] of sources) {
      if (!nextLines.some(line => line.operatorId === input.operatorId && line.channel === channel)) nextLines.push(newNativeConferenceLine(template, channel, source, now));
    }
    if (nextLines.length > MAX_CASH_CLOSURE_LINES) throw new Error("Limite de linhas do fechamento excedido.");
    const transition = financialSourceTransition(closure, lines, closure, nextLines);
    const sourceHash = transition.hash;
    if (!transition.changed) return { closure, lines, operators: existingOperators, available: true, changed: false };
    const nextBase = recomputeCashClosureFromLines({ ...closure, sourceHash, nativeConferenceUpdatedAt: now }, nextLines, now);
    const operatorResult = buildBoundedCashClosureOperators({ closure: nextBase, lines: nextLines, existingOperators, now });
    const target = operatorResult.operators.find(operator => operator.operatorId === input.operatorId)!;
    const operators = [...existingOperators.filter(operator => operator.operatorId !== input.operatorId), target];
    const nextClosure = withCashClosureOperatorAggregate(nextBase, operators, now);
    transaction.set(ref, nextClosure);
    for (const line of nextLines.filter(line => line.operatorId === input.operatorId)) transaction.set(ref.collection("lines").doc(line.id), line);
    transaction.set(ref.collection(OPERATORS).doc(target.id), target);
    writeAudit(transaction, { workspaceId: closure.workspaceId, closureId: input.id, operatorId: input.operatorId,
      action: "native_conference_imported", actor: { userId: input.context.decoded.uid, userName: input.context.decoded.email ?? input.context.decoded.uid }, createdAt: now,
      previousValue: { sourceHash: closure.sourceHash }, newValue: { sourceHash, conferenceIds: [...new Set(nextLines.filter(line => line.operatorId === input.operatorId).flatMap(line => line.nativeConference?.entries.map(entry => entry.conferenceId) ?? []))] } });
    return { closure: nextClosure, lines: nextLines, operators, available: true, changed: true };
  });
  if (result.changed) await refreshCashClosureSummaries(result.closure);
  return result;
}

export async function listCashClosures(input: {
  workspaceId: string;
  kioskId?: string;
  year?: number;
  month?: number;
  status?: CashClosureStatus;
  limit?: number;
  /** `false` omite a ordenação por data: só filtros de igualdade, sem exigir índice composto. Padrão: mais recentes primeiro. */
  ordered?: boolean;
}) {
  let query: FirebaseFirestore.Query = financialDbAdmin
    .collection(CLOSURES)
    .where("workspaceId", "==", input.workspaceId);
  if (input.kioskId) query = query.where("kioskId", "==", input.kioskId);
  if (input.year !== undefined) query = query.where("year", "==", input.year);
  if (input.month !== undefined) query = query.where("month", "==", input.month);
  if (input.status) query = query.where("status", "==", input.status);
  if (input.ordered !== false) query = query.orderBy("date", "desc");
  query = query.limit(Math.min(Math.max(input.limit ?? 400, 1), 1000));
  const snapshot = await query.get();
  return snapshot.docs.map((document) => projectCashClosureAudit(withPdvAutomaticClosureTotals(snapshotValue<CashClosure>(document))));
}

export async function listCashClosureAuditLogs(workspaceId: string, closureId: string, limit = 200) {
  const snapshot = await financialDbAdmin
    .collection(AUDIT_LOGS)
    .where("workspaceId", "==", workspaceId)
    .where("closureId", "==", closureId)
    .orderBy("createdAt", "desc")
    .limit(Math.min(Math.max(limit, 1), 500))
    .get();
  return snapshot.docs.map((document) => snapshotValue<CashClosureAuditLog>(document));
}

export async function upsertClosureFromPdv(built: BuiltCashClosure, actor: CashClosureActor, options: { createOnly?: boolean; recoverIncomplete?: boolean; recoverPdvReview?: boolean; nativeConferences?: unknown; observedAt?: string;
  openRegisterOperatorIds?: string[] } = {}) {
  const observedAt = options.observedAt ?? new Date().toISOString();
  const id = cashClosureId(built.kioskId, built.date);
  const ref = closureRef(id);
  const periodPolicyRef = financialDbAdmin.collection(CASH_DEPOSIT_PERIOD_POLICIES).doc(
    cashDepositPeriodPolicyId(built.workspaceId, built.year, built.month),
  );

  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    if (options.createOnly || options.recoverIncomplete) {
      const [metadata] = await transaction.getAll(ref, { fieldMask: ["workspaceId", "kioskId", "date", "pdvFilialId"] });
      if (metadata.exists && (metadata.get("workspaceId") !== built.workspaceId || metadata.get("kioskId") !== built.kioskId
        || metadata.get("date") !== built.date || metadata.get("pdvFilialId") !== built.pdvFilialId)) {
        throw new AppError({ code: "CASH_CLOSURE_CREATE_ONLY_SCOPE_CHANGED",
          kind: metadata.get("workspaceId") !== built.workspaceId ? "AUTHORIZATION" : "CONFLICT",
          safeMessage: "O fechamento existente não corresponde ao escopo solicitado. Nenhuma importação foi aplicada." });
      }
    }
    const [closureSnapshot, lineSnapshot, operatorSnapshot, periodPolicySnapshot, withdrawalSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
      transaction.get(periodPolicyRef),
      transaction.get(ref.collection("withdrawals").limit(MAX_WITHDRAWALS + 1)),
    ]);
    if (withdrawalSnapshot.size > MAX_WITHDRAWALS) throw new Error("Limite de sangrias excedido para preservar suprimentos consumidos.");
    assertCashClosureCollectionLimits(lineSnapshot, operatorSnapshot);
    const existingClosure = closureSnapshot.exists
      ? snapshotValue<CashClosure>(closureSnapshot)
      : null;
    if (existingClosure && (existingClosure.workspaceId !== built.workspaceId || existingClosure.kioskId !== built.kioskId
      || existingClosure.date !== built.date || existingClosure.pdvFilialId !== built.pdvFilialId))
      throw new AppError({ code: "CASH_CLOSURE_PDV_SCOPE_CHANGED", kind: "CONFLICT", safeMessage: "A origem informada diverge da unidade ou data do fechamento." });
    const existingLines = lineSnapshot.docs.map((document) => snapshotValue<CashClosureLine>(document));
    const existingOperators = operatorSnapshot.docs.map(document => snapshotValue<CashClosureOperator>(document));
    if (options.recoverPdvReview && !existingOperators.some(operator => operator.status !== "approved"
      && existingClosure?.pdvOperatorSourceReviews?.some(review => review.operatorId === operator.operatorId))) rejectPendingOperatorSource();
    const approvedOperatorIds = new Set(existingOperators.filter(operator => operator.status === "approved").map(operator => operator.operatorId));
    const frozenOperators = new Set(existingLines.filter(line => existingClosure?.status === "approved"
      || approvedOperatorIds.has(line.operatorId)).map(line => line.operatorId));
    const now = new Date().toISOString();
    const recoverable = options.recoverIncomplete && existingClosure?.status !== "approved" && !!existingClosure
      && hasIncompleteCashImport(existingClosure, existingLines, approvedOperatorIds);
    if (existingClosure && (options.createOnly || (options.recoverIncomplete && !recoverable) || (existingClosure.pdvObservedAt ?? "") > observedAt)) return { closure: existingClosure, lines: existingLines,
      operators: operatorSnapshot.docs.map(document => snapshotValue<CashClosureOperator>(document)), created: false, didImport: false, sourceChanged: false };
    const projection = options.nativeConferences !== undefined ? seedNativeOperatorTemplates(built, options.nativeConferences) : built;
    const native = options.nativeConferences === undefined ? null : parseNativeConferences(options.nativeConferences, built.pdvFilialId, built.date);
    const openOperators = new Set([...(existingClosure?.pdvOpenRegisterOperatorIds ?? [])
      .filter(operatorId => !native?.some(row => String(row.codusuario) === operatorId)), ...(options.openRegisterOperatorIds ?? [])]);
    const supplyReservations = cashChangeReservations(withdrawalSnapshot.docs.map(row => row.data() as WithdrawalClassification),
      existingLines.flatMap(line => line.metadata.cashMovements ?? []));
    const priorApprovedIds = new Set(existingOperators.filter(operator => operator.status === "approved" || operator.reopenedAt)
      .map(operator => operator.operatorId));
    if (existingClosure?.status === "approved") for (const line of existingLines) priorApprovedIds.add(line.operatorId);
    const previousReviews = existingClosure ? operatorSourceReviews(existingClosure, priorApprovedIds) : [];
    const protectedOperators = new Set(approvedOperatorIds);
    const affectedIds = new Set([...previousReviews.map(review => review.operatorId), ...priorApprovedIds]);
    if (priorApprovedIds.size || existingClosure?.status === "approved") {
      for (const line of [...existingLines, ...projection.lines]) affectedIds.add(line.operatorId);
    }
    const observations = existingClosure ? [...affectedIds].flatMap(operatorId => {
      const candidate = operatorCandidate(projection, operatorId, native);
      const predicted = projectOperatorCandidate(candidate, existingClosure, existingLines, now, supplyReservations);
      const currentHash = operatorPdvSourceHash(existingLines, operatorId);
      const observedHash = operatorPdvSourceHash(predicted.lines, operatorId);
      const valid = !openOperators.has(operatorId) && validOperatorCandidate(candidate, existingClosure, existingLines, predicted.lines);
      const existingReview = previousReviews.find(review => review.operatorId === operatorId);
      const approvedHash = existingOperators.find(operator => operator.operatorId === operatorId && operator.status === "approved")
        ?.approvedPdvOperatorSourceHash;
      if (!existingReview && !openOperators.has(operatorId) && (!approvedHash || approvedHash === observedHash) && (currentHash === observedHash || !valid && !candidate.projection.lines.length
        && !existingLines.some(line => line.operatorId === operatorId))) return [];
      if (!valid) protectedOperators.add(operatorId);
      const frozen = protectedOperators.has(operatorId) || existingClosure.status === "approved" && existingLines.some(line => line.operatorId === operatorId);
      const stage = valid && frozen && currentHash !== observedHash ? stageOperatorCandidate(ref, transaction, candidate, observedHash) : valid;
      return [{ operatorId, observedHash: stage ? observedHash : null, appliedHash: frozen ? currentHash : observedHash }];
    }) : [];
    const merged = mergeBuiltClosureForPersistence({
      built: projection,
      existingClosure,
      existingLines,
      approvedOperatorIds: protectedOperators,
      now,
      supplyReservations,
      preserveManualElectronicOperators: new Set(observations.map(review => review.operatorId)),
    });
    merged.closure = {
      ...merged.closure,
      cashDepositPolicy: cashDepositPolicyFromDocument(
        periodPolicySnapshot.data(),
        merged.closure.cashDepositPolicy,
      ),
      cashDepositPolicyReason: periodPolicySnapshot.exists
        ? String(periodPolicySnapshot.data()?.reason ?? "Competência usada somente na DRE")
        : merged.closure.cashDepositPolicyReason,
    };
    if (options.nativeConferences !== undefined) {
      merged.lines = applyNativeProjection(merged.closure, merged.lines, options.nativeConferences, protectedOperators, now);
      merged.closure = recomputeCashClosureFromLines({ ...merged.closure, nativeConferenceUpdatedAt: now }, merged.lines, now);
    }

    const transition = existingClosure ? financialSourceTransition(existingClosure, existingLines, merged.closure, merged.lines) : null;
    if (transition) {
      merged.sourceChanged = transition.changed || observations.some(review => !previousReviews.some(prior =>
        prior.operatorId === review.operatorId && prior.observedHash === review.observedHash && prior.appliedHash === review.appliedHash));
      merged.closure.sourceHash = transition.hash;
      merged.closure.pdvChangedAfterApproval = observations.length > 0 || (existingClosure!.pdvChangedAfterApproval && priorApprovedIds.size === 0);
    } else merged.closure.sourceHash = nativeConferenceHash(merged.closure, merged.lines);
    const operatorResult = buildBoundedCashClosureOperators({
      closure: merged.closure,
      lines: merged.lines,
      existingOperators,
      now,
    });
    operatorResult.operators = operatorResult.operators.map(operator => {
      if (frozenOperators.has(operator.operatorId)) return existingOperators.find(existing => existing.operatorId === operator.operatorId) ?? operator;
      if (existingClosure?.status === "approved" && !existingOperators.some(existing => existing.operatorId === operator.operatorId)) {
        return { ...operator, status: "draft", approvedAt: null, approvedBy: null, cashDeposit: emptyCashClosureDepositState() };
      }
      return operator;
    });
    merged.closure = withCashClosureOperatorAggregate({ ...merged.closure, pdvObservedAt: observedAt,
      pdvOperatorSourceReviews: observations, pdvOpenRegisterOperatorIds: [...openOperators].sort() }, operatorResult.operators, now);
    // Collection manifest only. Applied line evidence is authoritative across mixed imports.
    if (built.importSnapshot) merged.closure.importSnapshot = { ...built.importSnapshot, kind: "collection-manifest", windows: [], committedAt: now };
    const documents = [merged.closure, ...merged.lines];
    if (documents.some(document => Buffer.byteLength(JSON.stringify(document)) > CONFERENCE_LIMITS.documentBytes)
      || Buffer.byteLength(JSON.stringify(documents)) > 8_000_000) throw new Error("Projeção excede os limites documentais do fechamento.");
    transaction.set(ref, merged.closure);
    for (const line of merged.lines) {
      if (!frozenOperators.has(line.operatorId) && !protectedOperators.has(line.operatorId)) transaction.set(ref.collection("lines").doc(line.id), line);
    }
    for (const deletedLineId of merged.deletedLineIds) {
      transaction.delete(ref.collection("lines").doc(deletedLineId));
    }
    for (const operator of operatorResult.operators) {
      if (frozenOperators.has(operator.operatorId) || protectedOperators.has(operator.operatorId)) continue;
      transaction.set(ref.collection(OPERATORS).doc(operator.id), operator);
    }
    for (const deletedOperatorId of operatorResult.deletedOperatorIds) {
      transaction.delete(ref.collection(OPERATORS).doc(deletedOperatorId));
    }

    writeAudit(transaction, {
      workspaceId: built.workspaceId,
      closureId: id,
      action: existingClosure ? "pdv_resynced" : "created_from_pdv",
      actor,
      createdAt: now,
      previousValue: existingClosure
        ? {
            sourceHash: existingClosure.sourceHash,
            expectedTotalCents: existingClosure.expectedTotalCents,
          }
        : null,
      newValue: {
        sourceHash: merged.closure.sourceHash,
        expectedTotalCents: merged.closure.expectedTotalCents,
        sourceChanged: merged.sourceChanged,
        operatorPdvReviews: observations,
      },
    });

    return { ...merged, operators: operatorResult.operators, created: !existingClosure, didImport: true };
  });
  if (result.didImport) await refreshCashClosureSummaries(result.closure);
  return result;
}

function emptySource(error: string): CashClosureSource {
  return {
    provider: "pdvlegal",
    endpoint: "cupom/get",
    couponCount: 0,
    validCouponCount: 0,
    ignoredCancelledCouponCount: 0,
    estornadoCouponCount: 0,
    itemCount: 0,
    paymentRowCount: 0,
    rawPaymentNames: [],
    unknownPaymentNames: [],
    integrityWarnings: [error],
  };
}

export async function recordCashClosureSyncError(input: {
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  pdvFilialId: string;
  date: string;
  error: string;
}) {
  const id = cashClosureId(input.kioskId, input.date);
  const ref = closureRef(id);
  const now = new Date().toISOString();
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists) {
      const current = snapshotValue<CashClosure>(snapshot);
      if (current.workspaceId !== input.workspaceId || current.kioskId !== input.kioskId
        || current.date !== input.date || current.pdvFilialId !== input.pdvFilialId
        || !["sync_error", "not_synced"].includes(current.status) || current.syncedAt) return null;
      const next: CashClosure = {
        ...current,
        status: "sync_error",
        syncError: input.error,
        updatedAt: now,
      };
      transaction.set(
        ref,
        next,
        { merge: true },
      );
      return next;
    }
    const [year, month, day] = input.date.split("-").map(Number);
    const channelTotals = emptyChannelTotals();
    const closure: CashClosure = {
      id,
      workspaceId: input.workspaceId,
      kioskId: input.kioskId,
      kioskName: input.kioskName,
      pdvFilialId: input.pdvFilialId,
      date: input.date,
      year,
      month,
      day,
      status: "sync_error",
      expectedTotalCents: 0,
      reportedTotalCents: 0,
      countedTotalCents: 0,
      reportedDifferenceTotalCents: 0,
      differenceTotalCents: 0,
      expectedCashCents: 0,
      reportedCashCents: 0,
      countedCashCents: 0,
      finalizedCountedTotalCents: 0,
      finalizedDifferenceTotalCents: 0,
      finalizedCountedCashCents: 0,
      cashDepositEligibleCents: 0,
      expectedByChannelCents: { ...channelTotals },
      reportedByChannelCents: { ...channelTotals },
      countedByChannelCents: { ...channelTotals },
      reportedDifferenceByChannelCents: { ...channelTotals },
      differenceByChannelCents: { ...channelTotals },
      operatorCount: 0,
      finalizedOperatorCount: 0,
      unreportedLineCount: 0,
      pendingLineCount: 0,
      reportedDivergentLineCount: 0,
      divergentLineCount: 0,
      reportedMatchedLineCount: 0,
      matchedLineCount: 0,
      source: emptySource(input.error),
      sourceHash: "",
      cashDepositPolicy: "standard",
      cashDepositPolicyReason: null,
      cashDeposit: {
        eligibleCents: 0,
        batchId: null,
        batchItemId: null,
        status: "not_eligible",
        manualSplitRequired: false,
        allocationReason: null,
        pendingSince: null,
      },
      approvedWithDivergence: false,
      pdvChangedAfterApproval: false,
      syncedAt: null,
      syncError: input.error,
      submittedAt: null,
      submittedBy: null,
      approvedAt: null,
      approvedBy: null,
      approvalReason: null,
      reopenedAt: null,
      reopenedBy: null,
      reopenedReason: null,
      createdAt: now,
      updatedAt: now,
    };
    transaction.set(ref, closure);
    return closure;
  });
  if (result) await refreshCashClosureSummaries(result);
}

export async function saveCashClosureDraft(
  id: string,
  updates: CashClosureDraftLineInput[],
  actor: CashClosureActor,
  permissions: {
    authorizationContext?: ServerUserContext;
    editReported: boolean;
    editCounted: boolean;
    requireCountingSessionForCountedChanges?: boolean;
    countingSessionId?: string;
    canManageCountingSessionOfOthers?: boolean;
  } = { editReported: true, editCounted: false },
) {
  const ref = closureRef(id);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [closureSnapshot, lineSnapshot, operatorSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    assertCashClosureCollectionLimits(lineSnapshot, operatorSnapshot);
    const rawClosure = snapshotValue<CashClosure>(closureSnapshot);
    const normalized = normalizeCashClosureWithLines(
      rawClosure,
      lineSnapshot.docs.map((document) => snapshotValue<CashClosureLine>(document)),
    );
    const closure = normalized.closure;
    if (!canEditCashClosure(closure.status)) {
      throw new Error("Somente fechamentos ainda não finalizados podem ser editados.");
    }

    const updateById = new Map(updates.map((update) => [update.id, update]));
    if (updateById.size !== updates.length) throw new Error("Há linhas duplicadas no payload.");
    const now = new Date().toISOString();
    const normalizedById = new Map(normalized.lines.map((line) => [line.id, line]));
    const currentOperators = buildBoundedCashClosureOperators({
      closure,
      lines: normalized.lines,
      existingOperators: operatorSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document)),
      now: closure.updatedAt,
    }).operators;
    const finalizedOperatorIds = new Set(
      currentOperators.filter((operator) => operator.status === "approved").map((operator) => operator.operatorId),
    );
    const manualStoneOverrideIds = new Set<string>();
    for (const update of updates.filter(update => update.manualOverride)) {
      const line = normalizedById.get(update.id);
      if (!permissions.editCounted) throw new AppError({ code: "CASH_STONE_MANUAL_FORBIDDEN", kind: "AUTHORIZATION" });
      if (!line?.stoneCountProof || update.countedCents === undefined || finalizedOperatorIds.has(line.operatorId)) {
        throw new AppError({ code: "CASH_STONE_MANUAL_CONFLICT", kind: "CONFLICT",
          safeMessage: "A substituição manual exige prova Stone existente, valor explícito e operador aberto." });
      }
      manualStoneOverrideIds.add(line.id);
    }
    for (const update of updates) {
      const current = normalizedById.get(update.id);
      const unassumedStone = current?.stoneCountProof && current.stoneCountProof.staleReason !== "manual_count";
      const changed = current && ((update.countedCents !== undefined && update.countedCents !== current.countedCents)
        || (update.note !== undefined && (update.note?.trim() || null) !== current.note));
      if (unassumedStone && changed && !manualStoneOverrideIds.has(update.id)) {
        throw new AppError({ code: "CASH_STONE_MANUAL_INTENT_REQUIRED", kind: "CONFLICT",
          safeMessage: "A conferência Stone mudou. Recarregue ou escolha usar contagem manual antes de editar." });
      }
    }
    const independentByOperator = new Map<string, Awaited<ReturnType<typeof readIndependentCount>>["record"]>();
    for (const operatorId of new Set(normalized.lines.filter(line => line.channel === "cash" && updateById.has(line.id)).map(line => line.operatorId))) {
      const source = await readIndependentCount(transaction, { workspaceId: closure.workspaceId, kioskId: closure.kioskId, refDate: closure.date, operatorId }, permissions.authorizationContext);
      independentByOperator.set(operatorId, source.record);
    }
    const legacyNativeCountIds = new Set(normalized.lines.filter((current) => {
      const update = updateById.get(current.id);
      return !independentByOperator.get(current.operatorId) && permissions.editCounted && !finalizedOperatorIds.has(current.operatorId)
        && (current.nativeConference || current.nativeConferenceMissing)
        && update?.countedCents !== undefined && update.reportedCents !== undefined
        && update.reportedCents !== current.reportedCents;
    }).map(line => line.id));
    const hasCountedChanges = permissions.editCounted && normalized.lines.some((current) => {
      if (current.channel === "cash" && independentByOperator.get(current.operatorId)) return false;
      if (isPdvAutoCountedChannel(current.channel) && !current.nativeConference && !current.nativeConferenceMissing) return false;
      const update = updateById.get(current.id);
      if (!update) return false;
      return (update.countedCents !== undefined && update.countedCents !== current.countedCents)
        || (update.note !== undefined && (update.note?.trim() || null) !== current.note);
    });
    if (manualStoneOverrideIds.size > 0 || legacyNativeCountIds.size > 0 || (hasCountedChanges && permissions.requireCountingSessionForCountedChanges)) {
      if (!permissions.countingSessionId) {
        throw new Error("A conferência do Financeiro exige uma sessão de contagem aberta.");
      }
      await assertOpenCashCountingSessionScope(transaction, {
        sessionId: permissions.countingSessionId,
        workspaceId: closure.workspaceId,
        kioskId: closure.kioskId,
        year: closure.year,
        month: closure.month,
        actor,
        canManageOthers: permissions.canManageCountingSessionOfOthers,
      });
    }
    const nextLines = lineSnapshot.docs.map((document) => {
      const current = normalizedById.get(document.id)!;
      const update = updateById.get(current.id);
      if (!update) return current;
      updateById.delete(current.id);
      const automatic = isPdvAutoCountedChannel(current.channel) && !current.nativeConference && !current.nativeConferenceMissing;
      if ((current.nativeConference || current.nativeConferenceMissing) && update.reportedCents !== undefined && update.reportedCents !== current.reportedCents) {
        // A legacy client may have lost the import response. Its authorized
        // physical count can still be saved; the native declaration is ignored,
        // never edited. This exception always requires the validated session,
        // including an unchanged or null count.
        const authorizedCount = legacyNativeCountIds.has(current.id);
        if (!authorizedCount) throw new Error("O valor do Caixa vem da conferência oficial do PDV e não pode ser editado.");
      }
      if (finalizedOperatorIds.has(current.operatorId)) {
        const reportedChanged = permissions.editReported && (
          (update.reportedCents !== undefined && update.reportedCents !== current.reportedCents)
          || (update.reportedNote !== undefined && (update.reportedNote?.trim() || null) !== current.reportedNote)
        );
        const countedChanged = permissions.editCounted && (
          (!independentByOperator.get(current.operatorId) && update.countedCents !== undefined && update.countedCents !== current.countedCents)
          || (update.note !== undefined && (update.note?.trim() || null) !== current.note)
        );
        if (reportedChanged || countedChanged) {
          throw new Error(`O operador ${current.operatorName} já foi finalizado e precisa ser reaberto antes de editar.`);
        }
        return current;
      }
      const independent = current.channel === "cash" ? independentByOperator.get(current.operatorId) : null;
      if (independent && update.countedCents !== undefined && update.countedCents !== independent.countedCashCents) countingFailure("FROZEN_COUNT", "A contagem para depósito é fixa; use sua correção versionada.");
      let next = current;
      if (!current.nativeConference && !current.nativeConferenceMissing && (automatic || permissions.editReported)) {
        const reportedCents = automatic
          ? current.expectedCents
          : update.reportedCents !== undefined ? update.reportedCents : next.reportedCents;
        if (reportedCents !== null && (!Number.isSafeInteger(reportedCents) || reportedCents < 0)) {
          throw new Error(`Valor informado inválido na linha ${current.id}.`);
        }
        const reportedNote = automatic
          ? null
          : update.reportedNote !== undefined ? update.reportedNote : next.reportedNote;
        const normalizedReportedNote = reportedNote?.trim() || null;
        if (next.reportedCents !== reportedCents || next.reportedNote !== normalizedReportedNote) {
          next = recalculateReportedLine(
            next,
            reportedCents,
            reportedNote,
            automatic ? "system:pdv" : actor.userId,
            now,
          );
        }
      }
      if (!independent && (automatic || permissions.editCounted)) {
        const countedCents = automatic
          ? current.expectedCents
          : update.countedCents !== undefined ? update.countedCents : next.countedCents;
        if (countedCents !== null && (!Number.isSafeInteger(countedCents) || countedCents < 0)) {
          throw new Error(`Valor conferido inválido na linha ${current.id}.`);
        }
        const countedNote = automatic
          ? null
          : update.note !== undefined ? update.note : next.note;
        const normalizedCountedNote = countedNote?.trim() || null;
        if (next.countedCents !== countedCents || next.note !== normalizedCountedNote || manualStoneOverrideIds.has(current.id)) {
          next = recalculateCountedLine(
            next,
            countedCents,
            countedNote,
            automatic ? "system:pdv" : actor.userId,
            now,
            manualStoneOverrideIds.has(current.id),
          );
        }
      }
      if (independent && permissions.editCounted && update.note !== undefined) next = { ...next, note: update.note?.trim() || null, updatedAt: now };
      if (JSON.stringify(current) === JSON.stringify(next)) return current;
      transaction.set(document.ref, next);
      if (manualStoneOverrideIds.has(current.id)) writeAudit(transaction, {
        workspaceId: closure.workspaceId, closureId: id, lineId: current.id, action: "stone_count_overridden", actor, createdAt: now,
        previousValue: { countedCents: current.countedCents, proof: current.stoneCountProof ?? null },
        newValue: { countedCents: next.countedCents, origin: "human", proofStatus: next.stoneCountProof?.status ?? null },
      });
      if (current.reportedCents !== next.reportedCents) {
        writeAudit(transaction, {
          workspaceId: closure.workspaceId,
          closureId: id,
          lineId: current.id,
          action: "reported_amount_updated",
          actor,
          createdAt: now,
          previousValue: current.reportedCents,
          newValue: next.reportedCents,
        });
      }
      if (current.reportedNote !== next.reportedNote) {
        writeAudit(transaction, {
          workspaceId: closure.workspaceId,
          closureId: id,
          lineId: current.id,
          action: "reported_note_updated",
          actor,
          createdAt: now,
          previousValue: current.reportedNote,
          newValue: next.reportedNote,
        });
      }
      if (current.countedCents !== next.countedCents) {
        writeAudit(transaction, {
          workspaceId: closure.workspaceId,
          closureId: id,
          lineId: current.id,
          action: "counted_amount_updated",
          actor,
          createdAt: now,
          previousValue: current.countedCents,
          newValue: next.countedCents,
        });
      }
      if (current.note !== next.note) {
        writeAudit(transaction, {
          workspaceId: closure.workspaceId,
          closureId: id,
          lineId: current.id,
          action: "note_updated",
          actor,
          createdAt: now,
          previousValue: current.note,
          newValue: next.note,
        });
      }
      return next;
    });
    if (updateById.size > 0) throw new Error("Uma ou mais linhas não pertencem a este fechamento.");
    const operatorResult = buildBoundedCashClosureOperators({
      closure,
      lines: nextLines,
      existingOperators: currentOperators,
      now,
    });
    const currentOperatorById = new Map(currentOperators.map((operator) => [operator.id, operator]));
    const operators = operatorResult.operators.map((operator) => {
      const current = currentOperatorById.get(operator.id);
      if (!current) return operator;
      return JSON.stringify({ ...operator, updatedAt: current.updatedAt }) === JSON.stringify(current)
        ? current
        : operator;
    });
    const nextClosure = withCashClosureOperatorAggregate(
      recomputeCashClosureFromLines(closure, nextLines, now),
      operators,
      now,
    );
    transaction.set(ref, nextClosure);
    for (const operator of operators) {
      if (operator !== currentOperatorById.get(operator.id)) {
        transaction.set(ref.collection(OPERATORS).doc(operator.id), operator);
      }
    }
    const summaryChanged = nextLines.some((line) => {
      const current = normalizedById.get(line.id);
      return current?.reportedCents !== line.reportedCents || current?.countedCents !== line.countedCents;
    });
    return { closure: nextClosure, lines: nextLines, operators, summaryChanged };
  });
  if (result.summaryChanged) await refreshCashClosureSummaries(result.closure);
  return { closure: result.closure, lines: result.lines, operators: result.operators, electronicChannels: electronicChannelAudits(result.lines) };
}

export async function classifyCashSupply(
  id: string,
  input: {
    lineId: string;
    movementId: string;
    classification: CashSupplyClassificationKind;
    workspaceId: string;
  },
  actor: CashClosureActor,
) {
  const ref = closureRef(id);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [closureSnapshot, lineSnapshot, operatorSnapshot, withdrawalSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
      transaction.get(ref.collection("withdrawals").limit(MAX_WITHDRAWALS + 1)),
    ]);
    if (withdrawalSnapshot.size > MAX_WITHDRAWALS) throw new Error("Limite de sangrias excedido para validar a finalidade do suprimento.");
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    assertCashClosureCollectionLimits(lineSnapshot, operatorSnapshot);
    const rawClosure = snapshotValue<CashClosure>(closureSnapshot);
    if (rawClosure.workspaceId !== input.workspaceId) throw new Error("Fechamento fora do workspace.");
    if (!requiresCashSupplyClassification(rawClosure.date)) {
      throw new Error("A classificação de suprimentos vale somente a partir de 01/08/2026.");
    }
    if (!canEditCashClosure(rawClosure.status)) {
      throw new Error("Somente fechamentos ainda não finalizados podem ser editados.");
    }
    const normalized = normalizeCashClosureWithLines(
      rawClosure,
      lineSnapshot.docs.map((document) => snapshotValue<CashClosureLine>(document)),
    );
    const persistedOperators = operatorSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document));
    const currentOperators = buildBoundedCashClosureOperators({
      closure: normalized.closure,
      lines: normalized.lines,
      existingOperators: persistedOperators,
      now: normalized.closure.updatedAt,
    }).operators.map(operator => persistedOperators.find(row => row.id === operator.id && row.status === "approved") ?? operator);
    const currentLine = normalized.lines.find((line) => line.id === input.lineId);
    if (!currentLine) throw new Error("Linha do fechamento não encontrada.");
    const currentOperator = currentOperators.find((operator) => operator.operatorId === currentLine.operatorId);
    if (!currentOperator) throw new Error("Operador do fechamento não encontrado.");
    if (currentOperator.status === "approved") {
      throw new Error("O operador já foi finalizado e precisa ser reaberto antes de classificar suprimentos.");
    }
    const movement = cashSupplyMovements(currentLine).find((item) => item.id === input.movementId);
    if (!movement || movement.operatorId !== currentLine.operatorId) {
      throw new Error("Suprimento não encontrado para este operador.");
    }
    const now = new Date().toISOString();
    const fingerprint = cashSupplyMovementFingerprint(movement);
    const reservations = cashChangeReservations(withdrawalSnapshot.docs.map(row => row.data() as WithdrawalClassification), normalized.lines.flatMap(line => line.metadata.cashMovements ?? []));
    if (input.classification === "cash_fund" && (reservations.fingerprints.has(fingerprint)
      || reservations.blockedOperators.has(currentLine.operatorId) || reservations.blockedOperators.has("*")))
      throw new Error("Suprimento reservado como devolução de troco; não pode ser classificado como fundo.");
    const previous = (currentLine.metadata.supplyClassifications ?? []).find((item) =>
      item.movementId === movement.id && item.movementFingerprint === fingerprint,
    ) ?? null;
    const nextClassification = {
      movementId: movement.id,
      movementFingerprint: fingerprint,
      kind: input.classification,
      classifiedAt: now,
      classifiedBy: actor.userId,
      classifiedByName: actor.userName,
    };
    const rawLines = normalized.lines.map((line) => line.id === currentLine.id ? {
      ...line,
      metadata: {
        ...line.metadata,
        supplyClassifications: classifyAutomaticCashFund({ workspaceId: normalized.closure.workspaceId, date: line.date,
          operatorId: line.operatorId, now, movements: line.metadata.cashMovements, reservations,
          existing: [...(line.metadata.supplyClassifications ?? []).filter((item) => item.movementId !== movement.id), nextClassification] }),
      },
      updatedAt: now,
    } : line);
    const nextNormalized = normalizeCashClosureWithLines(
      { ...normalized.closure, updatedAt: now },
      rawLines,
    );
    const operatorResult = buildBoundedCashClosureOperators({
      closure: nextNormalized.closure,
      lines: nextNormalized.lines,
      existingOperators: currentOperators,
      now,
    });
    const nextOperators = operatorResult.operators.map(operator => persistedOperators.find(row => row.id === operator.id && row.status === "approved") ?? operator);
    const nextClosure = withCashClosureOperatorAggregate(
      nextNormalized.closure,
      nextOperators,
      now,
    );
    const nextLine = nextNormalized.lines.find((line) => line.id === currentLine.id)!;
    transaction.set(ref.collection("lines").doc(nextLine.id), nextLine);
    transaction.set(ref, nextClosure);
    for (const operator of nextOperators.filter(row => row.operatorId === currentLine.operatorId)) {
      transaction.set(ref.collection(OPERATORS).doc(operator.id), operator);
    }
    writeAudit(transaction, {
      workspaceId: nextClosure.workspaceId,
      closureId: id,
      lineId: nextLine.id,
      operatorId: nextLine.operatorId,
      action: "supply_classified",
      actor,
      createdAt: now,
      previousValue: previous?.kind ?? null,
      newValue: input.classification,
      reason: input.classification === "cash_fund"
        ? "Suprimento classificado como fundo de caixa"
        : "Movimento mantido como suprimento",
    });
    return { closure: nextClosure, lines: nextNormalized.lines, operators: nextOperators };
  });
  await refreshCashClosureSummaries(result.closure);
  return { ...result, electronicChannels: electronicChannelAudits(result.lines) };
}

export async function adjustCashClosureExpected(
  id: string,
  input: CashClosureExpectedAdjustmentInput,
  actor: CashClosureActor,
  scope: { id: string; workspaceId: string; kioskId?: string },
) {
  const ref = closureRef(id);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [closureSnapshot, linesSnapshot, operatorSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    assertCashClosureCollectionLimits(linesSnapshot, operatorSnapshot);
    const closure = snapshotValue<CashClosure>(closureSnapshot);
    if (!scope?.workspaceId || !scope.kioskId || scope.id !== id ||
      closure.workspaceId !== scope.workspaceId || closure.kioskId !== scope.kioskId) {
      throw new Error("Fechamento não encontrado.");
    }
    if (!canEditCashClosure(closure.status)) {
      throw new Error("O esperado só pode ser corrigido em fechamento ainda não finalizado.");
    }
    if (!Number.isSafeInteger(input.correctedExpectedCents) || input.correctedExpectedCents < 0) {
      throw new Error("Valor esperado corrigido inválido.");
    }
    const reason = input.reason.trim();
    if (reason.length < 3) throw new Error("Informe o motivo da correção.");
    const normalized = normalizeCashClosureWithLines(
      closure,
      linesSnapshot.docs.map((document) => snapshotValue<CashClosureLine>(document)),
    );
    const current = normalized.lines.find((line) => line.id === input.lineId);
    if (!current) throw new Error("Linha do fechamento não encontrada.");
    if (current.nativeConference || current.nativeConferenceMissing) throw new Error("O esperado vem da conferência oficial do PDV e não pode ser editado.");
    const currentOperators = buildBoundedCashClosureOperators({
      closure: normalized.closure,
      lines: normalized.lines,
      existingOperators: operatorSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document)),
      now: closure.updatedAt,
    }).operators;
    if (currentOperators.find((operator) => operator.operatorId === current.operatorId)?.status === "approved") {
      throw new Error("O operador já foi finalizado e precisa ser reaberto antes de corrigir o esperado.");
    }
    if (current.expectedCents === input.correctedExpectedCents) {
      throw new Error("O novo valor deve ser diferente do esperado atual.");
    }
    const now = new Date().toISOString();
    const nextLine = recalculateExpectedLine(
      current,
      input.correctedExpectedCents,
      reason,
      actor.userId,
      now,
    );
    const lines = normalized.lines.map((line) => line.id === input.lineId ? nextLine : line);
    const operatorResult = buildBoundedCashClosureOperators({ closure, lines, existingOperators: currentOperators, now });
    const nextClosure = withCashClosureOperatorAggregate(
      recomputeCashClosureFromLines(closure, lines, now),
      operatorResult.operators,
      now,
    );
    transaction.set(ref.collection("lines").doc(input.lineId), nextLine);
    transaction.set(ref, nextClosure);
    for (const operator of operatorResult.operators) transaction.set(ref.collection(OPERATORS).doc(operator.id), operator);
    writeAudit(transaction, {
      workspaceId: closure.workspaceId,
      closureId: id,
      lineId: input.lineId,
      action: "expected_amount_adjusted",
      actor,
      createdAt: now,
      previousValue: {
        calculatedExpectedCents: current.calculatedExpectedCents,
        expectedCents: current.expectedCents,
        adjustmentCents: current.expectedAdjustmentCents,
      },
      newValue: {
        calculatedExpectedCents: nextLine.calculatedExpectedCents,
        expectedCents: nextLine.expectedCents,
        adjustmentCents: nextLine.expectedAdjustmentCents,
      },
      reason,
    });
    return { closure: nextClosure, lines, operators: operatorResult.operators };
  });
  await refreshCashClosureSummaries(result.closure);
  return { ...result, electronicChannels: electronicChannelAudits(result.lines) };
}

export async function restoreCashClosureExpected(
  id: string,
  input: { lineId: string; reason: string },
  actor: CashClosureActor,
  scope: { id: string; workspaceId: string; kioskId?: string },
) {
  const ref = closureRef(id);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [closureSnapshot, linesSnapshot, operatorSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    assertCashClosureCollectionLimits(linesSnapshot, operatorSnapshot);
    const closure = snapshotValue<CashClosure>(closureSnapshot);
    if (!scope?.workspaceId || !scope.kioskId || scope.id !== id ||
      closure.workspaceId !== scope.workspaceId || closure.kioskId !== scope.kioskId) {
      throw new Error("Fechamento não encontrado.");
    }
    if (!canEditCashClosure(closure.status)) {
      throw new Error("O cálculo só pode ser restaurado em fechamento ainda não finalizado.");
    }
    const normalized = normalizeCashClosureWithLines(
      closure,
      linesSnapshot.docs.map((document) => snapshotValue<CashClosureLine>(document)),
    );
    const current = normalized.lines.find((line) => line.id === input.lineId);
    if (!current) throw new Error("Linha do fechamento não encontrada.");
    if (current.nativeConference || current.nativeConferenceMissing) throw new Error("O esperado vem da conferência oficial do PDV e não pode ser editado.");
    const currentOperators = buildBoundedCashClosureOperators({
      closure: normalized.closure,
      lines: normalized.lines,
      existingOperators: operatorSnapshot.docs.map((document) => snapshotValue<CashClosureOperator>(document)),
      now: closure.updatedAt,
    }).operators;
    if (currentOperators.find((operator) => operator.operatorId === current.operatorId)?.status === "approved") {
      throw new Error("O operador já foi finalizado e precisa ser reaberto antes de restaurar o esperado.");
    }
    if (current.expectedAdjustedAt === null) throw new Error("Esta linha não possui ajuste manual.");
    const reason = input.reason.trim();
    if (reason.length < 3) throw new Error("Informe o motivo da restauração.");
    const now = new Date().toISOString();
    const nextLine = restoreCalculatedExpectedLine(current, now);
    const lines = normalized.lines.map((line) => line.id === input.lineId ? nextLine : line);
    const operatorResult = buildBoundedCashClosureOperators({ closure, lines, existingOperators: currentOperators, now });
    const nextClosure = withCashClosureOperatorAggregate(
      recomputeCashClosureFromLines(closure, lines, now),
      operatorResult.operators,
      now,
    );
    transaction.set(ref.collection("lines").doc(input.lineId), nextLine);
    transaction.set(ref, nextClosure);
    for (const operator of operatorResult.operators) transaction.set(ref.collection(OPERATORS).doc(operator.id), operator);
    writeAudit(transaction, {
      workspaceId: closure.workspaceId,
      closureId: id,
      lineId: input.lineId,
      action: "expected_amount_restored",
      actor,
      createdAt: now,
      previousValue: {
        calculatedExpectedCents: current.calculatedExpectedCents,
        expectedCents: current.expectedCents,
        adjustmentCents: current.expectedAdjustmentCents,
      },
      newValue: {
        calculatedExpectedCents: nextLine.calculatedExpectedCents,
        expectedCents: nextLine.expectedCents,
        adjustmentCents: 0,
      },
      reason,
    });
    return { closure: nextClosure, lines, operators: operatorResult.operators };
  });
  await refreshCashClosureSummaries(result.closure);
  return { ...result, electronicChannels: electronicChannelAudits(result.lines) };
}

function cashDepositAfterFinalization(
  cashDeposit: CashClosure["cashDeposit"],
  eligibleCents: number,
  now: string,
  policy: CashClosure["cashDepositPolicy"],
  allocationMode: "counting_session" | "legacy_immediate",
) {
  if (policy === "dre_only") {
    return {
      eligibleCents: 0,
      allocatedCents: 0,
      issuedCents: 0,
      paidCents: 0,
      batchId: null,
      batchItemId: null,
      status: "not_eligible" as const,
      manualSplitRequired: false,
      allocationReason: null,
      pendingSince: null,
    };
  }
  if (cashDeposit.adjustmentId) {
    return {
      ...cashDeposit,
      eligibleCents,
      status: "adjusted" as const,
      manualSplitRequired: false,
      allocationReason: null,
      pendingSince: now,
    };
  }
  if (eligibleCents > 0) {
    return {
      eligibleCents,
      batchId: null,
      batchItemId: null,
      status: "not_allocated" as const,
      manualSplitRequired: false,
      allocationReason: allocationMode === "counting_session"
        ? "awaiting_counting_session" as const
        : "pending_allocator" as const,
      pendingSince: now,
    };
  }
  return {
    eligibleCents: 0,
    batchId: null,
    batchItemId: null,
    status: "not_eligible" as const,
    manualSplitRequired: false,
    allocationReason: null,
    pendingSince: null,
  };
}

export async function finalizeCashClosure(id: string, actor: CashClosureActor) {
  const current = await getCashClosure(id);
  if (!current) throw new Error("Fechamento não encontrado.");
  if (current.operators.length === 0) {
    const now = new Date().toISOString();
    const ref = closureRef(id);
    const result = await financialDbAdmin.runTransaction(async (transaction) => {
      const [snapshot, linesSnapshot] = await Promise.all([
        transaction.get(ref), transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      ]);
      if (!snapshot.exists) throw new Error("Fechamento não encontrado.");
      const closure = snapshotValue<CashClosure>(snapshot);
      if (closure.pdvChangedAfterApproval || closure.pdvOperatorSourceReviews?.length) rejectPendingOperatorSource();
      if (!linesSnapshot.empty) withdrawalFailure("SOURCE_CHANGED", "O fechamento recebeu movimentos. Atualize a consulta antes de finalizar.");
      await assertWithdrawalsClassified(transaction, closure, []);
      assertCashClosureTransition(closure.status, "approved");
      const next = {
        ...closure,
        status: "approved" as const,
        finalizedOperatorCount: 0,
        submittedAt: now,
        submittedBy: actor.userId,
        approvedAt: now,
        approvedBy: actor.userId,
        approvalReason: "Dia sem movimento finalizado",
        updatedAt: now,
      };
      transaction.set(ref, next);
      return next;
    });
    await refreshCashClosureSummaries(result);
    return result;
  }
  if (current.operators.every((operator) => operator.status === "approved")) {
    assertCashClosureTransition(current.closure.status, "approved");
  }
  let closure = current.closure;
  for (const operator of current.operators.filter((item) => item.status !== "approved")) {
    closure = (await finalizeCashClosureOperator(id, operator.operatorId, actor, { legacyImmediateAllocation: true,
      expectedPdvOperatorSourceHash: operatorPdvSourceHash(current.lines, operator.operatorId) })).closure;
  }
  return closure;
}

export async function finalizeCashClosureOperator(
  id: string,
  operatorId: string,
  actor: CashClosureActor,
  allocation: (
    | { countingSessionId: string; canManageSessionOfOthers?: boolean }
    | { legacyImmediateAllocation: true }
    | { independentCount: true }
  ) & { authorizationContext?: ServerUserContext; auditAuthority?: CashAuditAuthority;
    canManageSessionOfOthers?: boolean; depositCountReference?: { key: string; version: number }; electronicAuditBinding?: string; expectedPdvOperatorSourceHash?: string;
    requirePresentedPdvVersion?: boolean; presentedPdvSourceVersion?: string },
) {
  const ref = closureRef(id);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const [closureSnapshot, lineSnapshot, operatorSnapshot] = await Promise.all([
      transaction.get(ref),
      transaction.get(ref.collection("lines").limit(MAX_CASH_CLOSURE_LINES + 1)),
      transaction.get(ref.collection(OPERATORS).limit(MAX_CASH_CLOSURE_OPERATORS + 1)),
    ]);
    if (!closureSnapshot.exists) throw new Error("Fechamento não encontrado.");
    assertCashClosureCollectionLimits(lineSnapshot, operatorSnapshot);
    const rawClosure = snapshotValue<CashClosure>(closureSnapshot);
    const normalized = normalizeCashClosureWithLines(
      rawClosure,
      lineSnapshot.docs.map((document) => snapshotValue<CashClosureLine>(document)),
    );
    const closure = normalized.closure;
    const periodPolicySnapshot = await transaction.get(
      financialDbAdmin.collection(CASH_DEPOSIT_PERIOD_POLICIES).doc(
        cashDepositPeriodPolicyId(closure.workspaceId, closure.year, closure.month),
      ),
    );
    const cashDepositPolicy = cashDepositPolicyFromDocument(
      periodPolicySnapshot.data(),
      closure.cashDepositPolicy,
    );
    const now = new Date().toISOString();
    if (allocation.auditAuthority) {
      if (!("independentCount" in allocation) || allocation.authorizationContext || closure.workspaceId !== allocation.auditAuthority.workspaceId
        || closure.kioskId !== allocation.auditAuthority.unitId) withdrawalFailure("AUDIT_CLOSE_FORBIDDEN", "Autoridade da rotina não cobre este fechamento.", "AUTHORIZATION");
      await assertCashAuditAuthority(transaction, allocation.auditAuthority, closure.date);
      const currentElectronicBinding = auditElectronicBinding(lineSnapshot.docs.map(row => snapshotValue<CashClosureLine>(row)), operatorId);
      if (allocation.electronicAuditBinding !== currentElectronicBinding)
        withdrawalFailure("AUDIT_ELECTRONIC_SOURCE_CHANGED", "Conclua a revisão da fonte eletrônica atual antes de finalizar.");
    }
    if (allocation.authorizationContext) {
      if (closure.workspaceId !== allocation.authorizationContext.workspace_id) withdrawalFailure("WORKSPACE", "Fechamento fora do workspace.", "AUTHORIZATION");
      assertCashClosureAccess(allocation.authorizationContext, "approve", closure.kioskId);
    }
    const sourceAttempt = await transaction.get(cashSyncUnitRef({ workspaceId: closure.workspaceId, kioskId: closure.kioskId, date: closure.date }));
    const openOperators = sourceAttempt.get("openRegisterOperatorIds");
    if (closure.pdvOpenRegisterOperatorIds?.includes(operatorId) || Array.isArray(openOperators) && openOperators.includes(operatorId))
      rejectPendingOperatorSource();
    const historicalOperators = operatorSnapshot.docs.filter(row => row.get("status") === "approved" || row.get("reopenedAt"))
      .map(row => String(row.get("operatorId")));
    const reviews = operatorSourceReviews(closure, new Set(historicalOperators));
    const appliedPdvHash = operatorPdvSourceHash(normalized.lines, operatorId);
    const review = reviews.find(row => row.operatorId === operatorId);
    if ((allocation.presentedPdvSourceVersion || review && allocation.requirePresentedPdvVersion)
      && allocation.presentedPdvSourceVersion !== pdvApprovalSourceVersion(closure, operatorId, appliedPdvHash)) rejectPendingOperatorSource();
    if (allocation.expectedPdvOperatorSourceHash && allocation.expectedPdvOperatorSourceHash !== appliedPdvHash) rejectPendingOperatorSource();
    if (review && (review.appliedHash !== appliedPdvHash || review.observedHash !== appliedPdvHash)
      || closure.pdvChangedAfterApproval && !closure.pdvOperatorSourceReviews && !reviews.length) rejectPendingOperatorSource();
    const records = await readIndependentCashCountsForOperators(transaction, closure,
      [...new Set(normalized.lines.map(line => line.operatorId))], allocation.authorizationContext, allocation.auditAuthority);
    const auditLines = normalized.lines.map(line => projectIndependentCashCount(line, records.find(record => record.operatorId === line.operatorId)));
    const currentOperators = buildBoundedCashClosureOperators({ closure, lines: auditLines,
      existingOperators: operatorSnapshot.docs.map(document => snapshotValue<CashClosureOperator>(document)), now: closure.updatedAt }).operators;
    const currentOperator = currentOperators.find(operator => operator.operatorId === operatorId);
    if (!currentOperator) throw new Error("Operador do fechamento não encontrado.");
    if (currentOperator.status === "approved" && currentOperator.depositCountAuditState !== "stale") throw new Error(`A contagem de ${currentOperator.operatorName} já foi finalizada.`);
    const transitionFrom = currentOperator.depositCountAuditState === "stale" ? "pending_review" : closure.status;
    assertCashClosureTransition(transitionFrom, "approved");
    const independentRecord = records.find(record => record.operatorId === operatorId);
    const independent = { record: independentRecord, ref: { id: independentRecord?.countKey ?? "" } };
    if (independent.record && (allocation.depositCountReference?.key !== independent.ref.id || allocation.depositCountReference.version !== independent.record.version)) {
      countingFailure("VERSION_CONFLICT", "A auditoria precisa conferir a versão atual da contagem congelada.");
    }
    if (!independent.record && "independentCount" in allocation) countingFailure("SOURCE_REQUIRED", "Registre uma contagem independente antes desta aprovação.");
    const operatorLines = auditLines.filter((line) => line.operatorId === operatorId);
    if (allocation.auditAuthority && operatorLines.some(line => line.channel === "cash"
      && [line.differenceCents, line.reportedDifferenceCents, line.conferenceDifferenceCents].some(value => value !== null && value !== 0))) {
      withdrawalFailure("AUDIT_DIVERGENCE_REVIEW", "Divergência requer aprovação humana antes de fechar.");
    }
    if (allocation.authorizationContext) {
      const context = allocation.authorizationContext;
      if (closure.workspaceId !== context.workspace_id) withdrawalFailure("WORKSPACE", "Fechamento fora do workspace.", "AUTHORIZATION");
      assertCashClosureAccess(context, "approve", closure.kioskId);
      assertCashClosureDivergenceApproval(context, closure.kioskId, operatorLines);
    }
    await assertWithdrawalsClassified(transaction, closure, normalized.lines, operatorId);
    const supplySummary = cashSupplyClassificationSummary(operatorLines);
    if (supplySummary.required && supplySummary.pending > 0) {
      throw new Error(`Classifique todos os suprimentos de ${currentOperator.operatorName} antes de finalizar.`);
    }
    if ((independent.record ? operatorLines.filter(line => line.channel === "cash") : operatorLines)
      .some((line) => (!line.nativeConferenceMissing && line.reportedCents === null) || line.countedCents === null)
      || independent.record && !operatorLines.some(line => line.channel === "cash" && !line.nativeConferenceMissing && (!line.pdvSourceMissing || line.nativeConference))) {
      throw new Error(`Preencha as contagens do Caixa e do Financeiro de ${currentOperator.operatorName} antes de finalizar.`);
    }
    const evaluatedOperator = independent.record ? buildBoundedCashClosureOperators({ closure, lines: auditLines, existingOperators: currentOperators.map(operator => operator.operatorId === operatorId
      ? { ...operator, status: "reopened", approvedDepositCountReference: undefined } : operator), now }).operators.find(operator => operator.operatorId === operatorId)! : currentOperator;
    const eligibleCents = evaluatedOperator.countedCashCents;
    const legacyClaim = !independent.record && "legacyImmediateAllocation" in allocation
      ? await prepareLegacyCountingClaim(transaction, { workspaceId: closure.workspaceId, kioskId: closure.kioskId, refDate: closure.date, operatorId }) : null;
    const sessionAttachment = !independent.record && "countingSessionId" in allocation
      ? await prepareCashCountingSessionOperatorAttachment(transaction, {
        sessionId: allocation.countingSessionId,
        closure: { ...closure, cashDepositPolicy },
        operator: currentOperator,
        actor,
        authorizationContext: allocation.authorizationContext,
        canManageOthers: allocation.canManageSessionOfOthers,
        now,
      })
      : null;
    const finalizedOperator: CashClosureOperator = {
      ...evaluatedOperator,
      approvedSourceHash: closure.sourceHash,
      approvedPdvOperatorSourceHash: appliedPdvHash,
      ...(independent.record ? { depositCountAuditState: "current" as const, approvedDepositCountReference: { key: independent.ref.id, sessionId: independent.record.sessionId, recordId: independent.record.id, version: independent.record.version! } } : {}),
      status: "approved",
      cashDeposit: independent.record ? { ...emptyCashClosureDepositState() } : cashDepositAfterFinalization(
        currentOperator.cashDeposit,
        eligibleCents,
        now,
        cashDepositPolicy,
        sessionAttachment ? "counting_session" : "legacy_immediate",
      ),
      countingSessionId: independent.record?.sessionId ?? sessionAttachment?.session.id ?? currentOperator.countingSessionId ?? null,
      countingSessionFinalizedAt: sessionAttachment ? now : currentOperator.countingSessionFinalizedAt ?? null,
      approvedWithDivergence: independent.record
        ? operatorLines.filter(line => line.channel === "cash").some(line => [line.differenceCents, line.reportedDifferenceCents, line.conferenceDifferenceCents].some(value => value !== null && value !== 0))
        : currentOperator.divergentLineCount > 0 || currentOperator.reportedDivergentLineCount > 0,
      approvedAt: now,
      approvedBy: actor.userId,
      ...(allocation.auditAuthority ? { approvedByNamespace: "system.executors" as const } : {}),
      reopenedAt: null,
      reopenedBy: null,
      reopenedReason: null,
      updatedAt: now,
    };
    const operators = currentOperators.map((operator) => operator.operatorId === operatorId ? finalizedOperator : operator);
    const next = withCashClosureOperatorAggregate(
      {
        ...recomputeCashClosureFromLines(closure, auditLines, now),
        pdvOperatorSourceReviews: reviews.filter(row => row.operatorId !== operatorId),
        pdvChangedAfterApproval: reviews.some(row => row.operatorId !== operatorId),
        cashDepositPolicy,
        cashDepositPolicyReason: periodPolicySnapshot.exists
          ? String(periodPolicySnapshot.data()?.reason ?? "Competência usada somente na DRE")
          : closure.cashDepositPolicyReason,
        submittedAt: closure.submittedAt ?? now,
        submittedBy: closure.submittedBy ?? actor.userId,
      },
      operators,
      now,
    );
    transaction.set(ref, next);
    transaction.set(ref.collection(OPERATORS).doc(finalizedOperator.id), finalizedOperator);
    if (legacyClaim?.value) transaction.set(legacyClaim.ref, legacyClaim.value);
    if (sessionAttachment) {
      if (sessionAttachment.legacyClaim.value) transaction.set(sessionAttachment.legacyClaim.ref, sessionAttachment.legacyClaim.value);
      transaction.set(sessionAttachment.sessionRef, sessionAttachment.sessionUpdate, { merge: true });
      transaction.set(sessionAttachment.operatorRef, sessionAttachment.sessionOperator);
      transaction.set(financialDbAdmin.collection("cashCountingSessionAuditLogs").doc(sessionAttachment.audit.id), sessionAttachment.audit);
    }
    writeAudit(transaction, {
      workspaceId: closure.workspaceId,
      closureId: id,
      operatorId,
      action: "approved",
      actor,
      createdAt: now,
      previousValue: currentOperator.status,
      newValue: {
        status: finalizedOperator.status,
        operatorName: finalizedOperator.operatorName,
        approvedWithDivergence: finalizedOperator.approvedWithDivergence,
        cashDepositEligibleCents: finalizedOperator.cashDeposit.eligibleCents,
        cashFundCents: supplySummary.cashFundCents,
      },
      reason: "Contagem do operador finalizada",
    });
    return { closure: next, operator: finalizedOperator, operators };
  });
  await refreshCashClosureSummaries(result.closure);
  return result;
}

export async function reopenCashClosure(id: string, reason: string, actor: CashClosureActor) {
  const cleanReason = reason.trim();
  if (!cleanReason) throw new Error("Informe o motivo da reabertura.");
  const ref = closureRef(id);
  const result = await financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error("Fechamento não encontrado.");
    const closure = snapshotValue<CashClosure>(snapshot);
    assertCashClosureTransition(closure.status, "reopened");
    const now = new Date().toISOString();
    const next: CashClosure = {
      ...closure,
      status: "reopened",
      reopenedAt: now,
      reopenedBy: actor.userId,
      reopenedReason: cleanReason,
      updatedAt: now,
    };
    transaction.set(ref, next);
    writeAudit(transaction, {
      workspaceId: closure.workspaceId,
      closureId: id,
      action: "reopened",
      actor,
      createdAt: now,
      previousValue: closure.status,
      newValue: next.status,
      reason: cleanReason,
    });
    return next;
  });
  await refreshCashClosureSummaries(result);
  return result;
}
