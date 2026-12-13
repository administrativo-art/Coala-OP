import { normalizeChannel } from "./channel-normalization";
import { applyNativeConference, missingNativeConference, nativeConferenceLines, parseNativeConferences } from "./native-conference";
import type { BuiltCashClosure, CashClosure, CashClosureLine } from "./types";

/** Native-only templates carry no invented coupon revenue. Applied inside the import transaction. */
export function seedNativeOperatorTemplates(built: BuiltCashClosure, raw: unknown): BuiltCashClosure {
  const lines = [...built.lines];
  let missing = false;
  for (const conference of parseNativeConferences(raw, built.pdvFilialId, built.date)) {
    const operatorId = String(conference.codusuario);
    for (const payment of conference.itens) {
      const normalized = normalizeChannel(payment.descricaoformapgto);
      if (lines.some(line => line.operatorId === operatorId && line.channel === normalized.channel)) continue;
      missing = true;
      lines.push({ operatorId, operatorName: operatorId, channel: normalized.channel, channelLabel: normalized.label,
        pdvSales: { version: 1, amountCents: null }, pdvSourceMissing: true,
        expectedAmountCents: 0, calculatedExpectedAmountCents: 0, reportedAmountCents: null, reportedDifferenceAmountCents: null,
        countedAmountCents: null, differenceAmountCents: null, status: "pending", metadata: {}, rawPaymentNames: [], note: null });
    }
  }
  if (new Set(lines.map(line => line.operatorId)).size > 50 || lines.length > 350) throw new Error("Limite de operadores/canais nativos excedido.");
  return { ...built, lines, operatorCount: new Set(lines.map(line => line.operatorId)).size,
    pdvSales: missing ? { version: 1, amountCents: null } : built.pdvSales };
}

/** Shared internal kernel; endpoint/job authentication stays at their own boundaries. */
export function applyNativeProjection(closure: CashClosure, lines: CashClosureLine[], raw: unknown, protectedOperators: Set<string>, now: string) {
  let next = lines;
  for (const operatorId of [...new Set(lines.map(line => line.operatorId))]) {
    if (closure.status === "approved" || protectedOperators.has(operatorId)) continue;
    const source = nativeConferenceLines(raw, closure, next, operatorId, now);
    if (!source) continue;
    next = next.map(line => line.operatorId !== operatorId ? line : source.has(line.channel)
      ? applyNativeConference(line, source.get(line.channel)!, now) : missingNativeConference(line, now));
  }
  return next;
}
