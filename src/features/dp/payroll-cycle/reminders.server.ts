import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { buildPermissionSet, type ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { payrollContactId } from './contact.server';
import type { RegionalPayrollCycle } from './model';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, safeMessage: string) => new AppError({ code, kind: 'CONFLICT', safeMessage });
const stableUuid = (value: string) => {
  const hex = hash(value).slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date() };

/** One bounded due page per scheduled invocation. No automatic accountant email or approval. */
export async function runDuePayrollReminders(input: { workspaceId: string }, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected }, now = deps.now();
  const due = await deps.hrDb.collection('dp_payrollCycles').where('workspaceId', '==', input.workspaceId)
    .where('status', '==', 'awaiting_statement').where('responseReminderStatus', '==', 'pending')
    .where('responseReminderDueAt', '<=', now.toISOString()).orderBy('responseReminderDueAt').limit(100).get();
  let notified = 0, needsReview = 0;
  for (const snapshot of due.docs) {
    const cycle = snapshot.data() as RegionalPayrollCycle & { responseReminderRequestId?: string;
      responseReminderRecipientUid?: string; responseReminderContactVersion?: number; responseReminderDueAt?: string };
    const requestId = cycle.responseReminderRequestId, uid = cycle.responseReminderRecipientUid;
    if (!requestId || !uid || !cycle.responseReminderDueAt) continue;
    const [user, contact] = await Promise.all([deps.mainDb.collection('users').doc(uid).get(),
      deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(cycle.workspaceId, cycle.organizationKey)).get()]);
    let recipientAuthorized = false;
    if (user.exists && user.get('isActive') !== false && (!user.get('workspaceId') || user.get('workspaceId') === cycle.workspaceId)
      && typeof user.get('profileId') === 'string') {
      const profile = await deps.mainDb.collection('profiles').doc(String(user.get('profileId'))).get();
      if (profile.exists && profile.get('isActive') !== false) {
        const permissions = buildPermissionSet(profile.get('permissions'), profile.get('isDefaultAdmin') === true);
        if (permissions.dp?.view === true && permissions.dp?.payroll?.view === true) {
          const recipient = { workspace_id: cycle.workspaceId, decoded: { uid }, userDoc: { id: uid, ...user.data() },
            isDefaultAdmin: profile.get('isDefaultAdmin') === true, permissions, viewAs: null } as ServerUserContext;
          try {
            await assertOrganizationAccess(recipient, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
            recipientAuthorized = true;
          } catch { recipientAuthorized = false; }
        }
      }
    }
    if (!recipientAuthorized || !contact.exists || contact.get('workspaceId') !== cycle.workspaceId
      || contact.get('version') !== cycle.responseReminderContactVersion) {
      await deps.hrDb.runTransaction(async (tx) => {
        const fresh = await tx.get(snapshot.ref);
        if (fresh.get('responseReminderRequestId') !== requestId || fresh.get('responseReminderStatus') !== 'pending') return;
        tx.update(snapshot.ref, { responseReminderStatus: recipientAuthorized ? 'configuration_changed' : 'recipient_unavailable',
          responseReminderDueAt: null, responseReminderReviewedAt: deps.now().toISOString() });
      });
      needsReview += 1;
      continue;
    }
    const intentId = hash(`${cycle.id}:${requestId}:${cycle.responseReminderContactVersion}`);
    const intentRef = deps.hrDb.collection('dp_payrollReminderIntents').doc(intentId);
    const claimed = await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, previous] = await Promise.all([tx.get(snapshot.ref), tx.get(intentRef)]);
      if (fresh.get('status') !== 'awaiting_statement' || fresh.get('responseReminderStatus') !== 'pending'
        || fresh.get('responseReminderRequestId') !== requestId
        || fresh.get('responseReminderDueAt') !== cycle.responseReminderDueAt) return false;
      if (!previous.exists) tx.create(intentRef, { id: intentId, workspaceId: cycle.workspaceId, cycleId: cycle.id,
        requestId, contactVersion: cycle.responseReminderContactVersion, recipientUid: uid,
        subjectKeys: [`main.users:${uid}`], actorKeys: [], status: 'claimed', createdAt: deps.now().toISOString() });
      return true;
    });
    if (!claimed) continue;
    const freshBeforeNotification = await snapshot.ref.get();
    if (freshBeforeNotification.get('status') !== 'awaiting_statement'
      || freshBeforeNotification.get('responseReminderStatus') !== 'pending'
      || freshBeforeNotification.get('responseReminderRequestId') !== requestId) {
      await intentRef.update({ status: 'canceled_after_response', updatedAt: deps.now().toISOString() });
      continue;
    }
    const notificationId = hash(`payroll-accountant-response:${intentId}`);
    const notificationRef = deps.mainDb.collection('userNotifications').doc(notificationId);
    await deps.mainDb.runTransaction(async (tx) => {
      const existing = await tx.get(notificationRef);
      if (!existing.exists) tx.create(notificationRef, { ownerUid: uid, workspaceId: cycle.workspaceId,
        eventId: stableUuid(intentId), sourceEventId: `dp-payroll-reminder:${intentId}`,
        title: 'Resposta do contador pendente', body: `A regional da competência ${cycle.competence} aguarda resposta contábil.`,
        path: '/dashboard/dp/fechamento', readAt: null, createdAt: deps.now().toISOString() });
    });
    await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, intent] = await Promise.all([tx.get(snapshot.ref), tx.get(intentRef)]);
      if (!intent.exists || intent.get('recipientUid') !== uid) throw fail('DP_PAYROLL_REMINDER_INTENT_INVALID', 'Intenção de aviso inconsistente.');
      if (fresh.get('responseReminderRequestId') !== requestId || fresh.get('responseReminderStatus') !== 'pending') {
        tx.update(intentRef, { status: 'delivered_after_response', notificationId, updatedAt: deps.now().toISOString() });
        return;
      }
      const at = deps.now().toISOString();
      tx.update(snapshot.ref, { responseReminderStatus: 'notified', responseReminderDueAt: null, responseReminderNotifiedAt: at });
      tx.update(intentRef, { status: 'notified', notificationId, updatedAt: at });
    });
    notified += 1;
  }
  return { examined: due.size, notified, needsReview, limit: 100 };
}
