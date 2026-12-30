import 'server-only';

import type { Transaction, DocumentSnapshot } from 'firebase-admin/firestore';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { shiftDefinitionMatchesUnit } from '@/lib/dp-shift-definitions';
import { operationalUnitsOnDate } from '@/lib/operational-unit-periods';
import { canPublishDiaristCoverages, canViewDiaristCoverages } from './access';
import {
  conflictsWithCoverage, coverageInterval, coversUnavailableDates,
  DIARIST_AGENDA_LOOKBACK_MS, DIARIST_MAX_SHIFT_MS, DIARIST_NAMESPACE, DIARIST_REST_MS,
} from './core';
import { recordCoverageEvent } from './events.server';
import { DIARIST_HISTORY_LIMIT, diaristTimeSchema } from './schemas';
import {
  coverages, coverageProjection, diaristAgendaQuery, diarists, events, fail, orderedPage, pageDocuments,
  readOperation, readStoredCoverage, readStoredDiarist, requireOpenDiaristCoverageDates,
  resolveCoverageScope, unitCoverageQuery, workspaceMatches,
  type CoverageScope, type StoredCoverage, type StoredDiarist,
} from './store.server';
import type {
  DiaristCandidate, DiaristCandidateResult, DiaristCandidatesResult, DiaristCoverage, DiaristCoverageDetailResult, DiaristCoverageMutation,
  DiaristCoverageMutationResult, DiaristCoveragesResult,
} from './types';

const MAX_VALIDATION_ROWS = 250;

export function requireDiaristCoverageAccess(actor: ServerUserContext, write = false) {
  const allowed = write ? canPublishDiaristCoverages(actor) : canViewDiaristCoverages(actor);
  if (!allowed) fail('DP_DIARIST_COVERAGE_FORBIDDEN', 'AUTHORIZATION', write
    ? 'A cobertura por diarista exige permissão para editar e publicar a escala.'
    : 'Sem permissão para consultar coberturas por diaristas.');
}

function coverageInScope(coverage: StoredCoverage, scope: CoverageScope) {
  if (coverage.unitId !== scope.unitId || coverage.period !== scope.period) {
    fail('DP_DIARIST_COVERAGE_NOT_FOUND', 'NOT_FOUND', 'Cobertura não encontrada nesta escala.');
  }
  return coverage;
}

export async function listDiaristCoverages(actor: ServerUserContext, scope: CoverageScope, cursor?: string): Promise<DiaristCoveragesResult> {
  requireDiaristCoverageAccess(actor);
  const query = unitCoverageQuery(actor.workspace_id, scope.unitId, scope.period);
  const page = pageDocuments(await orderedPage(query, 'date', cursor), 'date');
  const now = Date.now();
  return {
    coverages: page.docs.map((doc) => coverageProjection(readStoredCoverage(doc, actor.workspace_id), doc.id, now)),
    nextCursor: page.nextCursor,
  };
}

const candidateFields = ['namespace', 'workspaceId', 'fullName', 'availability.from', 'availability.to'] as const;

function projectCoverageCandidate(id: string, { fullName, availability }: Pick<StoredDiarist, 'fullName' | 'availability'>): DiaristCandidate {
  return { id, fullName, availability: availability ? { from: availability.from, to: availability.to } : null };
}

export async function getCoverageCandidate(actor: ServerUserContext, id: string): Promise<DiaristCandidateResult> {
  requireDiaristCoverageAccess(actor, true);
  const [doc] = await dbAdmin.getAll(diarists().doc(id), { fieldMask: [...candidateFields, 'active'] });
  if (!doc.exists || doc.get('active') !== true || doc.get('workspaceId') !== actor.workspace_id
    || doc.get('namespace') !== DIARIST_NAMESPACE) return { candidate: null };
  return { candidate: projectCoverageCandidate(id, readStoredDiarist(doc, actor.workspace_id)) };
}

export async function listCoverageCandidates(actor: ServerUserContext, cursor?: string): Promise<DiaristCandidatesResult> {
  requireDiaristCoverageAccess(actor, true);
  const query = diarists().where('workspaceId', '==', actor.workspace_id).where('active', '==', true)
    .select(...candidateFields);
  const page = pageDocuments(await orderedPage(query, 'fullName', cursor), 'fullName');
  return {
    candidates: page.docs.map(doc => projectCoverageCandidate(doc.id, readStoredDiarist(doc, actor.workspace_id))),
    nextCursor: page.nextCursor,
  };
}

export async function getDiaristCoverage(actor: ServerUserContext, scope: CoverageScope, coverageId: string): Promise<DiaristCoverageDetailResult> {
  requireDiaristCoverageAccess(actor);
  const doc = await coverages().doc(coverageId).get();
  const current = coverageInScope(readStoredCoverage(doc, actor.workspace_id), scope);
  const history = await events().where('workspaceId', '==', actor.workspace_id)
    .where('coverageId', '==', coverageId).orderBy('at', 'desc').limit(DIARIST_HISTORY_LIMIT).get();
  return {
    coverage: coverageProjection(current, coverageId, Date.now()),
    history: history.docs.filter((entry) => entry.get('unitId') === scope.unitId).map((entry) => ({
      id: entry.id, action: entry.get('action'), actorUid: entry.get('actorUid'), at: entry.get('at'),
      reason: entry.get('reason'), previous: entry.get('previous'), current: entry.get('current'),
    })),
  };
}

function checkShiftDefinition(doc: DocumentSnapshot, actor: ServerUserContext, scope: CoverageScope) {
  if (!doc.exists || !workspaceMatches(actor.workspace_id, doc, true)
    || doc.get('isArchived') === true || !shiftDefinitionMatchesUnit(doc.data(), scope.unitId)) {
    fail('DP_DIARIST_SHIFT_UNAVAILABLE', 'VALIDATION', 'Selecione um turno ativo do catálogo desta unidade.');
  }
  const start = diaristTimeSchema.safeParse(doc.get('startTime'));
  const end = diaristTimeSchema.safeParse(doc.get('endTime'));
  const explicitOvernight = doc.get('overnight') === true;
  if (!start.success || !end.success || (!explicitOvernight && end.data === start.data)) {
    return fail('DP_DIARIST_SHIFT_INVALID', 'VALIDATION', 'O horário do turno selecionado precisa ser revisado.');
  }
  return {
    shiftName: String(doc.get('name') ?? ''), startTime: start.data, endTime: end.data,
    overnight: explicitOvernight || end.data < start.data,
  };
}

function requireMutable(current: StoredCoverage, now: number) {
  if (current.status !== 'scheduled' || current.startAt <= now) {
    fail('DP_DIARIST_COVERAGE_IMMUTABLE', 'CONFLICT', 'Coberturas iniciadas ou canceladas não podem ser alteradas.');
  }
}

type AssignmentInput = Exclude<DiaristCoverageMutation, { action: 'cancel' }>;
async function prepareAssignments(
  tx: Transaction, actor: ServerUserContext, scope: CoverageScope, input: AssignmentInput, now: number,
  current: StoredCoverage | null, people: Map<string, DocumentSnapshot>,
) {
  const dates = input.action === 'create' ? [...input.dates].sort() : [input.date];
  if (dates.some((date) => date.slice(0, 7) !== scope.period)) {
    fail('DP_DIARIST_OUTSIDE_PERIOD', 'VALIDATION', 'Selecione datas do mês desta escala.');
  }
  await requireOpenDiaristCoverageDates(tx, actor.workspace_id, scope, dates);
  const person = readStoredDiarist(people.get(input.diaristId)!, actor.workspace_id);
  if (!person.active) fail('DP_DIARIST_INACTIVE', 'CONFLICT', 'Selecione uma diarista ativa.');
  const [shift, replaced] = await Promise.all([
    tx.get(dbAdmin.collection('dp_shiftDefinitions').doc(input.shiftDefinitionId)),
    input.replacedUserId ? tx.get(dbAdmin.collection('users').doc(input.replacedUserId)) : null,
  ]);
  const shiftTimes = checkShiftDefinition(shift, actor, scope);
  if (replaced && (!replaced.exists || !workspaceMatches(actor.workspace_id, replaced, true)
    || replaced.get('isActive') === false || !dates.every((date) => operationalUnitsOnDate(replaced.data() ?? {}, date).includes(scope.unitId)))) {
    fail('DP_DIARIST_REPLACED_USER_INVALID', 'VALIDATION', 'Selecione uma pessoa vinculada à unidade nas datas de cobertura.');
  }
  const at = new Date(now).toISOString();
  const values = dates.map((date): StoredCoverage => {
    const { startAt, endAt, lastDate } = coverageInterval(date, shiftTimes.startTime, shiftTimes.endTime, scope.timeZone, shiftTimes.overnight);
    if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt || endAt - startAt > DIARIST_MAX_SHIFT_MS) {
      fail('DP_DIARIST_SHIFT_TIME_INVALID', 'VALIDATION', 'O horário do turno é inválido nesta data.');
    }
    if (startAt <= now) fail('DP_DIARIST_COVERAGE_IN_PAST', 'VALIDATION', 'Selecione um turno com início futuro.');
    if (coversUnavailableDates(person.availability, date, lastDate)) {
      fail('DP_DIARIST_UNAVAILABLE', 'CONFLICT', `A diarista está indisponível para a cobertura de ${date}.`);
    }
    return {
      workspaceId: actor.workspace_id,
      scheduleId: current?.scheduleId ?? scope.scheduleId, unitId: scope.unitId, unitName: scope.unitName, period: scope.period,
      diaristId: input.diaristId, diaristNamespace: DIARIST_NAMESPACE, diaristName: person.fullName,
      date, shiftDefinitionId: input.shiftDefinitionId, ...shiftTimes, timeZone: scope.timeZone, startAt, endAt,
      status: 'scheduled', version: (current?.version ?? 0) + 1, reason: input.reason,
      replacedUserId: replaced?.id ?? null, replacedUserName: replaced ? String(replaced.get('username') ?? '') : null,
      replacedUserNamespace: replaced ? 'main.users' : null,
      createdAt: current?.createdAt ?? at, updatedAt: at, createdBy: current?.createdBy ?? actor.decoded.uid, updatedBy: actor.decoded.uid,
    };
  });
  const earliest = Math.min(...values.map((value) => value.startAt));
  const latest = Math.max(...values.map((value) => value.endAt));
  const adjacent = await tx.get(diaristAgendaQuery(actor.workspace_id, input.diaristId)
    .where('startAt', '>=', earliest - DIARIST_AGENDA_LOOKBACK_MS)
    .where('startAt', '<', latest + DIARIST_REST_MS).limit(MAX_VALIDATION_ROWS + 1));
  if (adjacent.size > MAX_VALIDATION_ROWS) {
    fail('DP_DIARIST_AGENDA_LIMIT', 'DATA_INTEGRITY', 'Há coberturas demais para verificar com segurança neste período.');
  }
  const occupied = adjacent.docs.filter((doc) => input.action !== 'update' || doc.id !== input.coverageId)
    .map((doc) => readStoredCoverage(doc, actor.workspace_id));
  for (const value of values) {
    if (occupied.some((other) => conflictsWithCoverage(value, other))) {
      fail('DP_DIARIST_AGENDA_CONFLICT', 'CONFLICT', `A cobertura de ${value.date} conflita com outro horário ou com o descanso mínimo de 11 horas.`);
    }
    occupied.push(value);
  }
  return values;
}

export async function mutateDiaristCoverages(
  actor: ServerUserContext, scheduleId: string, input: DiaristCoverageMutation,
): Promise<DiaristCoverageMutationResult> {
  requireDiaristCoverageAccess(actor, true);
  const result = await dbAdmin.runTransaction(async (tx) => {
    const scope = await resolveCoverageScope(actor, scheduleId, tx);
    const operation = await readOperation<{ eventIds: string[] }>(tx, actor, scheduleId, input);
    if (operation.result) {
      const rows = await tx.getAll(...operation.result.eventIds.map((id) => events().doc(id)));
      return { coverages: rows.map((row) => row.get('current') as DiaristCoverage) };
    }
    if (scope.isArchived) fail('DP_DIARIST_UNIT_ARCHIVED', 'CONFLICT', 'A unidade foi arquivada.');
    const previousRef = input.action === 'create' ? null : coverages().doc(input.coverageId);
    const current = previousRef
      ? coverageInScope(readStoredCoverage(await tx.get(previousRef), actor.workspace_id), scope) : null;
    const now = Date.now();
    const at = new Date(now).toISOString();
    if (current && input.action !== 'create') {
      if (current.version !== input.expectedVersion) fail('DP_DIARIST_COVERAGE_VERSION_CONFLICT', 'CONFLICT', 'A cobertura mudou. Atualize antes de salvar.');
      requireMutable(current, now);
    }
    // Every competing write to a diarist's coverage updates the same document, including across units.
    const peopleIds = [...new Set([current?.diaristId, input.action !== 'cancel' ? input.diaristId : undefined]
      .filter((id): id is string => Boolean(id)))];
    const personRows = await tx.getAll(...peopleIds.map((id) => diarists().doc(id)));
    const people = new Map(personRows.map((doc) => [doc.id, doc]));
    const values: StoredCoverage[] = input.action === 'cancel'
      ? [{ ...current!, status: 'cancelled', version: current!.version + 1, updatedAt: at, updatedBy: actor.decoded.uid }]
      : await prepareAssignments(tx, actor, scope, input, now, current, people);
    // Time can advance while the bounded transaction reads its references.
    const commitTime = Date.now();
    if (current) requireMutable(current, commitTime);
    if (values.some((value) => value.startAt <= commitTime)) {
      fail('DP_DIARIST_COVERAGE_IN_PAST', 'VALIDATION', 'Selecione um turno com início futuro.');
    }
    for (const person of personRows) {
      const data = readStoredDiarist(person, actor.workspace_id);
      tx.update(person.ref, { agendaVersion: data.agendaVersion + 1 });
    }
    const eventIds: string[] = [];
    const resultRows = values.map((value) => {
      const ref = previousRef ?? coverages().doc();
      if (previousRef) tx.set(ref, value);
      else tx.create(ref, value);
      eventIds.push(recordCoverageEvent(tx, actor, { action: input.action, reason: input.reason, now: at, coverageId: ref.id, previous: current, current: value }));
      return coverageProjection(value, ref.id, now);
    });
    operation.commit({ eventIds }, at);
    return { coverages: resultRows };
  });
  return result;
}
