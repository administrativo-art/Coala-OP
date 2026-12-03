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

const OVERTIME_REVIEW = new Set<BankLine["reason"]>(["pending_approval", "decision_outdated", "daily_limit_exceeded", "weekly_limit_exceeded", "no_category", "needs_review"]);

/** Lançamento que é hora extra do dia; saldo pago ou vencido do banco e movimento manual não contam. */
export function isOvertimeLine(line: BankLine) {
  if (line.nature === "payroll_overtime") return line.reason !== "payroll_settlement" && line.reason !== "credit_expired";
  if (line.nature === "bank_credit") return line.reason !== "manual_adjustment";
  return line.nature === "review" && OVERTIME_REVIEW.has(line.reason);
}
export const overtimeMinutes = (line: BankLine) => isOvertimeLine(line) ? sourceMinutes(line) : 0;

export type MonthDayRow = { date: string; worked: number; planned: number | null; reference: number | null;
  /** O que faz trabalhadas menos jornada virar o saldo do dia: tolerância, abono, falta descontada na folha. */
  adjust: number | null; extra: number; debit: number; balance: number | null; lines: BankLine[] };

export function monthLedger(review: Pick<MonthReview, "days" | "lines">) {
  const rows: MonthDayRow[] = review.days.map((day) => {
    const lines = review.lines.filter((item) => item.date === day.date).map((item) => item.line);
    const reference = day.referenceMinutes ?? 0;
    return { date: day.date, worked: day.workedMinutes, planned: day.plannedMinutes, reference: day.referenceMinutes,
      adjust: day.deltaMinutes === null ? null : day.deltaMinutes - day.workedMinutes + reference,
      extra: lines.reduce((total, line) => total + overtimeMinutes(line), 0),
      debit: lines.reduce((total, line) => total + (line.nature === "bank_debit" ? line.minutes : 0), 0),
      balance: day.deltaMinutes, lines };
  });
  const sum = (items: MonthDayRow[], value: (row: MonthDayRow) => number) => items.reduce((total, row) => total + value(row), 0);
  const computed = rows.filter((row) => row.balance !== null);
  const all = rows.flatMap((row) => row.lines);
  const minutes = (filter: (line: BankLine) => boolean, value: (line: BankLine) => number = (line) => line.minutes) =>
    all.reduce((total, line) => total + (filter(line) ? value(line) : 0), 0);
  const result = sum(computed, (row) => row.balance!);
  const payroll = minutes((line) => line.nature === "payroll_overtime" && isOvertimeLine(line));
  const open = minutes((line) => line.nature === "review" && isOvertimeLine(line));
  const factorBonus = minutes((line) => line.nature === "bank_credit", (line) => line.minutes - sourceMinutes(line));
  const bank = minutes((line) => line.nature === "bank_credit") - minutes((line) => line.nature === "bank_debit");
  return {
    rows,
    totals: { worked: sum(rows, (row) => row.worked), planned: sum(rows, (row) => row.planned ?? 0), reference: sum(rows, (row) => row.reference ?? 0),
      extra: sum(rows, (row) => row.extra), debit: sum(rows, (row) => row.debit) },
    /** Passo 1: trabalhadas − jornada + ajustes = o que sobrou ou faltou, só nos dias com cálculo. */
    result: { worked: sum(computed, (row) => row.worked), reference: sum(computed, (row) => row.reference ?? 0), adjust: sum(computed, (row) => row.adjust!), total: result,
      uncomputed: rows.length - computed.length, uncomputedWorked: sum(rows, (row) => row.balance === null ? row.worked : 0) },
    /** Passo 2: para onde vai. `other` fecha a conta quando há lançamento fora desses destinos, para ela nunca "bater" à força. */
    destination: { payroll, open, factorBonus, other: bank - (result - payroll - open + factorBonus), bank },
  };
}

/** Texto do pedido de confirmação: ela não escolhe nada, e avisa o que continua sem destino. */
export function confirmationMessage(review: Pick<MonthReview, "openMinutes">, duration: (minutes: number) => string) {
  const question = "Registrar que o banco e as extras deste mês foram revisados?";
  return review.openMinutes ? `${question} Atenção: ${duration(review.openMinutes)} continuam em conferência, sem destino na folha ou no banco.` : question;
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
