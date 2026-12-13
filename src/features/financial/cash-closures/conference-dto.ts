import { approvalSourceReference, appliedImportEvidence, importedSourceReference, legacyImportedAmounts, officialSourceReference, originalImportTime } from "./daily-conference";
import { cashCountOrigin } from "./stone-count-origin";
import { evidenceHash, windowKey, withinWindow } from "./import-snapshot";
import { cashFundCentsForLine, cashSupplyClassificationForMovement, cashSupplyMovementFingerprint } from "./supply-classification";
import type { CashClosure, CashClosureLine, CashClosureOperator } from "./types";
import type { ConferenceWindow, CashConferenceDiagnostic } from "./conference-types";

/** Informational response only. Consumers must never replace their financial draft with this DTO. */
export function cashConferenceDto(closure: CashClosure, lines: CashClosureLine[], diagnostic: CashConferenceDiagnostic | null = null, operators: CashClosureOperator[] = []) {
  const reference = importedSourceReference(closure, lines);
  const superseded = !!diagnostic && (diagnostic.comparatorVersion !== "pdv-conference-v3" || diagnostic.basisApprovalBinding !== approvalSourceReference(closure, operators) || diagnostic.binding !== reference.binding || diagnostic.basisOfficialBinding !== officialSourceReference(lines));
  const official = diagnostic?.official ?? lines.flatMap(line => line.nativeConference?.entries.map(entry => ({
    window: { conferenceId: entry.conferenceId, operatorId: entry.operatorId, operatorNamespace: entry.operatorNamespace, terminalId: entry.terminalId, startedAt: entry.startedAt, endedAt: entry.endedAt },
    channel: line.channel, expectedCents: entry.expectedCents, reportedCents: entry.reportedCents,
  })) ?? []);
  const windows = [...new Map(official.map(row => [windowKey(row.window), row.window])).values()];
  const operatorIds = [...new Set([...lines.map(line => line.operatorId), ...windows.map(window => window.operatorId)])].sort();
  function canonicalWindowFund(operatorId: string, window: ConferenceWindow) {
    const line = lines.find(entry => entry.operatorId === operatorId && entry.channel === "cash");
    if (!line) return { known: false, amountCents: null, movements: [], limitation: "NO_CANONICAL_LINE_CONTEXT" };
    const relevant = (line.metadata.cashMovements ?? []).filter(movement => !movement.cancelled && movement.kind === "supply"
      && movement.operatorId === operatorId && withinWindow(movement.occurredAt, window));
    const source = appliedImportEvidence(closure, line);
    const expected = source?.windows.find(entry => windowKey({ ...entry, operatorId, operatorNamespace: "pdvlegal.usuariopdv" }) === windowKey(window) && entry.channel === "cash");
    let known = expected?.complete === true;
    if (expected?.movements.some(ref => ref.kind === "supply" && !relevant.some(movement => movement.id === ref.id && evidenceHash(cashSupplyMovementFingerprint(movement)) === ref.fingerprint))) known = false;
    if (expected && expected.amounts.supplyCents !== relevant.reduce((sum, movement) => sum + movement.amountCents, 0)) known = false;
    const unique = [...new Map(relevant.map(movement => [`${movement.kind}:${movement.id}`, movement])).values()];
    const movements = unique.map(movement => {
      const classification = cashSupplyClassificationForMovement(line, movement);
      const inWindow = movement.terminalId === window.terminalId && windows.filter(entry => entry.operatorId === operatorId && entry.terminalId === movement.terminalId && withinWindow(movement.occurredAt, entry)).length === 1;
      if (!classification || !inWindow) known = false;
      return { id: movement.id, fingerprint: cashSupplyMovementFingerprint(movement), amountCents: movement.amountCents,
        classification: classification?.kind ?? null, classifiedAt: classification?.classifiedAt ?? null, inWindow };
    });
    if (!unique.length && (line.metadata.supplyCents ?? 0) > 0) known = false;
    return { known, amountCents: known ? movements.reduce((sum, movement) => sum + (movement.classification === "cash_fund" ? movement.amountCents : 0), 0) : null,
      movements, limitation: known ? null : "CLASSIFICATION_OR_WINDOW_CONTEXT_INCOMPLETE" };
  }
  return { version: 1 as const, closureId: closure.id, kioskId: closure.kioskId, filialId: closure.pdvFilialId, date: closure.date,
    informationalOnly: true, sourceVersion: { binding: reference.binding, importId: reference.importId, fingerprint: reference.fingerprint,
      fingerprintKind: reference.kind === "legacy-aggregates" ? "reconstructed-aggregates" : reference.kind, originalSyncedAt: originalImportTime(closure, lines), legacySnapshotSyncedAt: !closure.importSnapshot && reference.kind === "legacy-aggregates" ? closure.syncedAt : null,
      officialObservation: diagnostic?.observationFingerprint ?? null, diagnostic: diagnostic?.fingerprint ?? null },
    diagnostic: diagnostic ? { ...diagnostic, status: superseded ? "superseded" as const : "current" as const } : null,
    operators: operatorIds.map(operatorId => ({ operatorId, operatorNamespace: "pdvlegal.usuariopdv" as const,
      importVersion: { committedAt: originalImportTime(closure, lines.filter(line => line.operatorId === operatorId)),
        committedTimes: [...new Set(lines.filter(line => line.operatorId === operatorId).map(line => appliedImportEvidence(closure, line)?.committedAt).filter((at): at is string => !!at))].sort(),
        unprovenLineCount: lines.filter(line => line.operatorId === operatorId && !appliedImportEvidence(closure, line)?.committedAt).length },
      dailyChannels: lines.filter(line => line.operatorId === operatorId).map(line => ({ channel: line.channel,
        imported: { provenance: appliedImportEvidence(closure, line) ? "imported-coupons" : "legacy-aggregates",
          importId: appliedImportEvidence(closure, line)?.importId ?? null, committedAt: appliedImportEvidence(closure, line)?.committedAt ?? null,
          scope: "daily-bucket", amounts: appliedImportEvidence(closure, line)?.amounts ?? legacyImportedAmounts(line) },
        canonicalFundCents: line.channel === "cash" && windows.some(window => window.operatorId === operatorId)
          && windows.filter(window => window.operatorId === operatorId).every(window => canonicalWindowFund(operatorId, window).known)
          ? cashFundCentsForLine(line) : null,
        finance: { scope: "operator-daily-channel", origin: cashCountOrigin(line),
          amountCents: line.countedCents, actorNamespace: cashCountOrigin(line).kind === "human" ? "main.users" : null,
          actorId: cashCountOrigin(line).kind === "human" ? line.countedBy : null, countedAt: line.countedAt },
      })),
      importedComparison: diagnostic?.imported.filter(row => row.operatorId === operatorId) ?? [],
      conferences: windows.filter(window => window.operatorId === operatorId).map(window => {
        const fund = canonicalWindowFund(operatorId, window);
        return { ...window, provenance: "official-pdv" as const, observedAt: diagnostic?.observedAt ?? null,
          channels: official.filter(row => windowKey(row.window) === windowKey(window)).map(row => ({ channel: row.channel,
            rawExpectedCents: row.expectedCents, rawReportedCents: row.reportedCents, reportedBreakdown: null,
            importedWindow: diagnostic?.imported.find(entry => entry.window && windowKey(entry.window) === windowKey(window) && entry.channel === row.channel) ?? null,
            candidateWindow: diagnostic?.candidate?.comparisons.find(entry => entry.window && windowKey(entry.window) === windowKey(window) && entry.channel === row.channel) ?? null,
            fund: row.channel === "cash" ? fund : null,
            withoutFund: row.channel === "cash" && fund.amountCents !== null ? { provenance: "coala-deduction" as const, policy: "max(0,official-canonical-fund)",
              expectedCents: Math.max(0, row.expectedCents - fund.amountCents), reportedCents: Math.max(0, row.reportedCents - fund.amountCents) } : null,
          })) };
      }),
    })) };
}
export type CashConferenceDto = ReturnType<typeof cashConferenceDto>;
