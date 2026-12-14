import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { resolveAbsenceApprovers } = await import('../../src/features/dp/absences/requests/approval.server.ts');

test('ausência DP usa cobertura Ponto atual; exceção por tipo exige opção explícita', async () => {
  const prefix = `absence-coverage-${randomUUID().slice(0, 8)}`;
  const workspaceId = `${prefix}-workspace`;
  const unitId = `${prefix}-unit`;
  const reviewerUid = `${prefix}-reviewer`;
  const beneficiaryUid = `${prefix}-beneficiary`;
  const profileId = `${prefix}-profile`;
  const coverageId = createHash('sha256').update(`${workspaceId}:time:unit:${unitId}`).digest('hex');
  const unit = dbAdmin.collection('dp_units').doc(unitId);
  const user = dbAdmin.collection('users').doc(reviewerUid);
  const profile = dbAdmin.collection('profiles').doc(profileId);
  const coverage = dbAdmin.collection('dp_responsibilityCoverages').doc(coverageId);
  const policy = { approvalAssignments: { dp: [{ kind: 'people', personIds: [reviewerUid] }] } };
  const resolve = () => resolveAbsenceApprovers(policy, 'dp', beneficiaryUid, unitId, workspaceId);
  try {
    await Promise.all([
      unit.set({ name: 'Unidade', isArchived: false }),
      user.set({ isActive: true, profileId, unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }),
      profile.set({ permissions: { dp: { view: true, requests: { review: true } } } }),
    ]);
    await assert.rejects(resolve(), { code: 'ABSENCE_APPROVAL_UNCONFIGURED' });
    await coverage.set({ workspaceId, activity: 'time', scope: { kind: 'unit', id: unitId },
      levels: [{ kind: 'people', personIds: [reviewerUid] }], state: 'active', version: 1 });
    assert.deepEqual((await resolve()).reviewerIds, [reviewerUid]);
    await profile.update({ 'permissions.dp.requests.review': false });
    await assert.rejects(resolve(), { code: 'ABSENCE_APPROVAL_UNCONFIGURED' });
    await profile.update({ 'permissions.dp.requests.review': true });
    await user.update({ unitAccessUnitIds: [] });
    await assert.rejects(resolve(), { code: 'ABSENCE_APPROVAL_UNCONFIGURED' });
    await user.update({ unitAccessUnitIds: [unitId] });
    await coverage.delete();
    assert.deepEqual((await resolveAbsenceApprovers({ ...policy, dpApprovalOverride: true }, 'dp',
      beneficiaryUid, unitId, workspaceId)).reviewerIds, [reviewerUid]);
  } finally {
    await Promise.all([unit.delete(), user.delete(), profile.delete(), coverage.delete()]);
  }
});
