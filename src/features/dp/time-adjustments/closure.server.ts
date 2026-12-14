import 'server-only';
import { assertNoPendingDayCorrections, persistSettledDayCorrections } from './day-corrections.server';

import { randomUUID } from 'node:crypto';

import type { DocumentData, Firestore, Query, Transaction } from 'firebase-admin/firestore';

import { repPCompetenceFenceRef } from '@/features/dp/rep-p/competence-fence.server';
import { hasLockingOrganization, hasOrganizationEntries, maskCovers, type OrganizationEntries } from './closure-organization-state';
import { configuredRepPClock } from '@/features/dp/rep-p/hlb-ntp-clock.server';
import type { AbsenceRequestRecord } from '@/features/dp/absences/requests/workflow-types';
import { serializeShiftSwap, SHIFT_SWAP_REQUESTS } from '@/features/dp/shift-swaps/contract.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { AppError } from '@/lib/observability/app-error';

import {
  absenceLookback, buildDeclaration, competenceEnded, competenceRange, diffDigests, includeClosureRoster, itemDigests, normalizeClosurePerson, overlapsCompetence, pendingOf, sha256,
  type ClosureAbsence, type ClosureAdjustment, type ClosureChanges, type ClosurePerson, type ClosureRosterPerson, type ClosureShiftSwap,
} from './closure-core';
import type { ClosureActionInput, ClosureCloseInput, ClosureAlertReviewInput } from './schemas';
import { actInstant, ADJUSTMENTS, canReview, CLOSURES, closureKey, adjustmentOperations, type AdjustmentRecord } from './service.server';
import { AUTOMATIC_ABSENCES, type AutomaticAbsenceRecord } from './automatic-absence.server';
import { adjustmentRestoresAutomaticAbsence, automaticAbsenceSuperseded } from './automatic-absence-core';
import { belongsToTimeClosureRoster } from '@/lib/hr/employment-relationship';

import type { OvertimeDecisions } from '../time-bank/overtime-decision';
import { assertTimeCoverage } from '@/features/dp/responsibility-coverage/time-access.server';
import { overtimeDecisionRef, type OvertimeDecisionDocument } from '../time-bank/overtime-decision-store.server';
import { organizationClosureEnabled, overtimeDecisionEnabled, timeParticipation } from '../time-config/rollout.server';
import { participatesInCompetence, participatesOn } from '../time-config/participation';
import { applyAbono, type ClosureMarksDocument } from './closure-marks';
import { closureMarksRef, monthMarksQuery } from './closure-marks-store.server';
import { checkPersonAlerts, readPersonAlertSources, type AlertSources } from './closure-alert-check.server';
import { freezeBreakChoices, type ClosureAlertDecision, type ReviewableAlert } from './closure-alerts';
import { canAccessUnit } from '@/lib/unit-access';
import { operationalUnitsOnDate } from '@/lib/operational-unit-periods';
import type { DayTreatment } from '../rep-p/day-model';
import { contractualRelationshipOnDate, readRosterHistories } from '../employment-reference/service.server';
import { registeredRosterReason, rosterDate, type RosterReason } from './closure-roster';

const ABSENCES = 'dp_absenceRequests';
/** Acima disso o fechamento é recusado: lista truncada não pode virar documento de fechamento. */
export const ITEM_LIMIT = 2000;
/** Escritas por transação (limite do Firestore 500): documento, versão e uma por pessoa. */
export const PEOPLE_LIMIT = 450;

/** O fechamento legado não tem escopo de organização gravado: resolve as unidades de cada integrante do mês. */
export async function assertLegacyClosureCoverage(context: ServerUserContext, deps: Pick<Dependencies, 'mainDb'>, competence: string, uids: string[]) {
  if (uids.length > PEOPLE_LIMIT) throw fail('PTRP_CLOSURE_TOO_LARGE', 'A lista do fechamento excede o limite.', 'CONFLICT');
  const unitIds = new Set<string>();
  for (let offset = 0; offset < uids.length; offset += 100) {
    const people = await deps.mainDb.getAll(...uids.slice(offset, offset + 100).map((uid) => deps.mainDb.collection('users').doc(uid)));
    for (const person of people) {
      const user = person.data();
      if (!user) throw fail('PTRP_CLOSURE_PERSON_UNIT_MISSING', 'A unidade de uma pessoa da competência está indisponível.', 'CONFLICT');
      const dates = new Set([`${competence}-01`]);
      if (Array.isArray(user.operationalUnitPeriods)) for (const period of user.operationalUnitPeriods) {
        if (typeof period?.validFrom === 'string' && period.validFrom.slice(0, 7) === competence) dates.add(period.validFrom);
      }
      for (const date of dates) for (const unitId of operationalUnitsOnDate(user, date)) unitIds.add(unitId);
    }
  }
  await assertTimeCoverage(context, [...unitIds]);
}
export const CLASSIFICATION_LIMIT = 200;

type Clock = { read(): Promise<{ instant: Date }> };
export type ClosureDependencies = Dependencies;
type Dependencies = { mainDb: Firestore; hrDb: Firestore; repDb: Firestore; clock: Clock;
  readRoster(mainDb: Firestore, workspaceId: string, competence: string): Promise<ClosureRosterPerson[]>; afterFenceAcquired?(): Promise<void>;
  /** Só o fechamento por organização usa: exclusão do documento de assinatura no provedor e o relógio dela. */
  deleteDocument?(providerDocumentId: string): Promise<void>; hasProviderAct?(providerDocumentId: string): Promise<boolean>; now?: () => Date };
const unavailableClock: Clock = { async read() { throw new Error('Hora Legal não configurada.'); } };
async function readMonthlyRoster(mainDb: Firestore, workspaceId: string, competence: string) {
  const { start, end } = competenceRange(competence);
  const snapshot = await mainDb.collection('users').select('username', 'isActive', 'employmentRelationshipType',
    'terminationRelationshipType', 'admissionDate', 'terminationDate', 'scheduledContractChange', 'contractualDataPeriods')
    .limit(ITEM_LIMIT + 1).get();
  if (snapshot.size > ITEM_LIMIT) throw fail('PTRP_CLOSURE_TOO_LARGE', 'O cadastro excedeu o limite de leitura do fechamento.', 'CONFLICT');
  const histories = await readRosterHistories(mainDb, workspaceId, snapshot.docs.map((doc) => doc.id));
  const roster: ClosureRosterPerson[] = [];
  for (const doc of snapshot.docs) {
    const user = doc.data();
    const history = histories.get(doc.id);
    let reason: RosterReason | null = null;
    if (history) {
      const termination = rosterDate(user.terminationDate);
      for (let day = 1; day <= Number(end.slice(-2)); day++) {
        const date = competence + '-' + String(day).padStart(2, '0');
        if (termination && date > termination) break;
        const relationship = contractualRelationshipOnDate(history, user, date);
        if (relationship && belongsToTimeClosureRoster(relationship)) { reason = 'historical'; break; }
      }
    } else {
      reason = registeredRosterReason(user, start, end);
    }
    if (reason) roster.push({ uid: doc.id, name: typeof user.username === 'string' ? user.username.trim() || null : null, rosterReason: reason });
  }
  return roster;
}
export const closureDefaults = (): Dependencies => defaults;
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: repPDbAdmin,
  clock: configuredRepPClock() ?? unavailableClock, readRoster: readMonthlyRoster };

export type ClosureReopening = { at: string; by: string; reason: string; fromVersion: number; clockSource: 'hora_legal' | 'server' };
export type ClosureRecord = {
  workspaceId: string; competence: string; status: 'open' | 'closed'; version: number;
  closedAt: string | null; closedBy: string | null; clockSource: 'hora_legal' | 'server' | null; manifestHash: string | null;
  peopleCount: number; counts: { adjustments: number; absences: number; shiftSwaps: number }; changes: ClosureChanges | null;
  /** Presente quando a participação no ponto restringiu a equipe desta versão. */
  participation?: { rule: string; excludedCount: number } | null;
  reopenings: ClosureReopening[]; updatedAt: string;
};

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'AUTHORIZATION' = 'VALIDATION') {
  return new AppError({ code, kind, safeMessage });
}

async function acquireRepPClosureFence(deps: Dependencies, workspaceId: string, competence: string, token: string, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  await deps.repDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const status = current.get('status');
    if (status === 'closed') throw fail('PTRP_CLOSURE_ALREADY_CLOSED', 'Esta competência já está fechada.', 'CONFLICT');
    if (status === 'closing' || status === 'publishing') throw fail('PTRP_CLOSURE_IN_PROGRESS', 'Há um fechamento ou publicação de escala em andamento nesta competência.', 'CONFLICT');
    if (hasLockingOrganization(current.get('organizations') as OrganizationEntries | undefined)) {
      throw fail('PTRP_CLOSURE_MODE_CONFLICT', 'Esta competência é fechada por organização.', 'CONFLICT');
    }
    tx.set(ref, { schemaVersion: 1, workspaceId, competence, status: 'closing', token, closingAt: at,
      closedAt: null, closureVersion: null, updatedAt: at }, { merge: true });
  });
  return ref;
}

async function releaseRepPClosureFence(deps: Dependencies, workspaceId: string, competence: string, token: string, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  await deps.repDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.get('status') === 'closing' && current.get('token') === token) {
      tx.set(ref, { status: 'open', token: null, releasedAt: at, updatedAt: at }, { merge: true });
    }
  });
}

async function sealRepPClosureFence(deps: Dependencies, workspaceId: string, competence: string, token: string,
  version: number, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  await deps.repDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.get('status') !== 'closing' || current.get('token') !== token) {
      throw fail('PTRP_CLOSURE_FENCE_CONFLICT', 'A trava fiscal do fechamento mudou durante a operação.', 'CONFLICT');
    }
    tx.set(ref, { status: 'closed', token: null, closureVersion: version, closedAt: at, updatedAt: at }, { merge: true });
  });
}

async function openRepPClosureFence(deps: Dependencies, workspaceId: string, competence: string, version: number, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  await deps.repDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.exists && current.get('closureVersion') !== version) {
      throw fail('PTRP_CLOSURE_FENCE_CONFLICT', 'A trava fiscal pertence a outra versão do fechamento.', 'CONFLICT');
    }
    tx.set(ref, { schemaVersion: 1, workspaceId, competence, status: 'open', token: null,
      reopenedFromVersion: version, reopenedAt: at, updatedAt: at }, { merge: true });
  });
}
function permissions(context: ServerUserContext) {
  const closure = context.permissions.dp.timeClosure;
  return { close: context.isDefaultAdmin || closure?.close === true, reopen: context.isDefaultAdmin || closure?.reopen === true };
}
/** Decidir sobre o ponto de alguém: poder fechar e analisar ajustes, e nunca o próprio ponto. */
export function canDecideForPerson(actor: ServerUserContext, employeeUid: string) {
  return permissions(actor).close && canReview(actor) && actor.decoded.uid !== employeeUid;
}
export function assertClosureAccess(context: ServerUserContext, need: 'read' | 'close' | 'reopen') {
  const granted = permissions(context);
  const allowed = need === 'read' ? granted.close || granted.reopen : granted[need];
  if (!allowed) throw fail('PTRP_CLOSURE_FORBIDDEN', 'Sem permissão para o fechamento do ponto.', 'AUTHORIZATION');
}

function adjustmentItem(record: AdjustmentRecord): ClosureAdjustment & { employeeUid: string; employeeName: string | null } {
  const requested = record.acts.find((act) => act.action === 'requested');
  const decision = [...record.acts].reverse().find((act) => act.action !== 'requested');
  return {
    id: record.id, employeeUid: record.employeeUid, employeeName: record.employeeName, workDate: record.workDate, kind: record.kind, status: record.status,
    original: record.target ? { nsr: record.target.nsr, ...(record.target.nsr === null ? { inclusionId: record.target.receiptId } : {}), markedAt: record.target.markedAt } : null,
    inclusion: record.inclusion ? { markedAt: record.inclusion.markedAt } : null,
    operations: adjustmentOperations(record).map((item) => ({ kind: item.kind,
      original: item.target ? { nsr: item.target.nsr, ...(item.target.nsr === null ? { inclusionId: item.target.receiptId } : {}), markedAt: item.target.markedAt } : null,
      inclusion: item.inclusion ? { markedAt: item.inclusion.markedAt } : null })), reason: record.reason,
    requestedBy: requested?.actorUid ?? record.employeeUid, requestedAt: requested?.at ?? record.createdAt,
    decidedBy: decision?.actorUid ?? null, decidedAt: decision?.at ?? null, decisionReason: decision?.reason ?? null,
  };
}
function absenceItem(record: AbsenceRequestRecord): ClosureAbsence & { beneficiaryUid: string; beneficiaryName: string | null } {
  const decision = [...(record.history ?? [])].reverse().find((entry) => ['approve', 'tacit_approve', 'reject', 'cancel'].includes(entry.action));
  return {
    id: record.id, beneficiaryUid: record.beneficiaryUid, beneficiaryName: record.beneficiaryName ?? null, typeId: record.typeId, typeName: record.typeSnapshot?.name ?? record.typeId,
    startDate: record.startDate, endDate: record.endDate, startTime: record.input?.startTime ?? null, endTime: record.input?.endTime ?? null,
    quantity: record.quantity, unit: record.unit, status: record.status,
    approval: record.status === 'approved' ? record.approvalOrigin ?? 'review' : null,
    decidedBy: decision?.actorUid ?? null, decidedAt: record.decidedAt ?? decision?.at ?? null, attachmentCount: record.attachments?.length ?? 0,
  };
}
function automaticAbsenceItem(record: AutomaticAbsenceRecord): ClosureAbsence & { beneficiaryUid: string; beneficiaryName: string | null } {
  return { id: record.id, beneficiaryUid: record.employeeUid, beneficiaryName: record.employeeName, typeName: 'Falta injustificada automática',
    startDate: record.workDate, endDate: record.workDate, startTime: null, endTime: null, quantity: 1, unit: 'day',
    status: 'approved', approval: 'automatic_timeout', decidedBy: null, decidedAt: record.createdAt, attachmentCount: 0,
    effect: 'unexcused_absence', automatic: true };
}

function shiftSwapItem(id: string, raw: DocumentData): ClosureShiftSwap {
  const request = serializeShiftSwap(id, raw as Record<string, unknown>);
  return {
    id: request.id, status: request.status, date: request.offeredShift.date,
    unitId: request.offeredShift.unitId, unitName: request.offeredShift.unitName,
    requesterUid: request.requesterUid, requesterName: request.requesterName,
    targetUid: request.targetUid, targetName: request.targetName,
    offeredShift: { startTime: request.offeredShift.startTime, endTime: request.offeredShift.endTime, shiftName: request.offeredShift.shiftName },
    requestedShift: { startTime: request.requestedShift.startTime, endTime: request.requestedShift.endTime, shiftName: request.requestedShift.shiftName },
    reason: request.reason, requestedAt: request.createdAt, decidedAt: request.decidedAt,
    // A declaração conserva a manifestação de vontade, sem copiar IP, e-mail, agente ou chave idempotente.
    acts: request.events.map(({ action, at, actorUid, actorName, declaration }) => ({ action, at, actorUid, actorName, declaration })),
  };
}

function monthQueries(hrDb: Firestore, workspaceId: string, competence: string) {
  const { start, end } = competenceRange(competence);
  return {
    adjustments: hrDb.collection(ADJUSTMENTS).where('workspaceId', '==', workspaceId).where('workDate', '>=', start).where('workDate', '<=', end)
      .orderBy('workDate').limit(ITEM_LIMIT + 1),
    // Ausências que começam até 366 dias antes do mês; as que terminam antes dele são descartadas na memória.
    absences: hrDb.collection(ABSENCES).where('workspaceId', '==', workspaceId).where('startDate', '>=', absenceLookback(start)).where('startDate', '<=', end)
      .orderBy('startDate', 'desc').limit(ITEM_LIMIT + 1),
    automaticAbsences: hrDb.collection(AUTOMATIC_ABSENCES).where('workspaceId', '==', workspaceId)
      .where('workDate', '>=', start).where('workDate', '<=', end).orderBy('workDate').limit(ITEM_LIMIT + 1),
    marks: monthMarksQuery(hrDb, workspaceId, competence, ITEM_LIMIT + 1),
  };
}
export async function readDeclaration(get: (query: Query<DocumentData>) => Promise<{ docs: Array<{ data(): DocumentData }>; size: number }>, hrDb: Firestore, workspaceId: string, competence: string) {
  const queries = monthQueries(hrDb, workspaceId, competence);
  const [adjustments, absences, automaticAbsences, marks] = await Promise.all([get(queries.adjustments), get(queries.absences), get(queries.automaticAbsences), get(queries.marks)]);
  const marksByUid = new Map(marks.docs.map((doc) => doc.data() as unknown as ClosureMarksDocument).map((item) => [item.employeeUid, item]));
  const truncated = adjustments.size > ITEM_LIMIT || absences.size > ITEM_LIMIT || automaticAbsences.size > ITEM_LIMIT || marks.size > ITEM_LIMIT;
  const adjustmentItems = adjustments.docs.slice(0, ITEM_LIMIT).map((doc) => adjustmentItem(doc.data() as AdjustmentRecord));
  const absenceItems = absences.docs.slice(0, ITEM_LIMIT).map((doc) => doc.data() as AbsenceRequestRecord)
    .filter((record) => record.status !== 'draft' && overlapsCompetence(record, competence)).map(absenceItem);
  const approvedAbsences = absenceItems.filter((item) => item.status === 'approved');
  const approvedAdjustmentDays = new Set(adjustmentItems.filter(adjustmentRestoresAutomaticAbsence).map((item) => `${item.employeeUid}|${item.workDate}`));
  const automaticItems = automaticAbsences.docs.slice(0, ITEM_LIMIT).map((doc) => doc.data() as AutomaticAbsenceRecord)
    .filter((record) => record.status === 'active' && participatesOn(timeParticipation(), record.employeeUid, record.workDate))
    .filter((record) => !automaticAbsenceSuperseded(record.workDate,
      new Set([...approvedAdjustmentDays].filter((key) => key.startsWith(`${record.employeeUid}|`)).map((key) => key.slice(record.employeeUid.length + 1))),
      approvedAbsences.filter((item) => item.beneficiaryUid === record.employeeUid)))
    .map(automaticAbsenceItem).map((item) => {
      const marks = marksByUid.get(item.beneficiaryUid);
      const confirmed = marks?.confirmedAbsences?.[item.startDate];
      if (confirmed?.absenceId === item.id) return { ...item, approval: 'review' as const, decidedBy: confirmed.by, decidedAt: confirmed.at };
      return applyAbono(item, marks?.abonos);
    });
  const people = buildDeclaration(adjustmentItems, [...absenceItems, ...automaticItems]);
  const participation = timeParticipation();
  const pendingAutomaticSchedule = automaticAbsences.docs.some((doc) =>
    participatesOn(participation, String(doc.data().employeeUid), String(doc.data().workDate))
    && ['pending_removal', 'pending_restoration', 'review_required'].includes(String(doc.data().scheduleSyncStatus ?? '')));
  // Quem só tinha falta automática fora da participação não aparece na declaração, mas conta como deixado de fora.
  const excludedUids = automaticAbsences.docs.map((doc) => String(doc.data().employeeUid))
    .filter((uid, index) => !participatesOn(participation, uid, String(automaticAbsences.docs[index].data().workDate)));
  const pendingAutomaticDays = automaticAbsences.docs.filter((doc) =>
    ['pending_removal', 'pending_restoration', 'review_required'].includes(String(doc.data().scheduleSyncStatus ?? '')))
    .map((doc) => ({ uid: String(doc.data().employeeUid), date: String(doc.data().workDate) }))
    .filter((day) => participatesOn(participation, day.uid, day.date));
  return { people, truncated, pendingAutomaticSchedule, pendingAutomaticDays, excludedUids };
}

/** A equipe do fechamento: só quem participa do ponto até o fim da competência; o resto não entra nem trava. */
export function closureTeam(declared: ClosurePerson[], swaps: ClosureShiftSwap[], roster: ClosureRosterPerson[], competence: string) {
  const participation = timeParticipation();
  const { end } = competenceRange(competence);
  return includeClosureRoster(withShiftSwaps(declared, swaps), roster).filter((person) => participatesInCompetence(participation, person.uid, end));
}

export async function readShiftSwaps(mainDb: Firestore, workspaceId: string, competence: string) {
  const { start, end } = competenceRange(competence);
  const snapshot = await mainDb.collection(SHIFT_SWAP_REQUESTS).where('workspaceId', '==', workspaceId)
    .where('workDate', '>=', start).where('workDate', '<=', end).orderBy('workDate').limit(ITEM_LIMIT + 1).get();
  return { items: snapshot.docs.slice(0, ITEM_LIMIT).map((doc) => shiftSwapItem(doc.id, doc.data())), truncated: snapshot.size > ITEM_LIMIT };
}

export function withShiftSwaps(people: ClosurePerson[], swaps: ClosureShiftSwap[]) {
  return buildDeclaration(
    people.flatMap((person) => person.adjustments.map((item) => ({ ...item, employeeUid: person.uid, employeeName: person.name }))),
    people.flatMap((person) => person.absences.map((item) => ({ ...item, beneficiaryUid: person.uid, beneficiaryName: person.name }))),
    swaps,
  );
}
export function counts(people: ClosurePerson[]) {
  return {
    adjustments: people.reduce((sum, entry) => sum + entry.adjustments.length, 0),
    absences: people.reduce((sum, entry) => sum + entry.absences.length, 0),
    shiftSwaps: new Set(people.flatMap((entry) => entry.shiftSwaps.map((item) => item.id))).size,
  };
}

const competenceRef = (db: Firestore, workspaceId: string, competence: string) => db.collection(CLOSURES).doc(closureKey(workspaceId, competence));
const alertReviewRef = (db: Firestore, fingerprint: string) => db.collection('dp_timeClosureAlertReviews').doc(fingerprint);

export async function reviewDays(deps: Dependencies, actor: ServerUserContext, competence: string, version: number,
  people: ClosurePerson[], tx?: Transaction, sources?: Map<string, AlertSources>) {
  const { start, end } = competenceRange(competence);
  const result: Array<ReviewableAlert & { inScope: boolean }> = [];
  for (let offset = 0; offset < people.length; offset += 8) {
    const batch = await Promise.all(people.slice(offset, offset + 8).map(async (person) => {
      const query = deps.hrDb.collection('ptrp_treatments').where('workspaceId', '==', actor.workspace_id)
        .where('employeeUid', '==', person.uid).where('workDate', '>=', start).where('workDate', '<=', end)
        .orderBy('workDate').limit(ITEM_LIMIT + 1);
      const entries = await (tx ? tx.get(query) : query.get());
      if (entries.size > ITEM_LIMIT) throw fail('PTRP_CLOSURE_ALERT_INPUT_LIMIT', 'Há tratamentos demais para conferir o mês.', 'CONFLICT');
      const treatments = entries.docs.filter((doc) => doc.get('status') === 'active').map((doc) => ({
        id: doc.id, type: doc.get('type'), workDate: doc.get('workDate'), adjustmentId: doc.get('adjustmentId'),
        originalReceiptId: doc.get('originalReceiptId') ?? null, markedAt: doc.get('markedAt') ?? null,
        executionUnitId: doc.get('executionUnitId') ?? null,
      } satisfies DayTreatment));
      if (sources && !sources.has(person.uid)) throw fail('PTRP_CLOSURE_ROSTER_CHANGED', 'A equipe mudou durante a conferência. Atualize e tente novamente.', 'CONFLICT');
      const checks = await checkPersonAlerts(deps, actor, competence, version, person, treatments, tx, sources?.get(person.uid));
      if (!checks.length) return [];
      const refs = checks.map(({ alert }) => alertReviewRef(deps.hrDb, alert.fingerprint));
      const decisions = await (tx ? tx.getAll(...refs) : deps.hrDb.getAll(...refs));
      return checks.map(({ alert, inScope }, index) => ({ ...alert, inScope,
        canJustify: inScope && permissions(actor).close && canReview(actor) && actor.decoded.uid !== person.uid,
        decision: decisions[index].exists && (!alert.requiresBreakDecision || decisions[index].get('breakMinutes') !== undefined) ? decisions[index].data() as ClosureAlertDecision : null }));
    }));
    result.push(...batch.flat());
  }
  return result;
}

export async function previewClosureAlerts(actor: ServerUserContext, competence: string, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(actor, 'read');
  const deps = { ...defaults, ...injected };
  const state = await readCompetenceClosure(actor, competence, deps);
  if (state.closure?.status === 'closed') {
    const alerts: ReviewableAlert[] = [];
    const ids = state.people.flatMap((person) => (person as ClosurePerson & { appliedAlertReviews?: string[] }).appliedAlertReviews ?? []);
    for (let offset = 0; offset < ids.length; offset += 100) {
      const docs = await deps.hrDb.getAll(...ids.slice(offset, offset + 100).map((id) => alertReviewRef(deps.hrDb, id)));
      for (const doc of docs) {
        const decision = doc.data() as ClosureAlertDecision | undefined;
        if (!decision) throw fail('PTRP_CLOSURE_ALERT_AUDIT_MISSING', 'Justificativa da versão indisponível.', 'CONFLICT');
        if (actor.isDefaultAdmin || (decision.unitIds.length && decision.unitIds.every((id) => canAccessUnit(actor.userDoc, id)))) {
          alerts.push({ ...decision, canJustify: false, decision });
        }
      }
    }
    return { expectedVersion: state.closure.version, alerts, pendingOutsideScope: 0 };
  }
  if (state.truncated) throw fail('PTRP_CLOSURE_ALERT_PREVIEW_UNAVAILABLE', 'Atualize a competência antes de conferir os alertas.', 'CONFLICT');
  if (!competenceEnded(competence, (await actInstant(deps.clock)).at)) throw fail('PTRP_CLOSURE_TOO_EARLY', 'A conferência final só está disponível após o encerramento do mês.', 'CONFLICT');
  const checks = await reviewDays(deps, actor, competence, state.closure?.version ?? 0, state.people);
  return { expectedVersion: state.closure?.version ?? 0, alerts: checks.filter((item) => item.inScope),
    pendingOutsideScope: checks.filter((item) => !item.inScope && !item.decision).length };
}

export async function justifyClosureAlert(actor: ServerUserContext, input: ClosureAlertReviewInput, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(actor, 'close');
  if (!canReview(actor) || actor.decoded.uid === input.employeeUid) throw fail('PTRP_ALERT_REVIEW_FORBIDDEN', 'Sem permissão para liberar este alerta.', 'AUTHORIZATION');
  const deps = { ...defaults, ...injected };
  const state = await readCompetenceClosure(actor, input.competence, deps);
  const person = state.people.find((item) => item.uid === input.employeeUid);
  if (!person || state.truncated) throw fail('PTRP_CLOSURE_ALERT_CHANGED', 'Atualize a conferência dos alertas.', 'CONFLICT');
  const { at } = await actInstant(deps.clock);
  if (!competenceEnded(input.competence, at)) throw fail('PTRP_CLOSURE_TOO_EARLY', 'A competência ainda está em andamento.', 'CONFLICT');
  const before = await reviewDays(deps, actor, input.competence, input.expectedVersion, [person]);
  const selected = before.find((check) => check.employeeUid === input.employeeUid && check.fingerprint === input.fingerprint);
  if (!selected) throw fail('PTRP_CLOSURE_ALERT_CHANGED', 'Atualize a conferência dos alertas.', 'CONFLICT');
  await assertTimeCoverage(actor, selected.unitIds);
  const ref = competenceRef(deps.hrDb, actor.workspace_id, input.competence);
  return deps.hrDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.get('status') === 'closed' || (current.get('version') ?? 0) !== input.expectedVersion) {
      throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'A versão da competência mudou. Atualize a conferência.', 'CONFLICT');
    }
    const organizations = Object.values((current.get('organizations') ?? {}) as OrganizationEntries);
    const declaration = await readDeclaration((query) => tx.get(query), deps.hrDb, actor.workspace_id, input.competence);
    if (declaration.truncated) throw fail('PTRP_CLOSURE_ALERT_INPUT_LIMIT', 'A declaração está incompleta.', 'CONFLICT');
    const fresh = declaration.people.find((entry) => entry.uid === person.uid);
    const checks = await reviewDays(deps, actor, input.competence, input.expectedVersion, [{ ...person, absences: fresh?.absences ?? [] }], tx);
    const check = checks.find((item) => item.fingerprint === input.fingerprint);
    if (!check) throw fail('PTRP_CLOSURE_ALERT_CHANGED', 'O alerta mudou. Atualize a conferência antes de justificar.', 'CONFLICT');
    if (!check.canJustify) throw fail('PTRP_ALERT_REVIEW_FORBIDDEN', 'Sem permissão para liberar este alerta.', 'AUTHORIZATION');
    if (organizations.some((entry) => entry?.status === 'closed' && maskCovers(entry.frozenDays?.[person.uid], check.date))) {
      throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'A organização deste dia já está fechada. Reabra para mudar a conferência.', 'CONFLICT');
    }
    if (check.decision && (!check.requiresBreakDecision || check.decision.breakMinutes !== undefined)) return check.decision;
    if (Boolean(check.requiresBreakDecision) !== (input.breakMinutes !== undefined)) {
      throw fail('PTRP_BREAK_DECISION_REQUIRED', 'Confira a decisão do intervalo deste dia.', 'CONFLICT');
    }
    const decision = { workspaceId: actor.workspace_id, competence: input.competence,
        expectedVersion: input.expectedVersion, employeeUid: person.uid, date: check.date, incidents: check.incidents,
        fingerprint: check.fingerprint, unitIds: check.unitIds, by: actor.decoded.uid, at, reason: input.reason.trim(), ...(input.breakMinutes === undefined ? {} : { breakMinutes: input.breakMinutes }) };
    tx.set(alertReviewRef(deps.hrDb, check.fingerprint), decision);
    return decision;
  });
}

/** Situação do mês e a declaração que o fechamento congelaria; com o mês fechado, a declaração da versão gravada. */
export async function readCompetenceClosure(context: ServerUserContext, competence: string, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'read');
  const deps = { ...defaults, ...injected };
  const ref = competenceRef(deps.hrDb, context.workspace_id, competence);
  const snapshot = await ref.get();
  const stored = snapshot.data();
  if (stored) delete stored.bankCalculationErrors;
  // Competência por organização: o documento guarda dias, unidades e pessoas de todas elas. Quem consulta recebe só o
  // registro comum e a situação de cada uma; a equipe por organização sai da leitura própria, que confere o acesso.
  const organizations = stored?.status !== 'closed' ? stored?.organizations as Record<string, { status: 'closed' | 'open' }> | undefined : undefined;
  const closure = !stored ? null : !organizations ? stored as ClosureRecord : {
    workspaceId: stored.workspaceId, competence: stored.competence, status: 'open', version: Number(stored.version ?? 0),
    closedAt: null, closedBy: null, clockSource: null, manifestHash: null, peopleCount: 0, counts: { adjustments: 0, absences: 0, shiftSwaps: 0 },
    changes: null, reopenings: (stored.reopenings ?? []) as ClosureReopening[], updatedAt: String(stored.updatedAt ?? ''),
  } satisfies ClosureRecord;
  const organizationStatuses = Object.fromEntries(Object.entries(organizations ?? {}).map(([key, entry]) => [key, entry.status]));
  const { people, truncated } = closure?.status === 'closed'
    ? { people: (await ref.collection('versions').doc(String(closure.version)).collection('people').limit(PEOPLE_LIMIT + 1).get()).docs
      .map((doc) => normalizeClosurePerson(doc.data() as ClosurePerson)), truncated: false }
    : await Promise.all([
      readDeclaration((query) => query.get(), deps.hrDb, context.workspace_id, competence),
      readShiftSwaps(deps.mainDb, context.workspace_id, competence),
      deps.readRoster(deps.mainDb, context.workspace_id, competence),
    ]).then(([declaration, swaps, roster]) => {
      const people = closureTeam(declaration.people, swaps.items, roster, competence);
      return { people, truncated: declaration.truncated || swaps.truncated || people.length > PEOPLE_LIMIT };
    });
  return { competence, closure, people, pending: pendingOf(people), counts: counts(people), truncated, can: permissions(context),
    // Ligada, ou competência que já é por organização (volta atrás): a tela separa por organização.
    organizationEnabled: organizationClosureEnabled() || Boolean(organizations), organizationStatuses };
}

/**
 * Fecha a competência numa transação: relê os pedidos do mês, recusa com pedido pendente, lista truncada ou versão
 * diferente da esperada, e grava documento, versão e declaração por pessoa com carimbo SHA-256 da declaração.
 */
type OvertimeGates = Map<string, (decisions: OvertimeDecisions) => string[]>;

/**
 * Hora extra sem destino impede o fechamento (decisão do programador de 02/12/2026). Uma prévia do banco por pessoa, em lotes
 * de 8 e só no ato de fechar; com a escolha por dia desligada nada é lido, porque não haveria como escolher.
 */
export async function readOvertimeGates(deps: Pick<Dependencies, 'mainDb' | 'hrDb' | 'repDb'>, workspaceId: string, competence: string,
  uids: string[], at: string): Promise<OvertimeGates> {
  const gates: OvertimeGates = new Map();
  if (!overtimeDecisionEnabled()) return gates;
  // Carregado aqui para não fechar um ciclo entre o fechamento e o banco de horas.
  const { overtimeGate } = await import('../time-bank/overtime-month.server');
  const bank = { mainDb: deps.mainDb, hrDb: deps.hrDb, repDb: deps.repDb, now: () => new Date(at) };
  for (let offset = 0; offset < uids.length; offset += 8) {
    await Promise.all(uids.slice(offset, offset + 8).map(async (uid) => { gates.set(uid, await overtimeGate(bank, workspaceId, competence, uid)); }));
  }
  return gates;
}

/** A hora extra foi lida antes da transação: se um pedido foi decidido nesse intervalo, a leitura não vale mais. */
export function assertSameDeclaration(before: ClosurePerson[], current: ClosurePerson[]) {
  if (!overtimeDecisionEnabled()) return;
  const seen = itemDigests(before); const now = itemDigests(current);
  if (sha256(seen) !== sha256(now)) throw fail('PTRP_CLOSURE_ROSTER_CHANGED', 'O mês mudou durante a conferência. Tente fechar novamente.', 'CONFLICT');
}

export function assertOvertimeDecided(gates: OvertimeGates, people: Array<{ uid: string; name: string | null; decisions: OvertimeDecisions }>,
  inScope: (uid: string, date: string) => boolean = () => true) {
  if (!overtimeDecisionEnabled()) return;
  const open = people.flatMap((person) => {
    const check = gates.get(person.uid);
    if (!check) throw fail('PTRP_CLOSURE_ROSTER_CHANGED', 'A equipe mudou durante a conferência. Atualize e tente novamente.', 'CONFLICT');
    const dates = check(person.decisions).filter((date) => inScope(person.uid, date));
    return dates.length ? [`${person.name ?? 'Pessoa sem nome no cadastro'} (${dates.map((date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`).join(', ')})`] : [];
  });
  if (open.length) {
    throw fail('PTRP_CLOSURE_OVERTIME_UNDECIDED', `Falta escolher folha ou banco para a hora extra de ${open.slice(0, 5).join('; ')}${open.length > 5 ? ` e mais ${open.length - 5} pessoa(s)` : ''}. Escolha antes de fechar; se o dia não oferecer a escolha, corrija o destino da faixa na política de hora extra.`, 'CONFLICT');
  }
}

export async function closeCompetence(context: ServerUserContext, input: ClosureCloseInput, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'close');
  const deps = { ...defaults, ...injected };
  const { at, clockSource } = await actInstant(deps.clock);
  if (!competenceEnded(input.competence, at)) throw fail('PTRP_CLOSURE_TOO_EARLY', 'Só é possível fechar um mês que já terminou.');
  await persistSettledDayCorrections(deps.hrDb, context.workspace_id, input.competence);
  const roster = await deps.readRoster(deps.mainDb, context.workspace_id, input.competence);
  // A competência já terminou: novas trocas não podem ser abertas. Uma troca pendente lida aqui só pode caminhar
  // para um estado terminal, então uma leitura concorrente no máximo bloqueia conservadoramente esta tentativa.
  const swaps = await readShiftSwaps(deps.mainDb, context.workspace_id, input.competence);
  const ref = competenceRef(deps.hrDb, context.workspace_id, input.competence);
  const classificationPendingQuery = deps.hrDb.collection('ptrp_markingClassificationRequests')
    .where('workspaceId', '==', context.workspace_id).where('status', '==', 'in_review')
    .where('workDate', '>=', `${input.competence}-01`).where('workDate', '<=', `${input.competence}-31`).limit(CLASSIFICATION_LIMIT + 1);
  const fenceToken = randomUUID();
  await acquireRepPClosureFence(deps, context.workspace_id, input.competence, fenceToken, at);
  try {
    await deps.afterFenceAcquired?.();
  } catch (cause) {
    await releaseRepPClosureFence(deps, context.workspace_id, input.competence, fenceToken, at);
    throw cause;
  }
  let record: ClosureRecord;
  try {
    // A trava fiscal já impede publicação da escala e novas batidas retroativas. As
    // classificações, decisões e tratamentos do RH ainda são relidos na transação abaixo.
    const initial = await readDeclaration((query) => query.get(), deps.hrDb, context.workspace_id, input.competence);
    const subjects = closureTeam(initial.people, swaps.items, roster, input.competence);
    if (initial.truncated || swaps.truncated || subjects.length > PEOPLE_LIMIT) throw fail('PTRP_CLOSURE_TOO_LARGE', 'A lista do fechamento excede o limite.', 'CONFLICT');
    if (initial.pendingAutomaticSchedule) throw fail('PTRP_AUTOMATIC_ABSENCE_SCHEDULE_PENDING',
      'Há falta automática ainda não reconciliada com a escala. Resolva a pendência antes de fechar o ponto.', 'CONFLICT');
    if (!subjects.length && timeParticipation()) throw fail('PTRP_CLOSURE_NO_PARTICIPANTS',
      'Ninguém participa do ponto nesta competência. Confira a configuração de participação antes de fechar.', 'CONFLICT');
    const initialPending = pendingOf(subjects);
    if (initialPending.adjustments || initialPending.absences || initialPending.shiftSwaps) throw fail('PTRP_CLOSURE_PENDING',
      `Há pedidos sem decisão (${initialPending.adjustments} de ajuste, ${initialPending.absences} de ausência, ${initialPending.shiftSwaps} de troca de turno). Decida-os antes de fechar.`, 'CONFLICT');
    await assertLegacyClosureCoverage(context, deps, input.competence, subjects.map((person) => person.uid));
    const sources = new Map<string, AlertSources>();
    for (let offset = 0; offset < subjects.length; offset += 8) {
      await Promise.all(subjects.slice(offset, offset + 8).map(async ({ uid }) => {
        sources.set(uid, await readPersonAlertSources(deps, context.workspace_id, input.competence, uid));
      }));
    }
    const gates = await readOvertimeGates(deps, context.workspace_id, input.competence, subjects.map((person) => person.uid), at);
    record = await deps.hrDb.runTransaction(async (tx: Transaction) => {
    const [snapshot, classificationPending] = await Promise.all([tx.get(ref), tx.get(classificationPendingQuery)]);
    await assertNoPendingDayCorrections(deps.hrDb, tx, context.workspace_id, input.competence);
    const current = snapshot.exists ? snapshot.data() as ClosureRecord : null;
    if (current?.status === 'closed') throw fail('PTRP_CLOSURE_ALREADY_CLOSED', 'Esta competência já está fechada.', 'CONFLICT');
    // Os dois modos não se misturam: o fechamento geral reescreve o documento e apagaria as organizações.
    if (hasOrganizationEntries(snapshot.get('organizations') as OrganizationEntries | undefined)) {
      throw fail('PTRP_CLOSURE_MODE_CONFLICT', 'Esta competência é fechada por organização.', 'CONFLICT');
    }
    if ((current?.version ?? 0) !== input.expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.', 'CONFLICT');
    // Um fechamento geral de competência nova impediria, para sempre, fechar aquele mês por organização.
    if (organizationClosureEnabled() && !current?.version) {
      throw fail('PTRP_CLOSURE_BY_ORGANIZATION', 'Esta competência é fechada por organização. Escolha a organização.', 'CONFLICT');
    }
    const declaration = await readDeclaration((query) => tx.get(query), deps.hrDb, context.workspace_id, input.competence);
    if (declaration.pendingAutomaticSchedule) throw fail('PTRP_AUTOMATIC_ABSENCE_SCHEDULE_PENDING',
      'Há falta automática ainda não reconciliada com a escala. Resolva a pendência antes de fechar o ponto.', 'CONFLICT');
    const people = closureTeam(declaration.people, swaps.items, roster, input.competence);
    // Equipe vazia fecharia o mês sem ninguém e travaria batidas e pedidos antigos de todos.
    if (!people.length && timeParticipation()) throw fail('PTRP_CLOSURE_NO_PARTICIPANTS', 'Ninguém participa do ponto nesta competência. Confira a configuração de participação antes de fechar.', 'CONFLICT');
    const truncated = declaration.truncated || swaps.truncated;
    if (truncated || people.length > PEOPLE_LIMIT) throw fail('PTRP_CLOSURE_TOO_LARGE', 'O mês tem mais pedidos do que o fechamento comporta numa vez. Fale com o desenvolvimento.', 'CONFLICT');
    if (people.some((person) => person.absences.some((item) => item.automatic && item.approval === 'automatic_timeout'))) {
      throw fail('PTRP_CLOSURE_PENDING', 'Confirme ou abone cada falta automática no tratamento do dia antes de fechar.', 'CONFLICT');
    }
    const pending = pendingOf(people);
    const classificationOpen = classificationPending.docs.length > CLASSIFICATION_LIMIT || classificationPending.docs.some((doc) =>
      participatesOn(timeParticipation(), String(doc.get('employeeId')), String(doc.get('workDate'))));
    if (pending.adjustments || pending.absences || pending.shiftSwaps || classificationOpen) {
      throw fail('PTRP_CLOSURE_PENDING', `Há pedidos sem decisão (${pending.adjustments} de ajuste, ${pending.absences} de ausência, ${pending.shiftSwaps} de troca de turno${classificationOpen ? ', classificação de batida pendente' : ''}). Decida-os antes de fechar.`, 'CONFLICT');
    }
    const reviewed = await reviewDays(deps, context, input.competence, input.expectedVersion, people, tx, sources);
    const blocked = reviewed.filter((item) => !item.decision);
    if (blocked.length) throw fail('PTRP_CLOSURE_CRITICAL_ALERT', `Há ${blocked.length} dia(s) com alerta grave sem justificativa. Confira os alertas antes de fechar.`, 'CONFLICT');
    // Trava as conferências de cada pessoa, mesmo as que ainda não existem: um abono feito neste instante ou entra
    // na leitura acima ou espera o fechamento e é recusado por mês fechado.
    if (people.length) await tx.getAll(...people.map((person) => closureMarksRef(deps.hrDb, context.workspace_id, input.competence, person.uid)));
    // Escolhas da hora extra entram na versão e no carimbo; a apuração oficial usa só o que foi congelado aqui.
    const decisionDocs = overtimeDecisionEnabled() && people.length
      ? await tx.getAll(...people.map((person) => overtimeDecisionRef(deps.hrDb, context.workspace_id, input.competence, person.uid))) : [];
    assertSameDeclaration(subjects, people);
    assertOvertimeDecided(gates, people.map((person, index) => ({ uid: person.uid, name: person.name,
      decisions: (decisionDocs[index]?.data() as OvertimeDecisionDocument | undefined)?.days ?? {} })));
    const frozen: ClosurePerson[] = people.map((person, index) => {
      const days = (decisionDocs[index]?.data() as OvertimeDecisionDocument | undefined)?.days;
      return days && Object.keys(days).length ? { ...person, overtimeDecisions: days } : person;
    });
    // A versão registra que a equipe foi restrita, por qual regra e quantas pessoas ficaram de fora (sem identificá-las).
    const excludedCount = new Set([...roster.map((person) => person.uid), ...withShiftSwaps(declaration.people, swaps.items).map((person) => person.uid),
      ...declaration.excludedUids]).size - people.length;
    const participation = timeParticipation() ? { participation: { rule: String(process.env.DP_TIME_PARTICIPANTS).trim(), excludedCount } } : {};
    const version = (current?.version ?? 0) + 1;
    const digests = itemDigests(people);
    const previous = current?.version ? (await tx.get(ref.collection('versions').doc(String(current.version)))).get('itemDigests') as Record<string, string> | undefined : undefined;
    const changes = diffDigests(previous ?? null, digests);
    const manifestHash = sha256({ competence: input.competence, workspaceId: context.workspace_id, version, people: frozen, ...participation, ...(reviewed.length ? { releases: reviewed.map((item) => item.decision) } : {}) });
    const record: ClosureRecord = {
      workspaceId: context.workspace_id, competence: input.competence, status: 'closed', version, closedAt: at, closedBy: context.decoded.uid, clockSource,
      manifestHash, peopleCount: people.length, ...participation, counts: counts(people), changes, reopenings: current?.reopenings ?? [], updatedAt: at,
    };
    const versionRef = ref.collection('versions').doc(String(version));
    tx.set(ref, record);
    tx.create(versionRef, { ...record, itemDigests: digests });
    for (const person of frozen) {
      const applied = reviewed.filter((item) => item.employeeUid === person.uid);
      const breakReviewDates = applied.filter((item) => item.incidents.includes('short_break') || item.incidents.includes('missing_break')).map((item) => item.date);
      tx.create(versionRef.collection('people').doc(person.uid), applied.length ? {
        ...person, breakChoices: freezeBreakChoices(applied), appliedAlertReviews: applied.map((item) => item.fingerprint), breakReviewDates,
      } : person);
    }
      return record;
    });
  } catch (cause) {
    await releaseRepPClosureFence(deps, context.workspace_id, input.competence, fenceToken, at);
    throw cause;
  }
  // Se esta etapa falhar, a trava permanece em `closing`: é mais seguro bloquear novas batidas
  // retroativas do que abrir uma janela depois que o PTRP já congelou a versão.
  await sealRepPClosureFence(deps, context.workspace_id, input.competence, fenceToken, record.version, at);
  return record;
}

/** Reabre com motivo e versão esperada; a versão fechada fica preservada e o próximo fechamento cria outra. */
export async function reopenCompetence(context: ServerUserContext, competence: string, input: ClosureActionInput, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'reopen');
  const deps = { ...defaults, ...injected };
  const { at, clockSource } = await actInstant(deps.clock);
  const ref = competenceRef(deps.hrDb, context.workspace_id, competence);
  const prior = await ref.get();
  if (prior.get('status') !== 'closed' || prior.get('version') !== input.expectedVersion) {
    throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.', 'CONFLICT');
  }
  const frozen = await ref.collection('versions').doc(String(input.expectedVersion)).collection('people').limit(PEOPLE_LIMIT + 1).get();
  if (frozen.size > PEOPLE_LIMIT) throw fail('PTRP_CLOSURE_TOO_LARGE', 'A lista do fechamento excede o limite.', 'CONFLICT');
  await assertLegacyClosureCoverage(context, deps, competence, frozen.docs.map((person) => person.id));
  const record = await deps.hrDb.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const stored = snapshot.data();
    if (stored) delete stored.bankCalculationErrors;
    const current = stored ? stored as ClosureRecord : null;
    if (current?.status !== 'closed') throw fail('PTRP_CLOSURE_NOT_CLOSED', 'Esta competência não está fechada.', 'CONFLICT');
    if (current.version !== input.expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.', 'CONFLICT');
    const record: ClosureRecord = { ...current, status: 'open', updatedAt: at,
      reopenings: [...current.reopenings, { at, by: context.decoded.uid, reason: input.reason, fromVersion: current.version, clockSource }] };
    tx.set(ref, record);
    return record;
  });
  // A ARP só volta a aceitar marcações da competência depois que o PTRP já está aberto.
  await openRepPClosureFence(deps, context.workspace_id, competence, input.expectedVersion, at);
  return record;
}
