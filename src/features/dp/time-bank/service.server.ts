import { withFrozenHolidays } from './frozen-holidays.server';
import { inclusionTargetId } from '@/features/dp/time-adjustments/inclusion-target';
import 'server-only';

import { createHash } from 'node:crypto';
import { FieldPath, type Firestore, type Transaction } from 'firebase-admin/firestore';

import { readRepPMonthOfPerson } from '@/features/dp/rep-p/own-month.server';
import { policyTargetOf } from '@/features/dp/time-config/policy-tolerance.server';
import { activeOvertimePolicy, nightShiftEnabled, overtimeDecisionEnabled, reducedNightFrom, restRuleFrom, timeParticipation } from '@/features/dp/time-config/rollout.server';
import { journeyBreakReductionTable } from '@/features/dp/time-config/policy-rules';
import { participatesOn } from '@/features/dp/time-config/participation';
import { readRepPMarkingsForMirror, readRepPPilotMarkingsForBank } from '@/features/dp/rep-p/service.server';
import type { AbsenceRequestRecord } from '@/features/dp/absences/requests/workflow-types';
import { competenceRange, OPEN_ABSENCE_STATUSES, sha256, type ClosureAdjustment, type ClosurePerson } from '@/features/dp/time-adjustments/closure-core';
import { canReadEmployeeTimeRecording } from '@/features/dp/rep-p/employee-time-access.server';
import { assertClosureAccess, canDecideForPerson, readCompetenceClosure, type ClosureRecord } from '@/features/dp/time-adjustments/closure.server';
import { completedPeople, organizationClosureView, personClosureView, usesOrganizations } from '@/features/dp/time-adjustments/closure-view';
import { ADJUSTMENTS, CLOSURES, closureKey, adjustmentOperations, type AdjustmentRecord } from '@/features/dp/time-adjustments/service.server';
import { AUTOMATIC_ABSENCES, type AutomaticAbsenceRecord } from '@/features/dp/time-adjustments/automatic-absence.server';
import { adjustmentRestoresAutomaticAbsence, automaticAbsenceSuperseded } from '@/features/dp/time-adjustments/automatic-absence-core';
import type { ServerUserContext } from '@/lib/auth-server';
import { resolveDPJourney } from '@/lib/dp-journey-resolution';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUserByUnit, resolveUnitAccess } from '@/lib/unit-access';
import { operationalUnitsOnDate } from '@/lib/operational-unit-periods';
import { assertTimeCoverage } from '@/features/dp/responsibility-coverage/time-access.server';
import type { DPAbsenceType, DPOvertimePolicy } from '@/types';

import {
  applyScheduledHoliday, applyWeeklyOvertimeLimits, buildStatement, competencesBetween, computeBankDay, dayAfter, monthTotals, overnightWorkDate, TIME_BANK_ALGORITHM_VERSION, isReadableTimeBankAlgorithmVersion,
  type BankAbsence, type BankDay, type BankManualMovement, type BankMonthRecord, type BankPolicy, type BankSettlement, type BankShift,
} from './core';
import { applyRestRule, type PreviousDaySpan } from './rest';
import { applyOvertimeDecision, type OvertimeDecisions } from './overtime-decision';
import { readOvertimeDecisionDays } from './overtime-decision-store.server';
import { applyAbono } from '@/features/dp/time-adjustments/closure-marks';
import { readAbonos } from '@/features/dp/time-adjustments/closure-marks-store.server';
import { fulfilledBreak, hasCalculatedBreak, payrollReviewReason, undecidedBreakDates, type PayrollPersonStatus, type PayrollReadiness } from './payroll-readiness';
import { cycleOf } from './cycle';
import { overtimeOptions } from './overtime-decision';
import type { TimeBankActionInput } from './schemas';

const OVERTIME_POLICIES = 'dp_overtimePolicies';
const ABSENCES = 'dp_absenceRequests';
const BANK_MOVEMENTS = 'timeBankMovements';
const BANK_MOVEMENT_GUARDS = 'dp_timeBankMovementGuards';
const BANK_MOVEMENT_OPERATIONS = 'dp_timeBankMovementOperations';
const POLICY_LIMIT = 100;
// Saldo transportado: lê no máximo 36 competências para trás desde o início do ciclo.
const CARRY_LOOKBACK_MONTHS = 36;

type Dependencies = { mainDb: Firestore; hrDb: Firestore; repDb: Firestore; now: () => Date };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: repPDbAdmin, now: () => new Date() };
export type BankMonthDocument = BankMonthRecord & { schemaVersion: 1; algorithmVersion: string; uid: string; inputHash: string;
  policies: Array<{ id: string; version: number }>; generatedAt: string; createdBy: string;
  /** Descanso de 11h aplicado nesta apuração e, quando o dia 1 dependeu dele, a versão do mês anterior lida. */
  restRule?: { from: string; previousClosureVersion: number | null };
  /** Primeiro dia da hora noturna reduzida aplicada nesta apuração. */
  nightFrom?: string };

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION') {
  return new AppError({ code, kind, safeMessage });
}
/** O próprio banco é do titular; o de outra pessoa exige a permissão do fechamento e escopo da unidade. */
async function subject(deps: Dependencies, context: ServerUserContext, employeeUid: string | undefined, need: 'read' | 'close') {
  if (!employeeUid || employeeUid === context.decoded.uid) return context.decoded.uid;
  if (need === 'close') assertClosureAccess(context, need);
  else if (!canReadEmployeeTimeRecording(context)) throw fail('PTRP_BANK_SUBJECT_FORBIDDEN', 'Sem permissão para consultar o banco desta pessoa.', 'NOT_FOUND');
  const employee = await deps.mainDb.collection('users').doc(employeeUid).get();
  if (!employee.exists) throw fail('PTRP_BANK_SUBJECT_INVALID', 'Pessoa não encontrada.', 'NOT_FOUND');
  if (!canAccessUserByUnit(context.userDoc, employee.data() ?? {}, { isDefaultAdmin: context.isDefaultAdmin })) {
    throw fail('PTRP_BANK_SUBJECT_FORBIDDEN', 'Você não pode acessar o banco desta pessoa.', 'NOT_FOUND');
  }
  return employeeUid;
}
/** Preflight no banco principal para uma decisão de banco; o movimento permanece no RH. */
async function assertBankTimeCoverage(deps: Dependencies, context: ServerUserContext, uid: string, from: string, to = from) {
  const employee = (await deps.mainDb.collection('users').doc(uid).get()).data();
  if (!employee) throw fail('PTRP_BANK_SUBJECT_INVALID', 'Pessoa não encontrada.', 'NOT_FOUND');
  const dates = new Set([from, to]);
  const periods = employee.operationalUnitPeriods;
  if (Array.isArray(periods)) for (const period of periods) {
    if (typeof period?.validFrom === 'string' && period.validFrom >= from && period.validFrom <= to) dates.add(period.validFrom);
  }
  const units = [...new Set([...dates].flatMap((date) => operationalUnitsOnDate(employee, date)))];
  await assertTimeCoverage(context, units);
}
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const fiscalMs = (markedAt: string) => Date.parse(markedAt.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
const competenceRef = (deps: Dependencies, workspaceId: string, competence: string) =>
  deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence));
const frozenPeople = (version: FirebaseFirestore.DocumentReference) => version.collection('people');
const bankMonths = (version: FirebaseFirestore.DocumentReference) => version.collection('timeBank');
const bankRef = (deps: Dependencies, workspaceId: string, competence: string, version: number, uid: string) =>
  bankMonths(competenceRef(deps, workspaceId, competence).collection('versions').doc(String(version))).doc(uid);
const movementCollection = (deps: Dependencies, workspaceId: string, competence: string) =>
  competenceRef(deps, workspaceId, competence).collection(BANK_MOVEMENTS);
const movementKey = (workspaceId: string, uid: string, operationId: string) =>
  createHash('sha256').update(JSON.stringify(['bank-movement', workspaceId, uid, operationId])).digest('hex');
const movementGuardRef = (deps: Dependencies, workspaceId: string, uid: string) =>
  deps.hrDb.collection(BANK_MOVEMENT_GUARDS).doc(createHash('sha256').update(JSON.stringify([workspaceId, uid])).digest('hex'));
const movementOperationRef = (deps: Dependencies, workspaceId: string, uid: string, operationId: string) =>
  deps.hrDb.collection(BANK_MOVEMENT_OPERATIONS).doc(movementKey(workspaceId, uid, operationId));
const guardRevision = (snapshot: FirebaseFirestore.DocumentSnapshot) => snapshot.exists && Number.isSafeInteger(snapshot.get('revision'))
  ? Number(snapshot.get('revision')) : 0;

async function movementsFor(deps: Dependencies, workspaceId: string, uid: string, competences: string[], tx?: Transaction) {
  const snapshots = await Promise.all(competences.map((competence) => {
    const query = movementCollection(deps, workspaceId, competence).where('uid', '==', uid).limit(501);
    return tx ? tx.get(query) : query.get();
  }));
  if (snapshots.some((snapshot) => snapshot.size > 500)) throw fail('PTRP_BANK_MOVEMENTS_TRUNCATED', 'Há movimentos demais no período para montar um extrato seguro.', 'CONFLICT');
  return snapshots.flatMap((snapshot) => snapshot.docs.map((doc) => doc.data() as BankManualMovement));
}

async function readBankPolicies(deps: Dependencies) {
  const snapshot = await deps.mainDb.collection(OVERTIME_POLICIES).where('status', 'in', ['published', 'archived']).limit(POLICY_LIMIT + 1).get();
  if (snapshot.size > POLICY_LIMIT) throw fail('PTRP_BANK_POLICY_LIMIT', 'Há políticas de hora extra demais para resolver o banco com segurança.', 'CONFLICT');
  return snapshot.docs.map((doc) => activeOvertimePolicy({ id: doc.id, ...doc.data() } as DPOvertimePolicy));
}

async function policiesAndTarget(deps: Dependencies, uid: string, published?: DPOvertimePolicy[]) {
  const { user, target } = await policyTargetOf(deps.mainDb, uid);
  const policies = published ?? await readBankPolicies(deps);
  return { user, policyOn: (date: string) => {
    const resolution = resolveDPJourney({ journeys: policies, target, date });
    return resolution.status === 'resolved' ? resolution.journey : null;
  } };
}

/** Pedidos da pessoa que tocam o mês, para a apuração e para a hora extra por dia. */
function monthRequests(hrDb: Firestore, workspaceId: string, uid: string, start: string, end: string) {
  return [
    hrDb.collection(ADJUSTMENTS).where('workspaceId', '==', workspaceId).where('employeeUid', '==', uid)
      .where('workDate', '>=', start).where('workDate', '<=', end).limit(201).get(),
    hrDb.collection(ABSENCES).where('workspaceId', '==', workspaceId).where('beneficiaryUid', '==', uid)
      .where('startDate', '<=', end).limit(201).get(),
  ] as const;
}

/** Dias com pedido de ajuste ou ausência sem decisão: a hora extra deles ainda pode mudar. */
export async function pendingRequestDates(hrDb: Firestore, workspaceId: string, competence: string, uid: string) {
  const { start, end } = competenceRange(competence);
  const [adjustments, absences] = await Promise.all(monthRequests(hrDb, workspaceId, uid, start, end));
  if (adjustments.size > 200 || absences.size > 200) throw fail('PTRP_OVERTIME_INPUT_LIMIT', 'O mês tem pedidos demais para conferir a hora extra com segurança.', 'CONFLICT');
  const adjustmentDates = new Set(adjustments.docs.filter((doc) => doc.get('status') === 'in_review').map((doc) => String(doc.get('workDate'))));
  const openAbsences = absences.docs.filter((doc) => (OPEN_ABSENCE_STATUSES as readonly string[]).includes(String(doc.get('status'))));
  return (date: string) => adjustmentDates.has(date) ? 'Decida o pedido de ajuste deste dia antes de definir a hora extra.'
    : openAbsences.some((doc) => String(doc.get('startDate')) <= date && String(doc.get('endDate')) >= date)
      ? 'Decida o pedido de ausência deste dia antes de definir a hora extra.' : null;
}

/** Apuração da pessoa no mês fechado, a partir da escala, da versão da jornada, das batidas tratadas e da declaração congelada. */
async function liveDeclaration(deps: Dependencies, workspaceId: string, competence: string, uid: string): Promise<ClosurePerson> {
  const { start, end } = competenceRange(competence);
  const abonos = await readAbonos(deps.hrDb, workspaceId, competence, uid);
  const [adjustments, absences, automaticAbsences] = await Promise.all([
    ...monthRequests(deps.hrDb, workspaceId, uid, start, end),
    deps.hrDb.collection(AUTOMATIC_ABSENCES).where('workspaceId', '==', workspaceId).where('employeeUid', '==', uid)
      .where('workDate', '>=', start).where('workDate', '<=', end).limit(201).get(),
  ]);
  if (adjustments.size > 200 || absences.size > 200 || automaticAbsences.size > 200) throw fail('PTRP_BANK_PREVIEW_TRUNCATED', 'O mês tem ocorrências demais para uma prévia segura.', 'CONFLICT');
  const adjustmentItems = adjustments.docs.map((doc) => doc.data() as AdjustmentRecord);
  const absenceItems = absences.docs.map((doc) => doc.data() as AbsenceRequestRecord);
  const approvedAdjustmentDays = new Set(adjustmentItems.filter(adjustmentRestoresAutomaticAbsence).map((item) => item.workDate));
  const approvedAbsences = absenceItems.filter((item) => item.status === 'approved');
  const effectiveAutomaticAbsences = automaticAbsences.docs.map((doc) => doc.data() as AutomaticAbsenceRecord)
    .filter((item) => item.status === 'active' && participatesOn(timeParticipation(), uid, item.workDate)
      && !automaticAbsenceSuperseded(item.workDate, approvedAdjustmentDays, approvedAbsences));
  return {
    uid, name: null,
    adjustments: adjustmentItems.filter((item) => item.status === 'approved').map((item) => ({
      id: item.id, workDate: item.workDate, kind: item.kind, status: item.status,
      original: item.target ? { nsr: item.target.nsr, ...(item.target.nsr === null ? { inclusionId: item.target.receiptId } : {}), markedAt: item.target.markedAt } : null,
      inclusion: item.inclusion ? { markedAt: item.inclusion.markedAt } : null,
      operations: adjustmentOperations(item).map((operation) => ({ kind: operation.kind,
        original: operation.target ? { nsr: operation.target.nsr, ...(operation.target.nsr === null ? { inclusionId: operation.target.receiptId } : {}), markedAt: operation.target.markedAt } : null,
        inclusion: operation.inclusion ? { markedAt: operation.inclusion.markedAt } : null })), reason: item.reason,
      requestedBy: item.employeeUid, requestedAt: item.createdAt, decidedBy: item.decidedBy ?? null, decidedAt: item.decidedAt ?? null, decisionReason: null,
    })),
    absences: [...absenceItems
      .filter((item) => item.status === 'approved' && item.endDate >= start).map((item) => ({
        id: item.id, typeId: item.typeId, typeName: item.typeSnapshot?.name ?? item.typeId, startDate: item.startDate, endDate: item.endDate,
        startTime: item.input?.startTime ?? null, endTime: item.input?.endTime ?? null, quantity: item.quantity, unit: item.unit,
        status: item.status, approval: item.approvalOrigin ?? 'review', decidedBy: item.decidedAt ? item.history.at(-1)?.actorUid ?? null : null,
        decidedAt: item.decidedAt ?? null, attachmentCount: item.attachments?.length ?? 0,
        effect: item.typeSnapshot.workdayEffect,
      })), ...effectiveAutomaticAbsences.map((item) => ({ id: item.id, typeName: 'Falta injustificada automática',
        startDate: item.workDate, endDate: item.workDate, startTime: null, endTime: null, quantity: 1, unit: 'day' as const,
        status: 'approved', approval: 'automatic_timeout' as const, decidedBy: null, decidedAt: item.createdAt,
        attachmentCount: 0, effect: 'unexcused_absence' as const, automatic: true })).map((item) => applyAbono(item, abonos))],
    shiftSwaps: [],
  };
}

/**
 * Último dia do mês anterior, como ficou na apuração gravada da versão fechada: as batidas já tratadas, sem refazer
 * ajustes. Mês anterior aberto, sem apuração ou apurado antes da v8 não serve: o dia 1 vai para conferência.
 */
async function previousMonthSpan(deps: Dependencies, workspaceId: string, start: string, uid: string): Promise<{ span: PreviousDaySpan; closureVersion: number | null; pending?: boolean }> {
  const date = new Date(Date.parse(`${start}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const competence = date.slice(0, 7);
  const closure = personClosureView((await competenceRef(deps, workspaceId, competence).get()).data() as ClosureRecord | undefined, uid);
  if (closure?.status !== 'closed') return { span: 'unavailable', closureVersion: null };
  const month = (await bankRef(deps, workspaceId, competence, closure.version, uid).get()).data() as BankMonthDocument | undefined;
  if (!month) {
    // Pessoa da equipe daquele mês: a apuração ainda pode ser gerada, então o mês seguinte espera por ela.
    const member = await frozenPeople(competenceRef(deps, workspaceId, competence).collection('versions').doc(String(closure.version))).doc(uid).get();
    return { span: 'unavailable', closureVersion: closure.version, pending: member.exists };
  }
  if (!Array.isArray(month.days) || month.days.some((day) => day.workSpan === undefined)) return { span: 'unavailable', closureVersion: closure.version };
  return { span: month.days.find((day) => day.date === date)?.workSpan ?? null, closureVersion: closure.version };
}

export async function computeBankMonth(deps: Dependencies, workspaceId: string, competence: string, closure: ClosureRecord | null, uid: string,
  options: { officialOnly?: boolean; onRawDay?: (day: BankDay, policy: BankPolicy | null, unitIds: string[]) => void } = {}) {
  const { start, end } = competenceRange(competence);
  const closureRef = closure ? competenceRef(deps, workspaceId, competence).collection('versions').doc(String(closure.version)) : null;
  const [{ user, policyOn }, declaration] = await Promise.all([
    policiesAndTarget(deps, uid),
    closureRef ? frozenPeople(closureRef).doc(uid).get().then((doc) => (doc.data() as ClosurePerson | undefined) ?? null)
      : liveDeclaration(deps, workspaceId, competence, uid),
  ]);
  const [arp, pilot, month] = await Promise.all([
    readRepPMarkingsForMirror(workspaceId, uid, start, end, { repDb: deps.repDb, mainDb: deps.mainDb, hrDb: deps.hrDb }),
    closure || options.officialOnly ? Promise.resolve({ markings: [], truncated: false })
      : readRepPPilotMarkingsForBank(workspaceId, uid, start, end, { repDb: deps.repDb }),
    readRepPMonthOfPerson([uid, text(user.get('hrEmployeeId'))], competence, { db: deps.mainDb, hrDb: deps.hrDb },
      { holidays: true, contractShifts: { workspaceId, uid } }),
  ]);
  if (arp.truncated || pilot.truncated || month.truncated) throw fail('PTRP_BANK_MONTH_TRUNCATED', 'O mês tem batidas ou turnos demais para apurar com segurança. Fale com o desenvolvimento.', 'CONFLICT');
  // Ajustes aprovados da declaração: desconsideram originais e incluem batidas, como no espelho.
  const approved = (declaration?.adjustments ?? []).filter((item) => item.status === 'approved');
  const operations = (item: ClosureAdjustment) => item.operations?.length ? item.operations : [{ kind: item.kind, original: item.original, inclusion: item.inclusion }];
  const revokedInclusions = new Set(approved.flatMap((item) => operations(item).flatMap((op) => op.original?.inclusionId ? [op.original.inclusionId] : [])));
  const discarded = new Set(approved.flatMap((item) => operations(item).filter((operation) => operation.original && operation.kind !== 'include')
    .map((operation) => `${operation.original!.nsr}|${operation.original!.markedAt}`)));
  // Efeito da ausência vem do tipo congelado no pedido; a declaração não guarda motivo nem anexo.
  const absenceIds = (declaration?.absences ?? []).filter((item) => item.status === 'approved').map((item) => item.id).slice(0, 200);
  const absenceDocs = absenceIds.length ? await deps.hrDb.getAll(...absenceIds.map((id) => deps.hrDb.collection(ABSENCES).doc(id))) : [];
  const effectById = new Map(absenceDocs.filter((doc) => doc.exists).map((doc) => [doc.id, doc.get('typeSnapshot.workdayEffect') as DPAbsenceType['workdayEffect'] | undefined]));
  const absences: BankAbsence[] = (declaration?.absences ?? []).filter((item) => item.status === 'approved').map((item) => ({
    id: item.id, typeName: item.typeName, ...(item.automatic ? { automatic: true } : {}), ...(item.typeId ? { typeId: item.typeId } : {}), effect: item.effect ?? effectById.get(item.id) ?? 'manual_review', unit: item.unit, startDate: item.startDate, endDate: item.endDate,
    minutes: item.typeId === 'system-abono-parcial' ? Math.round(item.quantity * 60) : item.unit === 'hour' ? (item.startTime && item.endTime ? Math.max(0, toMinutes(item.endTime) - toMinutes(item.startTime)) : Math.round(item.quantity * 60)) : null,
  }));
  const holidays = new Set(month.holidays);
  // Mês fechado usa só o que a versão congelou, mesmo com a chave desligada depois; a prévia lê a escolha atual.
  const decisions: OvertimeDecisions = closure ? declaration?.overtimeDecisions ?? {}
    : overtimeDecisionEnabled() ? await readOvertimeDecisionDays(deps.hrDb, workspaceId, competence, uid) : {};
  const sourceMarkings = [...arp.markings, ...pilot.markings];
  // Com o turno noturno ligado, a leitura oficial já vem no dia do turno; reaplicar a regra antiga a deslocaria de novo.
  const legacyDate = (item: { workDate: string; markedAt: string }) => overnightWorkDate(item.workDate, item.markedAt, month.shifts);
  const datedMarkings = [
    ...arp.markings.map((item) => ({ ...item, bankWorkDate: nightShiftEnabled() ? item.workDate : legacyDate(item) })),
    ...pilot.markings.map((item) => ({ ...item, bankWorkDate: legacyDate(item) })),
  ];
  const nightFrom = reducedNightFrom();
  const usedPolicies = new Map<string, { id: string; version: number }>();
  const days: BankDay[] = [];
  for (let cursor = Date.parse(`${start}T00:00:00Z`); cursor <= Date.parse(`${end}T00:00:00Z`); cursor += 86_400_000) {
    const date = new Date(cursor).toISOString().slice(0, 10);
    const shifts = month.shifts.filter((item) => item.date === date);
    const raw = shifts.find((item) => item.type === 'work') ?? shifts[0] ?? null;
    const pieces = shifts.filter((item) => item.manualOrder != null)
      .sort((left, right) => (left.manualOrder ?? 0) - (right.manualOrder ?? 0));
    const plannedMinutesOf = (item: NonNullable<typeof raw>) => item.manualWorkMinutes
      ?? (item.startTime && item.endTime
        ? Math.max(0, ((toMinutes(item.endTime) - toMinutes(item.startTime) + 1440) % 1440 || 1440)
          - (item.breakDurationMinutes ?? 0)) : null);
    const first = pieces[0];
    const last = pieces.at(-1);
    const shift: BankShift | null = raw ? {
      type: raw.type,
      startTime: first ? (first.manualMode === 'fixed' ? first.startTime : null) : raw.startTime,
      endTime: last ? (last.manualMode === 'fixed' ? last.endTime : null) : raw.endTime,
      overnight: raw.overnight,
      ...(raw.workDateRule ? { workDateRule: true } : {}),
      ...(raw.nightToleranceRule ? { nightToleranceRule: true } : {}),
      plannedMinutes: pieces.length ? pieces.reduce((total, item) => total + (plannedMinutesOf(item) ?? 0), 0) : plannedMinutesOf(raw),
      referenceMinutes: raw.referenceMinutes, toleranceMinutes: raw.toleranceMinutes, journeyId: raw.journeyId,
      ...(raw.journeyBreak ? { journeyBreak: raw.journeyBreak } : {}),
      // Dia manual tem pausas próprias: o intervalo previsto do turno não se aplica.
      ...(!pieces.length ? { breakMinutes: raw.breakDurationMinutes, breakSplit: raw.breakSplit, breakMinPauseMinutes: raw.breakMinPauseMinutes } : { manual: true }),
      // Dia manual prevalece sobre a política de cobertura.
      ...(raw.coverage === true && !pieces.length ? { coverage: true } : {}),
    } : null;
    const markings = [
      ...datedMarkings.filter((item) => item.bankWorkDate === date && !discarded.has(`${item.nsr}|${item.markedAt}`)).map((item) => item.markedAt),
      ...approved.filter((item) => item.workDate === date).flatMap((item) => {
        const entries = operations(item);
        return entries.filter((_, index) => !revokedInclusions.has(inclusionTargetId(item.id, entries.length, index)));
      })
        .filter((operation) => operation.inclusion).map((operation) => operation.inclusion!.markedAt),
    ].sort((left, right) => fiscalMs(left) - fiscalMs(right));
    const policy = policyOn(date);
    if (policy) usedPolicies.set(`${policy.id}:${policy.version}`, { id: policy.id, version: policy.version });
    const bankPolicy = policy ? { id: policy.id, version: policy.version, categories: policy.categories, timeBank: policy.timeBank,
      dailyOvertimeLimitMinutes: policy.dailyOvertimeLimitMinutes, weeklyOvertimeLimitMinutes: policy.weeklyOvertimeLimitMinutes,
      // A jornada decide a tolerância do intervalo (01/12/2026); a tabela da política fica sem efeito.
      ...(policy.tolerances ? { tolerances: raw?.journeyBreak ? { ...policy.tolerances, breakMinutes: journeyBreakReductionTable(raw.journeyBreak) } : policy.tolerances } : {}), ...(policy.intrajornada ? { intrajornada: policy.intrajornada } : {}) } satisfies BankPolicy : null;
    const rawDay = computeBankDay({
      date, shift, markings, holiday: holidays.has(date),
      ...(nightFrom && date >= nightFrom ? { reducedNight: true } : {}),
      absences: absences.filter((item) => item.typeId === 'system-abono-parcial' ? item.startDate === date : item.startDate <= date && item.endDate >= date),
      policy: bankPolicy,
    });
    options.onRawDay?.(rawDay, bankPolicy, [...new Set([...shifts.map((item) => item.unitId),
      ...arp.markings.filter((item) => item.workDate === date).map((item) => item.executionUnitId)].filter((unit): unit is string => Boolean(unit)))]);
    const day = applyOvertimeDecision(rawDay, bankPolicy, decisions[date]);
    const breakChoice = declaration?.breakChoices?.[date];
    if (breakChoice) {
      day.breakConfirmed = true;
      day.issues = day.issues.filter((issue) => issue !== 'BREAK_REVIEW');
      const original = day.lines.find((line) => line.reason === 'break_suppressed');
      day.lines = day.lines.filter((line) => line.reason !== 'break_suppressed');
      if (breakChoice.minutes > 0) day.lines.push({ nature: 'payroll_indemnity', reason: 'break_suppressed',
        minutes: breakChoice.minutes, decided: true, ratePercent: original?.ratePercent ?? bankPolicy?.intrajornada?.ratePercent ?? BREAK_DEFAULT_RATE,
        categoryId: original?.categoryId ?? bankPolicy?.intrajornada?.code ?? BREAK_KINDS.intrajornada.category });
    }
    if (day.kind !== 'no_schedule' || day.workedMinutes || day.lines.length || day.issues.length) days.push(day);
  }
  const restFrom = restRuleFrom();
  // O mês anterior só é lido quando o dia 1 já está na vigência da regra.
  const previous = restFrom && start >= restFrom ? await previousMonthSpan(deps, workspaceId, start, uid) : null;
  const restDays = applyRestRule(days, { from: restFrom && restFrom <= end ? restFrom : null, previousDay: previous?.span ?? null });
  // Só na apuração que fica gravada, e só quando o dia 1 depende da que falta. A prévia segue com o aviso.
  if (closure && previous?.pending && restDays.some((day) => day.date === start && day.restReview?.reason === 'previous_unavailable')) {
    throw fail('PTRP_BANK_REST_PREVIOUS_PENDING', 'Apure primeiro o mês anterior desta pessoa: o descanso de 11 horas do dia 1 depende dele.', 'CONFLICT');
  }
  const restRule = restFrom && restFrom <= end ? { from: restFrom, previousClosureVersion: previous?.closureVersion ?? null } : null;
  const limitedDays = applyWeeklyOvertimeLimits(restDays);
  return { ...(restRule ? { restRule } : {}), ...(nightFrom && nightFrom <= end ? { nightFrom } : {}), days: limitedDays, totals: monthTotals(limitedDays), policies: [...usedPolicies.values()],
    pilotPreview: pilot.markings.length > 0,
    inputHash: sha256({ markings: sourceMarkings, shifts: month.shifts, holidays: month.holidays, declaration, absences,
      ...(!closure && Object.keys(decisions).length ? { decisions } : {}),
      ...(restRule ? { restRule, previousDay: previous?.span ?? null } : {}),
      ...(nightFrom && nightFrom <= end ? { nightFrom } : {}) }) };
}

/** Lê a apuração gravada para a versão vigente do fechamento ou, no mês fechado, apura uma vez e grava. */
async function bankMonthFor(deps: Dependencies, workspaceId: string, competence: string, uid: string, actorUid: string, expectedVersion?: number) {
  const closureRef = competenceRef(deps, workspaceId, competence);
  const version = expectedVersion ?? personClosureView((await closureRef.get()).data() as ClosureRecord | undefined, uid)?.version;
  if (!version) throw fail('PTRP_BANK_NOT_CLOSED', 'O banco de horas do mês é apurado depois do fechamento.', 'CONFLICT');
  const target = bankRef(deps, workspaceId, competence, version, uid);
  const [current, saved] = await deps.hrDb.getAll(closureRef, target);
  const closure = personClosureView(current.data() as ClosureRecord | undefined, uid);
  if (closure?.status !== 'closed') throw fail('PTRP_BANK_NOT_CLOSED', 'O banco de horas do mês é apurado depois do fechamento.', 'CONFLICT');
  if (closure.version !== version) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.', 'CONFLICT');
  const existing = saved.data() as BankMonthDocument | undefined;
  if (existing) {
    if (!isReadableTimeBankAlgorithmVersion(existing.algorithmVersion)) {
      throw fail('PTRP_BANK_ALGORITHM_OUTDATED', 'A apuração foi feita por uma regra anterior. Reabra e feche novamente a competência.', 'CONFLICT');
    }
    return withFrozenHolidays(deps.mainDb, existing);
  }
  // Equipe restrita pela participação: apurar alguém de fora gravaria, na versão fechada, um mês sem os pedidos dele.
  if (closure.participation && !(await frozenPeople(competenceRef(deps, workspaceId, competence).collection('versions').doc(String(closure.version))).doc(uid).get()).exists) {
    throw fail('PTRP_BANK_OUTSIDE_CLOSURE_TEAM', 'Há pessoa com registro no período que não entrou na equipe deste fechamento (participação no ponto restrita). Confira antes de apurar ou gerar o AEJ.', 'CONFLICT');
  }
  const computed = await computeBankMonth(deps, workspaceId, competence, closure, uid);
  const record: BankMonthDocument = { schemaVersion: 1, algorithmVersion: TIME_BANK_ALGORITHM_VERSION, uid, competence, closureVersion: closure.version,
    ...computed, generatedAt: deps.now().toISOString(), createdBy: actorUid };
  return deps.hrDb.runTransaction(async (tx) => {
    const [again, current] = await Promise.all([tx.get(target), tx.get(closureRef)]);
    const fresh = personClosureView(current.data() as ClosureRecord | undefined, uid);
    if (fresh?.status !== 'closed' || fresh.version !== closure.version) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou durante a apuração. Atualize e confira.', 'CONFLICT');
    if (again.exists) return again.data() as BankMonthDocument;
    tx.create(target, record);
    const errorField = new FieldPath('bankCalculationErrors', uid);
    if (current.get(errorField)) tx.update(closureRef, errorField, null);
    return record;
  });
}

/** POST: apura o banco da pessoa no mês fechado (uma vez por versão do fechamento). Outra pessoa exige poder fechar. */
export async function generateBankMonth(context: ServerUserContext, input: Extract<TimeBankActionInput, { action: 'generate' }>, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const uid = await subject(deps, context, input.employeeUid, 'close');
  return bankMonthFor(deps, context.workspace_id, input.competence, uid, context.decoded.uid, input.expectedVersion);
}

/** Somente falhas de cálculo da versão ativa aparecem no painel. A apuração gravada tem precedência. */
async function calculateForPayroll(deps: Dependencies, context: ServerUserContext, competence: string, version: number, uid: string) {
  try {
    return await bankMonthFor(deps, context.workspace_id, competence, uid, context.decoded.uid, version);
  } catch (cause) {
    const ref = competenceRef(deps, context.workspace_id, competence);
    await deps.hrDb.runTransaction(async (tx) => {
      const [current, bank] = await tx.getAll(ref, bankRef(deps, context.workspace_id, competence, version, uid));
      const own = personClosureView(current.data() as ClosureRecord | undefined, uid);
      if (bank.exists || own?.status !== 'closed' || own.version !== version) return;
      const message = cause instanceof AppError ? cause.safeMessage : 'A apuração falhou. Tente novamente.';
      tx.update(ref, new FieldPath('bankCalculationErrors', uid), message.slice(0, 500));
    });
    throw cause;
  }
}

export async function retryPayrollCalculation(context: ServerUserContext,
  input: Extract<TimeBankActionInput, { action: 'retry_calculation' }>, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'close');
  const uid = await subject(deps, context, input.employeeUid, 'close');
  const competenceDocument = (await competenceRef(deps, context.workspace_id, input.competence).get()).data();
  // Por organização, estar na versão não basta: a parte incompleta também fica nela.
  if (usesOrganizations(competenceDocument) && (personClosureView(competenceDocument as ClosureRecord, uid)?.version !== input.expectedVersion)) {
    throw fail('PTRP_BANK_SUBJECT_INVALID', 'Pessoa fora da equipe desta versão.', 'NOT_FOUND');
  }
  const version = competenceRef(deps, context.workspace_id, input.competence).collection('versions').doc(String(input.expectedVersion));
  if (!(await frozenPeople(version).doc(uid).get()).exists) throw fail('PTRP_BANK_SUBJECT_INVALID', 'Pessoa fora da equipe desta versão.', 'NOT_FOUND');
  return calculateForPayroll(deps, context, input.competence, input.expectedVersion, uid);
}

/** O extrato acrescenta linhas de crédito vencido depois de aplicar os movimentos e o FIFO. */
async function expiredCreditReview(deps: Dependencies, tx: Transaction, workspaceId: string, uid: string, competence: string, policies: DPOvertimePolicy[]) {
  const { policyOn } = await policiesAndTarget(deps, uid, policies);
  const { end } = competenceRange(competence);
  const periods = new Set<string>();
  for (let day = 1; day <= Number(end.slice(-2)); day++) {
    const date = competence + '-' + String(day).padStart(2, '0');
    const policy = policyOn(date);
    if (!policy?.timeBank.expirationDays || policy.timeBank.expiredBalanceDestination === 'payroll') continue;
    const period = policy.timeBank.cycle ? cycleOf(policy.timeBank.cycle, date) : null;
    const key = [policy.id, policy.version, period?.start].join('/');
    if (periods.has(key)) continue;
    periods.add(key);
    const { statement } = await statementFor(deps, workspaceId, uid, date, tx, policy);
    if (statement?.lines.some((item) => item.competence === competence && item.line.nature === 'review' && item.line.reason === 'credit_expired')) {
      return 'Crédito vencido aguardando definição de destino no extrato.';
    }
  }
  return null;
}

/** Com o fechamento por organização, `organizationKey` escolhe a equipe; sem ele não há prontidão geral. */
export async function readPayrollReadiness(context: ServerUserContext, competence: string, injected: Partial<Dependencies> = {},
  organizationKey?: string, mode: 'closure' | 'payroll-cycle' = 'closure'): Promise<PayrollReadiness> {
  if (mode === 'payroll-cycle') {
    if (!organizationKey || context.viewAs || context.permissions.dp?.view !== true || context.permissions.dp?.payroll?.view !== true
      || context.permissions.dp?.payroll?.sendToAccountant !== true) {
      throw new AppError({ code: 'DP_PAYROLL_READINESS_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para preparar a folha.' });
    }
  } else assertClosureAccess(context, 'read');
  const deps = { ...defaults, ...injected };
  const ref = competenceRef(deps, context.workspace_id, competence);
  return deps.hrDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const stored = current.data() as ClosureRecord | undefined;
    const byOrganization = stored?.status !== 'closed' && usesOrganizations(stored);
    const team = byOrganization ? organizationKey ? organizationClosureView(stored, organizationKey) : undefined : stored;
    const version = Number(team?.version ?? 0);
    if (team?.status !== 'closed') return { competence, version: null, ready: false, total: 0, readyCount: 0, people: [] };
    const teamVersion = ref.collection('versions').doc(String(version));
    const roster = await tx.get(frozenPeople(teamVersion).select('breakReviewDates').limit(501));
    if (roster.size > 500 || roster.size !== team.peopleCount) throw fail('PTRP_BANK_ROSTER_INCOMPLETE', 'A lista congelada está incompleta. Confira o fechamento.', 'CONFLICT');
    const first = new Date(competence + '-01T00:00:00Z');
    const initialWeekDays = (8 - (first.getUTCDay() || 7)) % 7;
    first.setUTCDate(0);
    const priorMonth = first.toISOString().slice(0, 7);
    const prior = initialWeekDays ? await tx.get(competenceRef(deps, context.workspace_id, priorMonth)) : null;
    let publishedPolicies: Promise<DPOvertimePolicy[]> | undefined;
    let openPriorTeam: Promise<Set<string>> | undefined;
    const people: PayrollPersonStatus[] = [];
    for (let offset = 0; offset < roster.size; offset += 12) {
      const group = roster.docs.slice(offset, offset + 12);
      // Por organização, o resultado de quem mudou fica na versão que completou o mês, com os intervalos reunidos.
      const completedAt = new Map(byOrganization ? completedPeople(stored).map((person) => [person.uid, person.version]) : []);
      const versionOf = (uid: string) => byOrganization ? completedAt.get(uid) : version;
      const frozenOf = (uid: string) => ref.collection('versions').doc(String(versionOf(uid) ?? version));
      const docs = await tx.getAll(...group.map((doc) => bankMonths(frozenOf(doc.id)).doc(doc.id)), {
        fieldMask: ['uid', 'competence', 'closureVersion', 'algorithmVersion', 'days'],
      });
      const moved = group.filter((doc) => byOrganization && versionOf(doc.id) !== undefined && versionOf(doc.id) !== version);
      const merged = new Map((moved.length ? await tx.getAll(...moved.map((doc) => frozenPeople(frozenOf(doc.id)).doc(doc.id)),
        { fieldMask: ['breakReviewDates'] }) : []).map((doc) => [doc.id, doc.get('breakReviewDates') as string[] | undefined]));
      const statuses = await Promise.all(docs.map(async (doc, index): Promise<PayrollPersonStatus> => {
        const uid = doc.id;
        const personVersion = versionOf(uid);
        if (personVersion === undefined) return { uid, status: 'review', reason: 'Aguarda o fechamento das outras organizações em que a pessoa teve dias neste mês.' };
        if (!doc.exists) {
          const error = current.get(new FieldPath('bankCalculationErrors', uid));
          return error ? { uid, status: 'failed', reason: String(error) } : { uid, status: 'missing', reason: 'Ainda sem apuração gravada nesta versão.' };
        }
        let month = doc.data() as BankMonthDocument;
        if (!isReadableTimeBankAlgorithmVersion(month.algorithmVersion) || month.closureVersion !== personVersion || month.competence !== competence || month.uid !== uid || !Array.isArray(month.days)) {
          return { uid, status: 'outdated', reason: 'Apuração incompatível. Reabra e feche a competência para gerar uma nova versão.' };
        }
        month = await withFrozenHolidays(deps.mainDb, month);
        const breakDates = merged.has(uid) ? merged.get(uid) : group[index].get('breakReviewDates') as string[] | undefined;
        const needsDecision = Boolean(breakDates?.length) || month.days.some((day) => day.issues.includes('BREAK_REVIEW'));
        let movements: BankManualMovement[] = [];
        if (needsDecision || month.days.some((day) => day.lines.some((line) => line.reason === 'pending_approval'))) {
          const records = await tx.get(movementCollection(deps, context.workspace_id, competence).where('uid', '==', uid).limit(501));
          if (records.size > 500) return { uid, status: 'review', reason: 'O volume de movimentos excedeu o limite de conferência.' };
          movements = records.docs.map((item) => item.data() as BankManualMovement);
        }
        const undecided = undecidedBreakDates(month, movements, breakDates ?? []);
        const intervalReason = undecided.length ? 'Decida o intervalo de ' +
          undecided.map((date) => date.slice(8, 10) + '/' + date.slice(5, 7)).join(', ') + ' em “Intervalo e descanso”.' : null;
        let previous: BankMonthDocument | undefined;
        const crossesWeek = month.days.some((day) => Number(day.date.slice(-2)) <= initialWeekDays &&
          day.policy?.weeklyOvertimeLimitMinutes && day.lines.some((line) => line.categoryId && ['worked_more', 'rest_day_work', 'sunday_work', 'holiday_work', 'unplanned_work', 'pending_approval'].includes(line.reason)));
        const priorOwn = personClosureView(prior?.data() as ClosureRecord | undefined, uid);
        if (crossesWeek && priorOwn?.status !== 'closed') {
          openPriorTeam ??= readCompetenceClosure(context, priorMonth, deps).then((state) => {
            if (state.truncated) throw fail('PTRP_BANK_ROSTER_INCOMPLETE', 'Não foi possível conferir a equipe do mês anterior.', 'CONFLICT');
            return new Set(state.people.map((person) => person.uid));
          });
          if ((await openPriorTeam).has(uid)) return { uid, status: 'review', reason: 'O limite semanal depende da apuração do mês anterior, que está aberto.' };
        }
        if (crossesWeek && prior && priorOwn?.status === 'closed') {
          const priorVersion = Number(priorOwn.version);
          const priorRef = prior.ref.collection('versions').doc(String(priorVersion));
          const [bank, member] = await tx.getAll(bankMonths(priorRef).doc(uid), frozenPeople(priorRef).doc(uid));
          previous = bank.data() as BankMonthDocument | undefined;
          if ((member.exists && !previous) || (previous && (!isReadableTimeBankAlgorithmVersion(previous.algorithmVersion) || previous.closureVersion !== priorVersion || previous.competence !== priorMonth || !Array.isArray(previous.days)))) {
            return { uid, status: 'review', reason: 'Confira a apuração do mês anterior para calcular o limite semanal.' };
          }
        }
        if (previous) previous = await withFrozenHolidays(deps.mainDb, previous);
        let reason = [intervalReason, payrollReviewReason(month, movements, previous)].filter(Boolean).join(' · ') || null;
        if (!reason) {
          try {
            publishedPolicies ??= readBankPolicies(deps);
            const policies = await publishedPolicies;
            if (policies.some((policy) => policy.timeBank.expirationDays && policy.timeBank.expiredBalanceDestination !== 'payroll')) {
              reason = await expiredCreditReview(deps, tx, context.workspace_id, uid, competence, policies);
            }
          } catch (cause) {
            if (!(cause instanceof AppError)) throw cause;
            reason = cause.safeMessage;
          }
        }
        return reason ? { uid, status: 'review', reason } : { uid, status: 'ready', reason: 'Apuração concluída.' };
      }));
      people.push(...statuses);
    }
    const readyCount = people.filter((person) => person.status === 'ready').length;
    let visible = people;
    if (people.length && !resolveUnitAccess(context.userDoc, { isDefaultAdmin: context.isDefaultAdmin }).allUnits) {
      const users = await deps.mainDb.getAll(...people.map(({ uid }) => deps.mainDb.collection('users').doc(uid)),
        { fieldMask: ['unitIds', 'operationalUnitPeriods', 'assignedKioskIds'] });
      visible = people.filter((person, index) => person.uid === context.decoded.uid ||
        (users[index].exists && canAccessUserByUnit(context.userDoc, users[index].data() ?? {})));
    }
    return { competence, version, ready: people.length > 0 && readyCount === people.length, total: people.length, readyCount, people: visible };
  }, { readOnly: true });
}

/** Apura toda a equipe congelada logo após fechar a competência; falhas ficam explícitas e podem ser repetidas idempotentemente. */
export async function generateBankClosedCompetence(context: ServerUserContext, competence: string, version: number, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'close');
  const frozen = competenceRef(deps, context.workspace_id, competence).collection('versions').doc(String(version));
  const stored = await frozenPeople(frozen).limit(451).get();
  if (stored.size > 450) throw fail('PTRP_BANK_ROSTER_TOO_LARGE', 'Há pessoas demais para apurar a competência numa única execução.', 'CONFLICT');
  const competenceDocument = (await competenceRef(deps, context.workspace_id, competence).get()).data();
  // Por organização, só quem teve o mês completado por esta versão tem apuração nela.
  const completedHere = usesOrganizations(competenceDocument)
    ? new Set(completedPeople(competenceDocument).filter((person) => person.version === version).map((person) => person.uid)) : null;
  const docs = completedHere ? stored.docs.filter((doc) => completedHere.has(doc.id)) : stored.docs;
  const people = { docs, size: docs.length };
  const failures: Array<{ uid: string; code: string }> = [];
  let generated = 0;
  for (let index = 0; index < people.docs.length; index += 8) {
    const batch = people.docs.slice(index, index + 8);
    const results = await Promise.allSettled(batch.map((person) => calculateForPayroll(deps, context, competence, version, person.id)));
    results.forEach((result, offset) => {
      if (result.status === 'fulfilled') generated += 1;
      else failures.push({ uid: batch[offset].id, code: result.reason instanceof AppError ? result.reason.code : 'PTRP_BANK_CALCULATION_FAILED' });
    });
  }
  return { total: people.size, generated, failures };
}

/** Usado pelo AEJ, que já conferiu a permissão de gestor de ponto. */
export async function bankMonthForAej(workspaceId: string, competence: string, uid: string, actorUid: string, injected: Partial<Dependencies> = {}) {
  return bankMonthFor({ ...defaults, ...injected }, workspaceId, competence, uid, actorUid);
}

/** Movimentos imutáveis usados pelo registro 07 do AEJ. */
export async function bankMovementsForAej(workspaceId: string, uid: string, competences: string[], injected: Partial<Dependencies> = {}) {
  return movementsFor({ ...defaults, ...injected }, workspaceId, uid, competences);
}

/**
 * GET: extrato do ciclo que contém a data (padrão: hoje), só leitura. Junta as apurações gravadas das competências
 * fechadas do ciclo; as que faltam aparecem em `missing` (o cliente apura pelo POST). Saldo transportado soma os
 * ciclos anteriores quando o destino do residual é "transportar".
 */
/** Extrato de uma competência para a entrega contábil; o chamador valida a concessão e o titular. */
export async function readBankStatementForProvider(
  workspaceId: string, uid: string, competence: string, tx?: Transaction, injected: Partial<Dependencies> = {},
) {
  const { end } = competenceRange(competence);
  const deps = { ...defaults, ...injected, now: () => new Date(end + 'T23:59:59Z') };
  const policy = (await policiesAndTarget(deps, uid)).policyOn(end);
  if (!policy) return { policy: null, statement: null, closures: {} as Record<string, number>, expiration: null };
  // A entrega lê o extrato "no último dia". Com o mês já terminado, o que vence nesse dia entra nele; sem isso não entraria em mês nenhum.
  const ended = brasiliaDate((injected.now ?? defaults.now)()) > end;
  const result = await statementFor(deps, workspaceId, uid, end, tx, policy, ended ? dayAfter(end) : undefined);
  return { ...result, expiration: {
    days: policy.timeBank.expirationDays ?? null,
    destination: policy.timeBank.expiredBalanceDestination ?? 'review',
  } };
}

/**
 * Lançamentos efetivos do mês fechado e os dias congelados da apuração, para os documentos do fechamento: os mesmos da
 * entrega ao contador no portal. Nulo para quem não tem política de hora extra.
 */
export async function readClosedMonthHours(workspaceId: string, uid: string, competence: string, version: number, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const found = await readBankStatementForProvider(workspaceId, uid, competence, undefined, injected);
  if (!found.statement) return null;
  const stored = await bankMonths(competenceRef(deps, workspaceId, competence).collection('versions').doc(String(version))).doc(uid).get();
  const month = stored.data() as BankMonthDocument | undefined;
  if (found.closures[competence] !== version || !month || month.closureVersion !== version || !Array.isArray(month.days)) {
    throw fail('PTRP_BANK_CLOSED_MONTH_MISSING', 'A apuração desta versão do fechamento ainda não está gravada. Confira o banco de horas.', 'CONFLICT');
  }
  return { lines: found.statement.lines.filter((line) => line.competence === competence),
    days: (await withFrozenHolidays(deps.mainDb, month)).days.map((day) => ({ date: day.date, unjustifiedAbsence: day.unjustifiedAbsence, nightMinutes: day.nightMinutes,
      ...(day.nightSplit ? { nightSplit: day.nightSplit } : {}) })) };
}

export async function readBankStatement(context: ServerUserContext, query: { employeeUid?: string; date?: string }, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const uid = await subject(deps, context, query.employeeUid, 'read');
  const found = await statementFor(deps, context.workspace_id, uid, query.date);
  const competence = query.date?.slice(0, 7);
  const version = competence ? found.closures[competence] : null;
  let closedIntervals: Record<string, number | null> | undefined;
  let closedReview: import('./overtime-decision').MonthReview | undefined;
  if (competence && version && found.statement && query.employeeUid && canDecideForPerson(context, uid)) {
    let record = (await bankRef(deps, context.workspace_id, competence, version, uid).get()).data() as BankMonthDocument | undefined;
    if (record?.closureVersion === version && record.uid === uid) {
      record = await withFrozenHolidays(deps.mainDb, record);
      const decisions = found.statement.movements.filter((item) => item.kind === 'break_decision' && item.status === 'active' && item.sourceClosureVersion === version && item.competence === competence);
      closedIntervals = Object.fromEntries(record.days.map((day) => {
        const manual = currentBreakDecision(decisions, day.date, 'break_suppressed');
        const automatic = day.lines.find((item) => item.reason === 'break_suppressed' && item.nature === 'payroll_indemnity');
        const resolved = day.breakConfirmed || hasCalculatedBreak(day) || fulfilledBreak(day);
        return [day.date, manual?.line.minutes ?? (resolved ? automatic?.minutes ?? 0 : null)];
      }));
      closedReview = {
        days: record.days.map((day) => ({ date: day.date, workedMinutes: day.workedMinutes, plannedMinutes: day.plannedMinutes,
          referenceMinutes: day.referenceMinutes, deltaMinutes: day.deltaMinutes,
          status: day.deltaMinutes !== null ? 'computed' : day.kind === 'workday' || day.issues.length ? 'unresolved' : 'off' })),
        lines: found.statement.lines.filter((item) => item.competence === competence), policies: [], fingerprint: record.inputHash,
        nightMinutes: record.days.reduce((sum, day) => sum + day.nightMinutes, 0),
        confirmation: null, confirmEnabled: false, undecided: [], openMinutes: 0, confirmBlockers: [],
      };
    }
  }
  // Motivo e autor da decisão de intervalo são internos do DP: o extrato leva só o resultado, nas linhas.
  return found.statement ? { ...found, ...(closedReview ? { closedReview, closedIntervals } : {}), statement: { ...found.statement, movements: found.statement.movements.filter((movement) => movement.kind !== 'break_decision') } } : found;
}

/** Data civil de Brasília: o ciclo só termina depois do último dia no fuso da empresa. */
const brasiliaDate = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const settlementRef = (deps: Dependencies, workspaceId: string, uid: string, cycle: { start: string; end: string }) =>
  competenceRef(deps, workspaceId, `${cycle.end.slice(0, 7)}-01`).collection('timeBankSettlements').doc(`${uid}_${cycle.start}`);

async function statementFor(deps: Dependencies, workspaceId: string, uid: string, requestedDate?: string, tx?: Transaction, resolvedPolicy?: DPOvertimePolicy, expiryCutoff?: string) {
  const today = brasiliaDate(deps.now());
  const date = requestedDate ?? today;
  const policy = resolvedPolicy ?? (await policiesAndTarget(deps, uid)).policyOn(date);
  if (!policy) return { policy: null, statement: null, closures: {} as Record<string, number> };
  const cycle = policy.timeBank.cycle;
  const period = cycle ? cycleOf(cycle, date) : null;
  const start = period?.start ?? policy.validFrom;
  const end = period?.end ?? (date > today ? date : today);
  const carryFrom = cycle?.residualDestination === 'carry' ? (cycle.anchorDate > policy.validFrom ? cycle.anchorDate : policy.validFrom) : null;
  const allCompetences = competencesBetween(carryFrom && carryFrom < start ? carryFrom : start, end).slice(-CARRY_LOOKBACK_MONTHS);
  const closureRefs = allCompetences.map((competence) => competenceRef(deps, workspaceId, competence));
  const closures = tx ? await tx.getAll(...closureRefs) : await deps.hrDb.getAll(...closureRefs);
  const own = closures.map((snapshot) => personClosureView(snapshot.data() as ClosureRecord | undefined, uid));
  const closed = new Map(allCompetences.flatMap((competence, index) => own[index]?.status === 'closed' ? [[competence, Number(own[index]!.version)] as const] : []));
  const stored = await Promise.all([...closed].map(([competence, version]) => {
    const ref = bankRef(deps, workspaceId, competence, version, uid);
    return tx ? tx.get(ref) : ref.get();
  }));
  const storedMonths = stored.filter((doc) => doc.exists).map((doc) => doc.data() as BankMonthDocument);
  if (storedMonths.some((month) => !isReadableTimeBankAlgorithmVersion(month.algorithmVersion))) {
    throw fail('PTRP_BANK_ALGORITHM_OUTDATED', 'Há apuração feita por uma regra anterior. Reabra e feche novamente a competência.', 'CONFLICT');
  }
  const months: BankMonthRecord[] = await Promise.all(storedMonths.map((month) => withFrozenHolidays(deps.mainDb, month)));
  let pilotPreview = false;
  const previewCompetence = date.slice(0, 7);
  if (!closed.has(previewCompetence) && previewCompetence <= today.slice(0, 7)) {
    const preview = await computeBankMonth(deps, workspaceId, previewCompetence, null, uid);
    pilotPreview = preview.pilotPreview;
    months.push({ competence: previewCompetence, closureVersion: 0, days: preview.days, totals: preview.totals });
  }
  const periodCompetences = competencesBetween(start, end);
  // Com saldo transportado, os meses anteriores ao ciclo sem apuração também faltam: o saldo de abertura não pode sair subestimado.
  const missing = (carryFrom ? allCompetences : periodCompetences).filter((competence) => !months.some((month) => month.competence === competence && month.closureVersion > 0)
    && competence <= today.slice(0, 7));
  // Falta que deixa a origem incerta: a pessoa participava do ponto e o mês está aberto, ou ela é da equipe fechada dele.
  const originGaps: string[] = [];
  for (const competence of missing) {
    if (!participatesOn(timeParticipation(), uid, competenceRange(competence).end)) continue;
    const version = closed.get(competence);
    if (version !== undefined) {
      const memberRef = frozenPeople(competenceRef(deps, workspaceId, competence).collection('versions').doc(String(version))).doc(uid);
      if (!(await (tx ? tx.get(memberRef) : memberRef.get())).exists) continue;
    }
    originGaps.push(competence);
  }
  const ref = period ? settlementRef(deps, workspaceId, uid, period) : null;
  const settlement = ref ? ((await (tx ? tx.get(ref) : ref.get())).data() as BankSettlement | undefined) ?? null : null;
  // O extrato puro calcula a abertura sobre meses e movimentos anteriores, inclusive expiração FIFO.
  const movements = await movementsFor(deps, workspaceId, uid, allCompetences, tx);
  const statement = buildStatement({ period, today, months, missing, originGaps, ...(expiryCutoff ? { expiryCutoff } : {}), openingMinutes: 0, carryFrom, settlement, movements, timeBank: policy.timeBank });
  return { policy: { id: policy.id, version: policy.version, name: policy.name, enabled: policy.timeBank.enabled, cycle: cycle ?? null },
    statement, previewCompetences: months.filter((month) => month.closureVersion === 0).map((month) => month.competence),
    pilotPreview,
    closures: Object.fromEntries([...closed].filter(([competence]) => missing.includes(competence) || periodCompetences.includes(competence))) };
}

/**
 * POST (DP, `dp.timeClosure.close`): registra o encerramento do ciclo terminado, com o residual conferido e o destino da
 * política. Uma vez por pessoa e ciclo; nada é apagado. O residual difere do esperado quando algo mudou desde a leitura.
 */
export async function settleBankCycle(context: ServerUserContext, input: Extract<TimeBankActionInput, { action: 'settle' }>, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'close');
  await subject(deps, context, input.employeeUid, 'close');
  const guardTarget = movementGuardRef(deps, context.workspace_id, input.employeeUid);
  const expectedGuardRevision = guardRevision(await guardTarget.get());
  const { policy, statement, closures } = await statementFor(deps, context.workspace_id, input.employeeUid, input.date);
  if (!policy || !statement?.cycle) throw fail('PTRP_BANK_NO_CYCLE', 'A política desta pessoa não tem ciclo de banco de horas.', 'CONFLICT');
  if (statement.settlement) return statement.settlement;
  if (statement.reviewDays.some((item) => item.issues.includes('MISSING_DAY'))) throw fail('PTRP_BANK_PENDING_DAYS', 'Há dia escalado sem batida e sem ausência no ciclo. Lance a ausência (reabrindo o mês) antes de encerrar.', 'CONFLICT');
  if (!statement.ended || !statement.residual) throw fail('PTRP_BANK_CYCLE_OPEN', 'O ciclo ainda não terminou, falta apurar algum mês ou não há saldo a encerrar.', 'CONFLICT');
  if (statement.residual.minutes !== input.expectedMinutes) throw fail('PTRP_BANK_RESIDUAL_CHANGED', 'O saldo mudou desde a sua leitura. Atualize e confira.', 'CONFLICT');
  await assertBankTimeCoverage(deps, context, input.employeeUid, statement.cycle.start, statement.cycle.end);
  const payrollMovementId = statement.residual.destination === 'payroll'
    ? movementKey(context.workspace_id, input.employeeUid, `settlement:${statement.cycle.start}:${statement.cycle.end}`) : undefined;
  const record: BankSettlement = { uid: input.employeeUid, cycle: { start: statement.cycle.start, end: statement.cycle.end }, minutes: statement.residual.minutes,
    destination: statement.residual.destination, policy: { id: policy.id, version: policy.version }, closureVersions: closures,
    settledBy: context.decoded.uid, settledAt: deps.now().toISOString(), ...(payrollMovementId ? { movementId: payrollMovementId } : {}) };
  const target = settlementRef(deps, context.workspace_id, input.employeeUid, statement.cycle);
  return deps.hrDb.runTransaction(async (tx) => {
    const [again, guard] = await Promise.all([tx.get(target), tx.get(guardTarget)]);
    if (again.exists) return again.data() as BankSettlement;
    if (guardRevision(guard) !== expectedGuardRevision) throw fail('PTRP_BANK_BALANCE_CHANGED', 'O saldo mudou durante o encerramento. Atualize e confira.', 'CONFLICT');
    tx.create(target, record);
    if (payrollMovementId) {
      const positive = statement.residual!.minutes > 0;
      const movement: BankManualMovement = {
        id: payrollMovementId, uid: input.employeeUid, date: statement.cycle!.end, competence: statement.cycle!.end.slice(0, 7), status: 'active', kind: 'payroll',
        minutes: statement.residual!.minutes, reason: `Liquidação do ciclo ${statement.cycle!.start} a ${statement.cycle!.end}.`,
        createdAt: record.settledAt, createdBy: context.decoded.uid,
        settlementCycle: { start: statement.cycle!.start, end: statement.cycle!.end },
        line: { nature: positive ? 'bank_debit' : 'bank_credit', minutes: Math.abs(statement.residual!.minutes), reason: 'payroll_settlement' },
        counterLine: { nature: positive ? 'payroll_overtime' : 'payroll_discount', minutes: Math.abs(statement.residual!.minutes), reason: 'payroll_settlement' },
      };
      tx.create(movementCollection(deps, context.workspace_id, movement.competence).doc(movement.id), movement);
    }
    tx.set(guardTarget, { workspaceId: context.workspace_id, uid: input.employeeUid, revision: expectedGuardRevision + 1, updatedAt: record.settledAt }, { merge: true });
    return record;
  });
}

type ManualAction = Extract<TimeBankActionInput, { action: 'approve_overtime' | 'movement' }>;

/** Aprovação de extra e movimentos manuais: um evento imutável por operationId; reversão apenas muda seu estado. */
export async function createBankMovement(context: ServerUserContext, input: ManualAction, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'close');
  // Como na escolha por dia: ninguém decide a própria hora extra, e quem decide também analisa ajustes.
  if (input.action === 'approve_overtime' && !canDecideForPerson(context, input.employeeUid)) {
    throw new AppError({ code: 'PTRP_BANK_APPROVAL_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para decidir a hora extra desta pessoa.' });
  }
  await subject(deps, context, input.employeeUid, 'close');
  await assertBankTimeCoverage(deps, context, input.employeeUid, input.date);
  const competence = input.date.slice(0, 7);
  const requestHash = sha256(JSON.stringify(input.action === 'approve_overtime'
    ? [input.action, input.employeeUid, input.date, input.categoryId, input.destination, input.minutes, input.reason]
    : [input.action, input.employeeUid, input.date, input.kind, input.minutes, input.expectedBalance, input.reason]));
  const operationTarget = movementOperationRef(deps, context.workspace_id, input.employeeUid, input.operationId);
  const priorOperation = (await operationTarget.get()).data() as { requestHash?: string; competence?: string; movementId?: string } | undefined;
  if (priorOperation) {
    if (priorOperation.requestHash !== requestHash || !priorOperation.competence || !priorOperation.movementId) {
      throw fail('PTRP_BANK_OPERATION_CONFLICT', 'Esta operação já foi usada com outros dados.', 'CONFLICT');
    }
    const replay = (await movementCollection(deps, context.workspace_id, priorOperation.competence).doc(priorOperation.movementId).get()).data() as BankManualMovement | undefined;
    if (!replay) throw fail('PTRP_BANK_OPERATION_CONFLICT', 'A operação existe, mas seu movimento precisa de conferência.', 'CONFLICT');
    return replay;
  }
  const guardTarget = movementGuardRef(deps, context.workspace_id, input.employeeUid);
  const expectedGuardRevision = guardRevision(await guardTarget.get());
  const current = await statementFor(deps, context.workspace_id, input.employeeUid, input.date);
  if (!current.policy || !current.statement) throw fail('PTRP_BANK_NO_POLICY', 'Não há política de hora extra aplicável nesta data.', 'CONFLICT');
  let record: BankManualMovement;
  const createdAt = deps.now().toISOString();
  if (input.action === 'approve_overtime') {
    const pending = current.statement.lines.find((item) => item.date === input.date && item.line.reason === 'pending_approval'
      && item.line.categoryId === input.categoryId && item.line.minutes === input.minutes);
    if (!pending) throw fail('PTRP_BANK_APPROVAL_CHANGED', 'A hora extra pendente mudou ou já foi aprovada. Atualize o extrato.', 'CONFLICT');
    // Mês aberto: a escolha é feita no fechamento; um movimento aqui não contaria para fechar e se perderia.
    if (!pending.closureVersion) throw fail('PTRP_BANK_APPROVAL_OPEN_MONTH', 'Com o mês aberto, escolha folha ou banco no fechamento do ponto.', 'CONFLICT');
    // O destino é escolha de quem aprova (decisão de 02/12/2026), entre as mesmas opções da escolha por dia.
    const stored = await bankMonths(competenceRef(deps, context.workspace_id, competence).collection('versions')
      .doc(String(pending.closureVersion))).doc(input.employeeUid).get();
    const day = (stored.get('days') as BankDay[] | undefined)?.find((item) => item.date === input.date);
    if (!day) throw fail('PTRP_BANK_APPROVAL_CHANGED', 'A apuração deste dia mudou. Atualize o extrato.', 'CONFLICT');
    const policyDoc = day.policy ? await deps.mainDb.collection('dp_overtimePolicies').doc(day.policy.id).get() : null;
    const policy = policyDoc?.exists && policyDoc.get('version') === day.policy?.version
      ? { ...policyDoc.data(), id: policyDoc.id } as BankPolicy : null;
    const category = policy?.categories.find((item) => item.id === input.categoryId);
    if (!policy || !category?.requiresApproval) throw fail('PTRP_BANK_APPROVAL_INVALID', 'Confira a faixa na versão da política usada neste fechamento.', 'CONFLICT');
    const options = overtimeOptions(applyScheduledHoliday(day, policy), policy).options.filter((item) => item.destination === input.destination);
    const option = options.find((item) => item.categoryId === category.id) ?? (input.destination === 'time_bank' && options.length === 1 ? options[0] : undefined);
    if (!option) throw fail('PTRP_BANK_APPROVAL_DESTINATION', 'A política não permite esse destino para esta hora extra.', 'CONFLICT');
    const line = option.destination === 'time_bank'
      ? { nature: 'bank_credit' as const, minutes: Math.round(input.minutes * (option.factor ?? 1)), reason: 'approved_overtime' as const,
        categoryId: option.categoryId, ratePercent: option.ratePercent, factor: option.factor ?? 1 }
      : { nature: 'payroll_overtime' as const, minutes: input.minutes, reason: 'approved_overtime' as const,
        categoryId: option.categoryId, ratePercent: option.ratePercent };
    // operationId preserva a idempotência do mesmo clique, mas uma nova operação pode reaprovar depois de um estorno.
    // A guarda transacional continua impedindo duas aprovações concorrentes da mesma pendência.
    const id = movementKey(context.workspace_id, input.employeeUid, input.operationId);
    record = { id, uid: input.employeeUid, date: input.date, competence, status: 'active', reason: input.reason, createdAt,
      createdBy: context.decoded.uid, operationId: input.operationId, requestHash, kind: 'overtime_approval', minutes: input.minutes, categoryId: input.categoryId,
      replacesMinutes: input.minutes, sourceClosureVersion: pending.closureVersion, line };
  } else {
    const common = { id: movementKey(context.workspace_id, input.employeeUid, input.operationId), uid: input.employeeUid, operationId: input.operationId, requestHash,
      date: input.date, competence, status: 'active' as const, reason: input.reason, createdAt, createdBy: context.decoded.uid };
    if (input.expectedBalance !== current.statement.balanceMinutes) throw fail('PTRP_BANK_BALANCE_CHANGED', 'O saldo mudou desde a leitura. Atualize e confira.', 'CONFLICT');
    if (input.kind === 'compensation' && input.minutes < 0) throw fail('PTRP_BANK_COMPENSATION_INVALID', 'A compensação deve informar minutos positivos.');
    if (input.kind === 'compensation') {
      record = { ...common, kind: input.kind, minutes: input.minutes,
        line: { nature: 'bank_debit', minutes: input.minutes, reason: 'manual_compensation' } };
    } else if (input.kind === 'adjustment') {
      record = { ...common, kind: input.kind, minutes: input.minutes,
        line: { nature: input.minutes > 0 ? 'bank_credit' : 'bank_debit', minutes: Math.abs(input.minutes), reason: 'manual_adjustment' } };
    } else {
      if (input.minutes > 0 && input.minutes > Math.max(0, current.statement.balanceMinutes)
        || input.minutes < 0 && -input.minutes > Math.max(0, -current.statement.balanceMinutes)) {
        throw fail('PTRP_BANK_PAYROLL_EXCEEDS_BALANCE', 'O lançamento na folha excede o saldo disponível.', 'CONFLICT');
      }
      record = { ...common, kind: input.kind, minutes: input.minutes,
        line: { nature: input.minutes > 0 ? 'bank_debit' : 'bank_credit', minutes: Math.abs(input.minutes), reason: 'payroll_settlement' },
        counterLine: { nature: input.minutes > 0 ? 'payroll_overtime' : 'payroll_discount', minutes: Math.abs(input.minutes), reason: 'payroll_settlement' } };
    }
  }
  const ref = movementCollection(deps, context.workspace_id, competence).doc(record.id);
  return deps.hrDb.runTransaction(async (tx) => {
    const [existing, guard, indexedOperation] = await Promise.all([tx.get(ref), tx.get(guardTarget), tx.get(operationTarget)]);
    if (indexedOperation.exists) {
      const locator = indexedOperation.data() as { requestHash?: string; competence?: string; movementId?: string };
      if (locator.requestHash !== requestHash || !locator.competence || !locator.movementId) {
        throw fail('PTRP_BANK_OPERATION_CONFLICT', 'Esta operação já foi usada com outros dados.', 'CONFLICT');
      }
      const replay = (locator.competence === competence && locator.movementId === record.id ? existing
        : await tx.get(movementCollection(deps, context.workspace_id, locator.competence).doc(locator.movementId))).data() as BankManualMovement | undefined;
      if (!replay) throw fail('PTRP_BANK_OPERATION_CONFLICT', 'A operação existe, mas seu movimento precisa de conferência.', 'CONFLICT');
      return replay;
    }
    if (existing.exists) {
      const prior = existing.data() as BankManualMovement;
      const sameRequest = prior.operationId === input.operationId && prior.uid === record.uid && prior.date === record.date
        && prior.kind === record.kind && prior.minutes === record.minutes && prior.reason === record.reason
        && prior.categoryId === record.categoryId && prior.replacesMinutes === record.replacesMinutes
        && prior.sourceClosureVersion === record.sourceClosureVersion
        && JSON.stringify(prior.line) === JSON.stringify(record.line)
        && JSON.stringify(prior.counterLine ?? null) === JSON.stringify(record.counterLine ?? null);
      if (!sameRequest) throw fail('PTRP_BANK_OPERATION_CONFLICT', 'Esta operação já foi usada com outros dados.', 'CONFLICT');
      return prior;
    }
    if (guardRevision(guard) !== expectedGuardRevision) throw fail('PTRP_BANK_BALANCE_CHANGED', 'O saldo mudou durante o lançamento. Atualize e confira.', 'CONFLICT');
    tx.create(ref, record);
    tx.create(operationTarget, { workspaceId: context.workspace_id, uid: input.employeeUid, operationId: input.operationId,
      requestHash, competence, movementId: record.id, createdAt });
    tx.create(ref.collection('audit').doc(), { action: 'created', actorId: context.decoded.uid, at: createdAt, reason: input.reason });
    tx.set(guardTarget, { workspaceId: context.workspace_id, uid: input.employeeUid, revision: expectedGuardRevision + 1, updatedAt: createdAt }, { merge: true });
    return record;
  });
}

const BREAK_KINDS = {
  // O intervalo de refeição vai até 2h (CLT art. 71): acima disso é erro de digitação.
  intrajornada: { reason: 'break_suppressed' as const, category: 'Intrajornada', maximum: 2 * 60 },
  interjornada: { reason: 'rest_suppressed' as const, category: 'Interjornada', maximum: 11 * 60 },
};
const BREAK_DEFAULT_RATE = 50;

/** O que o fechamento da pessoa deixou para o DP: intervalos apontados, valores calculados e descansos não calculados. */
async function breakSubject(deps: Dependencies, workspaceId: string, competence: string, uid: string, tx?: Transaction) {
  const closureRef = competenceRef(deps, workspaceId, competence);
  const current = personClosureView((await (tx ? tx.get(closureRef) : closureRef.get())).data() as ClosureRecord | undefined, uid);
  if (current?.status !== 'closed') return null;
  const version = Number(current.version);
  const frozen = closureRef.collection('versions').doc(String(version));
  const refs = [frozenPeople(frozen).doc(uid), bankRef(deps, workspaceId, competence, version, uid)];
  const [person, bank] = tx ? await tx.getAll(...refs) : await deps.hrDb.getAll(...refs);
  if (!person.exists) throw fail('PTRP_BANK_SUBJECT_INVALID', 'Pessoa fora da equipe desta versão.', 'NOT_FOUND');
  const month = bank.data() as BankMonthDocument | undefined;
  if (!month) throw fail('PTRP_BREAK_BANK_MISSING', 'Apure o mês desta pessoa antes de decidir o intervalo.', 'CONFLICT');
  const breakDates = (person.get('breakReviewDates') as string[] | undefined) ?? [];
  const flaggedOnly = breakDates.filter((date) => !month.days.some((day) => day.date === date))
    .map((date) => ({ date, restKind: 'intrajornada' as const, required: true, systemLine: null, restReview: null, breakInfo: null }));
  const items = [...month.days.flatMap((day) => (Object.keys(BREAK_KINDS) as Array<keyof typeof BREAK_KINDS>).flatMap((restKind) => {
    const kind = BREAK_KINDS[restKind];
    const systemLine = day.lines.find((line) => line.reason === kind.reason) ?? null;
    const flagged = restKind === 'intrajornada' ? breakDates.includes(day.date) || day.issues.includes('BREAK_REVIEW') : Boolean(day.restReview);
    if (!flagged && !systemLine) return [];
    return [{ date: day.date, restKind, fulfilled: restKind === 'intrajornada' && fulfilledBreak(day), required: restKind === 'intrajornada' && !day.breakConfirmed && !hasCalculatedBreak(day) && !fulfilledBreak(day) && (breakDates.includes(day.date) || day.issues.includes('BREAK_REVIEW')),
      systemLine, restReview: restKind === 'interjornada' ? day.restReview ?? null : null,
      breakInfo: restKind === 'intrajornada' ? day.breakInfo ?? null : null }];
  })), ...flaggedOnly].sort((left, right) => left.date.localeCompare(right.date));
  const breakChoices = (person.data() as ClosurePerson).breakChoices ?? {};
  return { version, items, month, breakChoices };
}

/** A decisão que vale: a mais recente daquele dia e tipo. Recebe só as da versão vigente. */
function currentBreakDecision(movements: BankManualMovement[], date: string, reason: string) {
  return movements.filter((movement) => movement.date === date && movement.line.reason === reason)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt)).at(-1) ?? null;
}

/** DP: intervalos e descansos da pessoa na versão fechada, com a decisão vigente de cada um. */
export async function readBreakDecisions(context: ServerUserContext, query: { competence: string; employeeUid: string }, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'read');
  const deps = { ...defaults, ...injected };
  await subject(deps, context, query.employeeUid, 'read');
  const found = await breakSubject(deps, context.workspace_id, query.competence, query.employeeUid);
  if (!found) return { competence: query.competence, closureVersion: null, canDecide: false, items: [] };
  const movements = (await movementsFor(deps, context.workspace_id, query.employeeUid, [query.competence]))
    .filter((movement) => movement.kind === 'break_decision' && movement.status === 'active' && movement.sourceClosureVersion === found.version)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  return { competence: query.competence, closureVersion: found.version, canDecide: canDecideForPerson(context, query.employeeUid),
    items: found.items.map(({ systemLine, ...item }) => {
      const decision = currentBreakDecision(movements, item.date, BREAK_KINDS[item.restKind].reason);
      const beforeClose = item.restKind === 'intrajornada' ? found.breakChoices[item.date] : undefined;
      return { ...item, systemMinutes: systemLine?.minutes ?? null,
        // Quem consulta o próprio ponto não recebe o texto interno.
        decision: decision ? { id: decision.id, minutes: decision.line.minutes, reason: query.employeeUid === context.decoded.uid ? '' : decision.reason, at: decision.createdAt } : beforeClose ? { id: beforeClose.id, minutes: beforeClose.minutes, reason: query.employeeUid === context.decoded.uid ? '' : beforeClose.reason, at: beforeClose.at } : null };
    }) };
}
export type BreakDecisionsView = Awaited<ReturnType<typeof readBreakDecisions>>;

/**
 * Grava a decisão como movimento imutável da versão fechada. Uma decisão nova do mesmo dia substitui a anterior no
 * cálculo; as duas ficam no histórico. Não altera marcações, apuração gravada nem o fechamento.
 */
export async function decideBreak(context: ServerUserContext, input: Extract<TimeBankActionInput, { action: 'decide_break' }>, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'close');
  if (!canDecideForPerson(context, input.employeeUid)) throw fail('PTRP_BREAK_DECISION_FORBIDDEN', 'Sem permissão para decidir o intervalo desta pessoa.', 'NOT_FOUND');
  const deps = { ...defaults, ...injected };
  await subject(deps, context, input.employeeUid, 'close');
  await assertBankTimeCoverage(deps, context, input.employeeUid, input.date);
  const competence = input.date.slice(0, 7);
  const kind = BREAK_KINDS[input.restKind];
  if (input.minutes > kind.maximum) throw fail('PTRP_BREAK_DECISION_MINUTES', 'O tempo informado passa do máximo deste intervalo.');
  const requestHash = sha256(JSON.stringify([input.action, input.employeeUid, input.date, input.expectedVersion, input.expectedDecisionId, input.restKind, input.minutes, input.reason]));
  const operationTarget = movementOperationRef(deps, context.workspace_id, input.employeeUid, input.operationId);
  const guardTarget = movementGuardRef(deps, context.workspace_id, input.employeeUid);
  const id = movementKey(context.workspace_id, input.employeeUid, input.operationId);
  const ref = movementCollection(deps, context.workspace_id, competence).doc(id);
  return deps.hrDb.runTransaction(async (tx) => {
    // Dentro da transação: numa repetição, quem grava depois fica com o horário posterior.
    const createdAt = deps.now().toISOString();
    const [operation, existing, guard] = await Promise.all([tx.get(operationTarget), tx.get(ref), tx.get(guardTarget)]);
    if (operation.exists) {
      if (operation.get('requestHash') !== requestHash || !existing.exists) throw fail('PTRP_BANK_OPERATION_CONFLICT', 'Esta operação já foi usada com outros dados.', 'CONFLICT');
      return existing.data() as BankManualMovement;
    }
    const found = await breakSubject(deps, context.workspace_id, competence, input.employeeUid, tx);
    if (!found) throw fail('PTRP_BANK_NOT_CLOSED', 'A decisão vale para o mês fechado. Feche a competência antes.', 'CONFLICT');
    if (found.version !== input.expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.', 'CONFLICT');
    const item = found.items.find((candidate) => candidate.date === input.date && candidate.restKind === input.restKind);
    if (!item) throw fail('PTRP_BREAK_DECISION_NOTHING', 'Não há intervalo a decidir neste dia.', 'CONFLICT');
    const stored = await tx.get(movementCollection(deps, context.workspace_id, competence).where('uid', '==', input.employeeUid).limit(501));
    if (stored.size > 500) throw fail('PTRP_BANK_MOVEMENTS_TRUNCATED', 'Há movimentos demais no mês para decidir com segurança.', 'CONFLICT');
    const standing = currentBreakDecision(stored.docs.map((doc) => doc.data() as BankManualMovement)
      .filter((movement) => movement.kind === 'break_decision' && movement.status === 'active' && movement.sourceClosureVersion === found.version), input.date, kind.reason);
    if ((standing?.id ?? (input.restKind === 'intrajornada' ? found.breakChoices[input.date]?.id : null) ?? null) !== input.expectedDecisionId) throw fail('PTRP_BREAK_DECISION_CHANGED', 'Outra decisão foi registrada neste dia. Atualize e confira antes de decidir.', 'CONFLICT');
    // Mantém o percentual calculado; sem cálculo, o mínimo legal.
    const ratePercent = item.systemLine?.ratePercent ?? BREAK_DEFAULT_RATE;
    const sameAsSystem = item.systemLine?.minutes === input.minutes;
    const record: BankManualMovement = { id, uid: input.employeeUid, date: input.date, competence, status: 'active', kind: 'break_decision',
      minutes: input.minutes, reason: input.reason, createdAt, createdBy: context.decoded.uid, operationId: input.operationId, requestHash,
      sourceClosureVersion: found.version,
      line: { nature: 'payroll_indemnity', minutes: input.minutes, reason: kind.reason, categoryId: item.systemLine?.categoryId ?? kind.category, ratePercent, decided: true,
        ...(sameAsSystem && item.systemLine?.rest ? { rest: item.systemLine.rest } : {}) } };
    tx.create(ref, record);
    tx.create(operationTarget, { workspaceId: context.workspace_id, uid: input.employeeUid, operationId: input.operationId, requestHash, competence, movementId: id, createdAt });
    tx.create(ref.collection('audit').doc(), { action: 'created', actorId: context.decoded.uid, at: createdAt, reason: input.reason });
    tx.set(guardTarget, { workspaceId: context.workspace_id, uid: input.employeeUid, revision: guardRevision(guard) + 1, updatedAt: createdAt }, { merge: true });
    return record;
  });
}

export async function reverseBankMovement(context: ServerUserContext, input: Extract<TimeBankActionInput, { action: 'reverse' }>, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'close');
  await subject(deps, context, input.employeeUid, 'close');
  await assertBankTimeCoverage(deps, context, input.employeeUid, input.date);
  const ref = movementCollection(deps, context.workspace_id, input.date.slice(0, 7)).doc(input.movementId);
  const guardTarget = movementGuardRef(deps, context.workspace_id, input.employeeUid);
  const at = deps.now().toISOString();
  return deps.hrDb.runTransaction(async (tx) => {
    const [snapshot, guard] = await Promise.all([tx.get(ref), tx.get(guardTarget)]);
    const movement = snapshot.data() as BankManualMovement | undefined;
    if (!movement || movement.uid !== input.employeeUid || movement.date !== input.date) throw fail('PTRP_BANK_MOVEMENT_NOT_FOUND', 'Movimento não encontrado.', 'NOT_FOUND');
    // O estorno não confere quem pode decidir sobre a pessoa: a correção é uma nova decisão.
    if (movement.kind === 'break_decision') throw fail('PTRP_BREAK_DECISION_REVERSAL_FORBIDDEN', 'Decisão de intervalo não é estornada. Use “Alterar decisão” em “Intervalo e descanso”.', 'CONFLICT');
    if (movement.status === 'reversed') return movement;
    if (movement.settlementCycle) throw fail('PTRP_BANK_SETTLEMENT_REVERSAL_FORBIDDEN', 'A liquidação do ciclo não pode ser estornada isoladamente. Registre uma correção auditável com o DP.', 'CONFLICT');
    const reversed = { ...movement, status: 'reversed' as const, reversedAt: at, reversedBy: context.decoded.uid, reversalReason: input.reason };
    tx.set(ref, reversed);
    tx.create(ref.collection('audit').doc(), { action: 'reversed', actorId: context.decoded.uid, at, reason: input.reason });
    tx.set(guardTarget, { workspaceId: context.workspace_id, uid: input.employeeUid, revision: guardRevision(guard) + 1, updatedAt: at }, { merge: true });
    return reversed;
  });
}
