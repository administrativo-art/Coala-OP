import type { DailySalesResult } from "../sales-reconciliation/query";
import type { DailySalesReviewRecord } from "../sales-reconciliation/review-state";
import { dailySalesReviewId, dailySalesSourceFingerprint } from "../sales-reconciliation/review-state";
import { applyNativeConference, missingNativeConference, nativeConferenceLines, newNativeConferenceLine } from "./native-conference";
import type { CashClosureLine, CashClosureWithLines } from "./types";
import { stoneCashChannelEvidence, stoneCashProof, type StoneCashAttribution } from "./stone-cash-evidence";
import { isStoneCashChannel, STONE_COUNT_ACTOR, stoneCashHash, stoneNativeFingerprint } from "./stone-count-proof";
import type { PixRefundCheck } from "@/lib/integrations/stone/pix-refunds";
import { financialAgentMappingSchema } from "../agent/contracts";
import { recalculateCountedLine } from "./persistence";

export function stoneCashMappingFingerprint(id: string, raw: Record<string, unknown> | undefined) {
  return stoneCashHash({ mapping: financialAgentMappingSchema.parse({ ...raw, id }), revision: raw?.revision ?? null });
}

export function stoneCashStateHash(current: CashClosureWithLines) {
  return stoneCashHash({ workspaceId: current.closure.workspaceId, kioskId: current.closure.kioskId,
    date: current.closure.date, filialId: current.closure.pdvFilialId, status: current.closure.status,
    operators: current.operators.map(op => ({ id: op.operatorId, status: op.status, approvedAt: op.approvedAt })).sort((a, b) => a.id.localeCompare(b.id)),
    lines: current.lines.map(line => ({ id: line.id, native: stoneNativeFingerprint(line), expected: line.expectedCents,
      reported: line.reportedCents, counted: line.countedCents, countedBy: line.countedBy, countedAt: line.countedAt,
      note: line.note, reportedNote: line.reportedNote, metadata: line.metadata,
      adjustment: [line.expectedAdjustmentCents, line.expectedAdjustedBy, line.expectedAdjustedAt], proof: line.stoneCountProof ?? null })).sort((a, b) => a.id.localeCompare(b.id)) });
}
export const hasProtectedCount = (line: CashClosureLine) => line.stoneCountProof?.staleReason === "manual_count"
  || line.countedCents !== null && line.countedBy !== "system:pdv" && line.countedBy !== STONE_COUNT_ACTOR;
export function stoneRefundFingerprint(checks: ReadonlyMap<string, PixRefundCheck>) {
  return stoneCashHash([...checks].sort(([a], [b]) => a.localeCompare(b)).map(([id, check]) => [id, check.state, check.complete, check.checkedThrough, check.events]));
}

export function prepareStoneCashDay(input: { current: CashClosureWithLines; result: DailySalesResult;
  attribution: StoneCashAttribution; rawNative: unknown; review: DailySalesReviewRecord | null;
  mappingFingerprint: string; refundChecks: ReadonlyMap<string, PixRefundCheck>; now: string }) {
  const { current, result } = input;
  if (current.closure.workspaceId !== result.scope.workspaceId || current.closure.kioskId !== result.scope.kioskId
    || current.closure.date !== result.scope.referenceDate || current.closure.pdvFilialId !== result.pdvFilialId) throw new Error("Stone cash scope mismatch");
  const reviewId = dailySalesReviewId(result);
  const sourceFingerprint = dailySalesSourceFingerprint(result);
  const reviewCurrent = input.review?.sourceFingerprint === sourceFingerprint;
  const targets: Array<{ line: CashClosureLine; proof: ReturnType<typeof stoneCashProof> }> = [];
  const invalidations: CashClosureLine[] = [];
  const rows: Array<{ lineId: string; operatorId: string; channel: string; status: "eligible" | "already_applied" | "skipped" | "stale";
    reason: string; nativeCents: number | null; grossCents: number | null; evidenceHash: string | null }> = [];
  const nativeByOperator = new Map<string, CashClosureLine[]>();
  for (const operator of current.operators) {
    const existing = current.lines.filter(line => line.operatorId === operator.operatorId);
    if (current.closure.status === "approved" || operator.status === "approved") {
      for (const line of existing.filter(line => isStoneCashChannel(line.channel))) rows.push({ lineId: line.id, operatorId: operator.operatorId,
        channel: line.channel, status: "skipped", reason: "approved", nativeCents: line.nativeConference?.expectedCents ?? null, grossCents: null, evidenceHash: null });
      continue;
    }
    const sources = nativeConferenceLines(input.rawNative, current.closure, current.lines, operator.operatorId, input.now);
    const derived = existing.map(line => {
      const next = sources?.get(line.channel) ? applyNativeConference(line, sources.get(line.channel)!, input.now)
        : sources ? missingNativeConference(line, input.now) : line;
      if (!hasProtectedCount(line)) return next;
      return { ...recalculateCountedLine(next, line.countedCents, line.note, line.countedBy ?? "", input.now), countedBy: line.countedBy, countedAt: line.countedAt };
    });
    if (sources && existing[0]) for (const [channel, source] of sources) {
      if (!derived.some(line => line.channel === channel)) derived.push(newNativeConferenceLine(existing[0], channel, source, input.now));
    }
    nativeByOperator.set(operator.operatorId, derived);
    for (const line of derived.filter(line => isStoneCashChannel(line.channel))) {
      const original = existing.find(row => row.id === line.id);
      const evidence = stoneCashChannelEvidence(result, input.attribution, line);
      let reason = !reviewCurrent ? "requires_review_collection" : !sources?.has(line.channel) ? "native_source_absent"
        : original && hasProtectedCount(original) ? "human_count_preserved" : evidence.reason;
      const pixIds = evidence.stoneSaleIds.map(id => result.stoneSales.find(fact => fact.id === id)?.identifiers.providerTransactionId);
      if (reason === "complete_individual_gross" && line.channel === "pix"
        && pixIds.some(id => !id || !input.refundChecks.get(id)?.complete || input.refundChecks.get(id)?.state !== "clear" || input.refundChecks.get(id)!.events.length)) reason = "pix_refunds_unproven";
      const eligible = reason === "complete_individual_gross";
      const proof = eligible ? stoneCashProof({ line, evidence, reviewId, reviewRevision: input.review!.revision,
        reviewFingerprint: sourceFingerprint, pdvFactsFingerprint: input.attribution.fingerprint, pdvAttributionFingerprint: input.attribution.attributionFingerprint,
        mappingFingerprint: input.mappingFingerprint, now: input.now,
        ...(line.channel === "pix" ? { pixRefundFingerprint: stoneRefundFingerprint(new Map(pixIds.map(id => [id!, input.refundChecks.get(id!)!]))) } : {}) }) : null;
      if (proof) targets.push({ line, proof });
      const invalidate = reviewCurrent && !eligible && !!original?.stoneCountProof && !hasProtectedCount(original)
        && (original.countedBy === STONE_COUNT_ACTOR || original.stoneCountProof.status === "stale");
      if (invalidate) invalidations.push({ ...line, stoneCountProof: { ...original!.stoneCountProof!, status: "stale",
        staleReason: line.stoneCountProof?.staleReason ?? "stone_evidence_changed", staleAt: original!.stoneCountProof!.staleAt ?? input.now },
        countedCents: null, countedBy: null, countedAt: null, differenceCents: null, conferenceDifferenceCents: null, status: "pending" });
      const already = proof && original?.stoneCountProof?.status === "valid" && original.stoneCountProof.evidenceHash === proof.evidenceHash
        && original.countedBy === STONE_COUNT_ACTOR && original.countedCents === proof.grossAmountCents;
      rows.push({ lineId: line.id, operatorId: line.operatorId, channel: line.channel, status: already ? "already_applied" : eligible ? "eligible" : invalidate ? "stale" : "skipped", reason,
        nativeCents: sources?.get(line.channel)?.expectedCents ?? null, grossCents: evidence.grossAmountCents, evidenceHash: proof?.evidenceHash ?? null });
    }
  }
  rows.sort((a, b) => a.lineId.localeCompare(b.lineId));
  targets.sort((a, b) => a.line.id.localeCompare(b.line.id));
  invalidations.sort((a, b) => a.id.localeCompare(b.id));
  const previewHash = stoneCashHash({ scope: result.scope, reviewId, reviewRevision: input.review?.revision ?? null, sourceFingerprint,
    mapping: input.mappingFingerprint, rows: rows.map(row => ({ ...row, status: row.status === "already_applied" ? "eligible" : row.status })),
    protected: current.lines.filter(hasProtectedCount).sort((a, b) => a.id.localeCompare(b.id))
      .map(line => [line.id, line.countedCents, line.countedBy, line.countedAt, line.note]) });
  return { targets, invalidations, nativeByOperator, stateHash: stoneCashStateHash(current), sourceFingerprint,
    preview: { version: 1 as const, scope: result.scope, reviewId, reviewRevision: input.review?.revision ?? null,
      reviewCurrent, previewHash, rows, bankReceiptConfirmed: false as const,
      limitations: ["Dinheiro é conferência humana. Captura Stone não comprova crédito bancário.", "Canal incompleto ou sem fonte permanece pendente; zero não é inferido."] } };
}
