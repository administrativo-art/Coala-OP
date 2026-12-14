import { createHash } from "node:crypto";
import type { BuiltCashClosure, CashClosure, CashClosureLine } from "./types";

export function pdvFinancialProjectionHash(built: BuiltCashClosure) {
  const input = {
    date: built.date,
    expectedTotalCents: built.expectedTotalCents,
    lines: built.lines
      .map((line) => ({
        id: `${line.operatorId.trim().replaceAll("/", "%2F")}_${line.channel}`,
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


/** Financial projection only, never a certificate of imported coupon identity. */
export function financialSourceHash(closure: CashClosure, lines: CashClosureLine[], includeProjection = true) {
  return createHash("sha256").update(JSON.stringify({ version: 2,
    source: { ...closure.source, rawPaymentNames: [...closure.source.rawPaymentNames].sort(), unknownPaymentNames: [...closure.source.unknownPaymentNames].sort() },
    dailyProjectionHash: includeProjection ? closure.importSnapshot?.dailyProjectionHash ?? null : null,
    pdvSales: closure.pdvSales,
    lines: [...lines].sort((a, b) => a.id.localeCompare(b.id)).map(line => ({ id: line.id, expectedCents: line.nativeConference?.expectedCents ?? line.calculatedExpectedCents,
      pdvSales: line.pdvSales, nativeMissing: !!line.nativeConferenceMissing,
      native: line.nativeConference && { expectedCents: line.nativeConference.expectedCents, reportedCents: line.nativeConference.reportedCents, entries: line.nativeConference.entries } })) })).digest("hex");
}

/** No algorithm-only migration may invalidate approval hashes. */
export function financialSourceTransition(before: CashClosure, previousLines: CashClosureLine[], next: CashClosure, nextLines: CashClosureLine[]) {
  const includeProjection = !!before.importSnapshot?.dailyProjectionHash && !!next.importSnapshot?.dailyProjectionHash;
  const changed = financialSourceHash(before, previousLines, includeProjection) !== financialSourceHash(next, nextLines, includeProjection);
  return { changed, hash: changed ? financialSourceHash(next, nextLines) : before.sourceHash };
}
