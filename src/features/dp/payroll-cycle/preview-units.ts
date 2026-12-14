import { validEmploymentHistory, type EmploymentHistory } from '@/features/dp/employment-reference/resolve';
import { maskCovers, monthDates } from '@/features/dp/time-adjustments/closure-organization-state';

type Part = { key: string; version: number; hash: string };
type Organization = { status?: string; version?: number; unitIds?: string[]; frozenDays?: Record<string, string> };

/** Resolve only the person's frozen days against the published fiscal employment periods, in memory. */
export function coveredPayrollUnits(history: EmploymentHistory, competence: string, uid: string, employerCnpj: string,
  parts: readonly Part[], organizations?: Record<string, Organization>): string[] | null {
  if (!validEmploymentHistory(history) || history.userId !== uid || !parts.length || parts.length > 16
    || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(competence)) return null;
  const dates = monthDates(competence), units = new Set<string>(), frozenDates = new Set<string>(); let covered = 0;
  for (const part of parts) {
    if (part.key !== 'whole' && !organizations) return null;
    const organization = part.key === 'whole' && !organizations ? null : organizations?.[part.key];
    if (organizations && (!organization || organization.status !== 'closed' || organization.version !== part.version
      || !Array.isArray(organization.unitIds) || !organization.unitIds.length
      || !/^[01]{31}$/.test(organization.frozenDays?.[uid] ?? ''))) return null;
    for (const date of dates) {
      if (organization && !maskCovers(organization.frozenDays?.[uid], date)) continue;
      if (frozenDates.has(date)) return null;
      frozenDates.add(date);
      const matches = history.periods.filter((period) => period.validFrom <= date && (!period.validTo || period.validTo >= date));
      if (matches.length > 1) return null;
      if (!matches.length) continue; // admission or departure mid-month; never invent a period.
      const period = matches[0];
      if (period.employer.cnpj !== employerCnpj || !period.unitIds.length
        || organization && period.unitIds.some((unit) => !organization.unitIds!.includes(unit))) return null;
      period.unitIds.forEach((unit) => units.add(unit)); covered++;
    }
  }
  return covered && units.size <= 16 ? [...units].sort() : null;
}
