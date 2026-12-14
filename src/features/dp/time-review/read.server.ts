import 'server-only';

import { hrDbAdmin } from '@/lib/firebase-rh-admin';

import { toReviewView, type TimeReviewRequest } from './core';
import { participatesOn } from '../time-config/participation';
import { timeParticipation, timeReviewEnabled } from '../time-config/rollout.server';

/** Pedidos de revisão do mês de uma pessoa (até 40), para a tela própria e a conferência. O chamador autoriza. */
export async function listReviewRequestsOfPerson(workspaceId: string, employeeUid: string, month: string) {
  if (!timeReviewEnabled()) return [];
  const snapshot = await hrDbAdmin.collection('dp_timeReviewRequests').where('workspaceId', '==', workspaceId)
    .where('employeeUid', '==', employeeUid).where('date', '>=', `${month}-01`).where('date', '<=', `${month}-31`)
    .orderBy('date').limit(40).get();
  const participation = timeParticipation();
  return snapshot.docs.filter((doc) => participatesOn(participation, employeeUid, String(doc.get('date'))))
    .map((doc) => toReviewView(doc.id, doc.data() as TimeReviewRequest));
}
