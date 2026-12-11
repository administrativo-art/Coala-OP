import assert from 'node:assert/strict';
import test from 'node:test';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { readOfficialScheduleShifts } from '../../functions/src/official-schedule';

const optionalFields = ['unitId', 'startTime', 'endTime', 'shiftDefinitionId'] as const;

function legacySource(value: Record<string, unknown>) {
  const query = {
    limit(limit: number) { assert.equal(limit, 3001); return this; },
    async get() { return { size: 1, docs: [{ id: 'stored-shift', data: () => value }] }; },
  };
  const schedule = {
    exists: true,
    id: 'stored-schedule',
    get() { return undefined; },
    ref: { collection(name: string) { assert.equal(name, 'shifts'); return query; } },
  } as unknown as DocumentSnapshot;
  return { db: {} as Firestore, schedule };
}

test('legacy optional nulls become absence in a copy, preserving frozen source and path identities', async () => {
  const source = Object.freeze({
    id: 'untrusted-shift', scheduleId: 'untrusted-schedule',
    userId: 'person-a', date: '2026-12-10', type: 'day_off', notes: 'preserved',
    unitId: null, startTime: null, endTime: null, shiftDefinitionId: null,
  });
  const { db, schedule } = legacySource(source);
  const [result] = await readOfficialScheduleShifts(db, schedule);
  assert.equal(result.id, 'stored-shift');
  assert.equal(result.scheduleId, 'stored-schedule');
  assert.equal(result.userId, source.userId);
  assert.equal(result.date, source.date);
  assert.equal(result.type, source.type);
  assert.equal(result.notes, source.notes);
  for (const field of optionalFields) {
    assert.equal(Object.hasOwn(result, field), false);
    assert.equal(source[field], null);
  }
});

test('required identity nulls remain invalid', async () => {
  for (const field of ['userId', 'date', 'type']) {
    const source = Object.freeze({ userId: 'person-a', date: '2026-12-10', type: 'work', [field]: null });
    const { db, schedule } = legacySource(source);
    await assert.rejects(readOfficialScheduleShifts(db, schedule), /Official shift identity invalid/);
    assert.equal(source[field as keyof typeof source], null);
  }
});

test('optional numbers, booleans, objects and arrays remain invalid', async () => {
  for (const field of optionalFields) {
    for (const invalid of [42, false, {}, []]) {
      const source = Object.freeze({ userId: 'person-a', date: '2026-12-10', type: 'work', [field]: invalid });
      const { db, schedule } = legacySource(source);
      await assert.rejects(readOfficialScheduleShifts(db, schedule), /Official shift field invalid/);
      assert.equal(source[field as keyof typeof source], invalid);
    }
  }
});
