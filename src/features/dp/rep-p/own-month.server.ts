import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { personHolidays } from '@/lib/dp-person-holidays';
import { hasPublishedScheduleVersion } from '@/lib/dp-schedule-publication';
import { readOfficialPersonMonth, readOfficialScheduleShifts, type OfficialShift } from '@/features/dp/schedules/official-revision.server';

import { journeyReferenceMinutes, type BankJourney } from '@/features/dp/time-bank/core';
import { AUTOMATIC_ABSENCES } from '@/features/dp/time-adjustments/automatic-absence.server';
import { adjustmentRestoresAutomaticAbsence, automaticAbsenceSuperseded } from '@/features/dp/time-adjustments/automatic-absence-core';

import { journeyBreakReductionTable, journeyBreakTolerance, type JourneyBreakTolerance } from '@/features/dp/time-config/policy-rules';
import { policyDayRulesFor } from '@/features/dp/time-config/policy-tolerance.server';
import { nightShiftEnabled, nightToleranceEnabled, timeParticipation } from '@/features/dp/time-config/rollout.server';
import { participatesOn } from '@/features/dp/time-config/participation';
import { crossesMidnight } from '@/features/dp/time-bank/work-date';
import { repPOwnMonthSchema } from './schemas';
import { isBrazilTimeZone } from './time-zones';

const MAX_DISPLACED_RECORDS = 400;

/** Turno escalado da própria pessoa num dia, com o intervalo do cadastro do turno e a tolerância da jornada; nunca dado fiscal. */
export type RepPOwnScheduledShift = {
  date: string;
  type: 'work' | 'day_off';
  startTime: string | null;
  endTime: string | null;
  overnight: boolean;
  /** Só com o turno noturno ligado, em turno que passa da meia-noite. */
  workDateRule?: boolean;
  /** Só com a regra das 22h ligada, em turno que termina nesse horário. */
  nightToleranceRule?: boolean;
  manualOrder?: number;
  manualMode?: 'fixed' | 'flexible';
  manualWorkMinutes?: number;
  unitId: string | null;
  unitName: string | null;
  assignmentKind?: 'regular' | 'external_coverage';
  unitTimeZone: string | null;
  shiftName: string | null;
  breakType: 'none' | 'fixed' | 'flexible' | 'staggered';
  breakStart: string | null;
  breakEnd: string | null;
  breakDurationMinutes: number | null;
  breakWindowStart: string | null;
  breakWindowEnd: string | null;
  expectedPunches: number | null;
  executionUnitPolicy: 'scheduled' | 'free';
  locationTrackingPolicy: 'disabled' | 'punch_only' | 'workday';
  breakSegments: { start: string; end: string }[] | null;
  breakSplit: 'single' | 'multiple';
  breakPauseCount: number | null;
  breakMinPauseMinutes: number | null;
  /** Tolerância da versão da jornada resolvida na escrita do turno; null = sem jornada ou sem tolerância. */
  toleranceMinutes: number | null;
  /** Tolerância do intervalo da jornada do turno (redução e excesso); ausente sem jornada lida. */
  journeyBreak?: JourneyBreakTolerance;
  /** Da política vigente no dia, quando ela define tolerâncias. */
  policyTolerances?: { markingMinutes: number; dailyMinutes: number; breakMinutes: { upTo15: number; upTo30: number; upTo60: number } };
  intrajornada?: boolean;
  /** Versão da jornada do turno e a carga dela no dia (referência do banco de horas); null sem jornada resolvida. */
  journeyId: string | null;
  referenceMinutes: number | null;
  /** Turno de quem está na Política de jornada de cobertura, decidido na escrita do turno. */
  coverage?: boolean;
};

export type RepPOwnMonth = {
  month: string; shifts: RepPOwnScheduledShift[]; holidays: string[];
  /** Optional keeps injected readers and older clients compatible during rollout. */
  automaticAbsences?: string[]; truncated: boolean;
  /** Presente só com o turno noturno ligado: avisa a tela de que a jornada de agora pode ser a de ontem. */
  nightShift?: true;
};

// Um mês tem no máximo 31 dias; dois turnos por dia cobrem trocas e coberturas sem ler mais que o necessário.
const MAX_OWN_SHIFTS = 62;

type Dependencies = { db: Firestore; hrDb: Firestore };
const defaults: Dependencies = { db: dbAdmin, hrDb: hrDbAdmin };

function toMinutes(value: string) { return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)); }
function text(value: unknown) { return typeof value === 'string' && value.trim() ? value.trim() : null; }
function minutes(value: unknown) { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null; }
function civilDateOf(value: unknown) {
  if (typeof value === 'string') return value.slice(0, 10);
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') return (value.toDate() as Date).toISOString().slice(0, 10);
  return null;
}
function journeyOf(doc: { get(field: string): unknown } | undefined): BankJourney | null {
  if (!doc) return null;
  const days = doc.get('days');
  const weeklyRest = doc.get('weeklyRest') as BankJourney['weeklyRest'];
  return Array.isArray(days) && typeof doc.get('validFrom') === 'string' && Number.isInteger(doc.get('cycleLengthDays'))
    ? { days: days as BankJourney['days'], validFrom: String(doc.get('validFrom')), cycleLengthDays: Number(doc.get('cycleLengthDays')), weeklyRest: weeklyRest ?? null }
    : null;
}
function revisionShiftView(shift: OfficialShift) {
  return { get(field: string): unknown {
    return field.split('.').reduce<unknown>((value, key) =>
      value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, shift);
  } };
}

function millis(value: unknown) {
  return value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function' ? Number(value.toMillis()) : 0;
}

/**
 * Escala do mês da própria pessoa para o Registro de ponto: lê as escalas do mês (uma por unidade, a trancada
 * e mais recente primeiro, como em Minha escala), só os turnos da pessoa pelo índice userId+date e os cadastros
 * de turno, unidade e versão de jornada citados. Custo por abertura: escalas do mês + turnos da pessoa (≤62) + cadastros citados.
 */
export async function readOwnRepPMonth(context: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}): Promise<RepPOwnMonth> {
  const parsed = repPOwnMonthSchema.safeParse(raw);
  if (!parsed.success) throw new AppError({ code: 'REP_P_MONTH_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Mês inválido.' });
  return readRepPMonthOfPerson([context.decoded.uid, text(context.userDoc.id), text(context.userDoc.hrEmployeeId)], parsed.data.month, injected,
    { automaticAbsence: { workspaceId: context.workspace_id, uid: context.decoded.uid } });
}

/** Faltas automáticas de uma pessoa num período; consulta única das duas leituras deste arquivo. */
function automaticAbsencesOfPerson(hrDb: Firestore, workspaceId: string, uid: string, start: string, end: string) {
  return hrDb.collection(AUTOMATIC_ABSENCES).where('workspaceId', '==', workspaceId).where('employeeUid', '==', uid)
    .where('workDate', '>=', start).where('workDate', '<=', end).orderBy('workDate');
}

/** Turnos que a falta automática retirou da escala e que ainda não voltaram a ela. Só os horários. */
export async function readDisplacedShifts(hrDb: Firestore, workspaceId: string, uid: string, start: string, end: string) {
  const snapshot = await automaticAbsencesOfPerson(hrDb, workspaceId, uid, start, end).limit(MAX_DISPLACED_RECORDS + 1).get();
  const shifts = snapshot.docs.filter((doc) => doc.get('scheduleSyncStatus') !== 'restored')
    .flatMap((doc) => (doc.get('displacedShifts') as Array<{ shift?: Record<string, unknown> }> | undefined) ?? [])
    .flatMap(({ shift }) => typeof shift?.date === 'string' ? [{ date: shift.date, type: shift.type === 'day_off' ? 'day_off' as const : 'work' as const,
      startTime: text(shift.startTime), endTime: text(shift.endTime), overnight: shift.overnight === true }] : []);
  return { shifts, truncated: snapshot.size > MAX_DISPLACED_RECORDS };
}

type ShiftView = { get(field: string): unknown };
const slotOf = (shift: ShiftView) => ['date', 'startTime', 'endTime', 'unitId'].map((field) => String(shift.get(field) ?? '')).join('|');

/**
 * Turnos contratados que a falta automática tirou da escala e não voltaram a ela. Sem eles o dia da falta fica sem
 * jornada: o banco não desconta e o espelho e o AEJ perdem o horário. A escala atual prevalece: com qualquer turno ou
 * folga no dia (republicação, troca, restauração pela metade), nada é recolocado, para não somar horários nem
 * descontar em folga. Vale só para quem participa do ponto.
 */
async function displacedContractShifts(hrDb: Firestore, subject: { workspaceId: string; uid: string }, start: string, end: string, scheduled: ShiftView[]) {
  const snapshot = await automaticAbsencesOfPerson(hrDb, subject.workspaceId, subject.uid, start, end).limit(MAX_DISPLACED_RECORDS + 1).get();
  if (snapshot.size > MAX_DISPLACED_RECORDS) throw new AppError({ code: 'REP_P_DISPLACED_SHIFT_LIMIT', kind: 'DATA_INTEGRITY', safeMessage: 'Há faltas automáticas demais para conferir a escala contratada.' });
  const participation = timeParticipation();
  const scheduledDates = new Set(scheduled.map((shift) => String(shift.get('date'))));
  const taken = new Set<string>();
  const restored: ShiftView[] = [];
  for (const doc of snapshot.docs) {
    if (doc.get('status') !== 'active' || doc.get('scheduleSyncStatus') === 'restored'
      || !participatesOn(participation, subject.uid, String(doc.get('workDate')))) continue;
    for (const { shift } of (doc.get('displacedShifts') as Array<{ shift?: Record<string, unknown> }> | undefined) ?? []) {
      if (!shift || typeof shift.date !== 'string' || shift.date < start || shift.date > end || shift.type !== 'work') continue;
      const view = revisionShiftView(shift as OfficialShift);
      // A cópia pode repetir o mesmo turno quando a rotina o encontrou de novo numa revisão posterior.
      if (scheduledDates.has(shift.date) || taken.has(slotOf(view))) continue;
      taken.add(slotOf(view));
      restored.push(view);
    }
  }
  return restored;
}

/**
 * Escala do mês de uma pessoa pelos identificadores dela (uid e cadastro do RH). Usada pela tela própria e pelo
 * espelho do fechamento, que confere a permissão antes de chamar.
 */
export async function readRepPMonthOfPerson(ids: Array<string | null | undefined>, competence: string, injected: Partial<Dependencies> = {}, options: { holidays?: boolean; automaticAbsence?: { workspaceId: string; uid: string };
  /** Banco, espelho e AEJ: recoloca o turno que a falta automática retirou. As telas do dia e os alertas não usam. */
  contractShifts?: { workspaceId: string; uid: string } } = {}): Promise<RepPOwnMonth> {
  const { db, hrDb } = { ...defaults, ...injected };
  const [year, month] = competence.split('-').map(Number);
  const start = `${competence}-01`;
  const end = `${competence}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`;
  const ownIds = [...new Set(ids.filter((value): value is string => Boolean(value)))].slice(0, 10);

  const [schedules, automaticAbsences] = await Promise.all([
    db.collection('dp_schedules').where('year', '==', year).where('month', '==', month).select('unitId', 'createdAt', 'calendarId', 'publicationStatus', 'publicationVersion', 'activeRevisionId').get(),
    options.automaticAbsence
      ? automaticAbsencesOfPerson(hrDb, options.automaticAbsence.workspaceId, options.automaticAbsence.uid, start, end).limit(32).get() : null,
  ]);
  const latestByUnit = new Map<string, string>();
  for (const schedule of schedules.docs.filter((item) => hasPublishedScheduleVersion(item.data())).sort((left, right) =>
    millis(right.get('createdAt')) - millis(left.get('createdAt')))) {
    const scope = String(schedule.get('unitId') ?? '__legacy__');
    if (!latestByUnit.has(scope)) latestByUnit.set(scope, schedule.id);
  }
  const official = new Set(latestByUnit.values());
  const legacyScheduleIds = schedules.docs.filter((schedule) => official.has(schedule.id) && typeof schedule.get('activeRevisionId') !== 'string');
  const shifts = legacyScheduleIds.length ? await db.collectionGroup('shifts')
    .where('userId', 'in', ownIds).where('date', '>=', start).where('date', '<=', end)
    .orderBy('date', 'asc').limit(MAX_OWN_SHIFTS).get() : null;
  const pointerSchedules = schedules.docs.filter((schedule) => official.has(schedule.id) && typeof schedule.get('activeRevisionId') === 'string');
  const pointerIds = new Set(pointerSchedules.map((schedule) => schedule.id));
  const revisionRows = await Promise.all(ownIds.map(async (userId) => {
    const indexed = await readOfficialPersonMonth({ userId, competence, db });
    if (indexed.indexed) return indexed.shifts;
    if (pointerSchedules.length > 20) {
      throw new AppError({ code: 'REP_P_OFFICIAL_SCHEDULE_LIMIT', kind: 'DATA_INTEGRITY', safeMessage: 'Há escalas demais para conferir a escala oficial desta pessoa.' });
    }
    const direct = await Promise.all(pointerSchedules.map((schedule) =>
      readOfficialScheduleShifts({ scheduleId: schedule.id, userId, db, from: start, through: end })));
    return direct.flatMap((result) => result.shifts);
  }));
  if (pointerSchedules.length && (shifts?.size ?? 0) >= MAX_OWN_SHIFTS) {
    throw new AppError({ code: 'REP_P_LEGACY_SHIFT_LIMIT', kind: 'DATA_INTEGRITY', safeMessage: 'Há turnos legados demais para conferir a escala oficial com segurança.' });
  }
  const legacy = (shifts?.docs ?? []).filter((doc) => official.has(doc.ref.parent.parent?.id ?? '') && !pointerIds.has(doc.ref.parent.parent?.id ?? ''));
  const revision = revisionRows.flat().filter((shift) => pointerIds.has(shift.scheduleId));
  const scheduled = [...legacy, ...revision.map(revisionShiftView)];
  const ownShifts = options.contractShifts
    ? [...scheduled, ...await displacedContractShifts(hrDb, options.contractShifts, start, end, scheduled)] : scheduled;

  const definitionIds = [...new Set(ownShifts.map((doc) => text(doc.get('shiftDefinitionId'))).filter((value): value is string => Boolean(value)))];
  const unitIds = [...new Set(ownShifts.map((doc) => text(doc.get('unitId'))).filter((value): value is string => Boolean(value)))];
  // Cada versão publicada da jornada é imutável: ler pelo id resolvido na escrita dá a tolerância daquele dia.
  const journeyIds = [...new Set(ownShifts.map((doc) => text(doc.get('journeyResolution.journeyId'))).filter((value): value is string => Boolean(value)))];
  const [definitions, units, journeys] = await Promise.all([
    definitionIds.length ? db.getAll(...definitionIds.map((id) => db.collection('dp_shiftDefinitions').doc(id))) : [],
    unitIds.length ? db.getAll(...unitIds.map((id) => db.collection('dp_units').doc(id))) : [],
    journeyIds.length ? db.getAll(...journeyIds.map((id) => db.collection('dp_journeys').doc(id))) : [],
  ]);
  const policyRulesOn = ownIds.length ? await policyDayRulesFor(db, ownIds[0]) : () => null;
  const journeyById = new Map(journeys.filter((doc) => doc.exists).map((doc) => [doc.id, doc]));
  const breakByJourney = new Map([...journeyById].map(([id, doc]) => [id, journeyBreakTolerance({ breakReductionToleranceMinutes: doc.get('breakReductionToleranceMinutes'), breakExcessToleranceMinutes: doc.get('breakExcessToleranceMinutes'), shortBreakReductionToleranceMinutes: doc.get('shortBreakReductionToleranceMinutes') })]));
  const toleranceByJourney = new Map([...journeyById].map(([id, doc]) => [id, minutes(doc.get('toleranceMinutes'))]));
  // Feriados do banco de horas: valem os calendários das escalas da própria pessoa (até 200 datas cada).
  const calendarBySchedule = new Map(!options.holidays ? [] : schedules.docs.filter((doc) => official.has(doc.id))
    .flatMap((doc) => { const id = text(doc.get('calendarId')); return id ? [[doc.id, id] as const] : []; }));
  // Os turnos recolocados por falta automática também contam. Os calendários da pessoa entram antes do limite.
  const holidayShifts = [
    ...legacy.map((doc) => ({ date: String(doc.get('date')), scheduleId: doc.ref.parent.parent?.id })),
    ...[...revision.map(revisionShiftView), ...ownShifts.slice(scheduled.length)]
      .map((shift) => ({ date: String(shift.get('date')), scheduleId: text(shift.get('scheduleId')) ?? undefined })),
  ];
  const calendarIds = [...new Set([
    ...holidayShifts.flatMap((shift) => calendarBySchedule.get(shift.scheduleId ?? '') ?? []),
    ...calendarBySchedule.values(),
  ])].slice(0, 10);
  const holidaySnapshots = await Promise.all(calendarIds.map((id) => db.collection('dp_calendars').doc(id).collection('holidays').limit(200).get()));
  // Ponto facultativo (`optional`) não é feriado para o banco.
  const holidaysByCalendar = new Map(calendarIds.map((id, index) => [id, new Set(holidaySnapshots[index].docs
    .filter((doc) => doc.get('type') !== 'optional').map((doc) => civilDateOf(doc.get('date')))
    .filter((date): date is string => Boolean(date) && date! >= start && date! <= end))] as const));
  const holidays = personHolidays(holidaysByCalendar, calendarBySchedule, holidayShifts);
  const definitionById = new Map(definitions.filter((doc) => doc.exists).map((doc) => [doc.id, doc]));
  const unitNameById = new Map(units.filter((doc) => doc.exists).map((doc) => [doc.id, text(doc.get('name'))]));
  const unitTimeZoneById = new Map(units.filter((doc) => doc.exists && isBrazilTimeZone(doc.get('timeZone')))
    .map((doc) => [doc.id, String(doc.get('timeZone'))]));

  const result: RepPOwnScheduledShift[] = ownShifts.map((doc) => {
    const definition = definitionById.get(text(doc.get('shiftDefinitionId')) ?? '');
    const breakStart = text(doc.get('manualBreak.start')) ?? text(definition?.get('breakStart'));
    const breakEnd = text(doc.get('manualBreak.end')) ?? text(definition?.get('breakEnd'));
    const declaredBreak = text(definition?.get('breakType'));
    const breakType = (['none', 'fixed', 'flexible', 'staggered'] as const).find((value) => value === declaredBreak)
      ?? (breakStart && breakEnd ? 'fixed' : 'none');
    const unitId = text(doc.get('unitId'));
    const rawSegments = definition?.get('breakSegments');
    const segments = breakType === 'fixed' && Array.isArray(rawSegments)
      ? rawSegments.filter((segment) => typeof segment?.start === 'string' && typeof segment?.end === 'string')
        .map((segment) => ({ start: String(segment.start), end: String(segment.end) }))
      : null;
    const manualOrder = minutes(doc.get('manualOrder'));
    const manualMode = doc.get('manualDay.mode');
    const manualWorkMinutes = minutes(doc.get('manualDay.expectedWorkMinutes'));
    const dayRules = policyRulesOn(String(doc.get('date')));
    // Política com tolerâncias manda no dia; sem ela, vale a tolerância da versão da jornada.
    const toleranceMinutes = dayRules?.tolerances.markingMinutes
      ?? toleranceByJourney.get(text(doc.get('journeyResolution.journeyId')) ?? '') ?? null;
    return {
      ...(manualOrder != null && (manualMode === 'fixed' || manualMode === 'flexible')
        ? { manualOrder, manualMode, ...(manualMode === 'flexible' && manualWorkMinutes != null ? { manualWorkMinutes } : {}) }
        : {}),
      date: String(doc.get('date')),
      type: doc.get('type') === 'day_off' ? 'day_off' : 'work',
      startTime: text(doc.get('startTime')),
      endTime: text(doc.get('endTime')),
      overnight: doc.get('overnight') === true,
      ...(nightShiftEnabled() && doc.get('type') !== 'day_off' && crossesMidnight(doc.get('overnight'), text(doc.get('startTime')), text(doc.get('endTime')))
        ? { workDateRule: true } : {}),
      // Sem tolerância a regra não muda minuto algum: o turno fica sem a marca e as liberações de alerta dele continuam válidas.
      ...(nightToleranceEnabled() && doc.get('type') !== 'day_off' && text(doc.get('endTime')) === '22:00' && (toleranceMinutes || dayRules)
        ? { nightToleranceRule: true } : {}),
      unitId,
      unitName: unitId ? unitNameById.get(unitId) ?? null : null,
      assignmentKind: doc.get('assignmentKind') === 'external_coverage' ? 'external_coverage' : 'regular',
      unitTimeZone: unitId ? unitTimeZoneById.get(unitId) ?? null : null,
      shiftName: text(definition?.get('name')),
      breakType,
      breakStart: breakType === 'fixed' ? breakStart : null,
      breakEnd: breakType === 'fixed' ? breakEnd : null,
      breakDurationMinutes: breakType === 'fixed' && segments
        ? segments.reduce((sum, segment) => sum + Math.max(0, toMinutes(segment.end) - toMinutes(segment.start)), 0)
        : breakType === 'fixed' && breakStart && breakEnd
        ? Math.max(0, Number(breakEnd.slice(0, 2)) * 60 + Number(breakEnd.slice(3)) - Number(breakStart.slice(0, 2)) * 60 - Number(breakStart.slice(3)))
        : minutes(definition?.get('breakDurationMinutes')),
      breakWindowStart: breakType === 'staggered' ? text(definition?.get('breakWindowStart')) : null,
      breakWindowEnd: breakType === 'staggered' ? text(definition?.get('breakWindowEnd')) : null,
      expectedPunches: minutes(definition?.get('expectedPunches')),
      // "Entre unidades": pela definição do turno ou pela regra da pessoa congelada na escrita do turno.
      executionUnitPolicy: definition?.get('executionUnitPolicy') === 'free' || doc.get('journeyResolution.crossUnit') === true ? 'free' : 'scheduled',
      locationTrackingPolicy: (['disabled', 'punch_only', 'workday'] as const).find((value) => value === definition?.get('locationTrackingPolicy')) ?? 'disabled',
      breakSegments: segments?.length ? segments : null,
      breakSplit: definition?.get('breakSplit') === 'multiple' && breakType !== 'fixed' ? 'multiple' : 'single',
      breakPauseCount: minutes(definition?.get('breakPauseCount')),
      breakMinPauseMinutes: minutes(definition?.get('breakMinPauseMinutes')),
      toleranceMinutes,
      journeyBreak: breakByJourney.get(text(doc.get('journeyResolution.journeyId')) ?? '') ?? journeyBreakTolerance(null),
      ...(policyRulesOn(String(doc.get('date'))) ? {
        policyTolerances: {
          markingMinutes: policyRulesOn(String(doc.get('date')))!.tolerances.markingMinutes,
          dailyMinutes: policyRulesOn(String(doc.get('date')))!.tolerances.dailyMinutes,
          // A jornada decide a tolerância do intervalo (01/12/2026); a tabela da política fica sem efeito.
          breakMinutes: journeyBreakReductionTable(breakByJourney.get(text(doc.get('journeyResolution.journeyId')) ?? '') ?? journeyBreakTolerance(null)) },
        intrajornada: policyRulesOn(String(doc.get('date')))!.intrajornada,
      } : {}),
      journeyId: journeyById.has(text(doc.get('journeyResolution.journeyId')) ?? '') ? text(doc.get('journeyResolution.journeyId')) : null,
      referenceMinutes: journeyReferenceMinutes(journeyOf(journeyById.get(text(doc.get('journeyResolution.journeyId')) ?? '')), String(doc.get('date'))),
      // Política de jornada de cobertura congelada na escrita do turno; nunca relida do cadastro atual.
      ...(doc.get('journeyResolution.coverage.applies') === true ? { coverage: true } : {}),
    };
  });
  const participation = timeParticipation();
  const automaticDates = new Set(automaticAbsences?.docs.filter((doc) => doc.get('status') === 'active'
    && participatesOn(participation, options.automaticAbsence!.uid, String(doc.get('workDate')))).map((doc) => String(doc.get('workDate'))) ?? []);
  let effectiveAutomaticDates = [...automaticDates];
  if (options.automaticAbsence && automaticDates.size) {
    const [approvedAbsences, approvedAdjustments] = await Promise.all([
      hrDb.collection('dp_absenceRequests').where('workspaceId', '==', options.automaticAbsence.workspaceId)
        .where('beneficiaryUid', '==', options.automaticAbsence.uid).where('startDate', '<=', end).limit(100).get(),
      hrDb.collection('ptrp_adjustmentRequests').where('workspaceId', '==', options.automaticAbsence.workspaceId)
        .where('employeeUid', '==', options.automaticAbsence.uid).where('workDate', '>=', start).where('workDate', '<=', end).limit(100).get(),
    ]);
    const periods = approvedAbsences.docs.filter((doc) => doc.get('status') === 'approved')
      .map((doc) => ({ startDate: String(doc.get('startDate')), endDate: String(doc.get('endDate')), typeId: String(doc.get('typeId')) }));
    const adjustmentDates = new Set(approvedAdjustments.docs.filter((doc) => adjustmentRestoresAutomaticAbsence(doc.data()))
      .map((doc) => String(doc.get('workDate'))));
    effectiveAutomaticDates = effectiveAutomaticDates.filter((date) => !automaticAbsenceSuperseded(date, adjustmentDates, periods));
  }
  return { month: competence, shifts: result, holidays, ...(nightShiftEnabled() ? { nightShift: true as const } : {}),
    automaticAbsences: effectiveAutomaticDates.sort(),
    truncated: (shifts?.size ?? 0) >= MAX_OWN_SHIFTS || ownShifts.length >= MAX_OWN_SHIFTS };
}
