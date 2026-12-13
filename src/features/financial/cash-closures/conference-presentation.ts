import type { CashClosureWithLines } from "./types";
import type { ConferenceComparison } from "./conference-types";
import { CASH_CLOSURE_TIMEZONE } from "./date";
import { formatBRL } from "./money";

export function conferenceMoney(value: number | null | undefined) {
  return value === null || value === undefined ? "Não comprovado" : formatBRL(value);
}
export function conferenceTime(value: string | null | undefined) {
  if (!value) return "Não informado";
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:T| )(\d{2}):(\d{2})/.exec(value);
    return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}` : value;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Não informado" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: CASH_CLOSURE_TIMEZONE }).format(date);
}
export function conferenceChannel(channel: string) {
  return ({ cash: "Dinheiro", credit_card: "Crédito", debit_card: "Débito", pix: "Pix", voucher: "Voucher", signed_account: "Conta assinada", other: "Outros" } as Record<string, string>)[channel] ?? channel;
}
export function conferenceComparisonLabel(row: ConferenceComparison) {
  if (row.state === "diverge") return "Diverge";
  if (row.state === "fonte_ausente") return "Fonte ausente";
  return row.state === "confere" && row.coverageComplete ? "Confere" : "Cobertura incompleta";
}
/** Equality marker only; does not certify provider facts or become a financial fingerprint. */
export function conferenceViewSourceKey(data: CashClosureWithLines | null) {
  return data ? JSON.stringify([data.closure.sourceHash, data.lines.map(line => [line.id, line.metadata.supplyClassifications ?? []])]) : "";
}
