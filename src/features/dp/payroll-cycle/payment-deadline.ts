/**
 * Prazo legal do salário: 5º dia útil do mês seguinte à competência (CLT, art. 459, §1º).
 * Pela Instrução Normativa MTE 1/1989 o sábado conta como dia útil; domingos e feriados não contam.
 * Feriados vêm do calendário da regional (nacionais, estaduais e municipais). Feriado ausente só
 * antecipa o prazo, nunca o atrasa, então a falta de calendário é segura.
 */
const COMPETENCE = /^(20\d{2})-(0[1-9]|1[0-2])$/;
const BUSINESS_DAY_LIMIT = 5;

export function paymentMonth(competence: string) {
  const match = COMPETENCE.exec(competence);
  if (!match) throw new Error('Competência inválida.');
  const year = Number(match[1]), month = Number(match[2]);
  return month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
}

/** Datas civis AAAA-MM-DD; `holidays` aceita só datas bem formadas. */
export function payrollPaymentDeadline(competence: string, holidays: Iterable<string> = []) {
  const { year, month } = paymentMonth(competence);
  const skip = new Set(holidays);
  let counted = 0;
  for (let day = 1; day <= 31; day += 1) {
    const date = new Date(Date.UTC(year, month - 1, day, 12));
    if (date.getUTCMonth() !== month - 1) break;
    if (date.getUTCDay() === 0) continue;
    const iso = date.toISOString().slice(0, 10);
    if (skip.has(iso)) continue;
    counted += 1;
    if (counted === BUSINESS_DAY_LIMIT) return iso;
  }
  throw new Error('Prazo de pagamento fora do mês.');
}
