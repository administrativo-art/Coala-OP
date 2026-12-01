/**
 * Estado do fechamento por organização dentro do documento da competência, e a decisão "este dia está travado?".
 * Puro. O que foi congelado no fechamento (máscara de dias) vale mais que o cadastro atual, porque a ligação
 * unidade→organização não tem data. Sem como saber a organização, trava se houver alguma fechando ou fechada.
 */
import type { ClosureOrganizationKey } from './closure-organization';

/** Um caractere por dia do mês (posição 0 = dia 1): `1` = dia congelado por aquela organização. */
export type ClosureDayMask = string;
export type FrozenDays = Record<string, ClosureDayMask>;

/** `closing` só existe na trava do REP-P; o documento do RH muda de estado numa transação só. */
export type OrganizationLockEntry = { status: 'closing' | 'closed' | 'open'; version?: number | null; frozenDays?: FrozenDays;
  /** Dias de quem é da organização mas ficou fora da equipe: travam sem ter parte na versão. */
  lockedDays?: FrozenDays };
export type OrganizationEntries = Partial<Record<string, OrganizationLockEntry>>;

export function dayMask(dates: ReadonlyArray<string>): ClosureDayMask {
  const days = new Set(dates.map((date) => Number(date.slice(8, 10))));
  return Array.from({ length: 31 }, (_, index) => days.has(index + 1) ? '1' : '0').join('');
}

export const maskCovers = (mask: ClosureDayMask | undefined, date: string) => mask?.[Number(date.slice(8, 10)) - 1] === '1';

/** Todos os dias civis do mês `AAAA-MM`. */
export function monthDates(competence: string): string[] {
  const last = new Date(Date.UTC(Number(competence.slice(0, 4)), Number(competence.slice(5, 7)), 0)).getUTCDate();
  return Array.from({ length: last }, (_, index) => `${competence}-${String(index + 1).padStart(2, '0')}`);
}

const locking = (entry: OrganizationLockEntry | undefined) => entry?.status === 'closed' || entry?.status === 'closing';

export const hasOrganizationEntries = (entries: OrganizationEntries | undefined | null) => Boolean(entries && Object.keys(entries).length);
export const hasLockingOrganization = (entries: OrganizationEntries | undefined | null) => Object.values(entries ?? {}).some(locking);

/**
 * Trava de um dia pelas organizações. `organization` é a atual da pessoa naquela data; `undefined` quando não foi
 * possível ou não foi tentado resolver. Devolve a entrada que trava, ou `null`.
 */
export function organizationLockOn(entries: OrganizationEntries | undefined | null, uid: string, date: string,
  organization: ClosureOrganizationKey | undefined): OrganizationLockEntry | null {
  const all = Object.values(entries ?? {}).filter((entry): entry is OrganizationLockEntry => locking(entry));
  if (!all.length) return null;
  const frozen = all.find((entry) => maskCovers(entry.frozenDays?.[uid], date) || maskCovers(entry.lockedDays?.[uid], date));
  if (frozen) return frozen;
  if (organization === undefined) return all[0];
  const own = entries?.[organization];
  return locking(own) ? own! : null;
}

export type ClosureLockDocument = { status?: unknown; version?: unknown; organizations?: OrganizationEntries };

/**
 * Estado da pessoa num conjunto de dias do mesmo mês. Travado se qualquer um dos dias estiver. A versão é a gravada:
 * do fechamento geral, da organização que trava (a maior, se houver mais de uma) ou, aberto, da organização da pessoa.
 */
export function personDaysLock(document: ClosureLockDocument, uid: string, dates: ReadonlyArray<string>,
  organizationOn: (date: string) => ClosureOrganizationKey | undefined): { closed: boolean; version: unknown } {
  if (document.status === 'closed') return { closed: true, version: document.version };
  const entries = document.organizations;
  if (!hasOrganizationEntries(entries)) return { closed: false, version: document.version };
  const locks = dates.map((date) => organizationLockOn(entries, uid, date, organizationOn(date)))
    .filter((entry): entry is OrganizationLockEntry => entry !== null);
  if (locks.length) return { closed: true, version: Math.max(...locks.map((entry) => Number(entry.version ?? 0))) };
  // Depois de reabrir, vale a última versão que congelou os dias, como no fechamento geral reaberto. As máscaras
  // ficam guardadas, e por isso não dependem de ler o cadastro; sem máscara, vale a organização da pessoa.
  const versions = (values: Array<number | null | undefined>) => values.filter((version): version is number => typeof version === 'number');
  const frozen = versions(Object.values(entries!).filter((entry) => dates.some((date) =>
    maskCovers(entry?.frozenDays?.[uid], date) || maskCovers(entry?.lockedDays?.[uid], date))).map((entry) => entry!.version));
  const own = frozen.length ? frozen : versions(dates.map((date) => organizationOn(date)).map((key) => key ? entries![key]?.version : undefined));
  return { closed: false, version: own.length ? Math.max(...own) : document.version };
}
