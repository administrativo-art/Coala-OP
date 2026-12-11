import assert from 'node:assert/strict';
import test from 'node:test';
import { draftDayOffSchema, removeLocalDayOffSchema } from '../../src/features/dp/day-offs/schemas';
import { mergeScheduleDraft, scheduleDraftBaseFingerprint, scheduleShiftFingerprint } from '../../src/lib/dp-schedule-publication';

test('modo local é explícito no rascunho e a remoção local usa corpo estrito sem flag descartável', () => {
  const target = { userId: 'person', unitId: 'unit', date: '2027-11-10' };
  assert.equal(draftDayOffSchema.parse({ ...target, action: 'add', expectedDraftVersion: 0 }).syncMode, undefined);
  assert.equal(draftDayOffSchema.parse({ ...target, action: 'add', expectedDraftVersion: 0, syncMode: 'local' }).syncMode, 'local');
  assert.equal(removeLocalDayOffSchema.safeParse({ ...target, shiftId: 'rest' }).success, true);
  assert.equal(removeLocalDayOffSchema.safeParse({ ...target, shiftId: 'rest', syncMode: 'local' }).success, false);
});

test('rascunho local é legível pela versão atual e falha fechado na comparação de publicadores antigos', () => {
  const value = { type: 'day_off', userId: 'person', date: '2027-11-10', dayOffSyncMode: 'local' };
  const baseFingerprint = scheduleDraftBaseFingerprint(scheduleShiftFingerprint(null), false, true);
  assert.notEqual(baseFingerprint, 'missing'); // Comparação antiga não pode publicar/sincronizar esse rascunho.
  const result = mergeScheduleDraft(new Map(), new Map([['rest', { baseFingerprint, value }]]));
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.merged.get('rest')?.dayOffSyncMode, 'local');
  assert.notEqual(scheduleShiftFingerprint(value), scheduleShiftFingerprint({ ...value, dayOffSyncMode: undefined }));
});
