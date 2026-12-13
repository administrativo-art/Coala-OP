import type { CashConferenceDto } from "../../src/features/financial/cash-closures/conference-dto";
import type { ConferenceComparison } from "../../src/features/financial/cash-closures/conference-types";

/** Synthetic presentation contract. Does not certify real imports or provider coverage. */
export function conferenceUiFixture(options: { date?: string; closureId?: string; kioskId?: string; operatorId?: string; knownFund?: boolean; windowedCredit?: boolean } = {}): CashConferenceDto {
  const date = options.date ?? "2026-11-28", operatorId = options.operatorId ?? "demo-op", kioskId = options.kioskId ?? "demo-unit";
  const known = options.knownFund ?? false;
  const window = { conferenceId: "demo-conference", operatorId, operatorNamespace: "pdvlegal.usuariopdv" as const, terminalId: "TERM-A", startedAt: `${date}T15:46:00`, endedAt: `${date}T21:56:00` };
  const old = { receivedCents: 10000, changeCents: 2000, salesCents: 8000, supplyCents: 4000, withdrawalCents: 0, expectedCents: 12000 };
  const current = { ...old, receivedCents: 11200, salesCents: 9200, expectedCents: 13200 };
  const imported: ConferenceComparison = { scope: known ? "conference-window" : "operator-aggregate", operatorId, operatorNamespace: window.operatorNamespace, channel: "cash",
    window: known ? window : null, state: known ? "confere" : "diverge", imported: known ? current : old, movements: null,
    officialExpectedCents: 13200, officialReportedCents: 12000, differenceCents: known ? 0 : -1200, coverageComplete: known,
    limitations: known ? [] : ["LEGACY_AGGREGATES_NOT_ORIGINAL_COUPON_IDS"] };
  const candidate: ConferenceComparison = { ...imported, scope: "conference-window", window, state: "confere", imported: current, differenceCents: 0, coverageComplete: true, limitations: [] };
  const observedAt = `${date}T23:30:00-03:00`;
  const dto: CashConferenceDto = { version: 1, closureId: options.closureId ?? `${kioskId}_${date}`, kioskId, filialId: "demo-filial", date, informationalOnly: true,
    sourceVersion: { binding: "demo-applied-binding", importId: known ? "demo-import" : null, fingerprint: "demo-applied-fingerprint",
      fingerprintKind: known ? "imported-projection" : "reconstructed-aggregates", originalSyncedAt: known ? `${date}T23:00:00-03:00` : null,
      legacySnapshotSyncedAt: known ? null : `${date}T23:15:00-03:00`,
      officialObservation: "demo-official-observation", diagnostic: "demo-diagnostic" },
    diagnostic: { version: 1, comparatorVersion: "pdv-conference-v3", basisApprovalBinding: "demo-approval-binding", binding: "demo-applied-binding", basisOfficialBinding: "demo-official-binding", observationFingerprint: "demo-official-observation", fingerprint: "demo-diagnostic",
      importedKind: known ? "imported-projection" : "legacy-aggregates", importId: known ? "demo-import" : null, importFingerprint: "demo-applied-fingerprint", originalSyncedAt: known ? `${date}T23:00:00-03:00` : null,
      state: known ? "confere" : "diverge", imported: [imported], official: [{ window, channel: "cash", expectedCents: 13200, reportedCents: 12000 }],
      candidate: { fingerprint: "demo-candidate-fingerprint", collectedDates: [date], comparisons: [candidate] }, observedAt, limitations: [], status: "current" },
    operators: [{ operatorId, operatorNamespace: window.operatorNamespace,
      importVersion: { committedAt: known ? `${date}T23:00:00-03:00` : null, committedTimes: known ? [`${date}T23:00:00-03:00`] : [], unprovenLineCount: known ? 0 : 1 },
      dailyChannels: [{ channel: "cash", imported: { provenance: known ? "imported-coupons" : "legacy-aggregates", importId: known ? "demo-import" : null, committedAt: known ? `${date}T23:00:00-03:00` : null,
        scope: "daily-bucket", amounts: known ? current : old }, canonicalFundCents: known ? 4000 : null,
        finance: { scope: "operator-daily-channel", origin: { kind: "human", label: "Conferência humana", proof: null }, amountCents: 8100, actorNamespace: "main.users", actorId: "demo-human", countedAt: `${date}T22:00:00-03:00` } }],
      importedComparison: [imported], conferences: [{ ...window, provenance: "official-pdv", observedAt, channels: [{ channel: "cash", rawExpectedCents: 13200, rawReportedCents: 12000, reportedBreakdown: null,
        importedWindow: known ? imported : null, candidateWindow: candidate,
        fund: { known, amountCents: known ? 4000 : null, movements: [{ id: "demo-fund", fingerprint: "demo-fund-fingerprint", amountCents: 4000, classification: "cash_fund", classifiedAt: `${date}T16:00:00-03:00`, inWindow: true }], limitation: known ? null : "CLASSIFICATION_OR_WINDOW_CONTEXT_INCOMPLETE" },
        withoutFund: known ? { provenance: "coala-deduction", policy: "max(0,official-canonical-fund)", expectedCents: 9200, reportedCents: 8000 } : null }] }] }],
  };
  if (options.windowedCredit) {
    const nextDate = new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const committedAt = `${nextDate}T02:00:00-03:00`, operator = dto.operators[0];
    const windows = [
      { ...window, conferenceId: "demo-credit-first", terminalId: "TERM-B", startedAt: `${date}T09:00:00`, endedAt: `${date}T12:00:00` },
      { ...window, conferenceId: "demo-credit-second", terminalId: "TERM-C", startedAt: `${date}T22:00:00`, endedAt: `${nextDate}T00:30:00` },
    ];
    operator.importVersion = { committedAt: null, committedTimes: [...new Set([...operator.importVersion.committedTimes, committedAt])], unprovenLineCount: known ? 0 : 1 };
    operator.dailyChannels.push({ ...operator.dailyChannels[0], channel: "credit_card", imported: { provenance: "imported-coupons", importId: "demo-credit-import", committedAt, scope: "daily-bucket",
      amounts: { receivedCents: null, changeCents: null, salesCents: 5700, supplyCents: null, withdrawalCents: null, expectedCents: 5700 } }, canonicalFundCents: null });
    windows.forEach((creditWindow, index) => {
      const expectedCents = index === 0 ? 2700 : 3000;
      const comparison: ConferenceComparison = { ...candidate, channel: "credit_card", window: creditWindow,
        imported: { receivedCents: null, changeCents: null, salesCents: expectedCents, supplyCents: null, withdrawalCents: null, expectedCents },
        officialExpectedCents: expectedCents, officialReportedCents: expectedCents };
      operator.importedComparison.push(comparison);
      operator.conferences.push({ ...creditWindow, provenance: "official-pdv", observedAt, channels: [{ channel: "credit_card", rawExpectedCents: expectedCents, rawReportedCents: expectedCents,
        reportedBreakdown: null, importedWindow: comparison, candidateWindow: null, fund: null, withoutFund: null }] });
      dto.diagnostic!.official.push({ window: creditWindow, channel: "credit_card", expectedCents, reportedCents: expectedCents });
    });
    dto.sourceVersion.originalSyncedAt = null;
    dto.sourceVersion.importId = null;
    dto.sourceVersion.fingerprintKind = known ? "imported-projection" : "mixed";
    dto.diagnostic!.originalSyncedAt = null;
    dto.diagnostic!.importedKind = known ? "imported-projection" : "mixed";
  }
  return dto;
}
