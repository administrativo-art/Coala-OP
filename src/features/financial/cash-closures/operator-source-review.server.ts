import "server-only";
import { AppError } from "@/lib/observability/app-error";
import { linePdvSalesSource } from "./dre-contract";
import { evidenceHash } from "./import-snapshot";
import { applyNativeProjection } from "./native-projection";
import { parseNativeConferences } from "./native-conference";
import { cashClosureOperatorId } from "./operators";
import { mergeBuiltClosureForPersistence } from "./persistence";
import type { CashSupplyReservations } from "./supply-classification";
import type { BuiltCashClosure, CashClosure, CashClosureLine, CashClosureOperatorSourceReview } from "./types";
import { withdrawalSources } from "./withdrawal-classification";

type NativeRows = ReturnType<typeof parseNativeConferences>;
type Candidate = { version: 1; operatorId: string; projection: BuiltCashClosure; native: NativeRows | null };
const MAX_CANDIDATE_BYTES = 750_000;

export function operatorPdvSourceHash(lines: readonly CashClosureLine[], operatorId: string) {
  return evidenceHash(lines.filter(line => line.operatorId === operatorId).map(line => ({
    channel: line.channel,
    missing: line.pdvSourceMissing === true,
    amounts: [line.calculatedExpectedCents ?? line.expectedCents, linePdvSalesSource(line).amountCents, line.metadata?.grossCashCents ?? null,
      line.metadata?.changeCents ?? null, line.metadata?.withdrawalCents ?? null, line.metadata?.supplyCents ?? null,
      line.metadata?.paymentRowCount ?? null],
    importFingerprint: line.importEvidence?.fingerprint ?? null,
    native: line.nativeConference ? { version: line.nativeConference.version, expectedCents: line.nativeConference.expectedCents,
      reportedCents: line.nativeConference.reportedCents,
      entries: line.nativeConference.entries.map(entry => [entry.conferenceId, entry.filialId, entry.operatorId, entry.terminalId,
        entry.startedAt, entry.endedAt, entry.paymentMethodId, entry.expectedCents, entry.reportedCents])
        .sort((left, right) => String(left).localeCompare(String(right))) } : null,
    nativeMissing: !!line.nativeConferenceMissing,
    movements: (line.metadata?.cashMovements ?? []).map(({ pdvReason: _reason, pdvDescription: _description, ...movement }) => movement)
      .sort((left, right) => left.id.localeCompare(right.id)),
  })).sort((left, right) => left.channel.localeCompare(right.channel)));
}

export function operatorPdvReviewIsStale(closure: CashClosure, lines: readonly CashClosureLine[], operatorId: string) {
  const review = closure.pdvOperatorSourceReviews?.find(item => item.operatorId === operatorId);
  if (!review) return closure.pdvChangedAfterApproval && !closure.pdvOperatorSourceReviews?.length;
  const hash = operatorPdvSourceHash(lines, operatorId);
  return review.observedHash !== hash || review.appliedHash !== hash;
}

export function pdvApprovalSourceVersion(closure: CashClosure, operatorId: string, sourceHash: string) {
  return evidenceHash(["cash-pdv-approval-v1", closure.workspaceId, closure.kioskId, closure.date, operatorId, sourceHash]);
}

export function operatorSourceReviews(closure: CashClosure, approvedIds: ReadonlySet<string>) {
  // A pre-existing global alert supplies no identity or version. Each approved
  // operator must be matched to evidence before the legacy alert can be lifted.
  return closure.pdvOperatorSourceReviews ?? (closure.pdvChangedAfterApproval
    ? [...approvedIds].map(operatorId => ({ operatorId, observedHash: null, appliedHash: null })) : []);
}

export function operatorCandidate(projection: BuiltCashClosure, operatorId: string, native: NativeRows | null): Candidate {
  const { importSnapshot: _manifest, ...base } = projection;
  return { version: 1, operatorId, projection: { ...base, operatorCount: 1, lines: projection.lines.filter(line => line.operatorId === operatorId) },
    native: native?.filter(row => String(row.codusuario) === operatorId) ?? null };
}

export function projectOperatorCandidate(candidate: Candidate, closure: CashClosure, lines: CashClosureLine[], now: string, supplyReservations: CashSupplyReservations) {
  const result = mergeBuiltClosureForPersistence({ built: candidate.projection,
    existingClosure: { ...closure, status: "reopened" }, existingLines: lines.filter(line => line.operatorId === candidate.operatorId), now, supplyReservations,
    preserveManualElectronicOperators: new Set([candidate.operatorId]) });
  if (candidate.native !== null) {
    result.lines = applyNativeProjection(result.closure, result.lines, candidate.native, new Set(), now);
  }
  return result;
}

export function validOperatorCandidate(candidate: Candidate, closure: CashClosure, before: CashClosureLine[], projected: CashClosureLine[]) {
  if (candidate.version !== 1 || !candidate.projection.lines.length
    || new Set(candidate.projection.lines.map(line => line.channel)).size !== candidate.projection.lines.length
    || !projected.some(line => !line.pdvSourceMissing || !!line.nativeConference)
    || projected.some(line => !line.pdvSourceMissing && (line.nativeConferenceMissing
      || line.importEvidence?.windows.some(window => !window.complete)))
    || candidate.projection.source.integrityWarnings.length || candidate.projection.pdvSales?.amountCents === null && candidate.native === null
    || before.some(line => line.operatorId === candidate.operatorId && line.nativeConference) && !candidate.native?.length) return false;
  const evidence = withdrawalSources({ ...closure, source: candidate.projection.source }, projected);
  return !evidence.issues.length && evidence.sources.every(source => source.identityVerified);
}

export function stageOperatorCandidate(ref: FirebaseFirestore.DocumentReference, tx: FirebaseFirestore.Transaction, candidate: Candidate, observedHash: string) {
  const payloadHash = evidenceHash(candidate);
  const { workspaceId, kioskId: unitId, pdvFilialId } = candidate.projection;
  const doc = JSON.parse(JSON.stringify({ ...candidate, observedHash, payloadHash, workspaceId, unitId, pdvFilialId,
    operatorNamespace: "pdvlegal.usuariopdv" }));
  if (Buffer.byteLength(JSON.stringify(doc)) > MAX_CANDIDATE_BYTES) return false;
  tx.set(ref.collection("pdvOperatorReviewSources").doc(cashClosureOperatorId(candidate.operatorId)), doc);
  return true;
}

export async function readOperatorReviewCandidate(ref: FirebaseFirestore.DocumentReference, tx: FirebaseFirestore.Transaction,
  closure: CashClosure, review: CashClosureOperatorSourceReview): Promise<Candidate | null> {
  if (!review.observedHash) return null;
  const evidence = await tx.get(ref.collection("pdvOperatorReviewSources").doc(cashClosureOperatorId(review.operatorId)));
  const state = evidence.data();
  if (!state || state.version !== 1 || state.operatorId !== review.operatorId || state.observedHash !== review.observedHash) return null;
  const { payloadHash, observedHash: _observedHash, workspaceId: _workspaceId, unitId: _unitId,
    pdvFilialId: _pdvFilialId, operatorNamespace: _namespace, ...candidate } = state as Candidate & Record<string, unknown>;
  const projection = candidate.projection;
  if (!projection || projection.workspaceId !== closure.workspaceId || projection.kioskId !== closure.kioskId
    || projection.pdvFilialId !== closure.pdvFilialId || projection.date !== closure.date || !Array.isArray(projection.lines)
    || projection.lines.some(line => line.operatorId !== review.operatorId) || evidenceHash(candidate) !== payloadHash) return null;
  return candidate;
}

export function rejectPendingOperatorSource() {
  throw new AppError({ code: "CASH_CLOSURE_PDV_SOURCE_REVIEW_REQUIRED", kind: "CONFLICT",
    safeMessage: "Atualize e confira a fonte do PDV deste operador antes de aprovar o fechamento." });
}
