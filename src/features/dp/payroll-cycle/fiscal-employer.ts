import { validEmploymentHistory, type EmploymentHistory } from '@/features/dp/employment-reference/resolve';

export type FiscalEmployerCheck =
  | { status: 'matched'; historyId: string; revision: number; employerCnpj: string; employerUnitId: string; intervals: Array<{ from: string; to: string }> }
  | { status: 'missing_period' | 'mismatch' | 'segregation_required' | 'invalid_history' };

/** Uses the fiscal employment periods, never the first/last clock mark or today's employee registration. */
export function checkFiscalEmployerForCompetence(history: EmploymentHistory | null, competence: string, expectedCnpj: string): FiscalEmployerCheck {
  if (!history || !validEmploymentHistory(history) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)
    || !/^\d{14}$/.test(expectedCnpj)) return { status: 'invalid_history' };
  const first = `${competence}-01`;
  const last = `${competence}-${String(new Date(Date.UTC(Number(competence.slice(0, 4)), Number(competence.slice(5)), 0)).getUTCDate()).padStart(2, '0')}`;
  const relevant = history.periods.filter((period) => period.validFrom <= last && (!period.validTo || period.validTo >= first))
    .map((period) => ({ period, from: period.validFrom > first ? period.validFrom : first,
      to: period.validTo && period.validTo < last ? period.validTo : last }));
  if (!relevant.length) return { status: 'missing_period' };
  const fiscalEmployers = new Set(relevant.map(({ period }) => `${period.employerUnitId}:${period.employer.cnpj}`));
  if (fiscalEmployers.size > 1) return { status: 'segregation_required' };
  if (relevant.some(({ period }) => period.employer.cnpj !== expectedCnpj)) return { status: 'mismatch' };
  return { status: 'matched', historyId: history.historyId, revision: history.revision,
    employerCnpj: expectedCnpj, employerUnitId: relevant[0].period.employerUnitId,
    intervals: relevant.map(({ from, to }) => ({ from, to })) };
}
