import { createHash } from "node:crypto";
import { revalidateStoneCount, stoneProofIsCurrent } from "./stone-count-proof";
import { z } from "zod";
import { normalizeChannel } from "./channel-normalization";
import { closureDateFromIso, compareClosureTimestamps } from "./date";
import { toCents } from "./money";
import { cashClosureLineId, recalculateCountedLine, recalculateReportedLine } from "./persistence";
import type { CashClosure, CashClosureLine, CashClosureNativeConference } from "./types";

const amount = z.number().finite().nonnegative().refine(value => Number.isSafeInteger(toCents(value)));
const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/).refine(value => {
  const day = value.slice(0, 10), dayInstant = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(dayInstant) && new Date(dayInstant).toISOString().slice(0, 10) === day && Number.isFinite(Date.parse(value));
});
const conferenceSchema = z.object({
  codigo: z.number().int().positive(), codloja: z.number().int().positive(), codusuario: z.number().int().positive(),
  terminal_id: z.string().trim().min(1).max(100), dt_inicial: timestamp, dt_final: timestamp,
  itens: z.array(z.object({
    codformapgto: z.number().int().nonnegative(), descricaoformapgto: z.string().trim().min(1).max(150),
    valorinformado: amount, valorpdv: amount, diferenca: z.number().finite(),
  })).max(100),
});

export class NativeConferenceError extends Error {
  constructor(public code: "INVALID" | "IDENTITY" | "AMBIGUOUS", message: string) { super(message); }
}

// The shared helper normalizes offsets to the closure's civil second. Native
// intervals also need the decimal fraction, including precision beyond millis.
export function compareNativeTimestamps(left: string, right: string) {
  const seconds = compareClosureTimestamps(left, right);
  if (seconds) return seconds;
  const leftFraction = left.match(/\.(\d+)/)?.[1] ?? "";
  const rightFraction = right.match(/\.(\d+)/)?.[1] ?? "";
  const precision = Math.max(leftFraction.length, rightFraction.length);
  return leftFraction.padEnd(precision, "0").localeCompare(rightFraction.padEnd(precision, "0"));
}

/** Deduplication never substitutes another operator, terminal or shift by amount/name. */
export function parseNativeConferences(raw: unknown, filialId: string, date: string, operatorId?: string) {
  const parsed = z.array(conferenceSchema).max(500).safeParse(raw);
  if (!parsed.success) throw new NativeConferenceError("INVALID", "Resposta de conferência do PDV inválida.");
  const unique = new Map<string, z.infer<typeof conferenceSchema>>();
  for (const item of parsed.data) {
    if (String(item.codloja) !== filialId || (operatorId !== undefined && String(item.codusuario) !== operatorId)) continue;
    if (closureDateFromIso(item.dt_final) !== date) continue;
    if (new Set(item.itens.map(payment => payment.codformapgto)).size !== item.itens.length) throw new NativeConferenceError("AMBIGUOUS", "Forma de pagamento repetida na conferência.");
    if (compareNativeTimestamps(item.dt_inicial, item.dt_final) > 0) throw new NativeConferenceError("INVALID", "Intervalo de conferência inválido.");
    const id = String(item.codigo);
    const prior = unique.get(id);
    if (prior && JSON.stringify(prior) !== JSON.stringify(item)) throw new NativeConferenceError("AMBIGUOUS", "Conferência repetida com dados divergentes.");
    unique.set(id, item);
  }
  const conferences = [...unique.values()].sort((a, b) =>
    compareNativeTimestamps(a.dt_inicial, b.dt_inicial)
    || compareNativeTimestamps(a.dt_final, b.dt_final)
    || a.terminal_id.localeCompare(b.terminal_id, "en")
    || a.codigo - b.codigo);
  for (let i = 0; i < conferences.length; i++) {
    const current = conferences[i];
    if (conferences.slice(0, i).some(prior => prior.codusuario === current.codusuario && prior.terminal_id === current.terminal_id && compareNativeTimestamps(prior.dt_final, current.dt_inicial) > 0)) {
      throw new NativeConferenceError("AMBIGUOUS", "Conferências sobrepostas no mesmo terminal.");
    }
  }
  return conferences;
}

export function nativeConferenceLines(raw: unknown, closure: CashClosure, lines: CashClosureLine[], operatorId: string, now: string) {
  const conferences = parseNativeConferences(raw, closure.pdvFilialId, closure.date, operatorId);
  if (!conferences.length) return null;
  const operatorLines = lines.filter(line => line.operatorId === operatorId);
  if (!operatorLines.length) throw new NativeConferenceError("IDENTITY", "Operador não pertence ao fechamento.");
  // Native closings are authoritative: aggregate every valid closing of this
  // filial/operator/closing day, retaining each terminal/window individually.
  // Coupon completeness is intentionally not a prerequisite for this import.
  const byChannel = new Map<CashClosureLine["channel"], CashClosureNativeConference>();
  for (const item of conferences) {
    const paymentIds = new Set<number>();
    for (const payment of item.itens) {
      if (paymentIds.has(payment.codformapgto)) throw new NativeConferenceError("AMBIGUOUS", "Forma de pagamento repetida na conferência.");
      paymentIds.add(payment.codformapgto);
      const channel = normalizeChannel(payment.descricaoformapgto).channel;
      const source = byChannel.get(channel) ?? { version: 1 as const, fetchedAt: now, expectedCents: 0, reportedCents: 0, entries: [] };
      const expectedCents = toCents(payment.valorpdv), reportedCents = toCents(payment.valorinformado);
      source.expectedCents += expectedCents;
      source.reportedCents += reportedCents;
      if (!Number.isSafeInteger(source.expectedCents) || !Number.isSafeInteger(source.reportedCents)) throw new NativeConferenceError("INVALID", "Total da conferência fora do limite.");
      source.entries.push({ conferenceId: String(item.codigo), operatorNamespace: "pdvlegal.usuariopdv", filialId: String(item.codloja), operatorId: String(item.codusuario), terminalId: item.terminal_id,
        startedAt: item.dt_inicial, endedAt: item.dt_final, paymentMethodId: String(payment.codformapgto), paymentName: payment.descricaoformapgto,
        expectedCents, reportedCents, differenceCents: toCents(payment.diferenca) });
      byChannel.set(channel, source);
    }
  }
  return byChannel;
}

export function applyNativeConference(line: CashClosureLine, source: CashClosureNativeConference, now: string): CashClosureLine {
  const humanCount = typeof line.countedCents === "number" && Number.isSafeInteger(line.countedCents)
    && !line.countedBy?.startsWith("system:") && (line.channel === "cash" || !!line.countedBy);
  const base = { ...line, nativeConference: source, nativeConferenceMissing: false, calculatedExpectedCents: source.expectedCents, expectedCents: source.expectedCents,
    expectedAdjustmentCents: 0, expectedAdjustmentReason: null, expectedAdjustedBy: null, expectedAdjustedAt: null, expectedAdjustmentNeedsReview: false };
  const validated = revalidateStoneCount(base, now);
  const keepCount = humanCount || stoneProofIsCurrent(validated);
  const reported = recalculateReportedLine(validated, source.reportedCents, line.reportedNote, "system:pdv-conference", now);
  const counted = recalculateCountedLine(reported, keepCount ? line.countedCents : null, line.note, keepCount ? line.countedBy ?? "" : "", now);
  return { ...counted, countedBy: keepCount ? line.countedBy : null, countedAt: keepCount ? line.countedAt : null };
}

export function missingNativeConference(line: CashClosureLine, now: string): CashClosureLine {
  const reported = recalculateReportedLine(revalidateStoneCount({ ...line, nativeConferenceMissing: true }, now), null, line.reportedNote, "", now);
  const human = line.countedCents !== null && !line.countedBy?.startsWith("system:") && (line.channel === "cash" || !!line.countedBy);
  const next = recalculateCountedLine(reported, human ? line.countedCents : null, line.note, line.countedBy ?? "", now);
  return { ...next, countedBy: human ? line.countedBy : null, countedAt: human ? line.countedAt : null };
}

export function newNativeConferenceLine(template: CashClosureLine, channel: CashClosureLine["channel"], source: CashClosureNativeConference, now: string) {
  const base: CashClosureLine = { ...template, id: cashClosureLineId(template.operatorId, channel), channel,
    channelLabel: normalizeChannel(source.entries[0].paymentName).label,
    pdvSales: { version: 1, amountCents: null }, pdvSourceMissing: true, countedCents: null, countedBy: null, countedAt: null,
    reportedCents: null, reportedBy: null, reportedAt: null, note: null, reportedNote: null, metadata: {},
    rawPaymentNames: [...new Set(source.entries.map(entry => entry.paymentName))], updatedAt: now };
  delete base.stoneCountProof;
  delete base.importEvidence;
  return applyNativeConference(base, source, now);
}

export function nativeConferenceHash(closure: CashClosure, lines: CashClosureLine[]) {
  return createHash("sha256").update(JSON.stringify({ source: closure.source, pdvSales: closure.pdvSales,
    lines: [...lines].sort((a, b) => a.id.localeCompare(b.id)).map(line => ({ id: line.id, expectedCents: line.expectedCents, pdvSales: line.pdvSales, nativeMissing: !!line.nativeConferenceMissing,
      native: line.nativeConference && { expectedCents: line.nativeConference.expectedCents, reportedCents: line.nativeConference.reportedCents, entries: line.nativeConference.entries } })) })).digest("hex");
}
