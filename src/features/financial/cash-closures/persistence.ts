import { createHash } from "node:crypto";
import { revalidateStoneCount, STONE_COUNT_ACTOR } from "./stone-count-proof";

import { isPdvAutoCountedChannel, type CashClosureChannel } from "./channel-normalization";
import { linePdvSalesSource, sumPdvSales } from "./dre-contract";
import {
  financeExpectedCentsForLine,
  financeReportedCentsForLine,
  preserveCashSupplyClassifications,
} from "./supply-classification";
import {
  CASH_CLOSURE_CHANNELS,
  type BuiltCashClosure,
  type BuiltCashClosureLine,
  type CashClosure,
  type CashClosureChannelTotals,
  type CashClosureLine,
  type CashClosureLineStatus,
} from "./types";

export function cashClosureId(kioskId: string, date: string) {
  return `${kioskId}_${date}`;
}

function documentIdPart(value: string) {
  return value.trim().replaceAll("/", "%2F");
}

export function cashClosureLineId(operatorId: string, channel: CashClosureChannel) {
  return `${documentIdPart(operatorId)}_${channel}`;
}

export function emptyChannelTotals(): CashClosureChannelTotals {
  return Object.fromEntries(CASH_CLOSURE_CHANNELS.map((channel) => [channel, 0])) as CashClosureChannelTotals;
}

export function withPdvAutomaticClosureTotals(closure: CashClosure): CashClosure {
  if (closure.nativeConferenceUpdatedAt) return closure;
  const empty = emptyChannelTotals();
  const expectedByChannelCents = { ...empty, ...(closure.expectedByChannelCents ?? {}) };
  const legacy = closure.reportedTotalCents === undefined;
  const legacyReportedByChannel = { ...empty, ...(closure.countedByChannelCents ?? {}) };
  const legacyFinanceByChannel = closure.status === "approved"
    ? legacyReportedByChannel
    : { ...empty };
  const reportedByChannelCents = legacy
    ? legacyReportedByChannel
    : { ...empty, ...(closure.reportedByChannelCents ?? {}) };
  const countedByChannelCents = legacy
    ? legacyFinanceByChannel
    : { ...empty, ...(closure.countedByChannelCents ?? {}) };
  const reportedDifferenceByChannelCents = legacy
    ? Object.fromEntries(CASH_CLOSURE_CHANNELS.map((channel) => [
        channel,
        reportedByChannelCents[channel] - expectedByChannelCents[channel],
      ])) as CashClosureChannelTotals
    : { ...empty, ...(closure.reportedDifferenceByChannelCents ?? {}) };
  const differenceByChannelCents = legacy && closure.status !== "approved"
    ? { ...empty }
    : { ...empty, ...(closure.differenceByChannelCents ?? {}) };
  const automaticChannels = CASH_CLOSURE_CHANNELS.filter(isPdvAutoCountedChannel);
  for (const channel of automaticChannels) {
    reportedByChannelCents[channel] = expectedByChannelCents[channel];
    countedByChannelCents[channel] = expectedByChannelCents[channel];
    reportedDifferenceByChannelCents[channel] = 0;
    differenceByChannelCents[channel] = 0;
  }

  const sum = (totals: CashClosureChannelTotals) =>
    CASH_CLOSURE_CHANNELS.reduce((total, channel) => total + totals[channel], 0);
  const manualExpected = CASH_CLOSURE_CHANNELS
    .filter((channel) => !isPdvAutoCountedChannel(channel))
    .reduce((total, channel) => total + expectedByChannelCents[channel], 0);

  return {
    ...closure,
    finalizedOperatorCount: closure.finalizedOperatorCount ?? (closure.status === "approved" ? closure.operatorCount : 0),
    finalizedCountedTotalCents: closure.finalizedCountedTotalCents ?? (closure.status === "approved" ? closure.countedTotalCents : 0),
    finalizedDifferenceTotalCents: closure.finalizedDifferenceTotalCents ?? (closure.status === "approved" ? closure.differenceTotalCents : 0),
    finalizedCountedCashCents: closure.finalizedCountedCashCents ?? (closure.status === "approved" ? closure.countedCashCents : 0),
    expectedByChannelCents,
    reportedByChannelCents,
    countedByChannelCents,
    reportedDifferenceByChannelCents,
    differenceByChannelCents,
    reportedTotalCents: sum(reportedByChannelCents),
    countedTotalCents: sum(countedByChannelCents),
    reportedDifferenceTotalCents: sum(reportedDifferenceByChannelCents),
    differenceTotalCents: sum(differenceByChannelCents),
    reportedCashCents: reportedByChannelCents.cash,
    countedCashCents: countedByChannelCents.cash,
    unreportedLineCount: closure.unreportedLineCount ?? closure.pendingLineCount ?? (manualExpected > 0 ? 1 : 0),
    reportedDivergentLineCount: closure.reportedDivergentLineCount ?? closure.divergentLineCount ?? 0,
    reportedMatchedLineCount: closure.reportedMatchedLineCount ?? closure.matchedLineCount ?? 0,
    pendingLineCount: legacy && closure.status !== "approved"
      ? (manualExpected > 0 ? Math.max(closure.pendingLineCount ?? 0, 1) : 0)
      : closure.pendingLineCount ?? 0,
  };
}

function lineStatus(countedCents: number | null, differenceCents: number | null): CashClosureLineStatus {
  if (countedCents === null || differenceCents === null) return "pending";
  return differenceCents === 0 ? "matched" : "divergent";
}

function normalizeExistingLine(line: CashClosureLine, closureStatus: CashClosure["status"]): CashClosureLine {
  const pdvSales = linePdvSalesSource(line);
  const automatic = isPdvAutoCountedChannel(line.channel) && !line.nativeConference && !line.nativeConferenceMissing;
  const legacy = line.reportedCents === undefined;
  const calculatedExpectedCents = line.calculatedExpectedCents ?? line.expectedCents;
  const expectedAdjustmentCents = line.expectedAdjustmentCents ?? line.expectedCents - calculatedExpectedCents;
  const reportedCents = line.nativeConferenceMissing ? null : automatic ? line.expectedCents : legacy ? line.countedCents : line.reportedCents;
  const countedCents = automatic
    ? line.expectedCents
    : legacy && closureStatus !== "approved"
      ? null
      : line.countedCents;
  const reportedDifferenceCents = reportedCents === null ? null : reportedCents - line.expectedCents;
  const normalizedLine = { ...line, reportedCents, countedCents };
  const financeExpectedCents = financeExpectedCentsForLine(normalizedLine);
  const financeReportedCents = financeReportedCentsForLine(normalizedLine);
  const differenceCents = line.nativeConferenceMissing || countedCents === null ? null : countedCents - financeExpectedCents;
  return {
    ...line,
    pdvSales,
    calculatedExpectedCents,
    expectedAdjustmentCents,
    expectedAdjustmentReason: line.expectedAdjustmentReason ?? null,
    expectedAdjustedBy: line.expectedAdjustedBy ?? null,
    expectedAdjustedAt: line.expectedAdjustedAt ?? null,
    expectedAdjustmentNeedsReview: line.expectedAdjustmentNeedsReview ?? false,
    reportedCents,
    reportedDifferenceCents,
    countedCents,
    conferenceDifferenceCents:
      countedCents === null || financeReportedCents === null ? null : countedCents - financeReportedCents,
    differenceCents,
    status: lineStatus(countedCents, differenceCents),
    reportedNote: automatic ? null : legacy ? line.note ?? null : line.reportedNote ?? null,
    note: automatic ? null : legacy && closureStatus !== "approved" ? null : line.note ?? null,
    reportedBy: automatic ? "system:pdv" : legacy ? line.countedBy ?? null : line.reportedBy ?? null,
    reportedAt: automatic ? line.reportedAt ?? line.countedAt ?? line.updatedAt : legacy ? line.countedAt ?? null : line.reportedAt ?? null,
    countedBy: automatic ? "system:pdv" : countedCents === null ? null : line.countedBy ?? null,
    countedAt: automatic ? line.countedAt ?? line.updatedAt : countedCents === null ? null : line.countedAt ?? null,
  };
}

function normalizedSourceHash(built: BuiltCashClosure) {
  const input = {
    date: built.date,
    expectedTotalCents: built.expectedTotalCents,
    lines: built.lines
      .map((line) => ({
        id: cashClosureLineId(line.operatorId, line.channel),
        operatorName: line.operatorName,
        calculatedExpectedCents: line.calculatedExpectedAmountCents ?? line.expectedAmountCents,
        rawPaymentNames: [...line.rawPaymentNames].sort(),
        metadata: {
          grossCashCents: line.metadata.grossCashCents,
          changeCents: line.metadata.changeCents,
          paymentRowCount: line.metadata.paymentRowCount,
          supplyCents: line.metadata.supplyCents,
          withdrawalCents: line.metadata.withdrawalCents,
          // A justificativa é evidência descritiva do PDV. Uma correção textual não muda
          // a identidade financeira da origem nem invalida contagens já aprovadas.
          cashMovements: line.metadata.cashMovements?.map(movement => Object.fromEntries(
            Object.entries(movement).filter(([key]) => !["pdvReason", "pdvDescription"].includes(key)),
          )),
        },
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    source: {
      ...built.source,
      rawPaymentNames: [...built.source.rawPaymentNames].sort(),
      unknownPaymentNames: [...built.source.unknownPaymentNames].sort(),
    },
  };
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function builtLineToPersistent(
  built: BuiltCashClosure,
  line: BuiltCashClosureLine,
  existing: CashClosureLine | undefined,
  now: string,
): CashClosureLine {
  const id = cashClosureLineId(line.operatorId, line.channel);
  const automaticallyCounted = isPdvAutoCountedChannel(line.channel) && !existing?.nativeConference && !existing?.nativeConferenceMissing;
  const calculatedExpectedCents = existing?.nativeConference?.expectedCents ?? line.calculatedExpectedAmountCents ?? line.expectedAmountCents;
  const hasExpectedAdjustment = existing?.expectedAdjustedAt != null;
  const expectedCents = hasExpectedAdjustment ? existing.expectedCents : calculatedExpectedCents;
  const expectedAdjustmentCents = expectedCents - calculatedExpectedCents;
  const reportedCents = existing?.nativeConferenceMissing ? null : existing?.nativeConference ? existing.nativeConference.reportedCents : automaticallyCounted
    ? expectedCents
    : existing?.reportedCents ?? line.reportedAmountCents;
  const countedCents = existing?.nativeConference || existing?.nativeConferenceMissing ? existing.countedCents : automaticallyCounted
    ? expectedCents
    : existing?.countedCents ?? line.countedAmountCents;
  const metadata = {
    ...line.metadata,
    supplyClassifications: preserveCashSupplyClassifications(
      existing?.metadata.supplyClassifications,
      line.metadata.cashMovements,
    ),
  };
  const financialLine = { ...line, date: built.date, expectedCents, reportedCents, countedCents, metadata };
  const financeExpectedCents = financeExpectedCentsForLine(financialLine);
  const financeReportedCents = financeReportedCentsForLine(financialLine);
  const reportedDifferenceCents = reportedCents === null ? null : reportedCents - expectedCents;
  const differenceCents = existing?.nativeConferenceMissing || countedCents === null ? null : countedCents - financeExpectedCents;
  const automaticCountIsCurrent =
    automaticallyCounted &&
    existing?.countedCents === countedCents &&
    existing.countedBy === "system:pdv";
  const comparable = {
    ...(line.pdvSourceMissing ? { pdvSourceMissing: true } : {}),
    ...(line.importEvidence ? { importEvidence: line.importEvidence.fingerprint === existing?.importEvidence?.fingerprint
      ? existing.importEvidence : { ...line.importEvidence, committedAt: now } } : {}),
    ...(existing?.stoneCountProof ? { stoneCountProof: existing.stoneCountProof } : {}),
    ...(existing?.nativeConference ? { nativeConference: existing.nativeConference } : {}),
    ...(existing?.nativeConferenceMissing ? { nativeConferenceMissing: true } : {}),
    pdvSales: line.pdvSales ?? { version: 1 as const, amountCents: null },
    operatorName: line.operatorName,
    channelLabel: line.channelLabel,
    calculatedExpectedCents,
    expectedCents,
    expectedAdjustmentCents,
    expectedAdjustmentReason: hasExpectedAdjustment ? existing.expectedAdjustmentReason : null,
    expectedAdjustedBy: hasExpectedAdjustment ? existing.expectedAdjustedBy : null,
    expectedAdjustedAt: hasExpectedAdjustment ? existing.expectedAdjustedAt : null,
    expectedAdjustmentNeedsReview: hasExpectedAdjustment && (
      existing.expectedAdjustmentNeedsReview || existing.calculatedExpectedCents !== calculatedExpectedCents
    ),
    reportedCents,
    reportedDifferenceCents,
    countedCents,
    conferenceDifferenceCents:
      countedCents === null || financeReportedCents === null ? null : countedCents - financeReportedCents,
    differenceCents,
    status: lineStatus(countedCents, differenceCents),
    rawPaymentNames: [...line.rawPaymentNames].sort(),
    metadata,
    reportedNote: existing?.reportedNote ?? null,
    note: existing?.note ?? null,
    reportedBy: automaticallyCounted ? "system:pdv" : existing?.reportedBy ?? null,
    reportedAt: automaticallyCounted
      ? existing?.reportedAt ?? existing?.countedAt ?? now
      : existing?.reportedAt ?? null,
    countedBy: automaticallyCounted ? "system:pdv" : existing?.countedBy ?? null,
    countedAt: automaticallyCounted
      ? automaticCountIsCurrent
        ? existing?.countedAt ?? now
        : now
      : existing?.countedAt ?? null,
  };
  const existingComparable = existing
    ? {
        ...(existing.importEvidence ? { importEvidence: existing.importEvidence } : {}),
        ...(existing.pdvSourceMissing ? { pdvSourceMissing: true } : {}),
        ...(existing.stoneCountProof ? { stoneCountProof: existing.stoneCountProof } : {}),
        ...(existing.nativeConference ? { nativeConference: existing.nativeConference } : {}),
        ...(existing.nativeConferenceMissing ? { nativeConferenceMissing: true } : {}),
        pdvSales: existing.pdvSales,
        operatorName: existing.operatorName,
        channelLabel: existing.channelLabel,
        calculatedExpectedCents: existing.calculatedExpectedCents,
        expectedCents: existing.expectedCents,
        expectedAdjustmentCents: existing.expectedAdjustmentCents,
        expectedAdjustmentReason: existing.expectedAdjustmentReason,
        expectedAdjustedBy: existing.expectedAdjustedBy,
        expectedAdjustedAt: existing.expectedAdjustedAt,
        expectedAdjustmentNeedsReview: existing.expectedAdjustmentNeedsReview,
        reportedCents: existing.reportedCents,
        reportedDifferenceCents: existing.reportedDifferenceCents,
        countedCents: existing.countedCents,
        conferenceDifferenceCents: existing.conferenceDifferenceCents,
        differenceCents: existing.differenceCents,
        status: existing.status,
        rawPaymentNames: [...existing.rawPaymentNames].sort(),
        metadata: existing.metadata,
        reportedNote: existing.reportedNote,
        note: existing.note,
        reportedBy: existing.reportedBy,
        reportedAt: existing.reportedAt,
        countedBy: existing.countedBy,
        countedAt: existing.countedAt,
      }
    : null;

  return revalidateStoneCount({
    id,
    closureId: cashClosureId(built.kioskId, built.date),
    workspaceId: built.workspaceId,
    kioskId: built.kioskId,
    date: built.date,
    operatorId: line.operatorId,
    channel: line.channel,
    ...comparable,
    updatedAt: existing && JSON.stringify(existingComparable) === JSON.stringify(comparable) ? existing.updatedAt : now,
  }, now);
}

function staleCountedLine(existing: CashClosureLine, now: string): CashClosureLine {
  if (existing.nativeConference) return revalidateStoneCount({ ...normalizeExistingLine(existing, "draft"),
    ...(existing.stoneCountProof && existing.countedBy === STONE_COUNT_ACTOR ? { stoneCountProof: { ...existing.stoneCountProof,
      status: "stale" as const, staleReason: "pdv_projection_changed" as const, staleAt: now } } : {}),
    pdvSourceMissing: true, updatedAt: existing.pdvSourceMissing ? existing.updatedAt : now }, now);
  const hasExpectedAdjustment = existing.expectedAdjustedAt !== null;
  const expectedCents = hasExpectedAdjustment ? existing.expectedCents : 0;
  const reportedDifferenceCents = existing.reportedCents === null ? null : existing.reportedCents - expectedCents;
  const financialLine = { ...existing, expectedCents };
  const financeExpectedCents = financeExpectedCentsForLine(financialLine);
  const financeReportedCents = financeReportedCentsForLine(financialLine);
  const differenceCents = existing.nativeConferenceMissing || existing.countedCents === null ? null : existing.countedCents - financeExpectedCents;
  return {
    ...existing,
    // A disappeared PDV line has zero source sales, even when its count is retained.
    pdvSales: { version: 1, amountCents: 0 },
    pdvSourceMissing: true,
    calculatedExpectedCents: 0,
    expectedCents,
    expectedAdjustmentCents: expectedCents,
    expectedAdjustmentNeedsReview: hasExpectedAdjustment,
    reportedDifferenceCents,
    conferenceDifferenceCents:
      existing.countedCents === null || financeReportedCents === null
        ? null
        : existing.countedCents - financeReportedCents,
    differenceCents,
    status: lineStatus(existing.countedCents, differenceCents),
    updatedAt:
      existing.calculatedExpectedCents === 0 && existing.differenceCents === differenceCents
        ? existing.updatedAt
        : now,
  };
}

function aggregateLines(lines: CashClosureLine[]) {
  const expectedByChannelCents = emptyChannelTotals();
  const reportedByChannelCents = emptyChannelTotals();
  const countedByChannelCents = emptyChannelTotals();
  const reportedDifferenceByChannelCents = emptyChannelTotals();
  const differenceByChannelCents = emptyChannelTotals();

  let expectedTotalCents = 0;
  let reportedTotalCents = 0;
  let countedTotalCents = 0;
  let reportedDifferenceTotalCents = 0;
  let differenceTotalCents = 0;
  let unreportedLineCount = 0;
  let pendingLineCount = 0;
  let reportedDivergentLineCount = 0;
  let divergentLineCount = 0;
  let reportedMatchedLineCount = 0;
  let matchedLineCount = 0;

  for (const line of lines) {
    expectedByChannelCents[line.channel] += line.expectedCents;
    expectedTotalCents += line.expectedCents;
    if (line.reportedCents === null) {
      unreportedLineCount++;
    } else {
      reportedByChannelCents[line.channel] += line.reportedCents;
      reportedTotalCents += line.reportedCents;
    }
    if (line.reportedDifferenceCents !== null) {
      reportedDifferenceByChannelCents[line.channel] += line.reportedDifferenceCents;
      reportedDifferenceTotalCents += line.reportedDifferenceCents;
      if (line.reportedDifferenceCents === 0) reportedMatchedLineCount++;
      else reportedDivergentLineCount++;
    }
    if (line.countedCents === null) {
      pendingLineCount++;
    } else {
      countedByChannelCents[line.channel] += line.countedCents;
      countedTotalCents += line.countedCents;
    }
    if (line.differenceCents !== null) {
      differenceByChannelCents[line.channel] += line.differenceCents;
      differenceTotalCents += line.differenceCents;
    }
    if (line.status === "matched") matchedLineCount++;
    if (line.status === "divergent") divergentLineCount++;
  }

  return {
    expectedTotalCents,
    reportedTotalCents,
    countedTotalCents,
    reportedDifferenceTotalCents,
    differenceTotalCents,
    expectedByChannelCents,
    reportedByChannelCents,
    countedByChannelCents,
    reportedDifferenceByChannelCents,
    differenceByChannelCents,
    expectedCashCents: expectedByChannelCents.cash,
    reportedCashCents: reportedByChannelCents.cash,
    countedCashCents: countedByChannelCents.cash,
    unreportedLineCount,
    pendingLineCount,
    reportedDivergentLineCount,
    divergentLineCount,
    reportedMatchedLineCount,
    matchedLineCount,
  };
}

export type MergeCashClosureResult = {
  closure: CashClosure;
  lines: CashClosureLine[];
  deletedLineIds: string[];
  sourceChanged: boolean;
};

export function mergeBuiltClosureForPersistence(input: {
  built: BuiltCashClosure;
  existingClosure?: CashClosure | null;
  existingLines?: CashClosureLine[];
  approvedOperatorIds?: ReadonlySet<string>;
  now: string;
}): MergeCashClosureResult {
  const { built, existingClosure, existingLines = [], now } = input;
  const frozenOperators = new Set(existingLines.filter(line => existingClosure?.status === "approved"
    || input.approvedOperatorIds?.has(line.operatorId)).map(line => line.operatorId));
  const normalizedExistingLines = existingLines.map((line) =>
    frozenOperators.has(line.operatorId) ? line : normalizeExistingLine(line, existingClosure?.status ?? "draft"),
  );
  const existingById = new Map(normalizedExistingLines.map((line) => [line.id, line]));
  const nextLines = built.lines.flatMap((line) => {
    const id = cashClosureLineId(line.operatorId, line.channel);
    const existing = existingById.get(id);
    existingById.delete(id);
    if (frozenOperators.has(line.operatorId)) return existing ? [existing] : [];
    return [builtLineToPersistent(built, line, existing, now)];
  });

  const deletedLineIds: string[] = [];
  for (const stale of existingById.values()) {
    if (frozenOperators.has(stale.operatorId)) nextLines.push(stale);
    else if (!stale.nativeConference && !stale.nativeConferenceMissing && stale.reportedCents === null && stale.countedCents === null) deletedLineIds.push(stale.id);
    else nextLines.push(staleCountedLine(stale, now));
  }
  nextLines.sort(
    (left, right) =>
      left.operatorName.localeCompare(right.operatorName, "pt-BR") || left.channel.localeCompare(right.channel),
  );

  const sourceHash = normalizedSourceHash(built);
  const sourceChanged = existingClosure ? existingClosure.sourceHash !== sourceHash : true;
  const aggregates = aggregateLines(nextLines);
  const status = existingClosure?.status === "sync_error" || !existingClosure ? "draft" : existingClosure.status;
  const closureId = cashClosureId(built.kioskId, built.date);

  const closure: CashClosure = {
    ...(nextLines.some(line => line.nativeConference) ? { nativeConferenceUpdatedAt: existingClosure?.nativeConferenceUpdatedAt ?? now } : {}),
    id: closureId,
    workspaceId: built.workspaceId,
    kioskId: built.kioskId,
    kioskName: built.kioskName,
    pdvFilialId: built.pdvFilialId,
    date: built.date,
    year: built.year,
    month: built.month,
    day: built.day,
    status,
    ...aggregates,
    pdvSales: existingClosure?.status === "approved" && existingClosure.pdvSales
      ? existingClosure.pdvSales
      : built.pdvSales?.amountCents === null ? { version: 1, amountCents: null }
        : sumPdvSales(nextLines.map(line => line.pdvSales ?? { version: 1, amountCents: null })),
    cashDepositEligibleCents: existingClosure?.cashDepositEligibleCents ?? 0,
    finalizedCountedTotalCents: existingClosure?.finalizedCountedTotalCents ?? (status === "approved" ? aggregates.countedTotalCents : 0),
    finalizedDifferenceTotalCents: existingClosure?.finalizedDifferenceTotalCents ?? (status === "approved" ? aggregates.differenceTotalCents : 0),
    finalizedCountedCashCents: existingClosure?.finalizedCountedCashCents ?? (status === "approved" ? aggregates.countedCashCents : 0),
    operatorCount: new Set(nextLines.map((line) => line.operatorId)).size,
    finalizedOperatorCount: existingClosure?.finalizedOperatorCount ?? (status === "approved" ? new Set(nextLines.map((line) => line.operatorId)).size : 0),
    source: built.source,
    sourceHash,
    cashDepositPolicy: existingClosure?.cashDepositPolicy ?? "standard",
    cashDepositPolicyReason: existingClosure?.cashDepositPolicyReason ?? null,
    cashDeposit: existingClosure?.cashDeposit ?? {
      eligibleCents: 0,
      batchId: null,
      batchItemId: null,
      status: "not_eligible",
      manualSplitRequired: false,
      allocationReason: null,
      pendingSince: null,
    },
    approvedWithDivergence: existingClosure?.approvedWithDivergence ?? false,
    pdvChangedAfterApproval:
      existingClosure?.pdvChangedAfterApproval === true ||
      ((existingClosure?.status === "approved" || (existingClosure?.finalizedOperatorCount ?? 0) > 0) && sourceChanged),
    syncedAt: now,
    syncError: null,
    submittedAt: existingClosure?.submittedAt ?? null,
    submittedBy: existingClosure?.submittedBy ?? null,
    approvedAt: existingClosure?.approvedAt ?? null,
    approvedBy: existingClosure?.approvedBy ?? null,
    approvalReason: existingClosure?.approvalReason ?? null,
    reopenedAt: existingClosure?.reopenedAt ?? null,
    reopenedBy: existingClosure?.reopenedBy ?? null,
    reopenedReason: existingClosure?.reopenedReason ?? null,
    createdAt: existingClosure?.createdAt ?? now,
    updatedAt: now,
  };

  return { closure, lines: nextLines, deletedLineIds, sourceChanged };
}

export function recomputeCashClosureFromLines(closure: CashClosure, lines: CashClosureLine[], now: string): CashClosure {
  return {
    ...closure,
    ...(lines.some(line => line.nativeConference) ? { nativeConferenceUpdatedAt: closure.nativeConferenceUpdatedAt ?? now } : {}),
    ...aggregateLines(lines),
    // Keep an explicit incomplete import incomplete, including an empty source.
    pdvSales: (!closure.pdvSales && (!Array.isArray(closure.source?.integrityWarnings) || closure.source.integrityWarnings.length > 0))
      ? { version: 1, amountCents: null }
      : closure.pdvSales?.amountCents === null || lines.length === 0
      ? closure.pdvSales ?? { version: 1, amountCents: null }
      : sumPdvSales(lines.map(linePdvSalesSource)),
    operatorCount: new Set(lines.map((line) => line.operatorId)).size,
    finalizedOperatorCount: closure.finalizedOperatorCount ?? (closure.status === "approved" ? new Set(lines.map((line) => line.operatorId)).size : 0),
    updatedAt: now,
  };
}

export function normalizeCashClosureWithLines(
  closure: CashClosure,
  lines: CashClosureLine[],
): { closure: CashClosure; lines: CashClosureLine[] } {
  const normalizedLines = lines.map((line) => normalizeExistingLine(line, closure.status));
  return {
    closure: recomputeCashClosureFromLines(withPdvAutomaticClosureTotals(closure), normalizedLines, closure.updatedAt),
    lines: normalizedLines,
  };
}

export function recalculateReportedLine(
  line: CashClosureLine,
  reportedCents: number | null,
  reportedNote: string | null,
  actorId: string,
  now: string,
): CashClosureLine {
  const reportedDifferenceCents = reportedCents === null ? null : reportedCents - line.expectedCents;
  const financeReportedCents = financeReportedCentsForLine({ ...line, reportedCents });
  return {
    ...line,
    reportedCents,
    reportedDifferenceCents,
    conferenceDifferenceCents:
      line.countedCents === null || financeReportedCents === null ? null : line.countedCents - financeReportedCents,
    reportedNote: reportedNote?.trim() || null,
    reportedBy: reportedCents === null ? null : actorId,
    reportedAt: reportedCents === null ? null : now,
    updatedAt: now,
  };
}

export function recalculateCountedLine(
  line: CashClosureLine,
  countedCents: number | null,
  note: string | null,
  actorId: string,
  now: string,
  manualStoneOverride = false,
): CashClosureLine {
  const financeExpectedCents = financeExpectedCentsForLine(line);
  const financeReportedCents = financeReportedCentsForLine(line);
  const differenceCents = line.nativeConferenceMissing || countedCents === null ? null : countedCents - financeExpectedCents;
  return {
    ...line,
    ...(line.stoneCountProof && (line.stoneCountProof.status === "valid" || manualStoneOverride) && actorId !== STONE_COUNT_ACTOR
      ? { stoneCountProof: { ...line.stoneCountProof, status: "stale" as const, staleAt: now, staleReason: "manual_count" as const } } : {}),
    countedCents,
    conferenceDifferenceCents:
      countedCents === null || financeReportedCents === null ? null : countedCents - financeReportedCents,
    differenceCents,
    status: lineStatus(countedCents, differenceCents),
    note: note?.trim() || null,
    countedBy: countedCents === null ? null : actorId,
    countedAt: countedCents === null ? null : now,
    updatedAt: now,
  };
}

export function recalculateExpectedLine(
  line: CashClosureLine,
  correctedExpectedCents: number,
  reason: string,
  actorId: string,
  now: string,
): CashClosureLine {
  const automatic = isPdvAutoCountedChannel(line.channel);
  const reportedCents = automatic ? correctedExpectedCents : line.reportedCents;
  const countedCents = automatic ? correctedExpectedCents : line.countedCents;
  const reportedDifferenceCents = reportedCents === null
    ? null
    : reportedCents - correctedExpectedCents;
  const financialLine = { ...line, expectedCents: correctedExpectedCents, reportedCents, countedCents };
  const financeExpectedCents = financeExpectedCentsForLine(financialLine);
  const financeReportedCents = financeReportedCentsForLine(financialLine);
  const differenceCents = countedCents === null
    ? null
    : countedCents - financeExpectedCents;
  return {
    ...line,
    expectedCents: correctedExpectedCents,
    expectedAdjustmentCents: correctedExpectedCents - line.calculatedExpectedCents,
    expectedAdjustmentReason: reason.trim(),
    expectedAdjustedBy: actorId,
    expectedAdjustedAt: now,
    expectedAdjustmentNeedsReview: false,
    reportedCents,
    countedCents,
    reportedDifferenceCents,
    conferenceDifferenceCents:
      financeReportedCents === null || countedCents === null ? null : countedCents - financeReportedCents,
    differenceCents,
    status: lineStatus(countedCents, differenceCents),
    updatedAt: now,
  };
}

export function restoreCalculatedExpectedLine(
  line: CashClosureLine,
  now: string,
): CashClosureLine {
  const expectedCents = line.calculatedExpectedCents;
  const automatic = isPdvAutoCountedChannel(line.channel);
  const reportedCents = automatic ? expectedCents : line.reportedCents;
  const countedCents = automatic ? expectedCents : line.countedCents;
  const reportedDifferenceCents = reportedCents === null ? null : reportedCents - expectedCents;
  const financialLine = { ...line, expectedCents, reportedCents, countedCents };
  const financeExpectedCents = financeExpectedCentsForLine(financialLine);
  const financeReportedCents = financeReportedCentsForLine(financialLine);
  const differenceCents = countedCents === null ? null : countedCents - financeExpectedCents;
  return {
    ...line,
    expectedCents,
    expectedAdjustmentCents: 0,
    expectedAdjustmentReason: null,
    expectedAdjustedBy: null,
    expectedAdjustedAt: null,
    expectedAdjustmentNeedsReview: false,
    reportedCents,
    countedCents,
    reportedDifferenceCents,
    conferenceDifferenceCents:
      financeReportedCents === null || countedCents === null ? null : countedCents - financeReportedCents,
    differenceCents,
    status: lineStatus(countedCents, differenceCents),
    updatedAt: now,
  };
}
