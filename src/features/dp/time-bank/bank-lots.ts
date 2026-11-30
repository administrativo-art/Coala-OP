/**
 * De qual crédito saiu cada minuto do banco. Puro, calculado ao montar o extrato; não muda apuração gravada.
 *
 * Regras (30/11/2026, CLT art. 59 §2º como regra geral): o débito consome os créditos mais antigos; crédito que chega
 * com saldo negativo paga primeiro a dívida e não vira hora a vencer ou a pagar. Quando o banco vira pagamento, cada
 * parcela leva a faixa do crédito de origem. Origem desconhecida fica sem faixa: crédito sem percentual (ex.: ajuste
 * manual), percentual abaixo do mínimo de 50% ou histórico incompleto (mês anterior que ainda deveria ser apurado).
 */
import type { BankLine, BankStatementLine } from './core';

export type BankOrigin = { ratePercent: number; factor: number; categoryId?: string };
export type BankExpiry = { days: number; destination: 'payroll' | 'review'; cutoff: string };

type Lot = { expires: string | null; remaining: number; reported: boolean; origin: BankOrigin | null };
type Portion = { minutes: number; origin: BankOrigin | null };

/** Adicional mínimo da hora extra (CF art. 7º, XVI): faixa abaixo disso não vira quantidade calculada. */
const MINIMUM_RATE_PERCENT = 50;
const originOf = (line: BankLine): BankOrigin | null => line.ratePercent === undefined || line.ratePercent < MINIMUM_RATE_PERCENT ? null
  : { ratePercent: line.ratePercent, factor: line.factor ?? 1, ...(line.categoryId ? { categoryId: line.categoryId } : {}) };

function expiresOn(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Junta as parcelas de mesma faixa e fator; a sem origem fica por último. */
function grouped(portions: Portion[]) {
  const groups = new Map<string, Portion>();
  for (const portion of portions) {
    const key = JSON.stringify(portion.origin ? [portion.origin.ratePercent, portion.origin.factor, portion.origin.categoryId ?? null] : null);
    const current = groups.get(key);
    if (current) current.minutes += portion.minutes; else groups.set(key, { ...portion });
  }
  return [...groups.values()].sort((left, right) => Number(!left.origin) - Number(!right.origin));
}

const paymentLines = (item: BankStatementLine, portions: Portion[]): BankStatementLine[] => grouped(portions)
  .map(({ minutes, origin }) => ({ ...item, line: { ...item.line, minutes, ...(origin ? { origin } : {}) } }));

/**
 * Recebe os lançamentos em ordem de data. Devolve os mesmos, com o pagamento do banco repartido por faixa de origem e,
 * quando há validade, os lançamentos de crédito vencido.
 */
export function walkBankLots(lines: BankStatementLine[], expiry: BankExpiry | null, gaps: string[] = []): BankStatementLine[] {
  /** Com um mês faltando até a data, não dá para afirmar de qual crédito a hora saiu. */
  const trusted = (date: string, portions: Portion[]) => gaps.some((competence) => competence <= date.slice(0, 7))
    ? portions.map((portion) => ({ minutes: portion.minutes, origin: null })) : portions;
  const lots: Lot[] = [];
  const payments: Array<{ total: number; portions: Portion[] }> = [];
  const result: BankStatementLine[] = [];
  const expired: BankStatementLine[] = [];
  let debt = 0;
  const expireBefore = (date: string) => {
    if (!expiry) return;
    for (const lot of lots.filter((item) => item.remaining > 0 && !item.reported && item.expires! < date)) {
      const stamp = { date: lot.expires!, competence: lot.expires!.slice(0, 7), closureVersion: 0 };
      if (expiry.destination === 'payroll') {
        expired.push({ ...stamp, line: { nature: 'bank_debit', minutes: lot.remaining, reason: 'credit_expired' } });
        expired.push(...paymentLines({ ...stamp, line: { nature: 'payroll_overtime', minutes: lot.remaining, reason: 'credit_expired' } },
          trusted(stamp.date, [{ minutes: lot.remaining, origin: lot.origin }])));
        lot.remaining = 0;
      } else expired.push({ ...stamp, line: { nature: 'review', minutes: lot.remaining, reason: 'credit_expired' } });
      lot.reported = true;
    }
  };
  for (const item of lines) {
    expireBefore(item.date);
    const { line } = item;
    if (line.nature === 'bank_credit') {
      const absorbed = Math.min(debt, line.minutes);
      debt -= absorbed;
      if (line.minutes > absorbed) lots.push({ expires: expiry ? expiresOn(item.date, expiry.days) : null, remaining: line.minutes - absorbed, reported: false, origin: originOf(line) });
    }
    if (line.nature === 'bank_debit') {
      let pending = line.minutes;
      const portions: Portion[] = [];
      for (const lot of lots) {
        const used = Math.min(lot.remaining, pending);
        if (!used) continue;
        lot.remaining -= used; pending -= used; portions.push({ minutes: used, origin: lot.origin });
        if (!pending) break;
      }
      debt += pending;
      if (pending) portions.push({ minutes: pending, origin: null });
      if (line.reason === 'payroll_settlement') payments.push({ total: line.minutes, portions });
    }
    // O pagamento lançado pelo DP vem depois do débito que o gerou, no mesmo valor.
    if (line.nature === 'payroll_overtime' && line.reason === 'payroll_settlement' && line.ratePercent === undefined) {
      const index = payments.findIndex((payment) => payment.total === line.minutes);
      if (index >= 0) { result.push(...paymentLines(item, trusted(item.date, payments.splice(index, 1)[0].portions))); continue; }
    }
    result.push(item);
  }
  if (!expiry) return result;
  expireBefore(expiry.cutoff);
  return [...result, ...expired].sort((left, right) => left.date.localeCompare(right.date));
}
