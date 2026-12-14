import 'server-only';

import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';

import { AppError } from '@/lib/observability/app-error';

import type { ClosureOrganizationKey } from '../time-adjustments/closure-organization';
import { hasLockingOrganization, organizationLockOn, type OrganizationEntries } from '../time-adjustments/closure-organization-state';
import { readClosureOrganizations } from '../time-adjustments/closure-organization.server';

export const REP_P_COMPETENCE_FENCES = 'repP_competenceFences';

export function repPCompetenceFenceRef(repDb: Firestore, workspaceId: string, competence: string) {
  return repDb.collection(REP_P_COMPETENCE_FENCES).doc(`${workspaceId}_${competence}`);
}

type AffectedDay = { uid: string; date: string };

/**
 * Organização atual de cada dia, lida só quando a trava tem organização fechando ou fechada. O banco do REP-P não lê
 * o cadastro dentro da própria transação, então isto roda antes dela. Dia sem resposta fica sem organização, e a
 * conferência o trata como travado.
 */
async function organizationsOfDays(mainDb: Firestore, workspaceId: string, entries: OrganizationEntries | undefined,
  days: ReadonlyArray<AffectedDay>) {
  const found = new Map<string, ClosureOrganizationKey>();
  if (!hasLockingOrganization(entries)) return found;
  const dates = new Map<string, Set<string>>();
  for (const { uid, date } of days) dates.set(uid, (dates.get(uid) ?? new Set()).add(date));
  const resolved = await readClosureOrganizations(mainDb, workspaceId, [...dates].map(([uid, values]) => ({ uid, dates: [...values] })));
  for (const [uid, result] of resolved) {
    if ('byDate' in result) for (const [date, organization] of result.byDate) found.set(`${uid}|${date}`, organization);
  }
  return found;
}

const lockedByOrganization = (snapshot: DocumentSnapshot, days: ReadonlyArray<AffectedDay>, found: Map<string, ClosureOrganizationKey>) => {
  const entries = snapshot.get('organizations') as OrganizationEntries | undefined;
  return days.some(({ uid, date }) => organizationLockOn(entries, uid, date, found.get(`${uid}|${date}`)) !== null);
};

/** Preparo da batida, antes da transação do REP-P. */
export async function readRepPMarkingOrganization(deps: { repDb: Firestore; mainDb: Firestore }, workspaceId: string,
  uid: string, date: string) {
  const fence = await repPCompetenceFenceRef(deps.repDb, workspaceId, date.slice(0, 7)).get();
  const found = await organizationsOfDays(deps.mainDb, workspaceId, fence.get('organizations') as OrganizationEntries | undefined, [{ uid, date }]);
  return { uid, date, organization: found.get(`${uid}|${date}`) };
}

/**
 * Serializes schedule publication with PTRP closure across the two Firestore databases.
 * `affected` são as pessoas e datas dos turnos que mudam: só elas são barradas por organização fechada.
 */
export async function holdRepPCompetenceForSchedulePublication(repDb: Firestore, workspaceId: string, competence: string,
  affected: { mainDb: Firestore; days: ReadonlyArray<AffectedDay> }) {
  const ref = repPCompetenceFenceRef(repDb, workspaceId, competence);
  const token = randomUUID();
  const before = await ref.get();
  const found = await organizationsOfDays(affected.mainDb, workspaceId,
    before.get('organizations') as OrganizationEntries | undefined, affected.days);
  await repDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.exists && (current.get('workspaceId') !== workspaceId || current.get('competence') !== competence)) {
      throw new AppError({ code: 'DP_SCHEDULE_CLOSURE_FENCE_INVALID', kind: 'DATA_INTEGRITY',
        safeMessage: 'A trava da competência está inconsistente.' });
    }
    if (current.exists && (current.get('status') !== 'open' || lockedByOrganization(current, affected.days, found))) {
      throw new AppError({ code: 'DP_SCHEDULE_COMPETENCE_CLOSED', kind: 'CONFLICT',
        safeMessage: 'A competência está em fechamento, fechada ou outra publicação está em andamento.' });
    }
    tx.set(ref, { schemaVersion: 1, workspaceId, competence, status: 'publishing', token,
      updatedAt: new Date().toISOString() }, { merge: true });
  });
  return async () => {
    await repDb.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (!current.exists || current.get('status') !== 'publishing' || current.get('token') !== token) {
        throw new AppError({ code: 'DP_SCHEDULE_CLOSURE_FENCE_LOST', kind: 'CONFLICT',
          safeMessage: 'A trava da competência mudou durante a publicação.' });
      }
      tx.set(ref, { status: 'open', token: null, updatedAt: new Date().toISOString() }, { merge: true });
    });
  };
}

export function assertRepPCompetenceAcceptsMarking(snapshot: DocumentSnapshot, workspaceId: string, competence: string,
  marking: { uid: string; date: string; organization: ClosureOrganizationKey | undefined }) {
  const status = snapshot.get('status');
  if (!snapshot.exists || snapshot.get('workspaceId') !== workspaceId || snapshot.get('competence') !== competence) return;
  const found = new Map<string, ClosureOrganizationKey>();
  if (marking.organization) found.set(`${marking.uid}|${marking.date}`, marking.organization);
  if (status === 'closing' || status === 'closed' || lockedByOrganization(snapshot, [marking], found)) {
    throw new AppError({ code: 'REP_P_COMPETENCE_CLOSED', kind: 'CONFLICT',
      safeMessage: 'O mês está em fechamento ou já foi fechado. A marcação preservada precisa ser conferida pelo DP.' });
  }
}
