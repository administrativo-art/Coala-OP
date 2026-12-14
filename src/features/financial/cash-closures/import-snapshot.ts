import { createHash } from "node:crypto";
import { pdvFinancialProjectionHash } from "./financial-source";
import { normalizeChannel } from "./channel-normalization";
import { closureDateFromIso, shiftClosureDate } from "./date";
import { compareNativeTimestamps, parseNativeConferences } from "./native-conference";
import { toCents } from "./money";
import { cashSupplyMovementFingerprint } from "./supply-classification";
import { hasCompleteCouponPayments, type ParsedCoupon } from "./pdv-coupon-parser";
import type { BuiltCashClosure, CashClosureBuildContext, CashClosureCashMovement } from "./types";
import type { CashImportLine, CashImportSnapshot, ConferenceWindow, ImportWindowEvidence, SourceAmounts } from "./conference-types";

export const CONFERENCE_LIMITS = { coupons: 20_000, movements: 2_000, conferences: 128, snapshotBytes: 450_000, documentBytes: 800_000 } as const;
export function evidenceHash(value: unknown): string {
  const canonical = (input: unknown): unknown => Array.isArray(input) ? input.map(canonical)
    : input && typeof input === "object" ? Object.fromEntries(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)])) : input;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
export function emptyAmounts(): SourceAmounts {
  return { receivedCents: 0, changeCents: 0, salesCents: 0, supplyCents: 0, withdrawalCents: 0, expectedCents: 0 };
}
export function importLineKey(operatorId: string, channel: string) { return `${operatorId}:${channel}`; }
export function windowKey(window: ConferenceWindow) {
  return evidenceHash({ conferenceId: window.conferenceId, operatorId: window.operatorId, operatorNamespace: window.operatorNamespace,
    terminalId: window.terminalId, startedAt: window.startedAt, endedAt: window.endedAt });
}
export function withinWindow(at: string, window: ConferenceWindow) {
  return compareNativeTimestamps(at, window.startedAt) >= 0 && compareNativeTimestamps(at, window.endedAt) <= 0;
}
export function conferenceWindows(raw: unknown, filialId: string, date: string) {
  const source = parseNativeConferences(raw, filialId, date);
  if (source.length > CONFERENCE_LIMITS.conferences) throw new Error("Limite de conferências para diagnóstico excedido.");
  return source.map(item => ({ source: item, window: { conferenceId: String(item.codigo), operatorId: String(item.codusuario), operatorNamespace: "pdvlegal.usuariopdv" as const,
    terminalId: item.terminal_id, startedAt: item.dt_inicial, endedAt: item.dt_final } }));
}
function activeCoupon(coupon: ParsedCoupon) { return !(coupon.isCancelled && !coupon.hasExplicitItemCancellation); }
function activeMovement(movement: CashClosureCashMovement) { return !movement.cancelled && (movement.kind === "supply" || movement.isCash); }
function couponIdentity(coupon: ParsedCoupon) {
  return { id: coupon.couponId, operatorId: coupon.operatorId, terminalId: coupon.terminalId, at: coupon.timestamp, identity: coupon.identitySource };
}
function couponMoney(coupon: ParsedCoupon) {
  return { ...couponIdentity(coupon), cancelled: coupon.isCancelled, partialCancellation: coupon.hasExplicitItemCancellation, storned: coupon.isStorned,
    items: coupon.itemCount, total: toCents(coupon.totalAmount), payments: coupon.paymentRows.map(row => ({ name: row.rawName, cents: toCents(row.amount) })).sort((a, b) => evidenceHash(a).localeCompare(evidenceHash(b))) };
}
function movementIdentity(movement: CashClosureCashMovement) {
  return { id: movement.id, kind: movement.kind, operatorId: movement.operatorId, terminalId: movement.terminalId, at: movement.occurredAt, identity: movement.identitySource ?? "synthetic" };
}
function movementMoney(movement: CashClosureCashMovement) { return { ...movementIdentity(movement), cents: movement.amountCents, cancelled: movement.cancelled, cash: movement.isCash }; }
function factsHash<T>(rows: T[], project: (row: T) => unknown) { return evidenceHash(rows.map(project).sort((a, b) => evidenceHash(a).localeCompare(evidenceHash(b)))); }
export function importLineFingerprint(line: Omit<CashImportLine, "importId" | "fingerprint" | "manifestId" | "committedAt" | "version">, operatorId: string, channel: string) {
  return evidenceHash({ ...line, operatorId, channel });
}

/** Called by the builder with the very same parsed coupons and deduplicated movements. */
export function captureCashImport(coupons: ParsedCoupon[], built: BuiltCashClosure, context: CashClosureBuildContext) {
  const movements = context.cashMovements ?? [];
  if (coupons.length > CONFERENCE_LIMITS.coupons || movements.length > CONFERENCE_LIMITS.movements) throw new Error("Limite de fatos do fechamento excedido.");
  const collectedDates = [...new Set(context.collectedDates ?? [context.date])].sort();
  const movementDates = [...new Set(context.movementDates ?? [])].sort();
  if (collectedDates.length > 2 || collectedDates.some(day => ![context.date, shiftClosureDate(context.date, -1)].includes(day))) throw new Error("Cobertura de coleta fora do limite D−1/D−2.");
  const hashes = { couponIdentityHash: factsHash(coupons, couponIdentity), couponMonetaryHash: factsHash(coupons, couponMoney),
    movementIdentityHash: factsHash(movements, movementIdentity), movementMonetaryHash: factsHash(movements, movementMoney) };
  const fingerprint = evidenceHash({ ruleVersion: "pdv-cash-v1", filialId: context.pdvFilialId, date: context.date, collectedDates, ...hashes });
  const limitations: string[] = [];
  let windows: ReturnType<typeof conferenceWindows> = [];
  try { windows = context.nativeConferences === undefined ? [] : conferenceWindows(context.nativeConferences, context.pdvFilialId, context.date); }
  catch { limitations.push("NATIVE_WINDOWS_INVALID_OR_LIMITED"); }
  if (context.nativeConferences === undefined) limitations.push("NATIVE_WINDOWS_UNAVAILABLE_AT_IMPORT");
  const coverage: ImportWindowEvidence[] = [];
  for (const { window, source } of windows) {
    const problems = [...limitations];
    const dayStart = closureDateFromIso(window.startedAt), dayEnd = closureDateFromIso(window.endedAt);
    if (!collectedDates.includes(dayStart) || !collectedDates.includes(dayEnd)) problems.push("DATE_COVERAGE_INCOMPLETE");
    if (built.source.integrityWarnings.length) problems.push("IMPORT_INTEGRITY_WARNINGS");
    const relevant = coupons.filter(coupon => activeCoupon(coupon) && withinWindow(coupon.timestamp, window));
    if (relevant.some(coupon => !coupon.operatorId || coupon.operatorId === window.operatorId && (!coupon.terminalId || coupon.identitySource !== "provider"))) problems.push("COUPON_IDENTITY_INCOMPLETE");
    const selected = relevant.filter(coupon => coupon.operatorId === window.operatorId && coupon.terminalId === window.terminalId);
    if (!selected.length) problems.push("OPERATOR_WINDOW_COUPONS_ABSENT");
    if (selected.some(coupon => !hasCompleteCouponPayments(coupon))) problems.push("WINDOW_COUPON_PAYMENTS_INCOMPLETE");
    const relevantMovements = movements.filter(movement => activeMovement(movement) && withinWindow(movement.occurredAt, window));
    if (relevantMovements.some(movement => !movement.operatorId || movement.operatorId === window.operatorId && (!movement.terminalId || movement.identitySource !== "provider"))) problems.push("MOVEMENT_IDENTITY_INCOMPLETE");
    const selectedMovements = relevantMovements.filter(movement => movement.operatorId === window.operatorId && movement.terminalId === window.terminalId);
    const uniqueCoupon = (coupon: ParsedCoupon) => windows.filter(entry => entry.window.operatorId === coupon.operatorId && entry.window.terminalId === coupon.terminalId && withinWindow(coupon.timestamp, entry.window)).length === 1;
    const uniqueMovement = (movement: CashClosureCashMovement) => windows.filter(entry => entry.window.operatorId === movement.operatorId && entry.window.terminalId === movement.terminalId && withinWindow(movement.occurredAt, entry.window)).length === 1;
    if (selected.some(coupon => !uniqueCoupon(coupon)) || selectedMovements.some(movement => !uniqueMovement(movement))) problems.push("SHARED_WINDOW_BOUNDARY");
    const uniqueCoupons = selected.filter(uniqueCoupon), uniqueMovements = selectedMovements.filter(uniqueMovement);
    const channels = new Set([...source.itens.map(item => normalizeChannel(item.descricaoformapgto).channel),
      ...uniqueCoupons.flatMap(coupon => coupon.paymentRows.map(payment => normalizeChannel(payment.rawName).channel)), ...(uniqueMovements.length ? ["cash" as const] : [])]);
    for (const channel of [...channels].sort()) {
      const channelProblems = [...problems, ...(channel === "cash" && (!movementDates.includes(dayStart) || !movementDates.includes(dayEnd)) ? ["MOVEMENT_DATE_COVERAGE_INCOMPLETE"] : [])];
      const amounts = emptyAmounts();
      const contributing = uniqueCoupons.filter(coupon => coupon.paymentRows.some(payment => normalizeChannel(payment.rawName).channel === channel));
      for (const coupon of contributing) for (const payment of coupon.paymentRows) {
        const normalized = normalizeChannel(payment.rawName);
        if (normalized.channel !== channel) continue;
        const cents = toCents(payment.amount);
        amounts.salesCents! += cents * normalized.sign;
        if (channel === "cash") { if (normalized.isCashChange) amounts.changeCents! += cents; else amounts.receivedCents! += cents; }
      }
      const cashMovements = channel === "cash" ? uniqueMovements : [];
      for (const movement of cashMovements) {
        if (movement.kind === "supply") amounts.supplyCents! += movement.amountCents;
        else amounts.withdrawalCents! += movement.amountCents;
      }
      amounts.expectedCents = amounts.salesCents! + amounts.supplyCents! - amounts.withdrawalCents!;
      coverage.push({ ...window, channel, amounts, couponCount: contributing.length, couponIdentityHash: factsHash(contributing, couponIdentity), couponMonetaryHash: factsHash(contributing, couponMoney),
        movementIdentityHash: factsHash(cashMovements, movementIdentity), movementMonetaryHash: factsHash(cashMovements, movementMoney), complete: channelProblems.length === 0, limitations: [...new Set(channelProblems)],
        movements: cashMovements.map(movement => ({ id: movement.id, kind: movement.kind, amountCents: movement.amountCents, occurredAt: movement.occurredAt, terminalId: movement.terminalId, fingerprint: evidenceHash(cashSupplyMovementFingerprint(movement)) })) });
    }
  }
  let storedCoverage = coverage;
  if (Buffer.byteLength(JSON.stringify(coverage)) > CONFERENCE_LIMITS.snapshotBytes) { storedCoverage = []; limitations.push("WINDOW_EVIDENCE_SIZE_LIMIT"); }
  const snapshot: CashImportSnapshot = { version: 1, kind: "imported-projection", ruleVersion: "pdv-cash-v1", importId: fingerprint, fingerprint,
    filialId: context.pdvFilialId, date: context.date, collectedDates, movementDates, ...hashes, coverageHash: evidenceHash({ windows: storedCoverage, limitations }),
    dailyProjectionHash: pdvFinancialProjectionHash(built),
    counts: { coupons: coupons.length, buildCoupons: built.source.couponCount, movements: movements.length, unknownTerminalCoupons: coupons.filter(coupon => !coupon.terminalId).length, syntheticCouponIds: coupons.filter(coupon => coupon.identitySource !== "provider").length },
    windows: storedCoverage, limitations, committedAt: null };
  const lines = new Map<string, CashImportLine>(built.lines.map(line => {
    const ownCoverage = storedCoverage.filter(window => window.operatorId === line.operatorId && window.channel === line.channel);
    const contributes = (at: string) => closureDateFromIso(at) === context.date || ownCoverage.some(window => withinWindow(at, window));
    const ownCoupons = coupons.filter(coupon => coupon.operatorId === line.operatorId && contributes(coupon.timestamp) && coupon.paymentRows.some(payment => normalizeChannel(payment.rawName).channel === line.channel));
    const ownMovements = line.channel === "cash" ? movements.filter(movement => movement.operatorId === line.operatorId && contributes(movement.occurredAt)) : [];
    // Bind each payment fact to exactly one channel-specific official closing window.
    const ownLimitations = [...limitations];
    if (ownCoupons.filter(activeCoupon).some(coupon => ownCoverage.filter(window => window.terminalId === coupon.terminalId && withinWindow(coupon.timestamp, window)).length !== 1))
      ownLimitations.push("COUPON_WINDOW_ASSIGNMENT_INCOMPLETE");
    if (ownMovements.filter(activeMovement).some(movement => ownCoverage.filter(window => window.terminalId === movement.terminalId && withinWindow(movement.occurredAt, window)).length !== 1))
      ownLimitations.push("MOVEMENT_WINDOW_ASSIGNMENT_INCOMPLETE");
    const ownWindows = ownCoverage.map(window => { const { operatorId: _operator, operatorNamespace: _namespace, ...owned } = window; return owned; });
    const relevantDates = new Set([context.date, ...ownCoverage.flatMap(window => [closureDateFromIso(window.startedAt), closureDateFromIso(window.endedAt)])]);
    const ownCollectedDates = collectedDates.filter(day => relevantDates.has(day));
    const ownMovementDates = movementDates.filter(day => relevantDates.has(day));
    const ownHashes = { couponIdentityHash: factsHash(ownCoupons, couponIdentity), couponMonetaryHash: factsHash(ownCoupons, couponMoney),
      movementIdentityHash: factsHash(ownMovements, movementIdentity), movementMonetaryHash: factsHash(ownMovements, movementMoney) };
    const amounts: SourceAmounts = { receivedCents: line.metadata.grossCashCents ?? (line.channel === "cash" ? null : 0),
      changeCents: line.metadata.changeCents ?? (line.channel === "cash" ? null : 0), salesCents: line.pdvSales?.amountCents ?? null,
      supplyCents: line.metadata.supplyCents ?? 0, withdrawalCents: line.metadata.withdrawalCents ?? 0, expectedCents: line.calculatedExpectedAmountCents };
    const ownFingerprint = importLineFingerprint({ ruleVersion: "pdv-cash-v2", filialId: context.pdvFilialId, date: context.date,
      collectedDates: ownCollectedDates, movementDates: ownMovementDates, amounts, ...ownHashes, windows: ownWindows, limitations: ownLimitations }, line.operatorId, line.channel);
    return [importLineKey(line.operatorId, line.channel), { version: 1, ruleVersion: "pdv-cash-v2", importId: ownFingerprint,
      fingerprint: ownFingerprint, manifestId: fingerprint, filialId: context.pdvFilialId, date: context.date, collectedDates: ownCollectedDates, movementDates: ownMovementDates,
      committedAt: null, amounts, ...ownHashes, windows: ownWindows, limitations: ownLimitations }];
  }));
  return { snapshot, lines };
}
