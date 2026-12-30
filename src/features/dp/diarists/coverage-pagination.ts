import type { DiaristCoverage } from './types';

export const SCHEDULE_COVERAGE_PAGES_PER_ACTION = 5;

export type CoveragePosition = { cursor: string | null; visited: ReadonlySet<string> };
export const FIRST_COVERAGE_POSITION: CoveragePosition = { cursor: null, visited: new Set() };

export function nextCoveragePosition(current: CoveragePosition, nextCursor: string | null): CoveragePosition | null {
  if (nextCursor === null) return null;
  const visited = new Set(current.visited);
  if (current.cursor !== null) visited.add(current.cursor);
  if (visited.has(nextCursor)) throw new Error('Não foi possível continuar a leitura.');
  return { cursor: nextCursor, visited };
}

export type ScheduleCoveragePages = {
  items: DiaristCoverage[];
  next: CoveragePosition | null;
  error?: true;
};

export function scheduleCoveragePageIds(ids: string[], pages: ReadonlyMap<string, ScheduleCoveragePages>, retry: boolean) {
  const pending = retry ? ids.filter(id => pages.get(id)?.error) : [
    ...ids.filter(id => !pages.has(id)),
    ...ids.filter(id => {
      const page = pages.get(id);
      return page?.next && !page.error;
    }),
  ];
  return pending.slice(0, SCHEDULE_COVERAGE_PAGES_PER_ACTION);
}

export function isScheduleCoverageComplete(page: ScheduleCoveragePages | undefined) {
  return Boolean(page && page.next === null && !page.error);
}

export function mergeScheduleCoverages(existing: DiaristCoverage[], incoming: DiaristCoverage[]) {
  const merged = new Map(existing.map(item => [item.id, item]));
  for (const item of incoming) {
    const previous = merged.get(item.id);
    if (!previous || item.version >= previous.version) merged.set(item.id, item);
  }
  return [...merged.values()];
}
