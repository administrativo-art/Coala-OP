import type { CashClosureLine } from "./types";
import { cashFundCentsForLine, financeExpectedCentsForLine, financeReportedCentsForLine } from "./supply-classification";

/** Presentation only: legacy editable inputs keep the raw declared amount. */
export function cashClosureLineDisplay(line: CashClosureLine, options: { rawEditable?: boolean } = {}) {
  const native = !!line.nativeConference || !!line.nativeConferenceMissing;
  const reportedEditable = !!options.rawEditable && !native;
  return {
    fundCents: cashFundCentsForLine(line),
    expected: line.nativeConferenceMissing ? null : financeExpectedCentsForLine(line),
    reported: reportedEditable ? line.reportedCents : financeReportedCentsForLine(line),
    financeReported: financeReportedCentsForLine(line),
    native,
    reportedEditable,
  };
}

/** Visible source totals exclude retained evidence from absent native channels. */
export function summarizeCashClosureLines(lines: CashClosureLine[]) {
  const known = lines.filter(line => !line.nativeConferenceMissing);
  const sourceMissing = lines.length - known.length;
  const pending = lines.filter(line => line.countedCents === null).length;
  const unreported = known.filter(line => line.reportedCents === null).length;
  return {
    sourceMissing,
    knownSourceCount: known.length,
    partial: sourceMissing > 0,
    expected: known.reduce((sum, line) => sum + line.expectedCents, 0),
    financeExpected: known.reduce((sum, line) => sum + financeExpectedCentsForLine(line), 0),
    reported: known.reduce((sum, line) => sum + (line.reportedCents ?? 0), 0),
    financeReported: known.reduce((sum, line) => sum + (financeReportedCentsForLine(line) ?? 0), 0),
    fundCents: known.reduce((sum, line) => sum + cashFundCentsForLine(line), 0),
    counted: lines.reduce((sum, line) => sum + (line.countedCents ?? 0), 0),
    withdrawals: lines.reduce((sum, line) => sum + (line.metadata.withdrawalCents ?? 0), 0),
    difference: sourceMissing || pending || lines.some(line => line.differenceCents === null)
      ? null : lines.reduce((sum, line) => sum + (line.differenceCents ?? 0), 0),
    reportedDifference: sourceMissing || unreported || lines.some(line => line.reportedDifferenceCents === null)
      ? null : lines.reduce((sum, line) => sum + (line.reportedDifferenceCents ?? 0), 0),
    unreported,
    pending,
  };
}
