import { createHash } from "node:crypto";
import type { CashClosureLine } from "./types";

export const STONE_COUNT_ACTOR = "system:stone-cash-proof";
export type StoneCashChannel = "credit_card" | "debit_card" | "pix";
export type StoneCountProof = {
  version: 1; provider: "stone"; status: "valid" | "stale";
  operatorNamespace: "pdvlegal.usuariopdv"; operatorField: "operatorId"; channel: StoneCashChannel;
  reviewId: string; reviewRevision: number; reviewFingerprint: string;
  pdvFactsFingerprint: string; pdvAttributionFingerprint: string; pdvProjectionFingerprint: string; mappingFingerprint: string; nativeFingerprint: string;
  pixRefundFingerprint?: string;
  pdvFactIds: string[]; stoneSaleIds: string[]; grossAmountCents: number;
  evidenceHash: string; checkedAt: string; actor: typeof STONE_COUNT_ACTOR;
  staleAt?: string; staleReason?: "native_source_changed" | "pdv_projection_changed" | "stone_evidence_changed" | "manual_count";
};

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}
export const stoneCashHash = (value: unknown) => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
export function stoneNativeFingerprint(line: CashClosureLine) {
  return stoneCashHash({ operatorId: line.operatorId, channel: line.channel, missing: !!line.nativeConferenceMissing,
    native: line.nativeConference ? { version: line.nativeConference.version, expectedCents: line.nativeConference.expectedCents,
      reportedCents: line.nativeConference.reportedCents, entries: line.nativeConference.entries } : null });
}
export function isStoneCashChannel(channel: string): channel is StoneCashChannel {
  return channel === "credit_card" || channel === "debit_card" || channel === "pix";
}
export function stoneProofIsCurrent(line: CashClosureLine) {
  const proof = line.stoneCountProof;
  return !!proof && proof.version === 1 && proof.status === "valid" && proof.provider === "stone"
    && proof.actor === STONE_COUNT_ACTOR && proof.operatorNamespace === "pdvlegal.usuariopdv"
    && isStoneCashChannel(line.channel) && proof.channel === line.channel && proof.operatorField === "operatorId"
    && !!line.nativeConference && !line.nativeConferenceMissing
    && proof.nativeFingerprint === stoneNativeFingerprint(line)
    && proof.pdvProjectionFingerprint === stoneCashHash(line.pdvSales ?? null)
    && proof.grossAmountCents === line.nativeConference.expectedCents
    && line.countedCents === proof.grossAmountCents && line.countedBy === STONE_COUNT_ACTOR;
}
/** Only an automatic Stone count is removed. Human values and the old proof survive. */
export function revalidateStoneCount(line: CashClosureLine, now: string): CashClosureLine {
  if (!line.stoneCountProof || line.countedBy !== STONE_COUNT_ACTOR || stoneProofIsCurrent(line)) return line;
  return { ...line, stoneCountProof: { ...line.stoneCountProof, status: "stale", staleAt: now,
    staleReason: line.stoneCountProof.staleReason ?? (line.stoneCountProof.pdvProjectionFingerprint !== stoneCashHash(line.pdvSales ?? null) ? "pdv_projection_changed" : "native_source_changed") },
    countedCents: null, countedBy: null, countedAt: null, differenceCents: null, conferenceDifferenceCents: null, status: "pending" };
}
