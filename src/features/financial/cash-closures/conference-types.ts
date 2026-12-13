import type { CashClosureChannel } from "./channel-normalization";

export type SourceAmounts = {
  receivedCents: number | null; changeCents: number | null; salesCents: number | null;
  supplyCents: number | null; withdrawalCents: number | null; expectedCents: number | null;
};
export type ConferenceWindow = {
  conferenceId: string; operatorId: string; operatorNamespace: "pdvlegal.usuariopdv";
  terminalId: string; startedAt: string; endedAt: string;
};
export type ImportWindowEvidence = ConferenceWindow & {
  channel: CashClosureChannel; amounts: SourceAmounts;
  couponCount: number; couponIdentityHash: string; couponMonetaryHash: string;
  movementIdentityHash: string; movementMonetaryHash: string;
  movements: Array<{ id: string; kind: "supply" | "withdrawal"; amountCents: number; occurredAt: string; terminalId: string | null; fingerprint: string }>;
  complete: boolean; limitations: string[];
};
export type CashImportSnapshot = {
  version: 1; kind: "imported-projection" | "collection-manifest"; ruleVersion: "pdv-cash-v1";
  importId: string; fingerprint: string; coverageHash: string;
  filialId: string; date: string; collectedDates: string[]; movementDates: string[];
  couponIdentityHash: string; couponMonetaryHash: string; movementIdentityHash: string; movementMonetaryHash: string;
  /** Aggregate daily financial hash, not original coupon identity. */
  dailyProjectionHash?: string;
  counts: { coupons: number; buildCoupons: number; movements: number; unknownTerminalCoupons: number; syntheticCouponIds: number };
  windows: ImportWindowEvidence[];
  limitations: string[]; committedAt: string | null;
};
export type CashImportLine = {
  version: 1; ruleVersion: "pdv-cash-v2"; importId: string; fingerprint: string;
  manifestId: string; filialId: string; date: string; collectedDates: string[]; movementDates: string[]; committedAt: string | null;
  amounts: SourceAmounts;
  couponIdentityHash: string; couponMonetaryHash: string; movementIdentityHash: string; movementMonetaryHash: string;
  windows: Array<Omit<ImportWindowEvidence, "operatorId" | "operatorNamespace">>;
  limitations: string[];
};
export type ConferenceState = "confere" | "diverge" | "fonte_ausente" | "evidencia_insuficiente";
export type ConferenceComparison = {
  scope: "conference-window" | "operator-aggregate";
  operatorId: string; operatorNamespace: "pdvlegal.usuariopdv"; channel: CashClosureChannel;
  window: ConferenceWindow | null; state: ConferenceState;
  imported: SourceAmounts | null; movements: ImportWindowEvidence["movements"] | null; officialExpectedCents: number | null; officialReportedCents: number | null;
  differenceCents: number | null; coverageComplete: boolean; limitations: string[];
};
export type CashConferenceDiagnostic = {
  version: 1; comparatorVersion: "pdv-conference-v2" | "pdv-conference-v3"; basisApprovalBinding?: string; binding: string; basisOfficialBinding: string; observationFingerprint: string; fingerprint: string;
  importedKind: "imported-projection" | "legacy-aggregates" | "mixed";
  importId: string | null; importFingerprint: string; originalSyncedAt: string | null;
  state: ConferenceState; imported: ConferenceComparison[];
  official: Array<{ window: ConferenceWindow; channel: CashClosureChannel; expectedCents: number; reportedCents: number }>;
  candidate: { fingerprint: string; collectedDates: string[]; comparisons: ConferenceComparison[] } | null;
  observedAt: string; limitations: string[];
};
