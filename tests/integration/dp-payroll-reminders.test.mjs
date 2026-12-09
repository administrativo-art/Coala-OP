import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { payrollContactId } = await import('../../src/features/dp/payroll-cycle/contact.server.ts');
const { runDuePayrollReminders } = await import('../../src/features/dp/payroll-cycle/reminders.server.ts');
const hash = (value) => createHash('sha256').update(value).digest('hex');

test('prazo regional opcional avisa somente DP ainda autorizado e deduplica; resposta/configuração cancelam', async () => {
  const workspaceId = `notice-${randomUUID().slice(0, 8)}`, unitId = `${workspaceId}-unit`;
  const organizationKey = `unit:${unitId}`, uid = `${workspaceId}-dp`, profileId = `${workspaceId}-profile`;
  const contactId = payrollContactId(workspaceId, organizationKey), now = new Date('2026-12-09T12:00:00Z');
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ workspaceId, name: 'Demo' }),
    dbAdmin.collection('users').doc(uid).set({ workspaceId, profileId, unitAccessScope: 'selected', unitAccessUnitIds: [unitId], isActive: true }),
    dbAdmin.collection('profiles').doc(profileId).set({ isActive: true,
      permissions: { dp: { view: true, payroll: { view: true } } } }),
    hrDbAdmin.collection('dp_payrollContacts').doc(contactId).set({ workspaceId, organizationKey, version: 1,
      accountantEntityId: 'accountant-demo', responseReminderHours: 1 }),
  ]);
  const base = { workspaceId, organizationKey, competence: '2026-11', unitIds: [unitId],
    responseReminderRecipientUid: uid, responseReminderContactVersion: 1,
    responseReminderDueAt: '2026-12-09T11:00:00.000Z', responseReminderStatus: 'pending' };
  const cycleId = hash(`${workspaceId}:due`), noDeadlineId = hash(`${workspaceId}:no-deadline`),
    respondedId = hash(`${workspaceId}:responded`), changedId = hash(`${workspaceId}:changed`);
  await Promise.all([
    hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).set({ ...base, id: cycleId, status: 'awaiting_statement', responseReminderRequestId: 'send-one' }),
    hrDbAdmin.collection('dp_payrollCycles').doc(noDeadlineId).set({ ...base, id: noDeadlineId, status: 'awaiting_statement',
      responseReminderRequestId: 'send-null', responseReminderDueAt: null, responseReminderStatus: 'disabled' }),
    hrDbAdmin.collection('dp_payrollCycles').doc(respondedId).set({ ...base, id: respondedId, status: 'statement_review',
      responseReminderRequestId: 'send-replied', responseReminderDueAt: null, responseReminderStatus: 'responded' }),
    hrDbAdmin.collection('dp_payrollCycles').doc(changedId).set({ ...base, id: changedId, status: 'awaiting_statement',
      responseReminderRequestId: 'send-old-config', responseReminderContactVersion: 0 }),
  ]);
  const first = await runDuePayrollReminders({ workspaceId }, { now: () => now });
  assert.equal(first.notified, 1);
  assert.equal(first.needsReview, 1);
  assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(changedId).get()).get('responseReminderStatus'), 'configuration_changed');
  assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(noDeadlineId).get()).get('responseReminderStatus'), 'disabled');
  assert.equal((await runDuePayrollReminders({ workspaceId }, { now: () => now })).examined, 0);
  const notices = await dbAdmin.collection('userNotifications').where('workspaceId', '==', workspaceId)
    .where('ownerUid', '==', uid).get();
  assert.equal(notices.size, 1);
  assert.equal(notices.docs[0].get('path'), '/dashboard/dp/fechamento');
  assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('responseReminderStatus'), 'notified');
});
