import type { CashClosureChannel } from "./types";
export type ImportRepairReason = "approved" | "historical_cutoff" | "line_set_changed" | "coverage_unknown" | "movement_changed" | "native_changed" | "stone_projection_changed" | "unchanged";
export type ImportRepairPreview = {
  version: 1; closureId: string; previewHash: string; eligible: boolean; reasons: ImportRepairReason[];
  rows: { lineId: string; operatorId: string; operatorNamespace: "pdvlegal.usuariopdv"; channel: CashClosureChannel;
    appliedSalesCents: number | null; candidateSalesCents: number | null; officialPdvCents: number | null;
    importedCashPositionCents: number | null; candidateCashPositionCents: number | null; salesDeltaCents: number | null;
    changed: boolean; legacyApplied: boolean; eligible: boolean; reasons: ImportRepairReason[] }[];
  effects: { couponProjectionOnly: true; movementsUnchanged: boolean | null; preservesNativeDeclaredHumanStone: true; autoLinkApp: false };
};

/** A missing receipt leaves transport outcome uncertain; it does not authorize an automatic write retry. */
export type ImportRepairReceipt =
  | { outcome: "receipt"; status: "applied"; receiptId: string; previewHash: string; appliedAt: string }
  | { outcome: "receipt"; status: "not_found"; previewHash: string; uncertain: true };
