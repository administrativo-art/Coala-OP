export const kioskSkillWeights: Record<string, number> = {
  'quiosque-pratica-atendimento': 25,
  'quiosque-pratica-vendas': 20,
  'quiosque-pratica-servir': 15,
  'quiosque-pratica-limpeza': 10,
  'quiosque-pratica-abastecer': 10,
};
export const periodKey = 'quiosque-periodos-relevantes';
export type RelevantPeriod = { work: string; start: string; end: string };
export function hasKioskRubric(questions: readonly { id: string }[]) {
  return Object.keys(kioskSkillWeights).every(id => questions.some(q => q.id === id));
}

export function readRelevantPeriods(input: unknown, asOf: string): RelevantPeriod[] | undefined {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length > 100) throw new Error('Revise a lista de períodos.');
  const month = /^\d{4}-(0[1-9]|1[0-2])$/;
  return input.map(row => {
    if (!row || typeof row.work !== 'string' || !row.work.trim() || row.work.length > 160 ||
        typeof row.start !== 'string' || typeof row.end !== 'string' ||
        !month.test(row.start) || !month.test(row.end) || row.start > row.end || row.end > asOf.slice(0, 7)) {
      throw new Error('Informe o trabalho e um período válido até o mês atual.');
    }
    return { work: row.work.trim(), start: row.start, end: row.end };
  });
}

function monthIndex(value: string) {
  return Number(value.slice(0, 4)) * 12 + Number(value.slice(5));
}

export function evaluateDuration(periods: RelevantPeriod[] | undefined) {
  const ranges = (periods ?? []).map(row => [monthIndex(row.start), monthIndex(row.end)])
    .sort((a, b) => a[0] - b[0]);
  let months = 0;
  let previousEnd = -1;
  for (const [start, end] of ranges) {
    months += Math.max(0, end - Math.max(start, previousEnd + 1) + 1);
    previousEnd = Math.max(previousEnd, end);
  }
  const points = Math.round((Math.min(months, 12) + Math.min(Math.max(months - 12, 0), 24) / 3) * 100) / 100;
  return { months, points, pending: periods === undefined };
}
