import 'server-only';

import { createHash } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { WORKSPACE_ID } from '@/lib/workspace';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUnit, canAccessUserByUnit } from '@/lib/unit-access';
import { hasPublishedScheduleVersion } from '@/lib/dp-schedule-publication';
import { holdRepPCompetenceForSchedulePublication } from '@/features/dp/rep-p/competence-fence.server';
import { guardOccupancyWrite, operationalGuardRequested } from '@/features/dp/absences/operational/occupancy-guard.server';
import { prepareActiveRevisionOperationalChanges, readActiveRevisionShift } from '@/features/dp/schedules/operational-overlay.server';
import { preparePublicationFenceAdvance } from '@/features/dp/schedules/publication-fence.server';
import type { RemoveDayOffInput, RemoveDayOffResult } from './schemas';

export function assertLocalDayOffPermission(context: ServerUserContext) {
  const permissions = context.permissions.dp?.schedules;
  if (!context.isDefaultAdmin && (!permissions?.view || !permissions.edit || !permissions.publish)) {
    throw new AppError({ code: 'DP_DAY_OFF_LOCAL_FORBIDDEN', kind: 'AUTHORIZATION',
      safeMessage: 'Sem permissão para editar e publicar folgas no Coala.' });
  }
}

function fail(code: string, kind: 'AUTHORIZATION' | 'NOT_FOUND' | 'CONFLICT' | 'DATA_INTEGRITY', safeMessage: string): never {
  throw new AppError({ code, kind, safeMessage });
}

/** Removes only the effective Coala occurrence. The remote operation remains an accurate remote history. */
export async function removeLocalDayOff(params: {
  context: ServerUserContext; scheduleId: string; input: RemoveDayOffInput; requestId: string;
}): Promise<RemoveDayOffResult> {
  const { context, scheduleId, input, requestId } = params;
  assertLocalDayOffPermission(context);
  for (const id of [scheduleId, input.shiftId, input.userId, input.unitId]) {
    if (!id || id.includes('/')) fail('DP_DAY_OFF_LOCAL_TARGET_INVALID', 'CONFLICT', 'Identificador da folga inválido.');
  }
  const scheduleRef = dbAdmin.collection('dp_schedules').doc(scheduleId);
  const initial = await scheduleRef.get();
  const assertSchedule = (schedule: typeof initial) => {
    if (!schedule.exists) fail('DP_SCHEDULE_NOT_FOUND', 'NOT_FOUND', 'Escala não encontrada.');
    const workspace = schedule.get('workspaceId');
    if (workspace === undefined ? context.workspace_id !== WORKSPACE_ID : workspace !== context.workspace_id) {
      fail('DP_DAY_OFF_LOCAL_SCOPE_INVALID', 'AUTHORIZATION', 'Sem acesso a esta escala.');
    }
    if (schedule.get('unitId') !== input.unitId
      || !canAccessUnit(context.userDoc, input.unitId, { isDefaultAdmin: context.isDefaultAdmin })) {
      fail('DP_DAY_OFF_UNIT_FORBIDDEN', 'AUTHORIZATION', 'Sem acesso à unidade desta folga.');
    }
    if (!hasPublishedScheduleVersion(schedule.data() ?? {})
      || `${schedule.get('year')}-${String(schedule.get('month')).padStart(2, '0')}` !== input.date.slice(0, 7)) {
      fail('DP_DAY_OFF_LOCAL_PERIOD_INVALID', 'CONFLICT', 'A folga não pertence a esta escala publicada.');
    }
  };
  assertSchedule(initial);
  const release = await holdRepPCompetenceForSchedulePublication(repPDbAdmin, context.workspace_id, input.date.slice(0, 7), {
    mainDb: dbAdmin, days: [{ uid: input.userId, date: input.date }],
  });
  try {
    return await dbAdmin.runTransaction(async (tx) => {
      const schedule = await tx.get(scheduleRef);
      assertSchedule(schedule);
      if ((schedule.get('activeRevisionId') ?? null) !== (initial.get('activeRevisionId') ?? null)) {
        fail('DP_DAY_OFF_REVISION_CHANGED', 'CONFLICT', 'A revisão da escala mudou. Atualize antes de remover a folga.');
      }
      const shiftRef = scheduleRef.collection('shifts').doc(input.shiftId);
      const revision = schedule.get('activeRevisionId');
      const shift = revision ? await readActiveRevisionShift(tx, schedule, input.shiftId) : (await tx.get(shiftRef)).data() ?? null;
      if (!shift) fail('DP_DAY_OFF_NOT_FOUND', 'NOT_FOUND', 'Folga não encontrada na escala atual.');
      if (shift.type !== 'day_off' || shift.userId !== input.userId || shift.unitId !== input.unitId || shift.date !== input.date) {
        fail('DP_DAY_OFF_REMOVAL_TARGET_MISMATCH', 'CONFLICT', 'A folga mudou. Atualize a escala.');
      }
      const operationId = createHash('sha256').update(JSON.stringify([context.workspace_id, input.userId, input.date])).digest('hex').slice(0, 32);
      const [user, unit, operation] = await tx.getAll(dbAdmin.collection('users').doc(input.userId),
        dbAdmin.collection('dp_units').doc(input.unitId), dbAdmin.collection('dp_bizneo_day_off_operations').doc(operationId));
      if (!user.exists || !canAccessUserByUnit(context.userDoc, user.data() ?? {}, { isDefaultAdmin: context.isDefaultAdmin })) {
        fail('DP_DAY_OFF_LOCAL_USER_FORBIDDEN', 'AUTHORIZATION', 'Sem acesso à colaboradora desta folga.');
      }
      if (!unit.exists) fail('DP_DAY_OFF_UNIT_NOT_FOUND', 'NOT_FOUND', 'Unidade não encontrada.');
      if (shift.bizneoOperationId && shift.bizneoOperationId !== operationId) {
        fail('DP_DAY_OFF_REMOVAL_OPERATION_MISMATCH', 'DATA_INTEGRITY', 'A operação vinculada à folga está inconsistente.');
      }
      if (operation.exists && ['publishing', 'removing'].includes(String(operation.get('status')))) {
        fail('DP_DAY_OFF_LOCAL_REMOTE_IN_PROGRESS', 'CONFLICT', 'Existe uma sincronização em andamento para esta folga.');
      }
      const overlay = revision ? await prepareActiveRevisionOperationalChanges({ tx, schedule, workspaceId: context.workspace_id,
        changes: [{ shiftId: input.shiftId, previous: shift, next: null }], actorId: context.decoded.uid, reason: 'day_off_removed_locally' }) : null;
      const fence = overlay ? null : await preparePublicationFenceAdvance(tx, context.workspace_id, [input.userId]);
      if (operationalGuardRequested()) await guardOccupancyWrite(tx, context.workspace_id,
        [{ beneficiaryUid: input.userId, date: input.date, fromMinute: 0, toMinute: 1440, addsOccupancy: false }], 3);
      const now = Timestamp.now();
      if (overlay) overlay.apply(); else {
        fence?.apply();
        tx.delete(shiftRef);
        tx.update(scheduleRef, { shiftCount: Math.max(0, Number(schedule.get('shiftCount') ?? 1) - 1),
          operationalVersion: FieldValue.increment(1), goalEligibilityVersion: FieldValue.increment(1), journeyValidationVersion: FieldValue.increment(1) });
      }
      tx.create(dbAdmin.collection('actionLogs').doc(), {
        workspace_id: context.workspace_id, user_id: context.decoded.uid, username: context.userDoc.username ?? null,
        module: 'dp.schedules', action: 'day_off_removed_locally',
        metadata: { request_id: requestId, schedule_id: scheduleId, shift_id: input.shiftId, user_id: input.userId,
          unit_id: input.unitId, date: input.date, sync_mode: 'local', remote_unchanged: true,
          previous_bizneo_status: shift.bizneoSyncStatus ?? null, bizneo_operation_id: shift.bizneoOperationId ?? null },
        ip_address: null, timestamp: now, ttl: Timestamp.fromMillis(now.toMillis() + 365 * 24 * 60 * 60 * 1000),
      });
      return { removed: true, alreadyRemoved: false };
    });
  } finally {
    await release();
  }
}
