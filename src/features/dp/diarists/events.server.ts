import 'server-only';

import type { Transaction } from 'firebase-admin/firestore';
import type { ServerUserContext } from '@/lib/auth-server';
import { DIARIST_NAMESPACE } from './core';
import { coverageProjection, events, type StoredCoverage } from './store.server';

function temporalSnapshot({ timeZone, startAt, endAt }: StoredCoverage) {
  return { timeZone, startAt, endAt };
}

export function recordCoverageEvent(tx: Transaction, actor: ServerUserContext, change: {
  action: 'create' | 'update' | 'cancel';
  reason: string;
  now: string;
  coverageId: string;
  previous: StoredCoverage | null;
  current: StoredCoverage;
}) {
  const { action, reason, now, coverageId, previous, current } = change;
  const ref = events().doc();
  const atMs = Date.parse(now);
  tx.create(ref, {
    workspaceId: actor.workspace_id,
    unitId: current.unitId,
    diaristNamespace: DIARIST_NAMESPACE,
    diaristIds: [...new Set([current.diaristId, previous?.diaristId].filter(Boolean))],
    replacedUserNamespace: 'main.users',
    replacedUserIds: [...new Set([current.replacedUserId, previous?.replacedUserId].filter(Boolean))],
    actorNamespace: 'main.users',
    actorUid: actor.decoded.uid,
    coverageId, action, reason, at: now,
    previous: previous ? coverageProjection(previous, coverageId, atMs) : null,
    current: coverageProjection(current, coverageId, atMs),
    previousTemporal: previous ? temporalSnapshot(previous) : null,
    currentTemporal: temporalSnapshot(current),
  });
  return ref.id;
}
