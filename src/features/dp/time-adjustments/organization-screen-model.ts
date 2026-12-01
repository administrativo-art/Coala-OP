/** Como a tela do fechamento nomeia e recorta as organizações que o servidor devolve. Puro. */
import type { ClosureOrganizationKey } from './closure-organization';
import type { OrganizationOverview, OrganizationSummary } from './organization-overview';

export const NO_ORGANIZATION_LABEL = 'Sem unidade financeira';

type Named = { id: string; name: string };

/** Mesmo nome que a tela já usa para agrupar: organização, a própria unidade sem organização, ou sem unidade. */
export function organizationLabel(key: ClosureOrganizationKey | string, units: ReadonlyArray<Named>, organizations: ReadonlyArray<Named>) {
  if (key === 'none') return NO_ORGANIZATION_LABEL;
  const id = key.slice(key.indexOf(':') + 1);
  const found = (key.startsWith('org:') ? organizations : units).find((item) => item.id === id);
  return found?.name ?? (key.startsWith('org:') ? 'Organização sem nome' : 'Unidade sem nome');
}

/** Nomes iguais ganham número, para a troca de organização não ficar ambígua. */
export function organizationOptions(overview: OrganizationOverview | null, label: (key: string) => string) {
  const used = new Map<string, number>();
  return (overview?.organizations ?? []).map((organization) => {
    const base = label(organization.key);
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    return { organization, label: count > 1 ? `${base} (${count})` : base };
  }).sort((left, right) => (left.organization.key === 'none' ? 1 : right.organization.key === 'none' ? -1 : left.label.localeCompare(right.label, 'pt-BR')));
}

/** "01/11 a 15/11, 20/11": os dias da pessoa na organização, em intervalos. */
export function daysLabel(days: ReadonlyArray<string>) {
  const short = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  const next = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const ranges: Array<[string, string]> = [];
  for (const date of [...days].sort()) {
    const last = ranges.at(-1);
    if (last && next(last[1]) === date) last[1] = date;
    else ranges.push([date, date]);
  }
  return ranges.map(([from, to]) => from === to ? short(from) : `${short(from)} a ${short(to)}`).join(', ');
}

export const organizationBlocked = (organization: OrganizationSummary, inconsistent: number) => Boolean(
  organization.pending.adjustments || organization.pending.absences || organization.pending.shiftSwaps || inconsistent);
