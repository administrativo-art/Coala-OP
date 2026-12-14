import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { sha256 } from './closure-core';
import type { ClosureMarksDocument } from './closure-marks';

/** Um documento por pessoa e competência. A consulta do mês usa só duas igualdades, sem índice composto. */
export const closureMarksRef = (db: Firestore, workspaceId: string, competence: string, employeeUid: string) =>
  db.collection('dp_timeClosureMarks').doc(sha256([workspaceId, competence, employeeUid]));

export const monthMarksQuery = (db: Firestore, workspaceId: string, competence: string, limit: number) =>
  db.collection('dp_timeClosureMarks').where('workspaceId', '==', workspaceId).where('competence', '==', competence).limit(limit);

export async function readAbonos(db: Firestore, workspaceId: string, competence: string, employeeUid: string) {
  const snapshot = await closureMarksRef(db, workspaceId, competence, employeeUid).get();
  return (snapshot.data() as ClosureMarksDocument | undefined)?.abonos ?? {};
}
