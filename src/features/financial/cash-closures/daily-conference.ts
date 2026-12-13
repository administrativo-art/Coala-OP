import { normalizeChannel } from "./channel-normalization";
import { closureDateFromIso } from "./date";
import { conferenceWindows, evidenceHash, importLineFingerprint, importLineKey, windowKey } from "./import-snapshot";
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
  const refs = lines.map(line => {
    const source = appliedImportEvidence(closure, line);
    return source ? { id: line.id, kind: "imported-projection", importId: source.importId, fingerprint: source.fingerprint }
      : { id: line.id, kind: "legacy-aggregates", amounts: legacyImportedAmounts(line) };
  }).sort((a, b) => a.id.localeCompare(b.id));
  const captured = refs.filter(ref => ref.kind === "imported-projection").length;
  const kind = captured && captured === refs.length ? "imported-projection" as const : captured ? "mixed" as const : "legacy-aggregates" as const;
  const fingerprint = evidenceHash({ rule: "applied-lineage-v2", filialId: closure.pdvFilialId, date: closure.date, refs });
  return { kind, importId: refs.length === 1 && captured ? refs[0].importId ?? null : null, fingerprint, binding: `applied-lineage-v2:${fingerprint}` };
}
/** A later mixed import cannot prove the legacy line's original import time. */
export function originalImportTime(closure: CashClosure, lines: CashClosureLine[]) {
  return closure.importSnapshot && lines.some(line => !appliedImportEvidence(closure, line)) ? null : closure.syncedAt;
}
export function officialSourceReference(lines: CashClosureLine[]) {
  return evidenceHash(lines.map(line => ({ id: line.id, missing: !!line.nativeConferenceMissing,
    source: line.nativeConference ? { version: line.nativeConference.version, expectedCents: line.nativeConference.expectedCents,
      reportedCents: line.nativeConference.reportedCents, entries: line.nativeConference.entries } : null })).sort((a, b) => a.id.localeCompare(b.id)));
}
/** A collection manifest never proves which projection survived the financial merge. */
export function appliedImportEvidence(closure: Pick<CashClosure, "pdvFilialId" | "date">, line: CashClosureLine) {
  const source = line.importEvidence;
  if (!source || source.version !== 1 || source.ruleVersion !== "pdv-cash-v2" || source.filialId !== closure.pdvFilialId || source.date !== closure.date
    || source.importId !== source.fingerprint || line.pdvSales?.amountCents !== source.amounts.salesCents) return null;
  const { importId: _id, fingerprint: _fingerprint, manifestId: _manifest, committedAt: _at, version: _version, ...facts } = source;
  if (importLineFingerprint(facts, line.operatorId, line.channel) !== source.fingerprint) return null;
  if (line.channel === "cash" && ([ [line.metadata.grossCashCents, source.amounts.receivedCents], [line.metadata.changeCents, source.amounts.changeCents],
    [line.metadata.supplyCents, source.amounts.supplyCents], [line.metadata.withdrawalCents, source.amounts.withdrawalCents] ]).some(([stored, original]) => stored !== undefined && stored !== original)) return null;
  return source;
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
function compareSnapshot(snapshot: Pick<NonNullable<CashClosure["importSnapshot"]>, "windows" | "limitations">, official: ReturnType<typeof officialConferenceRows>): ConferenceComparison[] {
  const rows = official.map<ConferenceComparison>(row => {
    const evidence = snapshot.windows.find(window => windowKey(window) === windowKey(row.window) && window.channel === row.channel);
    // windowKey uses only the identity; stored evidence has additional facts.
    const known = evidence?.complete === true && evidence.amounts.expectedCents !== null;
    return { scope: "conference-window", operatorId: row.window.operatorId, operatorNamespace: "pdvlegal.usuariopdv", channel: row.channel, window: row.window,
      state: !known ? "evidencia_insuficiente" : evidence.amounts.expectedCents === row.expectedCents ? "confere" : "diverge",
      imported: evidence?.amounts ?? null, movements: evidence?.movements ?? null, officialExpectedCents: row.expectedCents, officialReportedCents: row.reportedCents,
      differenceCents: known ? evidence.amounts.expectedCents! - row.expectedCents : null,
      coverageComplete: known, limitations: evidence?.limitations ?? ["WINDOW_NOT_CAPTURED_IN_IMPORTED_BASE", ...snapshot.limitations] };
  });
  for (const evidence of snapshot.windows) if (!official.some(row => windowKey(row.window) === windowKey(evidence) && row.channel === evidence.channel)) {
    rows.push({ scope: "conference-window", operatorId: evidence.operatorId, operatorNamespace: "pdvlegal.usuariopdv", channel: evidence.channel,
      window: evidence, state: "fonte_ausente", imported: evidence.amounts, movements: evidence.movements, officialExpectedCents: null, officialReportedCents: null,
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
      imported, movements: null, officialExpectedCents: expected, officialReportedCents: reported, differenceCents: difference, coverageComplete: false,
      limitations: ["LEGACY_AGGREGATES_NOT_ORIGINAL_COUPON_IDS", ...(crossDay ? ["CONFERENCE_WINDOW_DIFFERS_FROM_DAILY_BUCKET"] : [])] };
  });
}
export function buildCashConferenceDiagnostic(input: { closure: CashClosure; lines: CashClosureLine[]; officialRaw: unknown; candidate?: BuiltCashClosure; observedAt: string }): CashConferenceDiagnostic {
  const reference = importedSourceReference(input.closure, input.lines);
  let official: ReturnType<typeof officialConferenceRows> = [], limitations: string[] = [];
  try { official = officialConferenceRows(input.officialRaw, input.closure); } catch { limitations = ["OFFICIAL_SOURCE_INVALID_OR_LIMITED"]; }
  const imported = input.lines.flatMap(line => {
    const ownOfficial = official.filter(row => row.window.operatorId === line.operatorId && row.channel === line.channel);
    const source = appliedImportEvidence(input.closure, line);
    return source ? compareSnapshot({ windows: source.windows.map(window => ({ ...window, operatorId: line.operatorId, operatorNamespace: "pdvlegal.usuariopdv" })), limitations: source.limitations }, ownOfficial)
      : compareLegacy(input.closure, [line], ownOfficial);
  });
  const absentOfficial = official.filter(row => !input.lines.some(line => line.operatorId === row.window.operatorId && line.channel === row.channel));
  imported.push(...compareLegacy(input.closure, [], absentOfficial));
  const candidate = input.candidate?.importSnapshot ? { fingerprint: evidenceHash([input.candidate.importSnapshot.fingerprint, input.candidate.importSnapshot.coverageHash]), collectedDates: input.candidate.importSnapshot.collectedDates,
    comparisons: compareSnapshot(input.candidate.importSnapshot, official) } : null;
  const observationFingerprint = evidenceHash(official);
  const basisOfficialBinding = officialSourceReference(input.lines);
  return { version: 1, comparatorVersion: "pdv-conference-v2", binding: reference.binding, basisOfficialBinding, importedKind: reference.kind, importId: reference.importId, importFingerprint: reference.fingerprint,
    originalSyncedAt: originalImportTime(input.closure, input.lines), official, observationFingerprint,
    fingerprint: evidenceHash({ comparatorVersion: "pdv-conference-v2", binding: reference.binding, basisOfficialBinding, observationFingerprint, candidate: candidate?.fingerprint ?? null, limitations }),
    state: limitations.length ? "evidencia_insuficiente" : overall(imported), imported, candidate, observedAt: input.observedAt, limitations };
}
