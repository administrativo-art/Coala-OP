'use client';

import { useEffect, useMemo, useState } from 'react';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { diaristCoverageUrl, diaristPageUrl } from './client';
import {
  FIRST_COVERAGE_POSITION, isScheduleCoverageComplete, mergeScheduleCoverages,
  nextCoveragePosition, scheduleCoveragePageIds, type ScheduleCoveragePages,
} from './coverage-pagination';
import type { DiaristCoverage, DiaristCoveragesResult } from './types';

type PageAction = { key: string; pages: ReadonlyMap<string, ScheduleCoveragePages>; retry: boolean };
type PageResult = { id: string; error: true } | { id: string; items: DiaristCoverage[]; next: ScheduleCoveragePages['next'] };
type Load = { key: string; action: PageAction | null; pages: ReadonlyMap<string, ScheduleCoveragePages> };

const emptyPages: ReadonlyMap<string, ScheduleCoveragePages> = new Map();
const firstPage: ScheduleCoveragePages = { items: [], next: FIRST_COVERAGE_POSITION };

export function useScheduleDiaristCoverages(key: string) {
  const api = useAuthenticatedApi();
  const [action, setAction] = useState<PageAction | null>(null);
  const [load, setLoad] = useState<Load | null>(null);
  const [changes, setChanges] = useState<{ key: string; bySchedule: Map<string, DiaristCoverage[]> } | null>(null);
  const currentAction = action?.key === key ? action : null;
  const currentLoad = load?.key === key ? load : null;
  const pages = currentLoad?.pages ?? emptyPages;
  const ids = useMemo(() => JSON.parse(key) as string[], [key]);
  const loading = ids.length > 0 && (!currentLoad || currentLoad.action !== currentAction);
  const incomplete = ids.some(id => !isScheduleCoverageComplete(pages.get(id)));
  const failed = ids.some(id => pages.get(id)?.error);
  const hasMore = scheduleCoveragePageIds(ids, pages, false).length > 0;
  const coverages = useMemo(() => ids.flatMap(id => mergeScheduleCoverages(
    pages.get(id)?.items ?? [], changes?.key === key ? changes.bySchedule.get(id) ?? [] : [],
  )), [changes, ids, key, pages]);

  useEffect(() => {
    const idsToRead = scheduleCoveragePageIds(
      JSON.parse(key) as string[], currentAction?.pages ?? emptyPages, currentAction?.retry ?? false,
    );
    if (idsToRead.length === 0) return;
    const request = new AbortController();
    void Promise.all(idsToRead.map(async (id): Promise<PageResult> => {
      const page = currentAction?.pages.get(id) ?? firstPage;
      const position = page.next ?? FIRST_COVERAGE_POSITION;
      try {
        const result = await api<DiaristCoveragesResult>(diaristPageUrl(diaristCoverageUrl(id), position.cursor), { signal: request.signal });
        return { id, items: result.coverages, next: nextCoveragePosition(position, result.nextCursor) };
      } catch {
        return { id, error: true as const };
      }
    })).then(results => {
      if (request.signal.aborted) return;
      setLoad(previous => {
        const pages = new Map(previous?.key === key ? previous.pages : currentAction?.pages);
        for (const result of results) {
          const page = pages.get(result.id) ?? firstPage;
          pages.set(result.id, 'error' in result
            ? { ...page, error: true }
            : { items: mergeScheduleCoverages(page.items, result.items), next: result.next });
        }
        return { key, action: currentAction, pages };
      });
    });
    return () => request.abort();
  }, [api, currentAction, key]);

  function loadMore(retry = false) {
    if (!loading && scheduleCoveragePageIds(ids, pages, retry).length) setAction({ key, pages, retry });
  }

  function applyChanges(scheduleId: string, items: DiaristCoverage[]) {
    if (!ids.includes(scheduleId)) return;
    setChanges(previous => {
      const bySchedule = new Map(previous?.key === key ? previous.bySchedule : undefined);
      bySchedule.set(scheduleId, mergeScheduleCoverages(bySchedule.get(scheduleId) ?? [], items));
      return { key, bySchedule };
    });
  }

  return { pages, coverages, loading, incomplete, failed, hasMore, loadMore, applyChanges };
}
