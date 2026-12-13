import { normalizeChannel } from "./channel-normalization";
import { closureDateFromIso } from "./date";
import { conferenceWindows, evidenceHash, importLineKey, windowKey } from "./import-snapshot";
import { toCents } from "./money";
import type { CashClosure, CashClosureLine, BuiltCashClosure } from "./types";
import type { CashConferenceDiagnostic, ConferenceComparison, ConferenceState, SourceAmounts } from "./conference-types";

function cents(value: unknown): number | null { return typeof value === "number" && Number.isSafeInteger(value) ? value : null; }
/** Never falls back to expectedCents: that field can already be the native total. */
export function legacyImportedAmounts(line: CashClosureLine): SourceAmounts {
  const received = cents(line.metadata.grossCashCents), change = cents(line.metadata.changeCents);
  const supply = cents(line.metadata.supplyCents), withdrawal = cents(line.metadata.withdrawalCents);
  const sales = cents(line.pdvSales?.amountCents);
  const cashKnown = received !== null && change !== null && supply !== null && withdrawal !== null;
  return { receivedCents: received, changeCents: change, salesCents: sales,
    supplyCents: supply, withdrawalCents: withdrawal,
    expectedCents: line.channel === "cash" ? cashKnown ? received! - change! + supply! - withdrawal! : null : sales };
}
export function importedSourceReference(closure: CashClosure, lines: CashClosureLine[]) {
  const snapshot = closure.importSnapshot;
  if (snapshot) return { kind: "imported-projection" as const, importId: snapshot.importId, fingerprint: snapshot.fingerprint,
    binding: evidenceHash({ importId: snapshot.importId, fingerprint: snapshot.fingerprint, coverage: snapshot.coverageHash,
      lines: lines.filter(line => line.importEvidence?.importId === snapshot.importId).map(line => ({ id: line.id, evidence: line.importEvidence })).sort((a, b) => a.id.localeCompare(b.id)) }) };
  const fingerprint = evidenceHash({ rule: "legacy-aggregates-v1-reconstructed", filialId: closure.pdvFilialId, date: closure.date,
    originalSyncedAt: closure.syncedAt, source: closure.source,
    lines: lines.map(line => ({ id: line.id, operatorId: line.operatorId, channel: line.channel, amounts: legacyImportedAmounts(line),
      availability: [line.pdvSales?.amountCents ?? null, line.metadata.grossCashCents ?? null, line.metadata.changeCents ?? null, line.metadata.supplyCents ?? null, line.metadata.withdrawalCents ?? null] })).sort((a, b) => a.id.localeCompare(b.id)) });
  return { kind: "legacy-aggregates" as const, importId: null, fingerprint, binding: `legacy-aggregates:${fingerprint}` };
}
export function officialConferenceRows(raw: unknown, closure: Pick<CashClosure, "pdvFilialId" | "date">) {
  return conferenceWindows(raw, closure.pdvFilialId, closure.date).flatMap(({ window, source }) => {
    const byChannel = new Map<CashClosureLine["channel"], { expectedCents: number; reportedCents: number }>();
    for (const payment of source.itens) {
      const channel = normalizeChannel(payment.descricaoformapgto).channel;
      const sum = byChannel.get(channel) ?? { expectedCents: 0, reportedCents: 0 };
      sum.expectedCents += toCents(payment.valorpdv); sum.reportedCents += toCents(payment.valorinformado);
      if (!Number.isSafeInteger(sum.expectedCents) || !Number.isSafeInteger(sum.reportedCents)) throw new Error("Valor oficial fora do limite.");
      byChannel.set(channel, sum);
    }
    return [...byChannel].sort(([a], [b]) => a.localeCompare(b)).map(([channel, amounts]) => ({ window, channel, ...amounts }));
  });
}
function overall(rows: ConferenceComparison[]): ConferenceState {
  if (!rows.length) return "fonte_ausente";
  if (rows.some(row => row.state === "diverge")) return "diverge";
  if (rows.some(row => row.state === "evidencia_insuficiente")) return "evidencia_insuficiente";
  if (rows.some(row => row.state === "fonte_ausente")) return "fonte_ausente";
  return "confere";
}
function compareSnapshot(snapshot: NonNullable<CashClosure["importSnapshot"]>, official: ReturnType<typeof officialConferenceRows>): ConferenceComparison[] {
  const rows = official.map<ConferenceComparison>(row => {
    const evidence = snapshot.windows.find(window => windowKey(window) === windowKey(row.window) && window.channel === row.channel);
    // windowKey uses only the identity; stored evidence has additional facts.
    const known = evidence?.complete === true && evidence.amounts.expectedCents !== null;
    return { scope: "conference-window", operatorId: row.window.operatorId, operatorNamespace: "pdvlegal.usuariopdv", channel: row.channel, window: row.window,
      state: !known ? "evidencia_insuficiente" : evidence.amounts.expectedCents === row.expectedCents ? "confere" : "diverge",
      imported: evidence?.amounts ?? null, officialExpectedCents: row.expectedCents, officialReportedCents: row.reportedCents,
      differenceCents: known ? evidence.amounts.expectedCents! - row.expectedCents : null,
      coverageComplete: known, limitations: evidence?.limitations ?? ["WINDOW_NOT_CAPTURED_IN_IMPORTED_BASE", ...snapshot.limitations] };
  });
  for (const evidence of snapshot.windows) if (!official.some(row => windowKey(row.window) === windowKey(evidence) && row.channel === evidence.channel)) {
    rows.push({ scope: "conference-window", operatorId: evidence.operatorId, operatorNamespace: "pdvlegal.usuariopdv", channel: evidence.channel,
      window: evidence, state: "fonte_ausente", imported: evidence.amounts, officialExpectedCents: null, officialReportedCents: null,
      differenceCents: null, coverageComplete: false, limitations: ["OFFICIAL_PAYMENT_OR_CONFERENCE_ABSENT"] });
  }
  return rows;
}
function compareLegacy(closure: CashClosure, lines: CashClosureLine[], official: ReturnType<typeof officialConferenceRows>): ConferenceComparison[] {
  const keys = new Set([...lines.map(line => importLineKey(line.operatorId, line.channel)), ...official.map(row => importLineKey(row.window.operatorId, row.channel))]);
  return [...keys].sort().map<ConferenceComparison>(key => {
    const line = lines.find(item => importLineKey(item.operatorId, item.channel) === key);
    const officialRows = official.filter(item => importLineKey(item.window.operatorId, item.channel) === key);
    const identity = { operatorId: line?.operatorId ?? officialRows[0].window.operatorId, channel: line?.channel ?? officialRows[0].channel };
    const imported = line ? legacyImportedAmounts(line) : null;
    const expected = officialRows.length ? officialRows.reduce((sum, row) => sum + row.expectedCents, 0) : null;
    const reported = officialRows.length ? officialRows.reduce((sum, row) => sum + row.reportedCents, 0) : null;
    const crossDay = officialRows.some(row => closureDateFromIso(row.window.startedAt) !== closure.date);
    const difference = imported?.expectedCents !== null && imported?.expectedCents !== undefined && expected !== null ? imported.expectedCents - expected : null;
    return { scope: "operator-aggregate", ...identity, operatorNamespace: "pdvlegal.usuariopdv", window: null,
      state: !officialRows.length ? "fonte_ausente" : difference !== null && difference !== 0 && !crossDay ? "diverge" : "evidencia_insuficiente",
      imported, officialExpectedCents: expected, officialReportedCents: reported, differenceCents: difference, coverageComplete: false,
      limitations: ["LEGACY_AGGREGATES_NOT_ORIGINAL_COUPON_IDS", ...(crossDay ? ["CONFERENCE_WINDOW_DIFFERS_FROM_DAILY_BUCKET"] : [])] };
  });
}
export function buildCashConferenceDiagnostic(input: { closure: CashClosure; lines: CashClosureLine[]; officialRaw: unknown; candidate?: BuiltCashClosure; observedAt: string }): CashConferenceDiagnostic {
  const reference = importedSourceReference(input.closure, input.lines);
  let official: ReturnType<typeof officialConferenceRows> = [], limitations: string[] = [];
  try { official = officialConferenceRows(input.officialRaw, input.closure); } catch { limitations = ["OFFICIAL_SOURCE_INVALID_OR_LIMITED"]; }
  const imported = input.closure.importSnapshot ? compareSnapshot(input.closure.importSnapshot, official) : compareLegacy(input.closure, input.lines, official);
  const candidate = input.candidate?.importSnapshot ? { fingerprint: input.candidate.importSnapshot.fingerprint, collectedDates: input.candidate.importSnapshot.collectedDates,
    comparisons: compareSnapshot(input.candidate.importSnapshot, official) } : null;
  const observationFingerprint = evidenceHash(official);
  return { version: 1, binding: reference.binding, importedKind: reference.kind, importId: reference.importId, importFingerprint: reference.fingerprint,
    originalSyncedAt: input.closure.syncedAt, official, observationFingerprint,
    fingerprint: evidenceHash({ binding: reference.binding, observationFingerprint, candidate: candidate?.fingerprint ?? null, limitations }),
    state: limitations.length ? "evidencia_insuficiente" : overall(imported), imported, candidate, observedAt: input.observedAt, limitations };
}
