import type { StoneCashChannel } from "./stone-count-proof";

/** Read-only projection. Stone captured gross is evidence of sales, never bank receipt. */
export type ElectronicChannelAudit = {
  lineId: string; operatorId: string; channel: StoneCashChannel;
  expectedPdvCents: number | null;
  state: "confirmed" | "pending" | "stone_stale" | "legacy_pdv";
  reason: "strong_stone_proof" | "proof_missing" | "proof_invalid" | "proof_stale" | "manual_override" | "native_missing";
  proof: { provider: "stone"; reviewId: string; reviewRevision: number; checkedAt: string; evidenceHash: string;
    grossAmountCents: number; factCount: number; saleCount: number } | null;
  bankReceived: false;
};
