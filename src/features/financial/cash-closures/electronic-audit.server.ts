import "server-only";
import type { CashClosureLine } from "./types";
import type { ElectronicChannelAudit } from "./electronic-audit";
import { isStoneCashChannel, stoneCashHash, stoneProofIsCurrent } from "./stone-count-proof";

export function electronicChannelAudits(lines: readonly CashClosureLine[]): ElectronicChannelAudit[] {
  return lines.filter(line => isStoneCashChannel(line.channel)).map(line => {
    const proof = line.stoneCountProof;
    const { evidenceHash, status: _status, checkedAt: _checkedAt, actor: _actor, staleAt: _staleAt, staleReason: _staleReason, ...source } = proof ?? {};
    const ids = proof && [proof.pdvFactIds, proof.stoneSaleIds].every(values => Array.isArray(values) && values.length > 0
      && values.length <= 500 && values.every(id => typeof id === "string" && id.length > 0) && new Set(values).size === values.length);
    const current = !!proof && !!ids && Number.isSafeInteger(proof.reviewRevision) && proof.reviewRevision > 0
      && !!proof.reviewId && Number.isFinite(Date.parse(proof.checkedAt)) && stoneProofIsCurrent(line)
      && evidenceHash === stoneCashHash({ ...source, operatorId: line.operatorId });
    const native = line.nativeConference && !line.nativeConferenceMissing;
    const manual = proof?.staleReason === "manual_count";
    return { lineId: line.id, operatorId: line.operatorId, channel: line.channel as ElectronicChannelAudit["channel"],
      expectedPdvCents: native ? line.nativeConference!.expectedCents : null,
      state: current ? "confirmed" : manual ? "pending" : proof?.status === "stale" ? "stone_stale" : line.countedBy === "system:pdv" ? "legacy_pdv" : "pending",
      reason: current ? "strong_stone_proof" : !native ? "native_missing" : manual ? "manual_override" : proof?.status === "stale" ? "proof_stale" : proof ? "proof_invalid" : "proof_missing",
      proof: current ? { provider: "stone", reviewId: proof.reviewId, reviewRevision: proof.reviewRevision, checkedAt: proof.checkedAt,
        evidenceHash: proof.evidenceHash, grossAmountCents: proof.grossAmountCents, factCount: proof.pdvFactIds.length, saleCount: proof.stoneSaleIds.length } : null,
      bankReceived: false };
  });
}
