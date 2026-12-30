import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

const projectId = 'demo-coala-repository';
assertFirestoreEmulatorSafety({ projectId });
enableServerOnlyTestImports(projectId);

const { defaultAdminPermissions } = await import('../../src/types/index.ts');
const { authAdmin, dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { WORKSPACE_ID } = await import('../../src/lib/workspace.ts');
const { saveClosedScheduleDay } = await import('../../src/features/dp/coverage-demands/service.server.ts');
const { listScheduleAbsences, listScheduleShifts } = await import('../../src/features/dp/schedules/read-service.server.ts');
const directory = await import('../../src/features/dp/diarists/directory.server.ts');
const coverage = await import('../../src/features/dp/diarists/coverages.server.ts');
const { resolveCoverageScope } = await import('../../src/features/dp/diarists/store.server.ts');
const { deleteDPSchedule } = await import('../../src/features/dp/schedules/delete-service.server.ts');
const { collectPersonSource } = await import('../../src/features/privacy/person-inventory.server.ts');
const directoryRoute = await import('../../src/app/api/dp/diarists/route.ts');
const coverageRoute = await import('../../src/app/api/dp/schedules/[scheduleId]/diarist-coverages/route.ts');

function actor(workspaceId, uid, { manage = true, publish = true, view = true, unitIds } = {}) {
  const permissions = structuredClone(defaultAdminPermissions);
  permissions.dp.diarists.manage = manage;
  permissions.dp.schedules.publish = publish;
  permissions.dp.schedules.view = view;
  return { workspace_id: workspaceId, decoded: { uid }, isDefaultAdmin: false, permissions,
    userDoc: { id: uid, unitAccessScope: unitIds ? 'selected' : 'all', unitAccessUnitIds: unitIds } };
}

test('coberturas são duráveis, transacionais, projetadas por unidade e separadas do cadastro', { timeout: 120_000 }, async () => {
  const tag = randomUUID().slice(0, 8);
  const workspaceId = `diarist-${tag}`;
  const manager = actor(workspaceId, `manager-${tag}`);
  const planner = actor(workspaceId, `planner-${tag}`, { manage: false });
  const viewer = actor(workspaceId, `viewer-${tag}`, { manage: false, publish: false });
  const home = `home-${tag}`;
  const other = `other-${tag}`;
  const first = `schedule-first-${tag}`;
  const second = `schedule-second-${tag}`;
  const shift = `shift-${tag}`;
  const long = `long-${tag}`;
  const absent = `substituted-${tag}`;
  const year = new Date().getUTCFullYear() + 1;
  const date = (day) => `${year}-01-${String(day).padStart(2, '0')}`;
  const seed = dbAdmin.batch();
  seed.set(dbAdmin.collection('dp_units').doc(home), { workspaceId, name: 'Unidade de cobertura', timeZone: 'America/Fortaleza' });
  seed.set(dbAdmin.collection('dp_units').doc(other), { workspaceId, name: 'Outra unidade', timeZone: 'America/Manaus' });
  seed.set(dbAdmin.collection('dp_schedules').doc(first), { workspaceId, unitId: home, year, month: 1 });
  seed.set(dbAdmin.collection('dp_schedules').doc(second), { workspaceId, unitId: other, year, month: 1 });
  seed.set(dbAdmin.collection('dp_shiftDefinitions').doc(shift), { workspaceId, name: 'Manhã', startTime: '07:00', endTime: '12:00' });
  seed.set(dbAdmin.collection('dp_shiftDefinitions').doc(long), { workspaceId, name: 'Dia longo', startTime: '07:00', endTime: '23:00' });
  seed.set(dbAdmin.collection('users').doc(absent), { workspaceId, username: 'Pessoa substituída', unitIds: [home] });
  seed.set(dbAdmin.collection('users').doc(manager.decoded.uid), { workspaceId, username: 'Autora do cadastro' });
  await seed.commit();
  const scope = await resolveCoverageScope(manager, first);
  await assert.rejects(resolveCoverageScope(actor(workspaceId, 'limitado', { unitIds: [other] }), first), { code: 'DP_DIARIST_UNIT_FORBIDDEN' });
  await assert.rejects(resolveCoverageScope(actor('outro-workspace', 'tenant-divergente'), first), { code: 'DP_DIARIST_SCHEDULE_NOT_FOUND' });
  await assert.rejects(directory.listDiarists(planner, 'all'), { code: 'DP_DIARIST_MANAGEMENT_FORBIDDEN' });
  await assert.rejects(directory.listDiarists(actor(workspaceId, 'limitado', { unitIds: [home] }), 'all'), { code: 'DP_DIARIST_MANAGEMENT_FORBIDDEN' });
  await assert.rejects(coverage.listCoverageCandidates(viewer), { code: 'DP_DIARIST_COVERAGE_FORBIDDEN' });

  const profile = { fullName: 'Pessoa de teste', cpf: '52998224725', pixKey: 'private@example.test', phone: '+55 85 90000-0000',
    defaultAmount: 135.27, availability: { from: date(5), to: date(6), reason: 'Motivo privado' } };
  const registryInput = { action: 'create', requestId: randomUUID(), profile };
  const registered = await directory.mutateDiarist(manager, registryInput);
  const { diaristId } = registered;
  assert.deepEqual(await directory.mutateDiarist(manager, registryInput), registered);
  await assert.rejects(directory.mutateDiarist(manager, { ...registryInput, requestId: randomUUID() }), { code: 'DP_DIARIST_CPF_IN_USE' });
  await assert.rejects(directory.mutateDiarist(manager, { ...registryInput, profile: { ...profile, fullName: 'Pessoa diferente' } }), { code: 'DP_DIARIST_REQUEST_REUSED' });

  const candidates = await coverage.listCoverageCandidates(planner);
  assert.deepEqual(candidates.candidates, [{ id: diaristId, fullName: profile.fullName, availability: { from: date(5), to: date(6) } }]);
  const add = (dates, options = {}) => ({ action: 'create', requestId: randomUUID(), diaristId, shiftDefinitionId: shift,
    reason: 'Substituição planejada', dates, ...options });
  await assert.rejects(coverage.mutateDiaristCoverages(viewer, first, add([date(1)])), { code: 'DP_DIARIST_COVERAGE_FORBIDDEN' });
  await assert.rejects(coverage.mutateDiaristCoverages(planner, first, add([date(4), date(5)])), { code: 'DP_DIARIST_UNAVAILABLE' });
  await assert.rejects(coverage.mutateDiaristCoverages(planner, first, add([date(7), date(8)], { shiftDefinitionId: long })), { code: 'DP_DIARIST_AGENDA_CONFLICT' });
  assert.equal((await coverage.listDiaristCoverages(viewer, scope)).coverages.length, 0);

  const input = add([date(1), date(2)], { replacedUserId: absent });
  const saved = await coverage.mutateDiaristCoverages(planner, first, input);
  assert.deepEqual(await coverage.mutateDiaristCoverages(planner, first, input), saved);
  await assert.rejects(coverage.mutateDiaristCoverages(planner, second, add([date(2)])), { code: 'DP_DIARIST_AGENDA_CONFLICT' });
  assert.equal(saved.coverages[0].replacedUserName, 'Pessoa substituída');
  assert.equal(saved.coverages[0].startTime, '07:00');
  assert.doesNotMatch(JSON.stringify(await coverage.listDiaristCoverages(viewer, scope)), /private@|52998224725|defaultAmount/);
  await assert.rejects(deleteDPSchedule({ context: manager, scheduleId: first, requestId: randomUUID() }), { code: 'DP_SCHEDULE_HAS_DIARIST_COVERAGE' });

  const races = await Promise.allSettled([
    coverage.mutateDiaristCoverages(planner, first, add([date(10)])),
    coverage.mutateDiaristCoverages(planner, second, add([date(10)])),
  ]);
  assert.equal(races.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(races.find((result) => result.status === 'rejected').reason.code, 'DP_DIARIST_AGENDA_CONFLICT');

  const initialPreview = await directory.previewDiaristInactivation(manager, diaristId);
  const [moved] = (await coverage.mutateDiaristCoverages(planner, first, {
    action: 'update', requestId: randomUUID(), expectedVersion: 1, coverageId: saved.coverages[0].id,
    diaristId, shiftDefinitionId: shift, date: date(3), reason: 'Mudança da data', replacedUserId: absent,
  })).coverages;
  assert.equal(moved.version, 2);
  const privateReason = 'Justificativa reservada do cadastro de teste';
  const inactivate = (preview, mode, coverageIds) => ({ action: 'inactivate', requestId: randomUUID(), diaristId,
    expectedVersion: preview.version, previewToken: preview.previewToken, mode, coverageIds, reason: privateReason });
  await assert.rejects(directory.mutateDiarist(manager, inactivate(initialPreview, 'keep')), { code: 'DP_DIARIST_PREVIEW_STALE' });
  const preview = await directory.previewDiaristInactivation(manager, diaristId);
  const directoryOnly = actor(workspaceId, manager.decoded.uid, { view: false, publish: false });
  const directoryOnlyPreview = await directory.previewDiaristInactivation(directoryOnly, diaristId);
  assert.deepEqual(directoryOnlyPreview, preview);
  assert.ok(directoryOnlyPreview.coverages.length > 0);
  for (const item of directoryOnlyPreview.coverages) {
    assert.deepEqual(Object.keys(item).sort(), ['date', 'endTime', 'id', 'overnight', 'shiftName', 'startTime', 'unitName']);
  }
  assert.deepEqual(directoryOnlyPreview.coverages.find((item) => item.id === moved.id), {
    id: moved.id, date: date(3), unitName: 'Unidade de cobertura', shiftName: 'Manhã',
    startTime: '07:00', endTime: '12:00', overnight: false,
  });
  assert.doesNotMatch(JSON.stringify(directoryOnlyPreview), /Pessoa substituída|Substituição planejada|Mudança da data/);
  await assert.rejects(directory.mutateDiarist(directoryOnly, inactivate(preview, 'cancel_all')), { code: 'DP_DIARIST_CANCELLATION_FORBIDDEN' });
  const inactive = await directory.mutateDiarist(manager, inactivate(preview, 'cancel_selected', [moved.id]));
  assert.deepEqual(inactive.cancelledCoverageIds, [moved.id]);
  await assert.rejects(directory.mutateDiarist(manager, { ...registryInput, requestId: randomUUID() }), { code: 'DP_DIARIST_CPF_IN_USE' });

  const state = await coverage.getDiaristCoverage(viewer, scope, moved.id);
  assert.equal(state.coverage.status, 'cancelled');
  assert.deepEqual(state.history.map(({ action }) => action), ['cancel', 'update', 'create']);
  assert.equal(state.history[0].reason, 'Cobertura cancelada durante a inativação da diarista.');
  assert.ok(!JSON.stringify(state).includes(privateReason));
  const cancellationEvent = await dbAdmin.collection('dp_diarist_events').doc(state.history[0].id).get();
  assert.ok(!JSON.stringify(cancellationEvent.data()).includes(privateReason));
  const directoryDetail = await directory.getDiarist(directoryOnly, diaristId);
  assert.equal(directoryDetail.history.find(({ action }) => action === 'inactivate').reason, privateReason);
  assert.equal(state.history[1].previous.date, date(1));
  assert.equal(state.history[1].current.date, date(3));
  assert.equal((await coverage.getDiaristCoverage(viewer, scope, saved.coverages[1].id)).coverage.status, 'scheduled');
  assert.equal((await directory.getDiarist(manager, diaristId)).diarist.status, 'inactive');
  assert.deepEqual((await coverage.listCoverageCandidates(planner)).candidates, []);
  await assert.rejects(coverage.mutateDiaristCoverages(planner, first, add([date(13)])), { code: 'DP_DIARIST_INACTIVE' });

  const reactivated = await directory.mutateDiarist(manager, { action: 'reactivate', requestId: randomUUID(),
    diaristId, expectedVersion: inactive.version, reason: 'Retorno ao cadastro' });
  assert.equal(reactivated.version, 3);
  const kept = await directory.mutateDiarist(directoryOnly, inactivate(await directory.previewDiaristInactivation(manager, diaristId), 'keep'));
  assert.deepEqual(kept.cancelledCoverageIds, []);
  await directory.mutateDiarist(manager, { action: 'reactivate', requestId: randomUUID(), diaristId, expectedVersion: kept.version, reason: 'Retorno autorizado' });

  const pastId = saved.coverages[1].id;
  await dbAdmin.collection('dp_diarist_coverages').doc(pastId).update({ startAt: Date.now() - 60_000, endAt: Date.now() - 1 });
  await assert.rejects(coverage.mutateDiaristCoverages(planner, first, { action: 'cancel', requestId: randomUUID(),
    coverageId: pastId, expectedVersion: 1, reason: 'Cancelar passado' }), { code: 'DP_DIARIST_COVERAGE_IMMUTABLE' });
  const allPreview = await directory.previewDiaristInactivation(manager, diaristId);
  assert.ok(!allPreview.coverages.some(({ id }) => id === pastId));
  const cancelled = await directory.mutateDiarist(manager, inactivate(allPreview, 'cancel_all'));
  assert.equal(cancelled.cancelledCoverageIds.length, 1);
  assert.equal((await coverage.getDiaristCoverage(viewer, scope, pastId)).coverage.status, 'scheduled');

  const subject = { namespace: 'main.diarists', id: diaristId };
  const inventoryId = await collectPersonSource({ actor: manager, sourceId: 'diarist-directory', ref: subject, limit: 10 });
  assert.equal(inventoryId.items[0].id, diaristId);
  const subjectEvents = await collectPersonSource({ actor: manager, sourceId: 'diarist-coverage-events', ref: subject, limit: 10 });
  assert.ok(subjectEvents.items.length > 0);
  assert.equal(subjectEvents.items[0].role, 'subject');
  const authorEvents = await collectPersonSource({ actor: manager, sourceId: 'diarist-directory-event-actors',
    ref: { namespace: 'main.users', id: manager.decoded.uid }, limit: 10 });
  assert.ok(authorEvents.items.length > 0);
  assert.equal(authorEvents.items[0].role, 'actor');
  assert.doesNotMatch(JSON.stringify(inventoryId), /private@|52998224725/);
});

test('gravações consultam os fechamentos atuais da unidade no rascunho ou na publicação', { timeout: 120_000 }, async () => {
  const tag = randomUUID().slice(0, 8);
  const workspaceId = WORKSPACE_ID;
  const manager = actor(workspaceId, `gestor-${tag}`);
  const unitId = `unidade-${tag}`;
  const primary = `escala-${tag}`;
  const sibling = `escala-legada-${tag}`;
  const shiftId = `turno-${tag}`;
  const year = new Date().getUTCFullYear() + 1;
  const date = (day) => `${year}-02-${String(day).padStart(2, '0')}`;
  const seed = dbAdmin.batch();
  seed.set(dbAdmin.collection('dp_units').doc(unitId), { workspaceId, name: 'Unidade', timeZone: 'America/Fortaleza' });
  seed.set(dbAdmin.collection('dp_schedules').doc(primary), { workspaceId, unitId, year, month: 2, closedDates: [date(2)] });
  seed.set(dbAdmin.collection('dp_schedules').doc(sibling), { unitId, year, month: 2 });
  for (let index = 0; index < 21; index++) {
    seed.set(dbAdmin.collection('dp_schedules').doc(`0-outro-workspace-${tag}-${index}`), {
      workspaceId: 'outro-workspace', unitId, year, month: 2, closedDates: [date(1), date(2)],
    });
  }
  seed.set(dbAdmin.collection('dp_shiftDefinitions').doc(shiftId), { workspaceId, name: 'Manhã', startTime: '08:00', endTime: '12:00' });
  await seed.commit();

  const { diaristId } = await directory.mutateDiarist(manager, { action: 'create', requestId: randomUUID(),
    profile: { fullName: 'Diarista de teste', cpf: '12345678909' } });
  const changeDay = (scheduleId, day, closed) => saveClosedScheduleDay({
    context: manager, scheduleId, date: date(day), requestId: randomUUID(), input: { closed, schedules: [{ scheduleId, unitId }] },
  });
  const create = (dates) => coverage.mutateDiaristCoverages(manager, primary, {
    action: 'create', requestId: randomUUID(), shiftDefinitionId: shiftId, diaristId, dates, reason: 'Cobertura de teste',
  });
  const scope = await resolveCoverageScope(manager, primary);
  await assert.rejects(create([date(1), date(2)]), { code: 'DP_DIARIST_UNIT_DAY_CLOSED' });
  assert.deepEqual((await coverage.listDiaristCoverages(manager, scope)).coverages, []);

  await changeDay(primary, 2, false);
  const [row] = (await create([date(2)])).coverages;
  const listed = await coverage.getDiaristCoverage(manager, scope, row.id);
  assert.equal(listed.coverage.version, 1);
  const edit = {
    action: 'update', requestId: randomUUID(), coverageId: row.id, expectedVersion: 1,
    shiftDefinitionId: shiftId, diaristId, date: date(3), reason: 'Editar após revisar',
  };

  // The editor was opened before another operator closed the same unit through a legacy sibling schedule.
  await changeDay(sibling, 3, true);
  await assert.rejects(coverage.mutateDiaristCoverages(manager, primary, edit), { code: 'DP_DIARIST_UNIT_DAY_CLOSED' });
  await assert.rejects(create([date(3)]), { code: 'DP_DIARIST_UNIT_DAY_CLOSED' });
  assert.equal((await coverage.getDiaristCoverage(manager, scope, row.id)).coverage.version, 1);
  assert.equal((await coverage.listDiaristCoverages(manager, scope)).coverages.length, 1);

  await changeDay(sibling, 3, false);
  const [edited] = (await coverage.mutateDiaristCoverages(manager, primary, edit)).coverages;
  assert.equal(edited.date, date(3));
  assert.equal(edited.version, 2);
});

test('contrato das duas rotas recusa chamadas sem autenticação', async () => {
  const path = 'http://localhost/api/dp/diarists';
  const schedule = 'http://localhost/api/dp/schedules/s1/diarist-coverages';
  const ctx = { params: Promise.resolve({ scheduleId: 's1' }) };
  for (const res of await Promise.all([
    directoryRoute.GET(new NextRequest(path), {}),
    directoryRoute.POST(new NextRequest(path, { method: 'POST', body: '{}' }), {}),
    coverageRoute.GET(new NextRequest(schedule), ctx),
    coverageRoute.POST(new NextRequest(schedule, { method: 'POST', body: '{}' }), ctx),
  ])) assert.equal(res.status, 401);
});


test('noturno de catálogo usa o fim no dia seguinte e preserva turno e falta oficiais da pessoa substituída', { timeout: 120_000 }, async () => {
  const tag = randomUUID().slice(0, 8);
  const workspaceId = `noite-${tag}`;
  const manager = actor(workspaceId, `manager-${tag}`);
  const unitId = `unit-${tag}`;
  const scheduleId = `schedule-${tag}`;
  const absent = `absent-${tag}`;
  const year = new Date().getUTCFullYear() + 1;
  const date = (day) => `${year}-01-${String(day).padStart(2, '0')}`;
  const zone = 'America/Fortaleza';
  const definitions = {
    long: { startTime: '20:00', endTime: '21:00', overnight: true },
    equal: { startTime: '20:00', endTime: '20:00', overnight: true },
    maximum: { startTime: '00:00', endTime: '23:59', overnight: true },
    morning: { startTime: '09:00', endTime: '10:00' },
    afterRest: { startTime: '10:59', endTime: '11:59' },
    sameDay: { startTime: '21:00', endTime: '22:00' },
    legacyOvernight: { startTime: '22:00', endTime: '06:00' },
    equalWithoutOvernight: { startTime: '22:00', endTime: '22:00' },
  };
  const shiftId = (key) => `shift-${key}-${tag}`;
  const schedule = dbAdmin.collection('dp_schedules').doc(scheduleId);
  const absence = dbAdmin.collection('dp_absenceOperationalAvailability').doc(`absence-${tag}`);
  const person = dbAdmin.collection('users').doc(absent);
  const regularShift = schedule.collection('shifts').doc('regular');
  const seed = dbAdmin.batch();
  seed.set(schedule, { workspaceId, unitId, year, month: 1, publicationStatus: 'published', publicationVersion: 1 });
  seed.set(dbAdmin.collection('dp_units').doc(unitId), { workspaceId, name: 'Unidade Fortaleza', timeZone: zone });
  seed.set(person, { workspaceId, username: 'Pessoa da unidade', unitIds: [unitId], isActive: true });
  seed.set(regularShift, { workspaceId, userId: absent, date: date(1), unitId, type: 'work', startTime: '20:00', endTime: '21:00' });
  seed.set(absence, { workspaceId, beneficiaryUid: absent, unitId, monthKeys: [`${year}-01`], state: 'active', startDate: date(1), endDate: date(1), intervals: [] });
  for (const [key, times] of Object.entries(definitions)) {
    seed.set(dbAdmin.collection('dp_shiftDefinitions').doc(shiftId(key)), { workspaceId, name: key, ...times });
  }
  await seed.commit();
  const originalShifts = await listScheduleShifts(manager, scheduleId);
  const originalAbsences = await listScheduleAbsences(manager, scheduleId);
  assert.equal(originalShifts.length, 1);
  assert.equal(originalShifts[0].userId, absent);
  assert.equal(originalAbsences.length, 1);
  assert.equal(originalAbsences[0].beneficiaryUid, absent);

  const { diaristId } = await directory.mutateDiarist(manager, { action: 'create', requestId: randomUUID(),
    profile: { fullName: 'Diarista Noturna', cpf: '52998224725', availability: { from: date(7), to: date(7), reason: 'Indisponível' } } });
  const assign = (day, key, replacedUserId) => coverage.mutateDiaristCoverages(manager, scheduleId, {
    action: 'create', requestId: randomUUID(), diaristId, shiftDefinitionId: shiftId(key), dates: [date(day)],
    reason: 'Cobertura de escala', replacedUserId,
  });
  const [long] = (await assign(1, 'long', absent)).coverages;
  assert.equal(long.overnight, true);
  assert.equal(long.replacedUserId, absent);
  await assert.rejects(assign(2, 'morning'), { code: 'DP_DIARIST_AGENDA_CONFLICT' });
  await assert.rejects(assign(6, 'long'), { code: 'DP_DIARIST_UNAVAILABLE' });
  const [equal] = (await assign(8, 'equal')).coverages;
  assert.equal(equal.overnight, true);
  const [widest] = (await assign(12, 'maximum')).coverages;
  await assert.rejects(assign(14, 'morning'), { code: 'DP_DIARIST_AGENDA_CONFLICT' });
  const [boundary] = (await assign(14, 'afterRest')).coverages;
  assert.equal(boundary.overnight, false);
  const [legacy] = (await assign(17, 'legacyOvernight')).coverages;
  assert.equal(legacy.overnight, true);
  await assert.rejects(assign(18, 'morning'), { code: 'DP_DIARIST_AGENDA_CONFLICT' });
  await assert.rejects(assign(19, 'equalWithoutOvernight'), { code: 'DP_DIARIST_SHIFT_INVALID' });
  const rows = await dbAdmin.getAll(...[long, equal, widest, boundary, legacy].map(({ id }) => dbAdmin.collection('dp_diarist_coverages').doc(id)));
  assert.deepEqual(rows.map(row => row.get('endAt') - row.get('startAt')), [1500, 1440, 2879, 60, 480].map(minutes => minutes * 60_000));
  assert.equal(rows[3].get('startAt') - rows[2].get('endAt'), 11 * 60 * 60 * 1000);
  assert.equal(new Date(rows[4].get('endAt')).toISOString(), `${date(18)}T09:00:00.000Z`);
  assert.equal(new Date(rows[0].get('endAt')).toISOString(), `${date(3)}T00:00:00.000Z`);

  await coverage.mutateDiaristCoverages(manager, scheduleId, {
    action: 'update', requestId: randomUUID(), expectedVersion: 1, coverageId: long.id, diaristId,
    date: date(1), shiftDefinitionId: shiftId('sameDay'), replacedUserId: absent, reason: 'Ajuste do horário de cobertura',
  });
  const scope = await resolveCoverageScope(manager, scheduleId);
  const result = await coverage.getDiaristCoverage(manager, scope, long.id);
  const change = result.history.find(event => event.action === 'update');
  assert.equal(change.previous.overnight, true);
  assert.equal(change.current.overnight, false);
  assert.doesNotMatch(JSON.stringify(result), /previousTemporal|currentTemporal|startAt|endAt|timeZone/);
  const persisted = await dbAdmin.collection('dp_diarist_events').doc(change.id).get();
  assert.deepEqual(persisted.get('previousTemporal'), { timeZone: zone, startAt: rows[0].get('startAt'), endAt: rows[0].get('endAt') });
  assert.deepEqual(persisted.get('currentTemporal'), {
    timeZone: zone, startAt: Date.parse(`${date(2)}T00:00:00.000Z`), endAt: Date.parse(`${date(2)}T01:00:00.000Z`),
  });

  assert.deepEqual(await listScheduleShifts(manager, scheduleId), originalShifts);
  assert.deepEqual(await listScheduleAbsences(manager, scheduleId), originalAbsences);
  assert.equal((await dbAdmin.collection('users').doc(diaristId).get()).exists, false);
});

test('API restringe CPF à gestão global e edição de coberturas à unidade e à publicação', { timeout: 120_000 }, async (t) => {
  const tag = randomUUID().slice(0, 8);
  const emailFor = (uid) => `${uid}@example.test`;
  const password = 'synthetic-test-password';
  const users = [];
  t.after(async () => {
    await Promise.all(users.map((uid) => authAdmin.deleteUser(uid)));
  });
  const coverageUnit = `unidade-cpf-${tag}`;
  const otherUnit = `outra-unidade-cpf-${tag}`;
  async function signIn(label, manage, scope, { publish = true, unitIds = [] } = {}) {
    const uid = `diarist-cpf-${label}-${tag}`;
    const email = emailFor(uid);
    await authAdmin.createUser({ uid, email, password });
    users.push(uid);
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await Promise.all([
      dbAdmin.collection('profiles').doc(uid).set({
        permissions: { dp: { view: true, diarists: { manage }, schedules: { view: true, edit: true, publish } } },
      }),
      dbAdmin.collection('users').doc(uid).set({ username: uid, email, profileId: uid, isActive: true,
        sessionVersion: 0, profileCompliance: { status: 'complete', policyVersion: 1 }, unitAccessScope: scope, unitAccessUnitIds: unitIds,
      }),
    ]);
    const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    assert.equal(response.ok, true);
    return { uid, bearer: (await response.json()).idToken };
  }
  const [authorized, planner, limited, editor] = await Promise.all([
    signIn('allowed', true, 'all'), signIn('planner', false, 'all'),
    signIn('limited', true, 'selected', { unitIds: [otherUnit] }),
    signIn('editor', false, 'selected', { publish: false, unitIds: [coverageUnit] }),
  ]);
  const manager = actor(WORKSPACE_ID, authorized.uid);
  const { diaristId } = await directory.mutateDiarist(manager, { action: 'create', requestId: randomUUID(),
    profile: { fullName: 'Pessoa privada', cpf: '52998224725', phone: '85900000000', pixKey: 'privado@example.test', defaultAmount: 97.60 } });
  const { diaristId: outsideDiaristId } = await directory.mutateDiarist(actor(`outro-${tag}`, authorized.uid), { action: 'create', requestId: randomUUID(),
    profile: { fullName: 'Pessoa de outro workspace', cpf: '11144477735' } });

  const path = 'http://localhost/api/dp/diarists';
  const readDirectory = (bearer, query = '') => directoryRoute.GET(new NextRequest(path + query, {
    headers: { Authorization: `Bearer ${bearer}` },
  }), {});
  const list = await readDirectory(authorized.bearer, '?status=all');
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('Cache-Control'), 'private, no-store');
  const { diarists } = await list.json();
  assert.deepEqual(diarists.find(({ id }) => id === diaristId), { id: diaristId, fullName: 'Pessoa privada', status: 'active' });
  assert.ok(diarists.every((row) => Object.keys(row).sort().join(',') === 'fullName,id,status'));
  assert.ok(diarists.every(({ id }) => id !== outsideDiaristId));
  const detail = await readDirectory(authorized.bearer, `?diaristId=${diaristId}`);
  assert.equal(detail.status, 200);
  const individual = (await detail.json()).diarist;
  assert.deepEqual([individual.cpf, individual.phone, individual.pixKey, individual.defaultAmount],
    ['52998224725', '85900000000', 'privado@example.test', 97.60]);
  for (const user of [planner, limited]) {
    assert.equal((await readDirectory(user.bearer, '?status=all')).status, 403);
    assert.equal((await readDirectory(user.bearer, `?diaristId=${diaristId}`)).status, 403);
  }

  const lookup = (bearer, body = { action: 'lookup_cpf', cpf: '529.982.247-25' }) => directoryRoute.POST(new NextRequest(path, {
    method: 'POST', headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), {});
  for (const user of [planner, limited]) assert.equal((await lookup(user.bearer)).status, 403);
  assert.equal((await lookup(null)).status, 401);
  const found = await lookup(authorized.bearer);
  assert.equal(found.status, 200);
  assert.equal(found.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await found.json(), { id: diaristId });
  const bad = await lookup(authorized.bearer, { action: 'lookup_cpf', cpf: '529.982' });
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /529\.982/);
  const anotherWorkspace = await lookup(authorized.bearer, { action: 'lookup_cpf', cpf: '11144477735' });
  assert.equal(anotherWorkspace.status, 200);
  assert.deepEqual(await anotherWorkspace.json(), { id: null });
  const scheduleId = `escala-cpf-${tag}`;
  const shiftId = `turno-cpf-${tag}`;
  const year = new Date().getUTCFullYear() + 1;
  await Promise.all([
    dbAdmin.collection('dp_units').doc(coverageUnit).set({ workspaceId: WORKSPACE_ID, name: 'Unidade de teste', timeZone: 'America/Fortaleza' }),
    dbAdmin.collection('dp_schedules').doc(scheduleId).set({ workspaceId: WORKSPACE_ID, unitId: coverageUnit, year, month: 1 }),
    dbAdmin.collection('dp_shiftDefinitions').doc(shiftId).set({ workspaceId: WORKSPACE_ID, name: 'Manhã', startTime: '08:00', endTime: '12:00' }),
  ]);
  const coveragePath = `http://localhost/api/dp/schedules/${scheduleId}/diarist-coverages`;
  const coverageContext = { params: Promise.resolve({ scheduleId }) };
  const coverageRequest = (bearer, method, body, query = '') => new NextRequest(coveragePath + query, {
    method, headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const byCandidate = (bearer, id) => coverageRoute.GET(
    coverageRequest(bearer, 'GET', undefined, `?candidateId=${id}`), coverageContext,
  );
  const candidate = await byCandidate(planner.bearer, diaristId);
  assert.equal(candidate.status, 200);
  assert.equal(candidate.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await candidate.json(), { candidate: { id: diaristId, fullName: 'Pessoa privada', availability: null } });
  const outsideCandidate = await byCandidate(planner.bearer, outsideDiaristId);
  assert.equal(outsideCandidate.status, 200);
  assert.deepEqual(await outsideCandidate.json(), { candidate: null });
  assert.equal((await byCandidate(editor.bearer, diaristId)).status, 403);
  assert.equal((await byCandidate(limited.bearer, diaristId)).status, 403);
  const fields = { shiftDefinitionId: shiftId, diaristId, reason: 'Cobertura de teste' };
  const created = await coverageRoute.POST(coverageRequest(authorized.bearer, 'POST', {
    ...fields, action: 'create', requestId: randomUUID(), dates: [`${year}-01-01`],
  }), coverageContext);
  assert.equal(created.status, 200);
  const [row] = (await created.json()).coverages;
  const edit = { ...fields, action: 'update', requestId: randomUUID(), coverageId: row.id, expectedVersion: 1, date: `${year}-01-02` };

  const deniedBetweenUnits = await coverageRoute.GET(coverageRequest(limited.bearer, 'GET', undefined, `?coverageId=${row.id}`), coverageContext);
  assert.equal(deniedBetweenUnits.status, 403);
  assert.equal((await deniedBetweenUnits.json()).error.code, 'DP_DIARIST_UNIT_FORBIDDEN');
  const allowedWithinUnit = await coverageRoute.GET(coverageRequest(editor.bearer, 'GET', undefined, `?coverageId=${row.id}`), coverageContext);
  assert.equal(allowedWithinUnit.status, 200);
  assert.equal((await allowedWithinUnit.json()).coverage.version, 1);
  for (const [user, code] of [[limited, 'DP_DIARIST_UNIT_FORBIDDEN'], [editor, 'DP_DIARIST_COVERAGE_FORBIDDEN']]) {
    const denied = await coverageRoute.POST(coverageRequest(user.bearer, 'POST', edit), coverageContext);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, code);
  }
  const result = await coverageRoute.POST(coverageRequest(authorized.bearer, 'POST', edit), coverageContext);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).coverages[0].version, 2);

  const preview = await directory.previewDiaristInactivation(manager, diaristId);
  await directory.mutateDiarist(manager, { action: 'inactivate', mode: 'keep', requestId: randomUUID(), diaristId,
    expectedVersion: preview.version, previewToken: preview.previewToken, reason: 'Inativação de teste' });
  const inactive = await lookup(authorized.bearer);
  assert.equal(inactive.status, 200);
  assert.deepEqual(await inactive.json(), { id: null });
  const inactiveCandidate = await byCandidate(planner.bearer, diaristId);
  assert.equal(inactiveCandidate.status, 200);
  assert.deepEqual(await inactiveCandidate.json(), { candidate: null });
});
