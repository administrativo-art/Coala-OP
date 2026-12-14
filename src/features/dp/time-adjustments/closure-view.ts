/**
 * "Qual é o fechamento desta pessoa?" e "qual é o desta organização?", no formato do registro do fechamento geral.
 * Quem consome a versão fechada usa estas visões em vez de ler `status` e `version` do documento. No fechamento
 * geral, e em competência sem organização, devolvem o próprio documento. Puro.
 */
import type { ClosureOrganizationKey } from './closure-organization';

type Entry = {
  status?: unknown; version?: unknown; manifestHash?: unknown; closedAt?: unknown; closedBy?: unknown; clockSource?: unknown;
  peopleCount?: unknown; participation?: unknown; reopenings?: unknown; finalization?: unknown; unitIds?: unknown;
};
type Completion = { version?: unknown; parts?: Record<string, unknown> } | null | undefined;
type Document = { status?: unknown; organizations?: Record<string, Entry | undefined>; completions?: Record<string, Completion> };

const entryView = <T extends object>(document: T, key: string, entry: Entry, status: unknown): T => ({
  ...document, status, version: entry.version, manifestHash: entry.manifestHash, closedAt: entry.closedAt, closedBy: entry.closedBy,
  clockSource: entry.clockSource, peopleCount: entry.peopleCount, participation: entry.participation ?? null,
  reopenings: entry.reopenings ?? [], finalization: entry.finalization ?? null, organizationKey: key, unitIds: entry.unitIds ?? [],
});

/**
 * No modo por organização, a pessoa só tem resultado no mês quando todas as partes dela estão fechadas: a visão é a da
 * organização que a completou, com a versão dela. Antes disso, o documento volta como está (aberto).
 */
export function personClosureView<T extends object>(document: T | undefined, uid: string): T | undefined {
  const found = document as (T & Document) | undefined;
  if (!found || found.status === 'closed' || !found.organizations) return document;
  const completion = found.completions?.[uid];
  if (!completion) return document;
  const own = Object.entries(found.organizations).find(([, entry]) => entry?.status === 'closed' && entry.version === completion.version);
  return own ? entryView(document!, own[0], own[1]!, 'closed') : document;
}

/** A competência foi fechada por organização (mesmo que alguma esteja reaberta). */
export const usesOrganizations = (document: object | undefined) =>
  Boolean((document as Document | undefined)?.organizations && Object.keys((document as Document).organizations!).length);

/** Visão de uma organização, para o que é da equipe dela (resumo, fechamento geral, apuração). */
export function organizationClosureView<T extends object>(document: T | undefined, key: ClosureOrganizationKey | string): T | undefined {
  const organizations = (document as (T & Document) | undefined)?.organizations;
  // Só chave gravada no documento: nomes herdados do objeto não são organização.
  const entry = organizations && Object.prototype.hasOwnProperty.call(organizations, key) ? organizations[key] : undefined;
  return document && entry ? entryView(document, key, entry, entry.status) : undefined;
}

/** Versão que completou cada pessoa do modo por organização. */
export function completedPeople(document: object | undefined): Array<{ uid: string; version: number }> {
  return Object.entries((document as Document | undefined)?.completions ?? {}).flatMap(([uid, completion]) =>
    typeof completion?.version === 'number' ? [{ uid, version: completion.version }] : []);
}
