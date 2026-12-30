'use client';

import { useRef } from 'react';
import type { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { isBrazilTimeZone } from '@/features/dp/rep-p/time-zones';
import { resolveUnitAccess } from '@/lib/unit-access';
import type { PermissionSet, User } from '@/types';

export const DIARIST_DIRECTORY_URL = '/api/dp/diarists';

type Api = ReturnType<typeof useAuthenticatedApi>;

export function mayManageDiaristDirectory(user: User | null, permissions: PermissionSet, isDefaultAdmin: boolean, viewAs: unknown) {
  return Boolean(user && !viewAs
    && (isDefaultAdmin || (permissions.dp?.view && permissions.dp?.diarists?.manage))
    && resolveUnitAccess(user, { isDefaultAdmin }).allUnits);
}

export function diaristCoverageUrl(scheduleId: string) {
  return `/api/dp/schedules/${encodeURIComponent(scheduleId)}/diarist-coverages`;
}

export function diaristTimeZone(timeZone: unknown) {
  return isBrazilTimeZone(timeZone) ? timeZone : 'America/Fortaleza';
}

export function coverageEndsNextDay(shift: { startTime: string; endTime: string; overnight?: unknown }) {
  return shift.overnight === true || shift.endTime < shift.startTime;
}

export function diaristDateLabel(date: string) {
  return date.split('-').reverse().join('/');
}

export const diaristTimestampLabel = (iso: string) => new Date(iso).toLocaleString('pt-BR');

export function diaristErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Keep the same operation key when a response is lost and the operator retries. */
export function useDiaristMutation(api: Api, url: string) {
  const previous = useRef<{ signature: string; requestId: string } | null>(null);
  return async function mutate<Result>(input: object) {
    const signature = JSON.stringify(input);
    const requestId = previous.current?.signature === signature ? previous.current.requestId : crypto.randomUUID();
    previous.current = { signature, requestId };
    const result = await api<Result>(url, { method: 'POST', json: { ...input, requestId } });
    previous.current = null;
    return result;
  };
}

export function diaristPageUrl(url: string, cursor: string | null) {
  if (cursor === null) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}cursor=${encodeURIComponent(cursor)}`;
}
