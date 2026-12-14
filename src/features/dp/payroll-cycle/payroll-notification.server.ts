import 'server-only';

import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { sendUserPush } from '@/features/mobile/push/send.server';
import { payrollSemanticHash } from './semantic-hash';

const fail = () => new AppError({ code: 'DP_PAYSLIP_NOTIFICATION_SOURCE_INVALID', kind: 'CONFLICT',
  safeMessage: 'Aviso pessoal inconsistente; repita a mesma operação.' });
const stableUuid = (value: string) => { const hex = payrollSemanticHash(value).slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`; };
type PushInput = { workspaceId: string; recipientUid: string; eventId: string; path: string };
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  push: (input: PushInput) => Promise<{ failed?: number; deferred?: boolean }> };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  push: (input) => sendUserPush(input) };

/** HR intent precedes main notification. Retry of the same event repairs a cross-database interruption. */
export async function deliverPayrollNotice(ref: DocumentReference, workspaceId: string, uid: string,
  kind: 'released' | 'hr_reply', injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected }, event = await ref.get();
  if (!event.exists || event.get('workspaceId') !== workspaceId || event.get('recipientUid') !== uid
    || event.get('notificationKind') !== kind
    || !(event.get('subjectKeys') as string[] | undefined)?.includes(`main.users:${uid}`)) throw fail();
  const notificationId = payrollSemanticHash([ref.path, uid]);
  if (event.get('notificationStatus') === 'delivered' && event.get('pushStatus') === 'accepted') {
    if (event.get('notificationId') !== notificationId) throw fail();
    return { notificationId, replayed: true };
  }
  const previewId = event.get('previewId');
  if (typeof previewId !== 'string' || !/^[a-f0-9]{64}$/.test(previewId)) throw fail();
  const preview = await deps.hrDb.collection('dp_payrollPersonPreviews').doc(previewId).get();
  if (preview.get('workspaceId') !== workspaceId || preview.get('uid') !== uid
    || kind === 'released' && preview.get('previewHash') !== event.get('previewHash')) throw fail();
  if (preview.get('supersededBy')) return { notificationId, replayed: false, historical: true };
  const user = await deps.mainDb.collection('users').doc(uid).get();
  if (!user.exists || user.get('isActive') === false || user.get('workspaceId') && user.get('workspaceId') !== workspaceId)
    throw fail();
  const notificationRef = deps.mainDb.collection('userNotifications').doc(notificationId);
  await deps.mainDb.runTransaction(async (tx) => {
    const existing = await tx.get(notificationRef);
    if (existing.exists) {
      if (existing.get('ownerUid') !== uid || existing.get('workspaceId') !== workspaceId
        || existing.get('sourceEventId') !== ref.path) throw fail();
      return;
    }
    tx.create(notificationRef, { ownerUid: uid, workspaceId, eventId: stableUuid(ref.path),
      sourceEventId: ref.path, title: 'Coala', body: 'Você tem uma atualização no Coala.',
      path: '/dashboard/collaborator', readAt: null, createdAt: deps.now().toISOString() });
  });
  const pushed: { failed?: number; deferred?: boolean } = await deps.push({ workspaceId, recipientUid: uid,
    eventId: stableUuid(ref.path), path: '/dashboard/collaborator' }).catch(() => ({ failed: 1 }));
  const pushStatus = pushed.deferred ? 'deferred' : pushed.failed ? 'retry' : 'accepted';
  await deps.hrDb.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    if (!fresh.exists || fresh.get('recipientUid') !== uid || fresh.get('notificationKind') !== kind
      || fresh.get('workspaceId') !== workspaceId) throw fail();
    if (fresh.get('notificationStatus') === 'delivered' && fresh.get('pushStatus') === 'accepted') {
      if (fresh.get('notificationId') !== notificationId) throw fail();
      return;
    }
    tx.update(ref, { notificationStatus: 'delivered', notificationId, pushStatus,
      pushAttemptedAt: deps.now().toISOString(), notifiedAt: deps.now().toISOString() });
  });
  return { notificationId, replayed: false };
}
