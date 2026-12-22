/**
 * Vínculo entre calendário de feriados e organização. Fica só no calendário
 * (`organizationIds`); a tela da organização lê e altera o mesmo campo.
 * Cada organização tem no máximo um calendário por ano.
 */
export type LinkableCalendar = {
  id: string;
  name: string;
  year: number | string;
  state?: string;
  city?: string;
  organizationIds?: string[];
};

type UnitRef = { organizationId?: string | null; groupId?: string | null };
type GroupRef = { id: string; organizationId?: string | null };

/** Mesma precedência da estrutura de unidades: a organização do grupo vale antes da unidade. */
export function unitOrganizationId(unit: UnitRef | null | undefined, groups: readonly GroupRef[]) {
  if (!unit) return undefined;
  const group = unit.groupId ? groups.find((item) => item.id === unit.groupId) : undefined;
  return group?.organizationId || unit.organizationId || undefined;
}

export function organizationCalendar<T extends LinkableCalendar>(
  calendars: readonly T[], organizationId: string | undefined, year: number | string,
): T | undefined {
  if (!organizationId) return undefined;
  return calendars.find((calendar) => Number(calendar.year) === Number(year)
    && calendar.organizationIds?.includes(organizationId));
}

/**
 * Gravações necessárias para o calendário passar a valer para `organizationIds`:
 * ele recebe a lista e os demais do mesmo ano a perdem. `year` vai sempre como número
 * porque calendários antigos o guardam como texto e as regras exigem inteiro.
 */
export function planCalendarLinks(
  calendars: readonly LinkableCalendar[], calendarId: string, organizationIds: readonly string[], year: number | string,
) {
  const linked = [...new Set(organizationIds)];
  const others = calendars
    .filter((calendar) => calendar.id !== calendarId && Number(calendar.year) === Number(year)
      && calendar.organizationIds?.some((id) => linked.includes(id)))
    .map((calendar) => ({
      id: calendar.id,
      organizationIds: (calendar.organizationIds ?? []).filter((id) => !linked.includes(id)),
      year: Number(calendar.year),
    }));
  return [{ id: calendarId, organizationIds: linked, year: Number(year) }, ...others];
}

export function calendarLocation(calendar: Pick<LinkableCalendar, 'state' | 'city'>) {
  return [calendar.state, calendar.city].filter(Boolean).join(' · ') || 'Nacional';
}
