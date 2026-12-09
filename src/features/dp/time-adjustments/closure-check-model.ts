import type { BankStatementLine } from "@/features/dp/time-bank/core";
import type { ClosurePerson } from "./closure-core";

/** O que a trilha da pessoa e a conferência da organização dizem sobre travas e totais, num lugar só. */

const OPEN_ABSENCE = ["submitted", "in_review", "adjustments_requested"];

/** Pedidos sem decisão nos dias que serão fechados (`ownDays` ausente = o mês todo). */
export function openRequestCount(person: ClosurePerson, ownDays?: ReadonlySet<string>) {
  const mine = (date: string) => !ownDays || ownDays.has(date);
  return person.adjustments.filter((item) => item.status === "in_review" && mine(item.workDate)).length
    + person.absences.filter((item) => OPEN_ABSENCE.includes(item.status)
      && (!ownDays || [...ownDays].some((date) => date >= item.startDate && date <= item.endDate))).length
    + person.shiftSwaps.filter((item) => (item.status === "pending" || item.status === "awaiting_dp") && mine(item.date)).length;
}

export function unconfirmedAbsenceCount(person: ClosurePerson, ownDays?: ReadonlySet<string>) {
  return person.absences.filter((item) => item.automatic && item.approval === "automatic_timeout" && (!ownDays || ownDays.has(item.startDate))).length;
}

/** Só o que o servidor certamente recusa. */
export function closeBlockers({ returned, requests, absences, overtime }: { returned: number; requests: number; absences: number; overtime: number }) {
  return [
    returned ? `${returned} ${returned === 1 ? "dia devolvido em aberto" : "dias devolvidos em aberto"} (etapa 1).` : null,
    requests ? `${requests} ${requests === 1 ? "pedido sem decisão" : "pedidos sem decisão"} (etapa 1).` : null,
    absences ? "Confirme ou abone as faltas automáticas na etapa 1." : null,
    overtime ? `${overtime} ${overtime === 1 ? "dia" : "dias"} de hora extra sem destino (etapa 2).` : null,
  ].filter((item): item is string => item !== null);
}

/** Totais dos lançamentos do mês: o que vai à folha e o que vai ao banco. */
export function monthTotals(lines: Array<{ line: BankStatementLine["line"] }>) {
  const sum = (filter: (line: BankStatementLine["line"]) => boolean) => lines.reduce((total, { line }) => filter(line) ? total + line.minutes : total, 0);
  const fromBank = (line: BankStatementLine["line"]) => line.reason === "payroll_settlement" || line.reason === "credit_expired";
  const rates = new Map<number, number>();
  for (const { line } of lines) if (line.nature === "payroll_overtime" && !fromBank(line)) rates.set(line.ratePercent ?? 0, (rates.get(line.ratePercent ?? 0) ?? 0) + line.minutes);
  return {
    payrollByRate: [...rates].sort(([left], [right]) => left - right),
    payrollOvertime: sum((line) => line.nature === "payroll_overtime" && !fromBank(line)),
    bankPaid: sum((line) => line.nature === "payroll_overtime" && fromBank(line)),
    discount: sum((line) => line.nature === "payroll_discount"),
    credit: sum((line) => line.nature === "bank_credit"),
    debit: sum((line) => line.nature === "bank_debit"),
    review: sum((line) => line.nature === "review"),
  };
}
