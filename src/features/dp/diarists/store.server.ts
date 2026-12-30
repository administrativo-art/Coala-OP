import 'server-only';

import { createHash } from 'node:crypto';
import { FieldPath, type DocumentSnapshot, type Query, type QuerySnapshot, type Transaction } from 'firebase-admin/firestore';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUnit } from '@/lib/unit-access';
import { WORKSPACE_ID } from '@/lib/workspace';
import { isBrazilTimeZone } from '@/features/dp/rep-p/time-zones';
import { COVERAGE_DEFAULT_TIME_ZONE, DIARIST_NAMESPACE } from './core';
import { DIARIST_PAGE_SIZE, diaristDocumentIdSchema } from './schemas';
import type { DiaristCoverage, DiaristAvailability } from './types';

export const diarists = () => dbAdmin.collection('dp_diarists');
const cpfKeys = () => dbAdmin.collection('dp_diarist_cpf_keys');
export const coverages = () => dbAdmin.collection('dp_diarist_coverages');
export const events = () => dbAdmin.collection('dp_diarist_events');
const operations = () => dbAdmin.collection('dp_diarist_operations');

export type StoredDiarist = {
  workspaceId: string;
  namespace: typeof DIARIST_NAMESPACE;
  fullName: string;
  cpf: string;
  phone: string | null;
  pixKey: string | null;
  defaultAmount: number | null;
  availability: DiaristAvailability | null;
  active: boolean;
  version: number;
  agendaVersion: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
};

export type StoredCoverage = Omit<DiaristCoverage, 'id' | 'mutable'> & {
  workspaceId: string;
  period: string;
  diaristNamespace: typeof DIARIST_NAMESPACE;
  replacedUserNamespace: 'main.users' | null;
  startAt: number;
  endAt: number;
  timeZone: string;
  createdBy: string;
  updatedBy: string;
};

export const fail = (code: string, kind: AppError['kind'], safeMessage: string): never => {
  throw new AppError({ code, kind, safeMessage });
};

export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export const cpfKey = (workspaceId: string, cpf: string) => cpfKeys().doc(digest([workspaceId, cpf]));

export async function readOperation<Result>(
  tx: Transaction, actor: ServerUserContext, scope: string, input: { requestId: string },
) {
  const operation = operations().doc(digest([actor.workspace_id, actor.decoded.uid, input.requestId]));
  const fingerprint = digest([scope, input]);
  const saved = await tx.get(operation);
  if (saved.exists && (saved.get('fingerprint') !== fingerprint || saved.get('workspaceId') !== actor.workspace_id
    || saved.get('actorUid') !== actor.decoded.uid)) {
    fail('DP_DIARIST_REQUEST_REUSED', 'CONFLICT', 'Esta solicitação já foi usada com outros dados.');
  }
  return {
    result: saved.exists ? saved.get('result') as Result : null,
    commit(result: Result, now: string) {
      tx.create(operation, { workspaceId: actor.workspace_id, actorUid: actor.decoded.uid, fingerprint, result, createdAt: now });
    },
  };
}

export function workspaceMatches(workspaceId: string, source: DocumentSnapshot, allowLegacy: boolean) {
  const current = source.get('workspaceId');
  const legacy = source.get('workspace_id');
  if (current !== undefined && current !== workspaceId || legacy !== undefined && legacy !== workspaceId) return false;
  return current === workspaceId || legacy === workspaceId || (allowLegacy && workspaceId === WORKSPACE_ID);
}

export function readStoredDiarist(doc: DocumentSnapshot, workspaceId: string) {
  if (!doc.exists || doc.get('workspaceId') !== workspaceId || doc.get('namespace') !== DIARIST_NAMESPACE) {
    fail('DP_DIARIST_NOT_FOUND', 'NOT_FOUND', 'Diarista não encontrada.');
  }
  return doc.data() as StoredDiarist;
}

export function readStoredCoverage(doc: DocumentSnapshot, workspaceId: string) {
  if (!doc.exists || doc.get('workspaceId') !== workspaceId || doc.get('diaristNamespace') !== DIARIST_NAMESPACE) {
    fail('DP_DIARIST_COVERAGE_NOT_FOUND', 'NOT_FOUND', 'Cobertura não encontrada.');
  }
  const value = doc.data() as StoredCoverage;
  return { ...value, overnight: value.overnight ?? (value.endTime < value.startTime) };
}

export function coverageProjection(coverage: StoredCoverage, id: string, now: number): DiaristCoverage {
  const { scheduleId, unitId, unitName, diaristId, diaristName, date, shiftDefinitionId, shiftName, startTime,
    endTime, overnight, status, version, reason, replacedUserId, replacedUserName, createdAt, updatedAt } = coverage;
  return { id, scheduleId, unitId, unitName, diaristId, diaristName, date, shiftDefinitionId, shiftName, startTime,
    endTime, overnight, status, version, reason, replacedUserId, replacedUserName, createdAt, updatedAt,
    mutable: status === 'scheduled' && coverage.startAt > now };
}

export function unitCoverageQuery(workspaceId: string, unitId: string, period: string) {
  return coverages().where('workspaceId', '==', workspaceId).where('unitId', '==', unitId).where('period', '==', period);
}

export function diaristAgendaQuery(workspaceId: string, diaristId: string) {
  return coverages().where('workspaceId', '==', workspaceId).where('diaristId', '==', diaristId).where('status', '==', 'scheduled');
}

export function schedulePeriod(schedule: DocumentSnapshot) {
  const year = schedule.get('year');
  const month = schedule.get('month');
  if (!Number.isInteger(year) || year < 2000 || year > 2099 || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export async function resolveCoverageScope(actor: ServerUserContext, scheduleId: string, tx?: Transaction) {
  const scheduleRef = dbAdmin.collection('dp_schedules').doc(scheduleId);
  const schedule = tx ? await tx.get(scheduleRef) : await scheduleRef.get();
  if (!schedule.exists || !workspaceMatches(actor.workspace_id, schedule, true)) {
    fail('DP_DIARIST_SCHEDULE_NOT_FOUND', 'NOT_FOUND', 'Escala não encontrada.');
  }
  const unitId = diaristDocumentIdSchema.safeParse(schedule.get('unitId'));
  const period = schedulePeriod(schedule);
  if (!unitId.success || !period) return fail('DP_DIARIST_SCHEDULE_INVALID', 'VALIDATION', 'A escala precisa de unidade e competência válidas.');
  if (!canAccessUnit(actor.userDoc, unitId.data, { isDefaultAdmin: actor.isDefaultAdmin })) {
    fail('DP_DIARIST_UNIT_FORBIDDEN', 'AUTHORIZATION', 'Sem acesso à unidade desta escala.');
  }
  const unitRef = dbAdmin.collection('dp_units').doc(unitId.data);
  const unit = tx ? await tx.get(unitRef) : await unitRef.get();
  if (!unit.exists || !workspaceMatches(actor.workspace_id, unit, true)) {
    fail('DP_DIARIST_UNIT_NOT_FOUND', 'NOT_FOUND', 'Unidade não encontrada.');
  }
  const timeZone = unit.get('timeZone');
  return {
    scheduleId, unitId: unitId.data, period,
    unitName: String(unit.get('name') ?? ''),
    isArchived: unit.get('isArchived') === true,
    timeZone: isBrazilTimeZone(timeZone) ? timeZone : COVERAGE_DEFAULT_TIME_ZONE,
  };
}
export type CoverageScope = Awaited<ReturnType<typeof resolveCoverageScope>>;

const MAX_UNIT_MONTH_SCHEDULES = 20;
const MAX_UNIT_MONTH_SCHEDULE_READS = MAX_UNIT_MONTH_SCHEDULES * 5;

export async function requireOpenDiaristCoverageDates(tx: Transaction, workspaceId: string, scope: CoverageScope, dates: string[]) {
  const [year, month] = scope.period.split('-').map(Number);
  // The editor treats a date as closed if any schedule for the unit and month closes it.
  const query = dbAdmin.collection('dp_schedules')
    .where('unitId', '==', scope.unitId).where('year', '==', year).where('month', '==', month)
    .select('workspaceId', 'workspace_id', 'draftClosedDates', 'closedDates')
    .orderBy(FieldPath.documentId());

  let after: DocumentSnapshot | undefined;
  let reads = 0;
  let schedulesInWorkspace = 0;
  for (;;) {
    // The extra row distinguishes a complete scan from a result truncated by the read ceiling.
    const limit = Math.min(MAX_UNIT_MONTH_SCHEDULES, MAX_UNIT_MONTH_SCHEDULE_READS - reads + 1);
    const schedules = await tx.get((after ? query.startAfter(after) : query).limit(limit));
    reads += schedules.size;
    if (reads > MAX_UNIT_MONTH_SCHEDULE_READS) {
      fail('DP_DIARIST_CLOSURE_CHECK_LIMIT', 'DATA_INTEGRITY', 'Há escalas demais na unidade para verificar os dias fechados.');
    }
    for (const schedule of schedules.docs) {
      // A missing workspace belongs to the configured workspace only. Firestore equality
      // filters do not match such documents, so check ownership on each projected row.
      if (!workspaceMatches(workspaceId, schedule, true)) continue;
      schedulesInWorkspace++;
      if (schedulesInWorkspace > MAX_UNIT_MONTH_SCHEDULES) {
        fail('DP_DIARIST_CLOSURE_CHECK_LIMIT', 'DATA_INTEGRITY', 'Há escalas demais na unidade para verificar os dias fechados.');
      }
      const closed = schedule.get('draftClosedDates') ?? schedule.get('closedDates') ?? [];
      if (!Array.isArray(closed)) fail('DP_DIARIST_CLOSED_DATES_INVALID', 'DATA_INTEGRITY', 'Revise os dias fechados desta unidade.');
      if (dates.some((date) => closed.includes(date))) {
        fail('DP_DIARIST_UNIT_DAY_CLOSED', 'CONFLICT', 'A unidade está fechada em uma das datas selecionadas. Revise as datas da cobertura.');
      }
    }
    if (schedules.size < limit) return;
    after = schedules.docs.at(-1);
  }
}

export async function orderedPage(query: Query, order: string, cursor?: string): Promise<QuerySnapshot> {
  let ordered = query.orderBy(order).orderBy(FieldPath.documentId());
  if (cursor) {
    let parts: unknown;
    try {
      parts = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    } catch {
      return fail('DP_DIARIST_CURSOR_INVALID', 'VALIDATION', 'Atualize a lista para continuar.');
    }
    if (!Array.isArray(parts) || parts.length !== 2 || typeof parts[0] !== 'string' || parts[0].length > 180
      || !diaristDocumentIdSchema.safeParse(parts[1]).success) {
      return fail('DP_DIARIST_CURSOR_INVALID', 'VALIDATION', 'Atualize a lista para continuar.');
    }
    ordered = ordered.startAfter(parts[0], parts[1]);
  }
  return ordered.limit(DIARIST_PAGE_SIZE + 1).get();
}

export function pageDocuments(snapshot: QuerySnapshot, order: string) {
  const docs = snapshot.docs.slice(0, DIARIST_PAGE_SIZE);
  const last = docs.at(-1);
  return { docs, nextCursor: last && snapshot.size > DIARIST_PAGE_SIZE
    ? Buffer.from(JSON.stringify([last.get(order), last.id])).toString('base64url') : null };
}
