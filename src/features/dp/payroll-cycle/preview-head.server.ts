import 'server-only';

import type { DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';
import { AppError } from '@/lib/observability/app-error';
import { payrollSemanticHash } from './semantic-hash';
import { assertCurrentPayrollTeam } from './launch-team.server';
import type { RegionalPayrollCycle } from './model';

export const payrollPreviewId = (workspaceId: string, competence: string, uid: string) =>
  payrollSemanticHash([workspaceId, competence, uid]);

export async function currentPayrollPreview(db: Firestore, workspaceId: string, competence: string, uid: string,
  tx?: Transaction): Promise<{ head: DocumentSnapshot; preview: DocumentSnapshot; revision: number }> {
  if (!tx) return db.runTransaction((read) => currentPayrollPreview(db, workspaceId, competence, uid, read), { readOnly: true });
  const legacyId = payrollPreviewId(workspaceId, competence, uid);
  const headRef = db.collection('dp_payrollPersonPreviewHeads').doc(payrollSemanticHash([workspaceId, competence, `main.users:${uid}`]));
  const head = await tx.get(headRef);
  const id = head.exists ? head.get('currentPreviewId') : legacyId;
  const scoped = (doc: DocumentSnapshot) => doc.get('workspaceId') === workspaceId
    && doc.get('competence') === competence && doc.get('uid') === uid;
  const conflict = () => new AppError({ code: 'DP_PAYROLL_PREVIEW_HEAD_CONFLICT', kind: 'CONFLICT',
    safeMessage: 'A versão vigente do contracheque está inconsistente. Confira a cadeia no RH.' });
  if (!/^[a-f0-9]{64}$/.test(id) || head.exists && (!scoped(head)
    || !/^[a-f0-9]{64}$/.test(head.get('currentPreviewHash'))
    || !Number.isSafeInteger(head.get('revision')) || head.get('revision') < 1)) throw conflict();
  const ref = db.collection('dp_payrollPersonPreviews').doc(id);
  const preview = await tx.get(ref);
  if (preview.exists && !scoped(preview) || head.exists && (!preview.exists
    || preview.get('previewHash') !== head.get('currentPreviewHash') || preview.get('supersededBy')
    || preview.get('employeeId') !== head.get('employeeId') || preview.get('version') !== head.get('revision'))) throw conflict();
  return { head, preview, revision: head.exists ? Number(head.get('revision')) : preview.exists ? 1 : 0 };
}

export async function assertActionablePayrollPreview(db: Firestore, tx: Transaction, preview: DocumentSnapshot) {
  const fail = () => new AppError({ code: 'DP_PAYROLL_PREVIEW_SOURCE_STALE', kind: 'CONFLICT',
    safeMessage: 'O contracheque pertence a uma versão anterior ou a um fechamento em conferência.' });
  const { preview: current } = await currentPayrollPreview(db, preview.get('workspaceId'), preview.get('competence'), preview.get('uid'), tx);
  if (current.id !== preview.id || current.get('previewHash') !== preview.get('previewHash') || preview.get('supersededBy')) throw fail();
  const cycleId = preview.get('cycleId');
  if (typeof cycleId !== 'string' || !/^[a-f0-9]{64}$/.test(cycleId)) throw fail();
  const cycle = (await tx.get(db.collection('dp_payrollCycles').doc(cycleId))).data() as RegionalPayrollCycle | undefined;
  if (!cycle || cycle.workspaceId !== preview.get('workspaceId') || cycle.competence !== preview.get('competence')
    || cycle.closureVersion !== preview.get('closureVersion') || !cycle.subjectKeys?.includes(`main.users:${preview.get('uid')}`)) throw fail();
  await assertCurrentPayrollTeam(db, cycle, tx);
}
