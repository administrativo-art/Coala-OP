import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository', databaseId: 'coala' });
// The function runtime owns its SDK. Mixing web Firestore with function FieldValue
// instances breaks transform serialization when both dependency trees are installed.
await import('../../functions/src/app-init.ts');
const { getFirestore } = createRequire(new URL('../../functions/package.json', import.meta.url))('firebase-admin/firestore');
const dbAdmin = getFirestore('coala');
const { applyUserTerminationEffects } = await import('../../functions/src/user-termination-effects.ts');
const { readOfficialScheduleShifts } = await import('../../functions/src/official-schedule.ts');
const { occupancyClockId, ABSENCE_OPERATIONAL_COVERAGE_HASH } = await import('../../functions/src/absence-occupancy-clock.ts');

test('desligamento remove turnos futuros da revisão e do legado com relógios e índice coerentes', async () => {
  const suffix = randomUUID().slice(0, 8);
  const workspaceId = `termination-rev-${suffix}`;
  const userId = `${workspaceId}-user`;
  const unitId = `${workspaceId}-unit`;
  const revisionId = 'rev-1';
  const effectiveDate = '2027-12-10';
  const schedule = dbAdmin.collection('dp_schedules').doc(`${workspaceId}-schedule`);
  const legacy = dbAdmin.collection('dp_schedules').doc(`${workspaceId}-legacy`);
  const shifts = [{ id: 'past', date: '2027-12-09' },
    ...Array.from({ length: 21 }, (_, index) => ({ id: `future-${index + 1}`,
      date: `2027-12-${String(index + 11).padStart(2, '0')}` }))]
    .map((shift) => ({ ...shift, scheduleId: schedule.id, unitId, userId, type: 'work',
    startTime: '09:00', endTime: '17:00' }));
  const legacyShift = { scheduleId: legacy.id, unitId, userId, date: '2027-12-13',
    type: 'work', startTime: '09:00', endTime: '17:00' };
  const epoch = randomUUID();
  const index = dbAdmin.collection('dp_personScheduleIndex').doc(createHash('sha256')
    .update(`${userId}:2027-12`).digest('hex'));
  const readiness = dbAdmin.collection('dp_absenceOperationalReadiness').doc(workspaceId);
  try {
    await Promise.all([
      schedule.set({ workspaceId, year: 2027, month: 12, unitId, activeRevisionId: revisionId,
        publicationStatus: 'published', publicationVersion: 1, operationalVersion: 0,
        shiftCount: shifts.length, goalEligibilityVersion: 0, journeyValidationVersion: 0 }),
      schedule.collection('revisions').doc(revisionId).set({ status: 'ready', scheduleId: schedule.id, shiftCount: shifts.length }),
      schedule.collection('revisions').doc(revisionId).collection('people').doc(userId).set({ shifts }),
      ...shifts.map((shift) => schedule.collection('revisions').doc(revisionId).collection('entries').doc(shift.id).set(shift)),
      schedule.collection('shifts').doc('future-1').set(shifts[1]),
      legacy.set({ workspaceId, year: 2027, month: 12, unitId, shiftCount: 1 }),
      legacy.collection('shifts').doc('legacy-work').set(legacyShift),
      index.set({ userId, competence: '2027-12', scheduleIds: [schedule.id] }),
      readiness.set({ workspaceId, state: 'ready', bootstrapComplete: true,
        coverageHash: ABSENCE_OPERATIONAL_COVERAGE_HASH, scopeKind: 'workspace_all',
        scopeHash: 'a'.repeat(64), epoch }),
    ]);
    assert.deepEqual((await readOfficialScheduleShifts(dbAdmin, await schedule.get(),
      { date: '2027-12-11', userIds: [userId] })).map((shift) => shift.id), ['future-1']);
    const report = await applyUserTerminationEffects({ db: dbAdmin, hrDb: dbAdmin, checklistDb: dbAdmin,
      userId, user: { username: 'Colaboradora', terminationDate: effectiveDate },
      workspaceId, now: new Date('2027-12-14T12:00:00Z') });
    assert.equal(report.counts.futureShiftsRemoved, 22);
    assert.deepEqual((await readOfficialScheduleShifts(dbAdmin, await schedule.get(), { userIds: [userId] }))
      .map((shift) => shift.id), ['past']);
    assert.deepEqual((await readOfficialScheduleShifts(dbAdmin, await schedule.get())).map((shift) => shift.id), ['past']);
    assert.equal((await schedule.collection('shifts').doc('future-1').get()).exists, true);
    assert.equal((await schedule.get()).get('shiftCount'), 1);
    assert.equal((await schedule.get()).get('operationalVersion'), 2);
    assert.equal((await index.get()).get('scheduleIds').includes(schedule.id), true);
    assert.equal((await legacy.collection('shifts').doc('legacy-work').get()).exists, false);
    for (const date of ['2027-12-11', '2027-12-13', '2027-12-31']) {
      const clock = await dbAdmin.collection('dp_absenceOccupancyClocks').doc(occupancyClockId(workspaceId, userId, date)).get();
      assert.equal(clock.get('version'), date === '2027-12-13' ? 2 : 1);
    }
  } finally {
    await Promise.all([
      ...shifts.map((shift) => schedule.collection('revisions').doc(revisionId).collection('entries').doc(shift.id).delete()),
      ...shifts.map((shift) => schedule.collection('operationalOverlays').doc(revisionId).collection('entries').doc(shift.id).delete()),
      schedule.collection('revisions').doc(revisionId).collection('people').doc(userId).delete(),
      schedule.collection('operationalOverlays').doc(revisionId).collection('people').doc(userId).delete(),
      schedule.collection('revisions').doc(revisionId).delete(), schedule.collection('shifts').doc('future-1').delete(),
      legacy.collection('shifts').doc('legacy-work').delete(), legacy.delete(), schedule.delete(), index.delete(), readiness.delete(),
      ...shifts.filter((shift) => shift.date > effectiveDate).map((shift) => dbAdmin.collection('dp_absenceOccupancyClocks')
        .doc(occupancyClockId(workspaceId, userId, shift.date)).delete()),
      dbAdmin.collection('terminationImpactReports').doc(`${userId}__${effectiveDate}`).delete(),
    ]);
  }
});

const nullableOfficialFields = ['unitId', 'startTime', 'endTime', 'shiftDefinitionId'];
const officialDayOff = (id, userId = 'null-person-a', date = '2027-12-10') => ({
  id, userId, date, type: 'day_off', unitId: null, startTime: null, endTime: null, shiftDefinitionId: null,
});
const orderedShifts = (rows) => rows.map(row => {
  const copy = { ...row };
  delete copy.scheduleId;
  return copy;
})
  .sort((left, right) => left.id.localeCompare(right.id));

async function assertNoOfficialSourceWrites(before) {
  for (const old of before) {
    const after = await old.ref.get();
    assert.equal(after.updateTime.isEqual(old.updateTime), true, `reader must not write ${old.ref.path}`);
    assert.deepEqual(after.data(), old.data(), `reader must not migrate ${old.ref.path}`);
  }
}

test('nullable optionals agree across legacy, revision, person projection and overlays without source writes', async () => {
  const prefix = `official-null-${randomUUID().slice(0, 8)}`;
  const revision = dbAdmin.collection('dp_schedules').doc(`${prefix}-revision`);
  const legacy = dbAdmin.collection('dp_schedules').doc(`${prefix}-legacy`);
  const manifest = revision.collection('revisions').doc('rev-1');
  const overlay = revision.collection('operationalOverlays').doc('rev-1');
  const dayOff = officialDayOff('nullable');
  const work = { ...officialDayOff('work', 'null-person-a', '2027-12-11'),
    type: 'work', unitId: 'null-unit', startTime: '09:00', endTime: '17:00' };
  const removed = officialDayOff('removed');
  const other = officialDayOff('other', 'null-person-b');
  const edited = { ...dayOff, notes: 'overlay preserved' };
  const created = officialDayOff('created');
  const base = [dayOff, work, removed, other];
  const effective = [edited, work, other, created];
  try {
    await Promise.all([
      revision.set({ year: 2027, month: 12, activeRevisionId: 'rev-1', publicationVersion: 1,
        operationalVersion: 0, publicationStatus: 'published' }),
      legacy.set({ year: 2027, month: 12, publicationStatus: 'published', publicationVersion: 1 }),
      manifest.set({ status: 'ready', scheduleId: revision.id }),
      ...base.map(row => manifest.collection('entries').doc(row.id).set(row)),
      manifest.collection('people').doc('null-person-a').set({ shifts: [dayOff, work, removed] }),
      manifest.collection('people').doc('null-person-b').set({ shifts: [other] }),
      overlay.collection('entries').doc('nullable').set({ value: edited }),
      overlay.collection('entries').doc('removed').set({ value: null }),
      overlay.collection('entries').doc('created').set({ value: created }),
      overlay.collection('people').doc('null-person-a').set({ edits: { nullable: edited, removed: null, created } }),
      ...effective.map(row => legacy.collection('shifts').doc(row.id).set(row)),
    ]);
    const refs = [revision, legacy, manifest,
      ...base.map(row => manifest.collection('entries').doc(row.id)),
      manifest.collection('people').doc('null-person-a'), manifest.collection('people').doc('null-person-b'),
      ...['nullable', 'removed', 'created'].map(id => overlay.collection('entries').doc(id)),
      overlay.collection('people').doc('null-person-a'),
      ...effective.map(row => legacy.collection('shifts').doc(row.id))];
    const before = await Promise.all(refs.map(ref => ref.get()));
    const revisionSnapshot = await revision.get();
    const all = await readOfficialScheduleShifts(dbAdmin, revisionSnapshot);
    const legacyAll = await readOfficialScheduleShifts(dbAdmin, await legacy.get());
    const person = await readOfficialScheduleShifts(dbAdmin, revisionSnapshot, { userIds: ['null-person-a'] });
    const scoped = await readOfficialScheduleShifts(dbAdmin, revisionSnapshot,
      { userIds: ['null-person-a'], date: '2027-12-10' });
    const legacyScoped = await readOfficialScheduleShifts(dbAdmin, await legacy.get(),
      { userIds: ['null-person-a'], date: '2027-12-10' });

    assert.deepEqual(orderedShifts(all), orderedShifts(legacyAll));
    assert.deepEqual(orderedShifts(person), orderedShifts(all.filter(row => row.userId === 'null-person-a')));
    assert.deepEqual(orderedShifts(scoped), orderedShifts(all.filter(row => row.userId === 'null-person-a' && row.date === '2027-12-10')));
    assert.deepEqual(orderedShifts(scoped), orderedShifts(legacyScoped));
    assert.deepEqual(all.map(row => row.id).sort(), ['created', 'nullable', 'other', 'work']);
    assert.equal(all.some(row => row.id === 'removed'), false, 'null overlay remains a tombstone');
    assert.ok(all.every(row => row.scheduleId === revision.id));
    assert.ok(legacyAll.every(row => row.scheduleId === legacy.id));
    assert.equal(all.find(row => row.id === 'nullable').notes, edited.notes);
    for (const row of all.filter(row => row.id !== 'work')) {
      for (const field of nullableOfficialFields) assert.equal(Object.hasOwn(row, field), false);
    }
    const normalizedWork = all.find(row => row.id === 'work');
    assert.equal(normalizedWork.unitId, 'null-unit');
    assert.equal(normalizedWork.startTime, '09:00');
    assert.equal(normalizedWork.endTime, '17:00');
    assert.equal(Object.hasOwn(normalizedWork, 'shiftDefinitionId'), false);
    await assertNoOfficialSourceWrites(before);
  } finally {
    await Promise.all([dbAdmin.recursiveDelete(revision), dbAdmin.recursiveDelete(legacy)]);
  }
});

test('required nulls and non-string optional values remain invalid in all official storage paths', async () => {
  const prefix = `official-invalid-${randomUUID().slice(0, 8)}`;
  const revision = dbAdmin.collection('dp_schedules').doc(`${prefix}-revision`);
  const legacy = dbAdmin.collection('dp_schedules').doc(`${prefix}-legacy`);
  const manifest = revision.collection('revisions').doc('rev-1');
  const personRef = manifest.collection('people').doc('null-person-a');
  const entryRef = manifest.collection('entries').doc('invalid');
  const legacyRef = legacy.collection('shifts').doc('invalid');
  try {
    await Promise.all([
      revision.set({ activeRevisionId: 'rev-1', publicationVersion: 1, operationalVersion: 0 }),
      legacy.set({ publicationVersion: 1 }),
      manifest.set({ status: 'ready', scheduleId: revision.id }),
    ]);
    const revisionSnapshot = await revision.get();
    const legacySnapshot = await legacy.get();
    const cases = [
      ...['userId', 'date', 'type'].map(field => ({ field, value: null, message: /Official shift identity invalid/ })),
      ...nullableOfficialFields.flatMap(field => [42, false, {}, []]
        .map(value => ({ field, value, message: /Official shift field invalid/ }))),
    ];
    for (const scenario of cases) {
      const invalid = { ...officialDayOff('invalid'), [scenario.field]: scenario.value };
      await Promise.all([entryRef.set(invalid), legacyRef.set(invalid), personRef.set({ shifts: [invalid] })]);
      const before = await Promise.all([entryRef.get(), legacyRef.get(), personRef.get()]);
      await assert.rejects(readOfficialScheduleShifts(dbAdmin, legacySnapshot), scenario.message);
      await assert.rejects(readOfficialScheduleShifts(dbAdmin, revisionSnapshot), scenario.message);
      await assert.rejects(readOfficialScheduleShifts(dbAdmin, revisionSnapshot, { userIds: ['null-person-a'] }), scenario.message);
      await assertNoOfficialSourceWrites(before);
    }
  } finally {
    await Promise.all([dbAdmin.recursiveDelete(revision), dbAdmin.recursiveDelete(legacy)]);
  }
});

test('official revision readiness, pointer and version gates remain enforced after nullable normalization', async () => {
  const schedule = dbAdmin.collection('dp_schedules').doc(`official-version-${randomUUID().slice(0, 8)}`);
  const manifest = schedule.collection('revisions').doc('rev-1');
  const baseline = { activeRevisionId: 'rev-1', publicationVersion: 1, operationalVersion: 0 };
  try {
    await schedule.set(baseline);
    await manifest.collection('entries').doc('nullable').set(officialDayOff('nullable'));
    await manifest.set({ status: 'preparing', scheduleId: schedule.id });
    await assert.rejects(readOfficialScheduleShifts(dbAdmin, await schedule.get()), /Official revision manifest invalid/);
    await manifest.set({ status: 'ready', scheduleId: 'wrong-schedule' });
    await assert.rejects(readOfficialScheduleShifts(dbAdmin, await schedule.get()), /Official revision manifest invalid/);
    await manifest.set({ status: 'ready', scheduleId: schedule.id });
    await schedule.update({ activeRevisionId: 'invalid/pointer' });
    await assert.rejects(readOfficialScheduleShifts(dbAdmin, await schedule.get()), /Official revision pointer invalid/);
    for (const changed of [{ activeRevisionId: 'rev-2' }, { publicationVersion: 2 }, { operationalVersion: 1 }]) {
      await schedule.set(baseline);
      const old = await schedule.get();
      await schedule.update(changed);
      const before = await schedule.get();
      await assert.rejects(readOfficialScheduleShifts(dbAdmin, old), /Official schedule changed during read/);
      await assertNoOfficialSourceWrites([before]);
    }
  } finally {
    await dbAdmin.recursiveDelete(schedule);
  }
});
