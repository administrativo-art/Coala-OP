/** Partes de uma pessoa no fechamento por organização: o recorte dos dias de uma e a reunião do mês. Puro. */
import type { ClosurePerson } from './closure-core';
import { maskCovers, monthDates, type ClosureDayMask } from './closure-organization-state';

/** O que a versão grava além da declaração, quando há alerta liberado. */
export type FrozenPersonPart = ClosurePerson & { appliedAlertReviews?: string[]; breakReviewDates?: string[] };

/**
 * Registro da pessoa numa versão por organização. Quem teve o mês inteiro nela fica igual ao fechamento geral.
 * `partial`: ainda falta outra organização. `completes`: este registro reúne o mês, e `part` guarda só o desta.
 */
export type OrganizationPersonRecord = FrozenPersonPart & { partial?: true; completes?: true; part?: FrozenPersonPart };

/** Pedido fica inteiro na parte que ele toca: a ausência que cruza a troca aparece nas duas. */
export function personPart(person: ClosurePerson, mask: ClosureDayMask, competence: string): ClosurePerson {
  const days = monthDates(competence).filter((date) => maskCovers(mask, date));
  const decisions = Object.fromEntries(Object.entries(person.overtimeDecisions ?? {}).filter(([date]) => days.includes(date)));
  const { overtimeDecisions: _all, ...rest } = person;
  return {
    ...rest,
    adjustments: person.adjustments.filter((item) => days.includes(item.workDate)),
    absences: person.absences.filter((item) => days.some((date) => item.startDate <= date && item.endDate >= date)),
    shiftSwaps: person.shiftSwaps.filter((item) => days.includes(item.date)),
    ...(Object.keys(decisions).length ? { overtimeDecisions: decisions } : {}),
  };
}

const byId = <T extends { id: string }>(lists: T[][]) => [...new Map(lists.flat().map((item) => [item.id, item])).values()];

/** Reúne o mês a partir das partes congeladas, da mais antiga para a que completou. Pedido repetido entra uma vez. */
export function mergePersonParts(parts: ReadonlyArray<FrozenPersonPart>): FrozenPersonPart {
  const last = parts[parts.length - 1];
  const decisions = Object.assign({}, ...parts.map((part) => part.overtimeDecisions ?? {})) as NonNullable<ClosurePerson['overtimeDecisions']>;
  const union = (values: Array<string[] | undefined>) => [...new Set(values.flatMap((value) => value ?? []))].sort();
  const reviews = union(parts.map((part) => part.appliedAlertReviews));
  const breaks = union(parts.map((part) => part.breakReviewDates));
  const { overtimeDecisions: _decisions, appliedAlertReviews: _reviews, breakReviewDates: _breaks, ...base } = last;
  return {
    ...base,
    ...(parts.some((part) => part.breakChoices) ? { breakChoices: Object.assign({}, ...parts.map((part) => part.breakChoices)) } : {}),
    adjustments: byId(parts.map((part) => part.adjustments)).sort((a, b) => a.workDate.localeCompare(b.workDate) || a.id.localeCompare(b.id)),
    absences: byId(parts.map((part) => part.absences)).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id)),
    shiftSwaps: byId(parts.map((part) => part.shiftSwaps)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    ...(Object.keys(decisions).length ? { overtimeDecisions: decisions } : {}),
    ...(reviews.length ? { appliedAlertReviews: reviews } : {}),
    ...(breaks.length ? { breakReviewDates: breaks } : {}),
  };
}
