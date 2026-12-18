import type { CashClosureChannel } from "./channel-normalization";
import type { CashClosureDreSummary, CashDifferences, PdvSalesSource } from "./dre-contract";
import type { CashImportSnapshot, CashImportLine } from "./conference-types";

export type { CashClosureChannel };

export type CashClosureStatus =
  | "not_synced"
  | "draft"
  | "pending_review"
  | "approved"
  | "reopened"
  | "sync_error";

export type CashClosureLineStatus = "pending" | "matched" | "divergent" | "ignored";
export type CashClosureOperatorStatus = "draft" | "approved" | "reopened";

export const CASH_CLOSURE_CHANNELS = [
  "cash",
  "pix",
  "debit_card",
  "credit_card",
  "voucher",
  "signed_account",
  "other",
] as const satisfies readonly CashClosureChannel[];

export type CashClosureChannelTotals = Record<CashClosureChannel, number>;

export type CashClosureSource = {
  provider: "pdvlegal";
  endpoint: "cupom/get";
  movementEndpoints?: readonly ["sangriasuprimento/getSangria", "sangriasuprimento/getSuprimento"];
  couponCount: number;
  validCouponCount: number;
  ignoredCancelledCouponCount: number;
  estornadoCouponCount: number;
  itemCount: number;
  paymentRowCount: number;
  rawPaymentNames: string[];
  unknownPaymentNames: string[];
  integrityWarnings: string[];
  movementCount?: number;
  ignoredCancelledMovementCount?: number;
  ignoredNonCashMovementCount?: number;
  unassignedMovementCount?: number;
};

export type CashClosureCashMovementKind = "supply" | "withdrawal";

export type CashClosureCashMovement = {
  id: string;
  identitySource?: "provider" | "synthetic";
  kind: CashClosureCashMovementKind;
  /** Justificativa informada pelo operador no PDV; não é a observação da classificação financeira. */
  pdvReason?: string | null;
  /** Descrição bruta do movimento no PDV. Em suprimentos, costuma ser um identificador automático. */
  pdvDescription?: string | null;
  amountCents: number;
  occurredAt: string;
  date: string;
  operatorId: string | null;
  terminalId: string | null;
  paymentMethodId: string | null;
  paymentMethodName: string | null;
  isCash: boolean;
  cancelled: boolean;
};

export type CashSupplyClassificationKind = "cash_fund" | "supply";

export type CashSupplyClassification = {
  movementId: string;
  movementFingerprint: string;
  kind: CashSupplyClassificationKind;
  classifiedAt: string;
  classifiedBy: string | null;
  classifiedByName: string | null;
  source?: "automatic_fund";
  ruleVersion?: "pdv-fund-40-v1";
};

export type CashClosureLineMetadata = {
  grossCashCents?: number;
  changeCents?: number;
  supplyCents?: number;
  withdrawalCents?: number;
  cashMovements?: CashClosureCashMovement[];
  /** Classificação operacional feita na contagem; não pertence à fonte do PDV. */
  supplyClassifications?: CashSupplyClassification[];
  paymentRowCount?: number;
  firstCouponAt?: string;
  lastCouponAt?: string;
};

/** Original totals from the operator's native PDV closing, before Finance fund deductions. */
export type CashClosureNativeConference = {
  version: 1;
  fetchedAt: string;
  expectedCents: number;
  reportedCents: number;
  entries: Array<{
    conferenceId: string;
    operatorNamespace: "pdvlegal.usuariopdv";
    filialId: string;
    operatorId: string;
    terminalId: string;
    startedAt: string;
    endedAt: string;
    paymentMethodId: string;
    paymentName: string;
    expectedCents: number;
    reportedCents: number;
    differenceCents: number;
  }>;
};

export type BuiltCashClosureLine = {
  pdvSourceMissing?: boolean;
  importEvidence?: CashImportLine;
  pdvSales?: PdvSalesSource;
  operatorId: string;
  operatorName: string;
  channel: CashClosureChannel;
  channelLabel: string;
  expectedAmountCents: number;
  calculatedExpectedAmountCents: number;
  reportedAmountCents: number | null;
  reportedDifferenceAmountCents: number | null;
  countedAmountCents: number | null;
  differenceAmountCents: number | null;
  status: CashClosureLineStatus;
  rawPaymentNames: string[];
  metadata: CashClosureLineMetadata;
  note: string | null;
};

/**
 * Saída do motor de fechamento (Fase 1, sem persistência). Cobre apenas o
 * lado "esperado" (PDV). Pix e cartões também nascem informados e conferidos
 * pelo próprio PDV; dinheiro e demais canais aguardam as declarações manuais
 * e independentes do Caixa e do Financeiro.
 */
export type BuiltCashClosure = {
  importSnapshot?: CashImportSnapshot;
  pdvSales?: PdvSalesSource;
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  pdvFilialId: string;
  date: string;
  year: number;
  month: number;
  day: number;
  status: "draft";
  expectedTotalCents: number;
  expectedByChannelCents: Partial<Record<CashClosureChannel, number>>;
  operatorCount: number;
  lines: BuiltCashClosureLine[];
  source: CashClosureSource;
};

export type CashClosureBuildContext = {
  nativeConferences?: unknown;
  collectedDates?: string[];
  movementDates?: string[];
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  pdvFilialId: string;
  /** Dia de fechamento alvo, formato yyyy-MM-dd, em America/Belem. */
  date: string;
  /** `usuariorecebimento_id` do PDV → nome legível, de `fetchPdvLegalUsers()`. */
  operatorNameById?: Record<string, string>;
  cashMovements?: CashClosureCashMovement[];
};

export type CashClosureDepositStatus =
  | "not_eligible"
  | "not_allocated"
  | "allocated"
  | "issued"
  | "paid"
  | "adjusted";

export type CashClosureDepositState = {
  eligibleCents: number;
  /** Totais de progresso permitem representar dias parcialmente processados por operador. */
  allocatedCents?: number;
  issuedCents?: number;
  paidCents?: number;
  batchId: string | null;
  batchItemId: string | null;
  status: CashClosureDepositStatus;
  manualSplitRequired: boolean;
  manualSplitBatchIds?: string[];
  adjustmentId?: string | null;
  allocationReason: "amount_exceeds_limit" | "pending_allocator" | "awaiting_counting_session" | null;
  pendingSince: string | null;
};

export type CashClosureDepositPolicy = "standard" | "dre_only";

export type CashDepositPeriodPolicy = {
  id: string;
  workspaceId: string;
  year: number;
  month: number;
  policy: CashClosureDepositPolicy;
  reason: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
};

export type CashClosureOperatorSourceReview = {
  operatorId: string;
  observedHash: string | null;
  appliedHash: string | null;
};

export type CashClosure = {
  /** Read-only audit projection; never an approval, reconciliation or financial state. */
  auditDisposition?: import("./audit-disposition").CashClosureAuditDisposition;
  importSnapshot?: CashImportSnapshot;
  nativeConferenceUpdatedAt?: string;
  pdvSales?: PdvSalesSource;
  finalizedCashDifferences?: CashDifferences;
  /** One source per operator: finalized Finance count, otherwise cashier's PDV count. */
  dreSelectedCashDifferences?: CashDifferences | null;
  drePdvFallbackOperatorCount?: number | null;
  id: string;
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  pdvFilialId: string;
  date: string;
  year: number;
  month: number;
  day: number;
  status: CashClosureStatus;
  expectedTotalCents: number;
  reportedTotalCents: number;
  countedTotalCents: number;
  reportedDifferenceTotalCents: number;
  differenceTotalCents: number;
  expectedCashCents: number;
  reportedCashCents: number;
  countedCashCents: number;
  finalizedCountedTotalCents: number;
  finalizedDifferenceTotalCents: number;
  finalizedCountedCashCents: number;
  cashDepositEligibleCents: number;
  expectedByChannelCents: CashClosureChannelTotals;
  reportedByChannelCents: CashClosureChannelTotals;
  countedByChannelCents: CashClosureChannelTotals;
  reportedDifferenceByChannelCents: CashClosureChannelTotals;
  differenceByChannelCents: CashClosureChannelTotals;
  operatorCount: number;
  finalizedOperatorCount: number;
  unreportedLineCount: number;
  pendingLineCount: number;
  reportedDivergentLineCount: number;
  divergentLineCount: number;
  reportedMatchedLineCount: number;
  matchedLineCount: number;
  source: CashClosureSource;
  sourceHash: string;
  /** Permite preservar a conferência na DRE sem encaminhar o numerário ao fluxo de depósitos. */
  cashDepositPolicy?: CashClosureDepositPolicy;
  cashDepositPolicyReason?: string | null;
  cashDeposit: CashClosureDepositState;
  approvedWithDivergence: boolean;
  pdvChangedAfterApproval: boolean;
  pdvOperatorSourceReviews?: CashClosureOperatorSourceReview[];
  pdvObservedAt?: string;
  pdvOpenRegisterOperatorIds?: string[];
  syncedAt: string | null;
  syncError: string | null;
  submittedAt: string | null;
  submittedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  approvedByNamespace?: "main.users" | "system.executors";
  approvalReason: string | null;
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenedReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CashClosureOperator = {
  pdvSales?: PdvSalesSource;
  cashDifferences?: CashDifferences;
  pdvCashDifferences?: CashDifferences;
  id: string;
  closureId: string;
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  date: string;
  operatorId: string;
  operatorName: string;
  status: CashClosureOperatorStatus;
  expectedTotalCents: number;
  reportedTotalCents: number;
  countedTotalCents: number;
  reportedDifferenceTotalCents: number;
  differenceTotalCents: number;
  countedCashCents: number;
  unreportedLineCount: number;
  pendingLineCount: number;
  reportedDivergentLineCount: number;
  divergentLineCount: number;
  cashDeposit: CashClosureDepositState;
  countingSessionId?: string | null;
  countingSessionFinalizedAt?: string | null;
  approvedSourceHash?: string | null;
  approvedPdvOperatorSourceHash?: string;
  /** Read projection for binding approval to the source the operator saw. */
  pdvApprovalSourceVersion?: string;
  /** Approval remains historical at its referenced version; current source can require a new audit. */
  depositCountAuditState?: "current" | "stale" | "unknown";
  approvedDepositCountReference?: { key: string; sessionId: string; recordId: string; version: number };
  approvedWithDivergence: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  approvedByNamespace?: "main.users" | "system.executors";
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenedReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CashClosureLine = {
  independentCountReference?: { key: string; sessionId: string; recordId: string; version: number };
  importEvidence?: CashImportLine;
  stoneCountProof?: import("./stone-count-proof").StoneCountProof;
  nativeConference?: CashClosureNativeConference;
  nativeConferenceMissing?: boolean;
  pdvSales?: PdvSalesSource;
  pdvSourceMissing?: boolean;
  id: string;
  closureId: string;
  workspaceId: string;
  kioskId: string;
  date: string;
  operatorId: string;
  operatorName: string;
  channel: CashClosureChannel;
  channelLabel: string;
  calculatedExpectedCents: number;
  expectedCents: number;
  expectedAdjustmentCents: number;
  expectedAdjustmentReason: string | null;
  expectedAdjustedBy: string | null;
  expectedAdjustedAt: string | null;
  expectedAdjustmentNeedsReview: boolean;
  reportedCents: number | null;
  reportedDifferenceCents: number | null;
  countedCents: number | null;
  conferenceDifferenceCents: number | null;
  differenceCents: number | null;
  status: CashClosureLineStatus;
  rawPaymentNames: string[];
  metadata: CashClosureLineMetadata;
  reportedNote: string | null;
  note: string | null;
  reportedBy: string | null;
  reportedAt: string | null;
  countedBy: string | null;
  countedAt: string | null;
  updatedAt: string;
};

export type CashClosureAuditAction =
  | "withdrawal_expense_created"
  | "withdrawal_expense_linked"
  | "withdrawal_unlinked"
  | "created_from_pdv"
  | "pdv_resynced"
  | "native_conference_imported"
  | "stone_count_applied"
  | "stone_count_overridden"
  | "cash_conference_diagnosed"
  | "cash_conference_state"
  | "reported_amount_updated"
  | "reported_note_updated"
  | "expected_amount_adjusted"
  | "expected_amount_restored"
  | "counted_amount_updated"
  | "note_updated"
  | "submitted"
  | "approved"
  | "reopened"
  | "deposit_allocated"
  | "deposit_adjustment_created"
  | "deposit_adjustment_allocated"
  | "deposit_issued"
  | "deposit_paid"
  | "deposit_cancelled"
  | "deposit_excluded"
  | "operator_states_migrated"
  | "supply_classified";

export type CashClosureAuditLog = {
  id: string;
  workspaceId: string;
  closureId: string;
  lineId?: string;
  operatorId?: string;
  action: CashClosureAuditAction;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  userId: string;
  actorNamespace?: "main.users" | "system.executors";
  userName: string;
  createdAt: string;
};

export type CashClosureActor = {
  userId: string;
  userName: string;
  namespace?: "main.users" | "system.executors";
};

export type CashClosureDraftLineInput = {
  id: string;
  manualOverride?: true;
  reportedCents?: number | null;
  countedCents?: number | null;
  reportedNote?: string | null;
  note?: string | null;
};

export type CashClosureExpectedAdjustmentInput = {
  lineId: string;
  correctedExpectedCents: number;
  reason: string;
};

export type CashClosureWithLines = {
  electronicChannels?: import("./electronic-audit").ElectronicChannelAudit[];
  depositCountEvidence?: import("../cash-counting-sessions/types").CashCountingSessionOperator[];
  closure: CashClosure;
  lines: CashClosureLine[];
  operators: CashClosureOperator[];
};

export type CashClosureMonthlySummary = Partial<Omit<CashClosureDreSummary, "dreRevenueTotalCents">> & {
  /** Read-only audit counters, separate from the original financial and status totals. */
  auditSummary?: import("./audit-disposition").CashClosureAuditSummary;
  id: string;
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  pdvFilialId: string;
  year: number;
  month: number;
  closureCount: number;
  pendingCount: number;
  partialCount?: number;
  divergentCount: number;
  approvedCount: number;
  syncErrorCount: number;
  expectedTotalCents: number;
  countedTotalCents: number;
  differenceTotalCents: number;
  /** Integral PDV. Only trustworthy with the current version and complete coverage. */
  dreRevenueTotalCents: number | null;
  countedCashCents: number;
  allocatedCashCents: number;
  issuedCashCents: number;
  paidCashCents: number;
  lastSyncedAt: string | null;
  lastApprovedDate: string | null;
  updatedAt: string;
};

export type CashClosureUnitSummary = CashClosureMonthlySummary & {
  currentYear: number;
  currentMonth: number;
};
