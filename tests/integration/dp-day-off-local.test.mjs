import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { authAdmin, dbAdmin: db } = await import('../../src/lib/firebase-admin.ts');
const { repPDbAdmin: rep } = await import('../../src/lib/firebase-rep-p-admin.ts');
const { stageScheduleDayOff, publishSchedule } = await import('../../src/features/dp/schedules/publication-service.server.ts');
const { removeLocalDayOff } = await import('../../src/features/dp/day-offs/local-service.server.ts');
const { dayOffOperationRef } = await import('../../src/features/dp/day-offs/service.server.ts');
const { readOfficialScheduleShifts, readOfficialPersonMonth } = await import('../../src/features/dp/schedules/official-revision.server.ts');
const localRoute = await import('../../src/app/api/dp/schedules/[scheduleId]/day-offs/local/route.ts');
const draftRoute = await import('../../src/app/api/dp/schedules/[scheduleId]/draft-shifts/day-off/route.ts');
const { collectPersonSource } = await import('../../src/features/privacy/person-inventory.server.ts');

const date = '2027-11-10';
test('inventário do DSR consulta o titular por UID e workspace sem confundir referência de ator', async (t) => {
  const f = await fixture(t); forbidExternal(t);
  const foreign = db.collection('dp_bizneo_day_off_operations').doc(`${f.key}-foreign`);
  const actorOnly = db.collection('dp_bizneo_day_off_operations').doc(`${f.key}-actor-only`);
  const noScope = db.collection('dp_bizneo_day_off_operations').doc(`${f.key}-no-workspace`);
  t.after(() => Promise.all([foreign.delete(), actorOnly.delete(), noScope.delete()]));
  await Promise.all([
    f.operation.set({ workspaceId: f.workspaceId, userId: f.userId, unitId: f.unitId, status: 'removal_failed' }),
    foreign.set({ workspaceId: 'foreign', userId: f.userId, unitId: f.unitId }),
    actorOnly.set({ workspaceId: f.workspaceId, userId: 'another-person', unitId: f.unitId, actorId: f.userId }),
    noScope.set({ userId: f.userId, unitId: f.unitId }),
  ]);
  const read = actor => collectPersonSource({ actor, sourceId: 'day-off-operation-subjects', ref: { namespace: 'main.users', id: f.userId }, limit: 10 });
  const result = await read({ ...f.context, isDefaultAdmin: true });
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.items.map(item => item.id), [f.operation.id]);
  assert.equal(result.items[0].role, 'subject');
  const restricted = await read(f.context);
  assert.equal(restricted.status, 'restricted');
  assert.deepEqual(restricted.items, []);
});

async function fixture(t) {
  const key = `local-dsr-${randomUUID().slice(0, 8)}`;
  const workspaceId = `${key}-workspace`, unitId = `${key}-unit`, userId = `${key}-person`;
  const schedule = db.collection('dp_schedules').doc(`${key}-schedule`);
  const user = db.collection('users').doc(userId), unit = db.collection('dp_units').doc(unitId);
  const journey = db.collection('dp_journeys').doc(`${key}-journey`);
  const fence = rep.collection('repP_competenceFences').doc(`${workspaceId}_2027-11`);
  const operation = dayOffOperationRef(workspaceId, userId, date);
  const context = { decoded: { uid: `${key}-editor` }, userDoc: { username: 'DP local', unitAccessScope: 'selected', unitAccessUnitIds: [unitId] },
    isDefaultAdmin: false, permissions: { dp: { schedules: { view: true, edit: true, publish: true, publishBizneo: false } } }, workspace_id: workspaceId };
  await Promise.all([
    schedule.set({ workspaceId, unitId, year: 2027, month: 11, publicationStatus: 'published', publicationVersion: 1,
      draftVersion: 0, operationalVersion: 0, journeyValidationVersion: 0, goalEligibilityVersion: 0, shiftCount: 8, createdAt: new Date() }),
    unit.set({ name: 'Unidade local', isArchived: false }), user.set({ username: 'Colaboradora local', unitId, unitIds: [unitId], isActive: true }),
    journey.set({ lineageId: journey.id, version: 1, status: 'published', name: 'Jornada local', validFrom: '2027-01-01', weeklyMinutes: 2400, cycleLengthDays: 7,
      days: Array.from({ length: 7 }, (_, i) => ({ dayIndex: i + 1, plannedMinutes: i < 5 ? 480 : 0, isRestDay: i >= 5 })),
      weeklyRest: { placement: 'schedule', maxConsecutiveWorkDays: 5, distribution: 'weekly' }, regime: { mode: 'fixed' },
      scaleValidation: { mode: 'consecutive_days' }, applicability: { scope: { kind: 'company' } } }),
  ]);
  const batch = db.batch();
  for (const day of [6, 7, 13, 14, 20, 21, 27, 28]) batch.set(schedule.collection('shifts').doc(`rest-${day}`), {
    scheduleId: schedule.id, userId, unitId, date: `2027-11-${day.toString().padStart(2, '0')}`, type: 'day_off', startTime: '', endTime: '',
  });
  await batch.commit();
  t.after(async () => { await Promise.all([db.recursiveDelete(schedule), user.delete(), unit.delete(), journey.delete(), operation.delete(), fence.delete()]); });
  const input = { userId, unitId, date, action: 'add', syncMode: 'local', expectedDraftVersion: 0 };
  return { key, workspaceId, unitId, userId, schedule, user, unit, context, input, fence, operation };
}

function forbidExternal(t) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    if (new URL(String(input)).protocol === 'https:') { calls += 1; throw new Error('External HTTP forbidden in local DSR test'); }
    return original(input, init);
  };
  t.after(() => { globalThis.fetch = original; assert.equal(calls, 0); });
}

test('DSR local publica sem permissão/vínculo Bizneo, preserva intenção e remove por overlay sem chamada externa', async (t) => {
  const f = await fixture(t); forbidExternal(t);
  const staged = await stageScheduleDayOff(f.context, f.schedule.id, f.input, 'stage-local');
  const edits = await f.schedule.collection('draftEdits').get();
  assert.match(edits.docs[0].get('baseFingerprint'), /^local-day-off-draft-v1:/);
  assert.equal(edits.docs[0].get('value.dayOffSyncMode'), 'local');
  const published = await publishSchedule(f.context, f.schedule.id, 'publish-local', 1);
  assert.deepEqual(published.dayOffsToSync, []);
  const before = await readOfficialScheduleShifts({ scheduleId: f.schedule.id });
  const rest = before.shifts.find(s => s.id === staged.shiftId);
  assert.equal(rest.dayOffSyncMode, 'local'); assert.equal(rest.dayOffDraft, undefined); assert.equal(rest.bizneoSyncStatus, undefined);
  assert.equal((await f.operation.get()).exists, false);
  assert.equal((await f.schedule.get()).get('journeyValidation.restRecord.people')[f.userId].monthRestDates.includes(date), true);
  await removeLocalDayOff({ context: f.context, scheduleId: f.schedule.id,
    input: { shiftId: staged.shiftId, userId: f.userId, unitId: f.unitId, date }, requestId: 'remove-local' });
  assert.equal((await readOfficialScheduleShifts({ scheduleId: f.schedule.id })).shifts.some(s => s.id === staged.shiftId), false);
  const person = await readOfficialPersonMonth({ userId: f.userId, competence: '2027-11' });
  assert.equal(person.shifts.some(s => s.id === staged.shiftId), false);
  const current = await f.schedule.get(); assert.equal(current.get('shiftCount'), 8); assert.equal(current.get('operationalVersion'), 1);
  assert.equal((await f.operation.get()).exists, false);
  assert.equal((await f.fence.get()).get('status'), 'open');
});

test('remoção local de DSR sincronizado/failed preserva exatamente o resultado remoto e a revisão base', async (t) => {
  const f = await fixture(t); forbidExternal(t);
  const shiftId = `day-off-${f.operation.id.slice(0, 20)}`;
  const old = { scheduleId: f.schedule.id, userId: f.userId, unitId: f.unitId, date, type: 'day_off', startTime: '', endTime: '',
    bizneoOperationId: f.operation.id, bizneoSyncStatus: 'removal_failed' };
  const operation = { workspaceId: f.workspaceId, userId: f.userId, unitId: f.unitId, scheduleId: f.schedule.id,
    shiftId, date, status: 'removal_failed', lastErrorCode: 'BIZNEO_DAY_OFF_REMOVAL_REJECTED' };
  await Promise.all([f.schedule.collection('shifts').doc(shiftId).set(old), f.operation.set(operation),
    f.schedule.update({ shiftCount: 9 })]);
  await removeLocalDayOff({ context: f.context, scheduleId: f.schedule.id,
    input: { shiftId, userId: f.userId, unitId: f.unitId, date }, requestId: 'remove-failed-local' });
  assert.deepEqual((await f.operation.get()).data(), operation);
  assert.equal((await f.schedule.collection('shifts').doc(shiftId).get()).exists, false);
  assert.equal((await f.schedule.get()).get('shiftCount'), 8);
});

test('DSR local nega permissão, unidade, pessoa e workspace; revalida vínculo da pessoa na publicação', async (t) => {
  const f = await fixture(t); forbidExternal(t);
  await assert.rejects(stageScheduleDayOff({ ...f.context, permissions: { dp: { schedules: { view: true, edit: true, publish: false } } } },
    f.schedule.id, f.input, 'no-publish'), { code: 'DP_DAY_OFF_LOCAL_FORBIDDEN' });
  await assert.rejects(stageScheduleDayOff({ ...f.context, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['other'] } },
    f.schedule.id, f.input, 'no-unit'), { code: 'DP_SCHEDULE_UNIT_FORBIDDEN' });
  await stageScheduleDayOff(f.context, f.schedule.id, f.input, 'stage-before-move');
  await f.user.update({ unitId: 'other', unitIds: ['other'] });
  await assert.rejects(publishSchedule(f.context, f.schedule.id, 'publish-after-move', 1), { code: 'DP_DAY_OFF_DRAFT_USER_FORBIDDEN' });
  await assert.rejects(stageScheduleDayOff(f.context, f.schedule.id, { ...f.input, action: 'remove', expectedDraftVersion: 1 }, 'remove-after-move'),
    { code: 'DP_DAY_OFF_DRAFT_USER_FORBIDDEN' });
  await f.user.update({ unitId: f.unitId, unitIds: [f.unitId] });
  await f.schedule.update({ workspaceId: 'other' });
  await assert.rejects(stageScheduleDayOff(f.context, f.schedule.id, { ...f.input, expectedDraftVersion: 1 }, 'no-workspace'),
    { code: 'DP_SCHEDULE_DRAFT_SCOPE_INVALID' });
});

test('remoção local recusa alvo errado, operação em execução e competência fechada sem tocar folga', async (t) => {
  const f = await fixture(t); forbidExternal(t);
  const shiftId = `day-off-${f.operation.id.slice(0, 20)}`;
  const shift = f.schedule.collection('shifts').doc(shiftId);
  await shift.set({ scheduleId: f.schedule.id, userId: f.userId, unitId: f.unitId, date, type: 'day_off', bizneoOperationId: f.operation.id });
  const input = { shiftId, userId: f.userId, unitId: f.unitId, date };
  await assert.rejects(removeLocalDayOff({ context: f.context, scheduleId: f.schedule.id, input: { ...input, date: '2027-11-11' }, requestId: 'wrong-target' }),
    { code: 'DP_DAY_OFF_REMOVAL_TARGET_MISMATCH' });
  await assert.rejects(removeLocalDayOff({ context: { ...f.context, permissions: { dp: { schedules: { view: true, edit: false, publish: true } } } }, scheduleId: f.schedule.id, input, requestId: 'no-edit' }),
    { code: 'DP_DAY_OFF_LOCAL_FORBIDDEN' });
  await assert.rejects(removeLocalDayOff({ context: { ...f.context, workspace_id: 'foreign' }, scheduleId: f.schedule.id, input, requestId: 'foreign-workspace' }),
    { code: 'DP_DAY_OFF_LOCAL_SCOPE_INVALID' });
  await f.user.update({ unitId: 'other', unitIds: ['other'] });
  await assert.rejects(removeLocalDayOff({ context: f.context, scheduleId: f.schedule.id, input, requestId: 'foreign-person' }),
    { code: 'DP_DAY_OFF_LOCAL_USER_FORBIDDEN' });
  await f.user.update({ unitId: f.unitId, unitIds: [f.unitId] });
  await f.operation.set({ status: 'removing' });
  await assert.rejects(removeLocalDayOff({ context: f.context, scheduleId: f.schedule.id, input, requestId: 'in-progress' }),
    { code: 'DP_DAY_OFF_LOCAL_REMOTE_IN_PROGRESS' });
  await f.operation.set({ status: 'removal_failed' });
  for (const status of ['closed', 'closing']) {
    await f.fence.set({ workspaceId: f.workspaceId, competence: '2027-11', status });
    await assert.rejects(removeLocalDayOff({ context: f.context, scheduleId: f.schedule.id, input, requestId: 'closed' }),
      { code: 'DP_SCHEDULE_COMPETENCE_CLOSED' });
    assert.equal((await shift.get()).exists, true);
  }
});

test('rotas locais propagam modo, exigem autenticação/permissão e rejeitam campos desconhecidos', async (t) => {
  const f = await fixture(t); forbidExternal(t);
  const uid = f.context.decoded.uid, password = 'demo-local-dsr-password';
  await authAdmin.createUser({ uid, email: `${uid}@example.test`, password });
  t.after(async () => { await authAdmin.deleteUser(uid); await Promise.all([db.collection('users').doc(uid).delete(), db.collection('profiles').doc(uid).delete()]); });
  await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([db.collection('users').doc(uid).set({ username: 'Local Editor', email: `${uid}@example.test`, profileId: uid, isActive: true,
    sessionVersion: 0, profileCompliance: { status: 'complete', policyVersion: 1 }, unitAccessScope: 'selected', unitAccessUnitIds: [f.unitId] }),
    db.collection('profiles').doc(uid).set({ permissions: f.context.permissions })]);
  const auth = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${uid}@example.test`, password, returnSecureToken: true }),
  });
  assert.equal(auth.ok, true); const token = (await auth.json()).idToken;
  const request = (path, method, body, bearer = token) => new NextRequest(`http://localhost${path}`, { method,
    headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  // The authenticated route belongs to the configured workspace, just like the deployed route.
  const { WORKSPACE_ID } = await import('../../src/lib/workspace.ts');
  await f.schedule.update({ workspaceId: WORKSPACE_ID });
  const routeContext = { params: Promise.resolve({ scheduleId: f.schedule.id }) };
  const draftPath = `/api/dp/schedules/${f.schedule.id}/draft-shifts/day-off`;
  const staged = await draftRoute.PATCH(request(draftPath, 'PATCH', f.input), routeContext);
  assert.equal(staged.status, 200, await staged.clone().text());
  const { shiftId } = await staged.json();
  const edits = await f.schedule.collection('draftEdits').get(); assert.equal(edits.docs[0].get('value.dayOffSyncMode'), 'local');
  const localPath = `/api/dp/schedules/${f.schedule.id}/day-offs/local`;
  const target = { shiftId, userId: f.userId, unitId: f.unitId, date };
  assert.equal((await localRoute.DELETE(request(localPath, 'DELETE', target, null), routeContext)).status, 401);
  assert.equal((await localRoute.DELETE(request(localPath, 'DELETE', { ...target, syncMode: 'bizneo' }), routeContext)).status, 400);
  await f.schedule.collection('shifts').doc(shiftId).set({ ...target, scheduleId: f.schedule.id, type: 'day_off', startTime: '', endTime: '' });
  const removed = await localRoute.DELETE(request(localPath, 'DELETE', target), routeContext);
  assert.equal(removed.status, 200, await removed.clone().text());
  assert.equal((await removed.json()).removed, true);
  const closureFence = rep.collection('repP_competenceFences').doc(`${WORKSPACE_ID}_2027-11`);
  t.after(() => closureFence.delete());
  await db.collection('profiles').doc(uid).update({ 'permissions.dp.schedules.publish': false });
  assert.equal((await localRoute.DELETE(request(localPath, 'DELETE', target), routeContext)).status, 403);
});


test('remoção local detecta revisão concorrente antes de tocar a ocorrência', async (t) => {
  const f = await fixture(t); forbidExternal(t);
  const shiftId = 'concurrent-rest';
  await f.schedule.collection('shifts').doc(shiftId).set({ scheduleId: f.schedule.id, userId: f.userId, unitId: f.unitId, date, type: 'day_off' });
  const original = db.runTransaction.bind(db);
  let injected = false;
  db.runTransaction = async (...args) => {
    if (!injected) { injected = true; await f.schedule.update({ activeRevisionId: 'new-revision' }); }
    return original(...args);
  };
  try {
    await assert.rejects(removeLocalDayOff({ context: f.context, scheduleId: f.schedule.id,
      input: { shiftId, userId: f.userId, unitId: f.unitId, date }, requestId: 'revision-race' }), { code: 'DP_DAY_OFF_REVISION_CHANGED' });
  } finally { db.runTransaction = original; }
  assert.equal(injected, true);
  assert.equal((await f.schedule.collection('shifts').doc(shiftId).get()).exists, true);
});
