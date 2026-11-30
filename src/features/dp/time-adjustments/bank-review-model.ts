import type { BankLine } from "@/features/dp/time-bank/core";
import type { MonthReview, ReviewPolicy } from "@/features/dp/time-bank/overtime-decision";

export type BankSplitRow = { key: string; label: string; worked: number; payroll: number; bank: number; open: number };

const sourceMinutes = (line: BankLine) => line.nature === "bank_credit" && line.factor ? Math.round(line.minutes / line.factor) : line.minutes;

export function categoryName(policies: ReviewPolicy[], categoryId: string | undefined) {
  return policies.flatMap((policy) => policy.categories).find((category) => category.id === categoryId)?.name ?? null;
}

/** Grupo de um lançamento na divisão das horas do mês. Débito e desconto aparecem em linhas próprias. */
function groupOf(line: BankLine, policies: ReviewPolicy[]): { key: string; label: string; order: number } {
  if (line.reason === "rest_suppressed") return { key: "rest", label: "Descanso de 11h não concedido (interjornada)", order: 2 };
  if (line.nature === "payroll_indemnity") return { key: "indemnity", label: "Intervalo suprimido (indenizatório)", order: 2 };
  if (line.nature === "bank_debit") return { key: "debit", label: "Débito no banco (trabalhou menos)", order: 3 };
  if (line.nature === "payroll_discount") return { key: "discount", label: "Desconto na folha", order: 4 };
  const name = categoryName(policies, line.categoryId);
  return name ? { key: `category:${line.categoryId}`, label: `${name} · ${line.ratePercent ?? 0}%`, order: 1 }
    : { key: "none", label: "Sem faixa definida", order: 5 };
}

/**
 * Divisão das horas por faixa. "Apurado" são os minutos trabalhados; "Banco" mostra o crédito ou o débito lançado,
 * que pode diferir do apurado quando a faixa tem fator.
 */
export function bankSplit(review: Pick<MonthReview, "lines" | "policies">): BankSplitRow[] {
  const rows = new Map<string, BankSplitRow & { order: number }>();
  for (const { line } of review.lines) {
    const group = groupOf(line, review.policies);
    const row = rows.get(group.key) ?? { ...group, worked: 0, payroll: 0, bank: 0, open: 0 };
    row.worked += sourceMinutes(line);
    if (line.nature === "payroll_overtime" || line.nature === "payroll_discount" || line.nature === "payroll_indemnity") row.payroll += line.minutes;
    else if (line.nature === "bank_credit" || line.nature === "bank_debit") row.bank += line.minutes;
    else row.open += line.minutes;
    rows.set(group.key, row);
  }
  return [...rows.values()].sort((left, right) => left.order - right.order || left.label.localeCompare(right.label, "pt-BR"))
    .map(({ order: _order, ...row }) => row);
}

/** Texto do pedido de confirmação: quantos dias, quanto tempo e o que continua sem destino. */
export function confirmationMessage(review: Pick<MonthReview, "toApprove" | "toApproveMinutes" | "openMinutesAfter">, duration: (minutes: number) => string) {
  const approval = review.toApprove
    ? `Ao confirmar, as extras pendentes de ${review.toApprove} ${review.toApprove === 1 ? "dia" : "dias"} (${duration(review.toApproveMinutes)} apuradas) ficam aprovadas em seu nome, na faixa sugerida pela política. O que passar de um limite vai para conferência.`
    : "Registrar que o banco e as extras deste mês foram revisados?";
  return review.openMinutesAfter ? `${approval} Atenção: ${duration(review.openMinutesAfter)} continuam em conferência, sem destino na folha ou no banco.` : approval;
}

/** Hora extra paga direto leva o percentual dela; a do banco, o da faixa de origem, quando conhecida. */
export function payrollLabel(line: BankLine) {
  const rate = line.origin?.ratePercent ?? line.ratePercent;
  const bank = line.reason === "payroll_settlement" || line.reason === "credit_expired";
  return bank ? rate === undefined ? "Folha · banco, faixa a conferir" : `Folha · banco · ${rate}%` : `Folha · ${rate ?? 0}%`;
}

export function destinationLabel(line: BankLine) {
  if (line.reason === "pending_approval") return "Aguardando aprovação";
  if (line.nature === "payroll_overtime") return payrollLabel(line);
  if (line.nature === "bank_credit") return "Banco · crédito";
  if (line.nature === "bank_debit") return "Banco · débito";
  if (line.nature === "payroll_discount") return "Folha · desconto";
  if (line.nature === "payroll_indemnity") return `Folha · ${line.categoryId ?? "intrajornada"}`;
  return "Em conferência";
}
