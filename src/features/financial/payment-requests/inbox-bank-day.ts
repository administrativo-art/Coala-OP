/** FEBRABAN, calendário bancário nacional de 2026 (publicado em 13/01/2026).
 * https://portal.febraban.org.br/noticia/4413/en-us
 * 31/12 tem expediente especial; não há prova aqui de compensação nesse dia.
 * Outros anos e essa fronteira são desconhecidos para a exceção.
 */
const holidays2026 = new Set([
  "2026-01-01", "2026-02-16", "2026-02-17", "2026-04-03", "2026-04-21",
  "2026-05-01", "2026-06-04", "2026-09-07", "2026-10-12", "2026-11-02",
  "2026-11-15", "2026-11-20", "2026-12-25",
]);

function utcDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day ? date : null;
}

function bankDay(value: string): boolean | null {
  const date = utcDay(value);
  if (!date || date.getUTCFullYear() !== 2026 || value === "2026-12-31") return null;
  return date.getUTCDay() !== 0 && date.getUTCDay() !== 6 && !holidays2026.has(value);
}

function eligibleBarcode(code: string, fiscalIdentity: unknown): boolean {
  if (fiscalIdentity != null) return false;
  if (!/^\d{44}$|^\d{46}$|^\d{47}$|^\d{48}$/.test(code)) return false;
  // Arrecadação: água, energia e telecomunicações. Segmento 5 é guia pública.
  return code[0] !== "8" || ["2", "3", "4"].includes(code[1]);
}

/** Apenas a data imediatamente seguinte de compensação comprovada ganha a exceção. */
export function isFirstBankDayAfterNonBusinessDueDate(input: {
  dueDate: string;
  scheduledFor: string;
  code: string;
  fiscalIdentity?: unknown;
}): boolean {
  const due = utcDay(input.dueDate);
  if (!due || !utcDay(input.scheduledFor)
    || input.scheduledFor <= input.dueDate
    || bankDay(input.dueDate) !== false
    || !eligibleBarcode(input.code, input.fiscalIdentity)) return false;
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = new Date(due.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    const state = bankDay(candidate);
    if (state == null) return false;
    if (state) return candidate === input.scheduledFor;
  }
  return false;
}

export function inboxBarcodeDateAllowed(input: {
  dueDate: string;
  scheduledFor: string;
  today: string;
  code: string;
  fiscalIdentity?: unknown;
}): boolean {
  if (!utcDay(input.dueDate) || !utcDay(input.scheduledFor)
    || input.scheduledFor < input.today) return false;
  if (input.scheduledFor <= input.dueDate) return true;
  // A cobrança já vencida segue o fluxo histórico de revisão de encargos.
  if (input.dueDate < input.today) return true;
  return isFirstBankDayAfterNonBusinessDueDate(input);
}
