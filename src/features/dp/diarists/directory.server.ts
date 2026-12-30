import 'server-only';

import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebase-admin';
import { repPDateInZone } from '@/features/dp/rep-p/time-zones';
import { canManageDiarists, canPublishDiaristCoverages } from './access';
import { COVERAGE_DEFAULT_TIME_ZONE, DIARIST_NAMESPACE, statusOnDate } from './core';
import { recordCoverageEvent } from './events.server';
import { DIARIST_HISTORY_LIMIT, DIARIST_INACTIVATION_LIMIT, diaristDocumentIdSchema } from './schemas';
import {
  coverages, cpfKey, diaristAgendaQuery, diarists, digest, events, fail,
  orderedPage, pageDocuments, readOperation, readStoredCoverage, readStoredDiarist, type StoredDiarist,
} from './store.server';
import type { ServerUserContext } from '@/lib/auth-server';
import type {
  Diarist, DiaristCpfLookupResult, DiaristDetailResult, DiaristDirectoryMutation, DiaristDirectoryMutationResult, DiaristDirectoryResult,
  DiaristHistoryEntry, DiaristInactivationPreview, DiaristProfileInput, DiaristStatus,
} from './types';

export function requireDiaristManagement(actor: ServerUserContext) {
  if (!canManageDiarists(actor)) fail('DP_DIARIST_MANAGEMENT_FORBIDDEN', 'AUTHORIZATION', 'O cadastro de diaristas exige acesso geral e permissão de gestão no DP.');
}

export async function lookupActiveDiaristByCpf(actor: ServerUserContext, cpf: string): Promise<DiaristCpfLookupResult> {
  requireDiaristManagement(actor);
  const workspaceId = actor.workspace_id;
  return dbAdmin.runTransaction(async (tx) => {
    const key = await tx.get(cpfKey(workspaceId, cpf));
    const id = diaristDocumentIdSchema.safeParse(key.get('diaristId'));
    if (!id.success || key.get('workspaceId') !== workspaceId || key.get('diaristNamespace') !== DIARIST_NAMESPACE) return { id: null };
    const [entry] = await tx.getAll(diarists().doc(id.data), { fieldMask: ['workspaceId', 'namespace', 'cpf', 'active'] });
    const match = entry.get('workspaceId') === workspaceId && entry.get('namespace') === DIARIST_NAMESPACE
      && entry.get('cpf') === cpf && entry.get('active') === true;
    return { id: match ? entry.id : null };
  }, { readOnly: true });
}

function profileValues(profile: DiaristProfileInput): Required<DiaristProfileInput> {
  return {
    fullName: profile.fullName, cpf: profile.cpf,
    phone: profile.phone || null, pixKey: profile.pixKey || null,
    defaultAmount: profile.defaultAmount ?? null,
    availability: profile.availability ?? null,
  };
}

function privateProjection(snapshot: DocumentSnapshot, workspaceId: string, date: string): Diarist {
  const data = readStoredDiarist(snapshot, workspaceId);
  return {
    id: snapshot.id, ...profileValues(data),
    status: statusOnDate(data.active, data.availability, date), version: data.version,
    createdAt: data.createdAt, updatedAt: data.updatedAt,
  };
}

export async function listDiarists(actor: ServerUserContext, status: DiaristStatus | 'all', cursor?: string): Promise<DiaristDirectoryResult> {
  requireDiaristManagement(actor);
  const today = repPDateInZone(COVERAGE_DEFAULT_TIME_ZONE);
  let query = diarists().where('workspaceId', '==', actor.workspace_id);
  if (status !== 'all') query = query.where('active', '==', status !== 'inactive');
  const rows = query.select('workspaceId', 'namespace', 'fullName', 'active', 'availability.from', 'availability.to');
  const page = pageDocuments(await orderedPage(rows, 'fullName', cursor), 'fullName');
  return {
    diarists: page.docs.map((doc) => {
      const { fullName, active, availability } = readStoredDiarist(doc, actor.workspace_id);
      return { id: doc.id, fullName, status: statusOnDate(active, availability, today) };
    }).filter((entry) => status === 'all' || entry.status === status),
    nextCursor: page.nextCursor,
  };
}

export async function getDiarist(actor: ServerUserContext, diaristId: string): Promise<DiaristDetailResult> {
  requireDiaristManagement(actor);
  const doc = await diarists().doc(diaristId).get();
  const diarist = privateProjection(doc, actor.workspace_id, repPDateInZone(COVERAGE_DEFAULT_TIME_ZONE));
  const history = await events().where('workspaceId', '==', actor.workspace_id)
    .where('directoryDiaristId', '==', diaristId).orderBy('at', 'desc').limit(DIARIST_HISTORY_LIMIT).get();
  return { diarist, history: history.docs.map((entry) => ({
    id: entry.id, action: entry.get('action'), actorUid: entry.get('actorUid'),
    at: entry.get('at'), reason: entry.get('reason'), changedFields: entry.get('changedFields'),
  })) };
}

async function futureCoverages(tx: Transaction, workspaceId: string, diaristId: string, now: number) {
  const found = await tx.get(diaristAgendaQuery(workspaceId, diaristId).where('startAt', '>', now)
    .orderBy('startAt').limit(DIARIST_INACTIVATION_LIMIT + 1));
  return {
    coverages: found.docs.slice(0, DIARIST_INACTIVATION_LIMIT).map((doc) => ({ id: doc.id, data: readStoredCoverage(doc, workspaceId) })),
    truncated: found.size > DIARIST_INACTIVATION_LIMIT,
  };
}

function inactivationToken(diaristId: string, current: StoredDiarist, future: Awaited<ReturnType<typeof futureCoverages>>) {
  return digest([diaristId, current.version, current.agendaVersion, future.truncated,
    future.coverages.map(({ id, data }) => [id, data.version])]);
}

export async function previewDiaristInactivation(actor: ServerUserContext, diaristId: string): Promise<DiaristInactivationPreview> {
  requireDiaristManagement(actor);
  return dbAdmin.runTransaction(async (tx) => {
    const current = readStoredDiarist(await tx.get(diarists().doc(diaristId)), actor.workspace_id);
    if (!current.active) fail('DP_DIARIST_ALREADY_INACTIVE', 'CONFLICT', 'A diarista já está inativa.');
    const now = Date.now();
    const future = await futureCoverages(tx, actor.workspace_id, diaristId, now);
    return {
      diaristId, version: current.version, previewToken: inactivationToken(diaristId, current, future),
      coverages: future.coverages.map(({ id, data: { date, unitName, shiftName, startTime, endTime, overnight } }) =>
        ({ id, date, unitName, shiftName, startTime, endTime, overnight })),
      truncated: future.truncated,
    };
  }, { readOnly: true });
}

type InactivationInput = Extract<DiaristDirectoryMutation, { action: 'inactivate' }>;
async function prepareInactivation(
  tx: Transaction, actor: ServerUserContext, current: StoredDiarist, input: InactivationInput, now: number,
) {
  if (!current.active) fail('DP_DIARIST_ALREADY_INACTIVE', 'CONFLICT', 'A diarista já está inativa.');
  const future = await futureCoverages(tx, actor.workspace_id, input.diaristId, now);
  if (input.previewToken !== inactivationToken(input.diaristId, current, future)) {
    fail('DP_DIARIST_PREVIEW_STALE', 'CONFLICT', 'A agenda mudou. Confira novamente as coberturas futuras.');
  }
  if (input.mode === 'keep') return [];
  if (input.mode === 'cancel_all') {
    if (future.truncated) fail('DP_DIARIST_CANCELLATION_LIMIT', 'CONFLICT', 'A agenda excedeu o limite de cancelamento em uma operação. Cancele coberturas na escala e atualize a prévia.');
    return future.coverages;
  }
  const chosen = new Set(input.coverageIds);
  const selected = future.coverages.filter((coverage) => chosen.has(coverage.id));
  if (selected.length !== chosen.size || !chosen.size) {
    fail('DP_DIARIST_PREVIEW_SELECTION_CHANGED', 'CONFLICT', 'Selecione somente as coberturas futuras exibidas na prévia.');
  }
  return selected;
}

export async function mutateDiarist(actor: ServerUserContext, input: DiaristDirectoryMutation): Promise<DiaristDirectoryMutationResult> {
  requireDiaristManagement(actor);
  if (input.action === 'inactivate' && input.mode !== 'keep' && !canPublishDiaristCoverages(actor)) {
    fail('DP_DIARIST_CANCELLATION_FORBIDDEN', 'AUTHORIZATION', 'Cancelar coberturas exige permissão para publicar escalas.');
  }
  const ref = input.action === 'create' ? diarists().doc() : diarists().doc(input.diaristId);
  return dbAdmin.runTransaction(async (tx) => {
    const operation = await readOperation<DiaristDirectoryMutationResult>(tx, actor, 'directory', input);
    if (operation.result) return operation.result;

    const workspaceId = actor.workspace_id;
    const actorUid = actor.decoded.uid;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const current = input.action === 'create' ? null : readStoredDiarist(await tx.get(ref), workspaceId);
    if (current && input.action !== 'create' && current.version !== input.expectedVersion) {
      fail('DP_DIARIST_VERSION_CONFLICT', 'CONFLICT', 'O cadastro mudou. Atualize antes de salvar.');
    }
    if (input.action === 'reactivate' && current?.active) fail('DP_DIARIST_ALREADY_ACTIVE', 'CONFLICT', 'A diarista já está ativa.');

    const profile = input.action === 'create' || input.action === 'update' ? profileValues(input.profile) : null;
    const nextKey = profile && profile.cpf !== current?.cpf ? cpfKey(workspaceId, profile.cpf) : null;
    const oldKey = nextKey && current ? cpfKey(workspaceId, current.cpf) : null;
    if (nextKey && (await tx.get(nextKey)).exists) {
      fail('DP_DIARIST_CPF_IN_USE', 'CONFLICT', 'Este CPF já está cadastrado entre as diaristas.');
    }
    if (oldKey) {
      const reservation = await tx.get(oldKey);
      if (reservation.get('diaristId') !== ref.id || reservation.get('workspaceId') !== workspaceId) {
        fail('DP_DIARIST_CPF_RESERVATION_INVALID', 'DATA_INTEGRITY', 'Não foi possível conferir a unicidade do CPF cadastrado.');
      }
    }
    const cancellations = input.action === 'inactivate' && current
      ? await prepareInactivation(tx, actor, current, input, nowMs) : [];

    if (cancellations.some(({ data }) => data.startAt <= Date.now())) {
      fail('DP_DIARIST_PREVIEW_STALE', 'CONFLICT', 'Uma cobertura começou. Confira novamente as coberturas futuras.');
    }
    const version = (current?.version ?? 0) + 1;
    const active = input.action === 'inactivate' ? false : input.action === 'update' ? current!.active : true;
    const values = profile ?? profileValues(current!);
    const changedFields = (Object.keys(values) as Array<keyof DiaristProfileInput>).filter((field) =>
      !current || JSON.stringify(current[field]) !== JSON.stringify(values[field]));
    const next: StoredDiarist = {
      ...values, workspaceId, namespace: DIARIST_NAMESPACE, version, active,
      agendaVersion: (current?.agendaVersion ?? 0) + (cancellations.length ? 1 : 0),
      createdBy: current?.createdBy ?? actorUid, createdAt: current?.createdAt ?? now,
      updatedAt: now, updatedBy: actorUid,
    };
    if (current) tx.set(ref, next);
    else tx.create(ref, next);
    if (nextKey) tx.create(nextKey, { workspaceId, diaristNamespace: DIARIST_NAMESPACE, diaristId: ref.id });
    if (oldKey) tx.delete(oldKey);
    const reason = input.action !== 'create' ? input.reason ?? null : null;
    tx.create(events().doc(), {
      workspaceId, diaristNamespace: DIARIST_NAMESPACE, directoryDiaristId: ref.id,
      actorNamespace: 'main.users', actorUid, action: input.action, at: now, reason,
      changedFields, previousAvailability: current?.availability ?? null, availability: next.availability,
    } satisfies Omit<DiaristHistoryEntry, 'id'> & Record<string, unknown>);
    for (const { id, data: previous } of cancellations) {
      const cancelled = { ...previous, status: 'cancelled' as const, version: previous.version + 1, updatedAt: now, updatedBy: actorUid };
      tx.set(coverages().doc(id), cancelled);
      recordCoverageEvent(tx, actor, {
        action: 'cancel', reason: 'Cobertura cancelada durante a inativação da diarista.',
        now, coverageId: id, previous, current: cancelled,
      });
    }
    const result = { diaristId: ref.id, version, cancelledCoverageIds: cancellations.map(({ id }) => id) };
    operation.commit(result, now);
    return result;
  });
}
