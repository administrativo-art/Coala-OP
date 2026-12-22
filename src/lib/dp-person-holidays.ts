/**
 * Feriados de uma pessoa num mês, pelo calendário das escalas dela, e não pela soma de todas as escalas.
 * No dia com turno vale o calendário da escala do turno; no dia sem turno, os das outras escalas da pessoa
 * no mês. Sem nenhuma referência própria, só conta o que é feriado em todos os calendários do mês.
 */
export function personHolidays(
  holidaysByCalendar: ReadonlyMap<string, ReadonlySet<string>>,
  calendarBySchedule: ReadonlyMap<string, string>,
  shifts: ReadonlyArray<{ date: string; scheduleId?: string }>,
) {
  const all = [...holidaysByCalendar.values()];
  if (!all.length) return [];
  const calendarsOf = (items: typeof shifts) => [...new Set(items.flatMap((shift) => {
    const calendar = shift.scheduleId ? calendarBySchedule.get(shift.scheduleId) : undefined;
    return calendar && holidaysByCalendar.has(calendar) ? [calendar] : [];
  }))];
  const own = calendarsOf(shifts);
  const byDate = new Map<string, Array<(typeof shifts)[number]>>();
  for (const shift of shifts) byDate.set(shift.date, [...(byDate.get(shift.date) ?? []), shift]);
  return [...new Set(all.flatMap((dates) => [...dates]))].filter((date) => {
    const day = calendarsOf(byDate.get(date) ?? []);
    const applicable = day.length ? day : own;
    return applicable.length
      ? applicable.some((calendar) => holidaysByCalendar.get(calendar)!.has(date))
      : all.every((dates) => dates.has(date));
  }).sort();
}
