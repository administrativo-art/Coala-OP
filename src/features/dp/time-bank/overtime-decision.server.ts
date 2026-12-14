import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { businessToday } from '@/features/dp/rep-p/month-days';
import { assertClosureAccess, readCompetenceClosure } from '@/features/dp/time-adjustments/closure.server';
import { competenceEnded, sha256 } from '@/features/dp/time-adjustments/closure-core';
import { monthDates } from '@/features/dp/time-adjustments/closure-organization-state';
import { canReview } from '@/features/dp/time-adjustments/service.server';
import { bankReviewConfirmEnabled, overtimeDecisionEnabled } from '@/features/dp/time-config/rollout.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUnit, canAccessUserByUnit, getLinkedUnitIds } from '@/lib/unit-access';
import { assertTimeCoverage } from '@/features/dp/responsibility-coverage/time-access.server';

import { applyWeeklyOvertimeLimits, type BankDay, type BankPolicy } from './core';
import { applyOvertimeDecision, batchOption, decidableOvertimeMinutes, decisionProblem, overtimeOptions, undecidedOvertime, type MonthReview, type OvertimeDecisions, type OvertimeDayView, type OvertimeDecision, type OvertimeMonthView, type OvertimeOption } from './overtime-decision';
import { overtimeDecisionRef, type OvertimeDecisionDocument } from './overtime-decision-store.server';
import type { BankReviewInput, OvertimeDecisionInput, OvertimeRevokeInput } from '@/features/dp/time-adjustments/schemas';
import { pilotDates, rawMonth, type RawDay } from './overtime-month.server';
import { pendingRequestDates } from './service.server';
import { personClosureLock, readPersonClosureDays } from '../time-adjustments/closure-lock.server';

type Dependencies = { mainDb: Firestore; hrDb: Firestore; repDb: Firestore; now: () => Date };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: repPDbAdmin, now: () => new Date() };
const HISTORY_LIMIT = 300;

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'NOT_FOUND' | 'AUTHORIZATION' = 'VALIDATION') {
  return new AppError({ code, kind, safeMessage });
}

/** Só quem fecha o ponto, com acesso às unidades da pessoa. */
async function employeeInScope(deps: Dependencies, context: ServerUserContext, employeeUid: string) {
  const employee = await deps.mainDb.collection('users').doc(employeeUid).get();
  if (!employee.exists || !canAccessUserByUnit(context.userDoc, employee.data() ?? {}, { isDefaultAdmin: context.isDefaultAdmin })) {
    throw fail('PTRP_OVERTIME_SUBJECT_FORBIDDEN', 'Você não pode acessar o ponto desta pessoa.', 'NOT_FOUND');
  }
  return employee.data() ?? {};
}

/** Um dia só é visto e decidido por quem acessa todas as unidades dele. */
const dayUnits = (item: RawDay | undefined, employee: Record<string, unknown>) =>
  [...new Set(item?.unitIds.length ? item.unitIds : getLinkedUnitIds(employee))].sort();
const reachesDay = (context: ServerUserContext, unitIds: string[]) =>
  context.isDefaultAdmin || (unitIds.length > 0 && unitIds.every((unit) => canAccessUnit(context.userDoc, unit)));

const allowedToDecide = (context: ServerUserContext, employeeUid: string) =>
  (context.isDefaultAdmin || context.permissions.dp.timeClosure?.close === true) && canReview(context) && context.decoded.uid !== employeeUid;

/** Os lançamentos do mês com um conjunto de escolhas, pela mesma conta da apuração. */
function reviewLines(raw: Map<string, RawDay>, decisions: OvertimeDecisions) {
  const days = [...raw.values()].sort((left, right) => left.day.date.localeCompare(right.day.date))
    .map((item) => applyOvertimeDecision(item.day, item.policy, decisions[item.day.date]));
  return applyWeeklyOvertimeLimits(days).flatMap((day) => day.lines.map((line) => ({ date: day.date, line })));
}
const policyKeys = (raw: Map<string, RawDay>) =>
  [...new Set([...raw.values()].flatMap((item) => item.policy ? [`${item.policy.id}:${item.policy.version}`] : []))].sort();
/** Carimbo do que o operador viu: lançamentos e versões das políticas. */
const reviewFingerprint = (lines: MonthReview['lines'], raw: Map<string, RawDay>) => sha256({ lines, policies: policyKeys(raw) });
/** Minutos que continuam sem destino. */
const openMinutes = (lines: MonthReview['lines']) => lines.reduce((total, item) => total + (item.line.nature === 'review' ? item.line.minutes : 0), 0);

/** O que impede a confirmação: ela não escolhe nada (decisão de 02/12/2026). */
function confirmationBlockers(raw: Map<string, RawDay>, decisions: OvertimeDecisions, context: { ended: boolean; pilot: Set<string> }) {
  const blockers: string[] = [];
  if (!context.ended) blockers.push('O mês ainda não terminou.');
  const outdated = [...raw].flatMap(([date, item]) => decisions[date] && decidableOvertimeMinutes(item.day, item.policy)
    && decisionProblem(item.day, item.policy, decisions[date]) ? [date] : []);
  const undecided = undecidedOvertime(raw.values(), decisions, (date) => context.pilot.has(date)).map((item) => item.date).filter((date) => !outdated.includes(date));
  const list = (dates: string[]) => dates.sort().map((date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`).join(', ');
  if (outdated.length) blockers.push(`Confira de novo a hora extra de ${list(outdated)}.`);
  if (undecided.length) blockers.push(`Escolha folha ou banco para a hora extra de ${list(undecided)}.`);
  return blockers;
}

const approvalOf = (item: RawDay, sourceMinutes: number, option: OvertimeOption, reason: string, by: string, at: string): OvertimeDecision => ({
  date: item.day.date, sourceMinutes, policy: { id: item.policy!.id, version: item.policy!.version },
  parts: [{ destination: option.destination, categoryId: option.categoryId, minutes: sourceMinutes }], reason, decidedBy: by, decidedAt: at });

const sameParts = (left: OvertimeDecision | null, right: OvertimeDecision) => Boolean(left) && sha256(left!.parts) === sha256(right.parts);

/**
 * A escolha a que se pode voltar: a mais recente diferente da atual e ainda válida, sem atravessar uma remoção.
 * Depois de "Voltar à regra da política" não há o que reaplicar: a escolha removida saiu de propósito.
 */
function previousDecision(document: OvertimeDecisionDocument | undefined, date: string, item: RawDay, current: OvertimeDecision | null) {
  if (!current) return null;
  const history = document?.history ?? [];
  const since = history.map((act) => act.action === 'revoked' && act.date === date).lastIndexOf(true) + 1;
  const trail = history.slice(since).flatMap((act) => [...(act.decision ? [act.decision] : []), ...(act.approved ?? [])])
    .filter((decision) => decision.date === date);
  return trail.reverse().find((decision) => !sameParts(current, decision) && !decisionProblem(item.day, item.policy, decision)) ?? null;
}

function blockedReason(date: string, today: string, pending: string | null, pilot: boolean, options: OvertimeOption[]) {
  if (date >= today) return 'O dia ainda não terminou.';
  if (pilot) return 'O dia tem batida de ensaio, que não entra no fechamento. A hora extra dele não pode ser definida aqui.';
  if (pending) return pending;
  if (!options.length) return 'A política não tem faixa que sirva para este tipo de dia. O tempo continua em conferência.';
  return null;
}

/**
 * Hora extra de cada dia da pessoa no mês aberto, com as opções que o servidor aceita.
 * Custo por leitura: uma prévia do banco do mês (escala, até ~200 batidas, pedidos do mês e políticas), o documento
 * de escolhas e o fechamento. Carregada ao abrir o registro da pessoa e depois de cada decisão, sem polling.
 */
export async function readOvertimeMonth(context: ServerUserContext, query: { competence: string; employeeUid: string },
  injected: Partial<Dependencies> = {}): Promise<OvertimeMonthView> {
  assertClosureAccess(context, 'read');
  const deps = { ...defaults, ...injected };
  // O escopo vem antes: a situação do fechamento passa a depender da organização da pessoa.
  const employee = await employeeInScope(deps, context, query.employeeUid);
  const closure = await readPersonClosureDays(deps, context.workspace_id, query.employeeUid, query.competence);
  // Com o mês dividido entre organizações, os dias ainda abertos continuam podendo ser decididos.
  const closed = closure.dates.every((date) => closure.lockedOn(date));
  const partlyClosed = !closed && closure.dates.some((date) => closure.lockedOn(date));
  const base = { enabled: overtimeDecisionEnabled(), competence: query.competence, closed, closureVersion: Number(closure.version ?? 0),
    revision: 0, canDecide: false, days: [] as OvertimeDayView[] };
  if (!base.enabled || closed) return base;
  const [raw, pilot, pending, stored] = await Promise.all([
    rawMonth(deps, context.workspace_id, query.competence, query.employeeUid),
    pilotDates(deps, context.workspace_id, query.competence, query.employeeUid),
    pendingRequestDates(deps.hrDb, context.workspace_id, query.competence, query.employeeUid),
    overtimeDecisionRef(deps.hrDb, context.workspace_id, query.competence, query.employeeUid).get(),
  ]);
  const document = stored.data() as OvertimeDecisionDocument | undefined;
  const today = businessToday(deps.now());
  const days: OvertimeDayView[] = [...raw.entries()].flatMap(([date, item]) => {
    const sourceMinutes = decidableOvertimeMinutes(item.day, item.policy);
    const decision = document?.days?.[date] ?? null;
    if (closure.lockedOn(date) || (!sourceMinutes && !decision) || !reachesDay(context, dayUnits(item, employee))) return [];
    const { options, suggestion } = overtimeOptions(item.day, item.policy);
    return [{ date, sourceMinutes, options, suggestion, decision,
      previous: sourceMinutes ? previousDecision(document, date, item, decision) : null,
      outdated: decision && sourceMinutes ? decisionProblem(item.day, item.policy, decision) : null,
      blockedReason: sourceMinutes ? blockedReason(date, today, pending(date), pilot.has(date), options) : null,
      basis: { workedMinutes: item.day.workedMinutes, referenceMinutes: item.day.referenceMinutes, deltaMinutes: item.day.deltaMinutes, toleranceApplied: item.day.toleranceApplied,
        breakMinutes: item.day.breakInfo?.pauses.length ? item.day.breakInfo.pauses.reduce((total, pause) => total + pause, 0) : null } }];
  });
  const visible = [...raw.values()].filter((item) => reachesDay(context, dayUnits(item, employee)));
  const decisions = document?.days ?? {};
  const lines = reviewLines(raw, decisions);
  const fingerprint = reviewFingerprint(lines, raw);
  let blockers = confirmationBlockers(raw, decisions, { ended: competenceEnded(query.competence, deps.now().toISOString()), pilot });
  const seen = new Set(visible.map((item) => item.day.date));
  // A confirmação vale para o mês inteiro: quem não vê todos os dias não confirma, nem recebe datas ou totais deles.
  const partial = visible.length !== raw.size;
  if (partial) blockers = ['Há dias de unidades que você não acessa.'];
  else if (partlyClosed) blockers = ['Parte do mês já está fechada em outra organização.'];
  const undecided = undecidedOvertime(raw.values(), decisions, (date) => pilot.has(date) || closure.lockedOn(date)).map((entry) => {
    const item = raw.get(entry.date)!;
    const destinations = (['payroll', 'time_bank'] as const).filter((destination) => batchOption(item.day, item.policy, destination)
      && !blockedReason(entry.date, today, pending(entry.date), false, item.policy ? overtimeOptions(item.day, item.policy).options : []));
    return { ...entry, destinations };
  });
  const confirmation = document?.confirmation ?? null;
  const review: MonthReview = {
    lines: lines.filter((item) => seen.has(item.date)),
    days: visible.map((item) => ({ date: item.day.date,
      status: item.day.deltaMinutes !== null ? 'computed' as const : item.day.date >= today && !item.day.workedMinutes ? 'future' as const
        : !item.day.workedMinutes && item.day.kind !== 'workday' && !item.day.issues.includes('MISSING_DAY') && !item.day.issues.includes('ODD_MARKINGS') ? 'off' as const : 'unresolved' as const,
      workedMinutes: item.day.workedMinutes, plannedMinutes: item.day.plannedMinutes,
      referenceMinutes: item.day.referenceMinutes, deltaMinutes: item.day.deltaMinutes }))
      .sort((left, right) => left.date.localeCompare(right.date)),
    nightMinutes: visible.reduce((total, item) => total + item.day.nightMinutes, 0), partialAccess: partial,
    ...(visible.some((item) => item.day.nightSplit) ? { nightBonusMinutes: visible.reduce((total, item) => total + (item.day.nightBonusMinutes ?? 0), 0) } : {}),
    restReviews: visible.flatMap((item) => item.day.restReview ? [{ date: item.day.date, ...item.day.restReview }] : [])
      .sort((left, right) => left.date.localeCompare(right.date)),
    // Acesso parcial: só a política dos dias visíveis; nada calculado sobre os outros (carimbo, confirmação, totais).
    policies: await reviewPolicies(deps, new Map([...raw].filter(([date]) => seen.has(date)))),
    fingerprint: partial ? '' : fingerprint,
    confirmation: confirmation && !partial ? { by: confirmation.by, at: confirmation.at, current: confirmation.fingerprint === fingerprint } : null,
    confirmEnabled: bankReviewConfirmEnabled(), undecided: partial ? [] : undecided,
    openMinutes: partial ? 0 : openMinutes(lines), confirmBlockers: blockers,
  };
  return { ...base, revision: document?.revision ?? 0, canDecide: allowedToDecide(context, query.employeeUid), days, review };
}

/** As regras das políticas que o mês usa, para a etapa 2 mostrar a que foi aplicada. */
async function reviewPolicies(deps: Dependencies, raw: Map<string, RawDay>) {
  const used = [...new Map([...raw.values()].flatMap((item) => item.policy ? [[`${item.policy.id}:${item.policy.version}`, item.policy] as const] : [])).values()];
  const names = used.length ? await deps.mainDb.getAll(...used.map((policy) => deps.mainDb.collection('dp_overtimePolicies').doc(policy.id))) : [];
  return used.map((policy, index) => ({ id: policy.id, version: policy.version, name: String(names[index]?.get('name') ?? 'Política de hora extra'),
    validFrom: String(names[index]?.get('validFrom') ?? ''), categories: policy.categories, timeBank: policy.timeBank,
    dailyLimitMinutes: policy.dailyOvertimeLimitMinutes ?? null, weeklyLimitMinutes: policy.weeklyOvertimeLimitMinutes ?? null }));
}

/**
 * Atos do mês da pessoa. "Confirmar banco e extras" registra a revisão e não escolhe nada: com extra sem destino, é recusada
 * (decisão de 02/12/2026). "Pagar todas" ou "banco todas" grava de uma vez a escolha dos dias ainda sem destino, num único
 * ato do histórico. "Reabrir conferência" retira a confirmação e mantém as escolhas.
 */
export async function actOnBankReview(context: ServerUserContext, input: BankReviewInput, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'close');
  if (input.action === 'decideOvertimeBatch') {
    if (!overtimeDecisionEnabled()) throw fail('PTRP_OVERTIME_DECISION_PENDING', 'A escolha da hora extra por dia está desligada.', 'CONFLICT');
  } else if (!bankReviewConfirmEnabled()) throw fail('PTRP_BANK_REVIEW_PENDING', 'A confirmação de banco e extras está desligada.', 'CONFLICT');
  if (!allowedToDecide(context, input.employeeUid)) throw fail('PTRP_BANK_REVIEW_FORBIDDEN', 'Sem permissão para confirmar o banco e as extras desta pessoa.', 'AUTHORIZATION');
  const deps = { ...defaults, ...injected };
  const employee = await employeeInScope(deps, context, input.employeeUid);
  const { competence } = input;
  const ref = overtimeDecisionRef(deps.hrDb, context.workspace_id, competence, input.employeeUid);
  const closureLock = await personClosureLock(deps, context.workspace_id, input.employeeUid, competence);
  const requestHash = sha256([input.action, input.employeeUid, competence, input.action === 'confirmBankReview' ? input.fingerprint
    : input.action === 'decideOvertimeBatch' ? [input.destination, input.reason] : null]);
  const settled = (closed: boolean, current: OvertimeDecisionDocument | undefined) => {
    const replay = current?.history.find((act) => act.operationId === input.operationId);
    if (replay) {
      if (replay.requestHash !== requestHash) throw fail('PTRP_OVERTIME_OPERATION_CONFLICT', 'Esta operação já foi usada com outros dados.', 'CONFLICT');
      return { revision: current!.revision, approved: replay.approved?.length ?? 0 };
    }
    if (closed) throw fail('PTRP_OVERTIME_CLOSED', 'O mês está fechado. Reabra a competência para mudar a conferência.', 'CONFLICT');
    if ((current?.revision ?? 0) !== input.expectedRevision) throw fail('PTRP_OVERTIME_REVISION_CONFLICT', 'Outra pessoa mudou este mês. Atualize e confira.', 'CONFLICT');
    return null;
  };
  const [closureBefore, documentBefore] = await deps.hrDb.getAll(closureLock.ref, ref);
  const lockedMonth = (snapshot: Parameters<typeof closureLock.stateOf>[0]) => input.action === 'decideOvertimeBatch'
    // O lote vale para os dias abertos: só é recusado inteiro quando o mês todo está fechado.
    ? monthDates(competence).every((date) => closureLock.lockedOn(snapshot, date)) : closureLock.stateOf(snapshot).closed;
  const done = settled(lockedMonth(closureBefore), documentBefore.data() as OvertimeDecisionDocument | undefined);
  const state = await readCompetenceClosure(context, competence, deps);
  if (state.truncated || !state.people.some((person) => person.uid === input.employeeUid)) {
    throw fail('PTRP_OVERTIME_SUBJECT_INVALID', 'Pessoa fora da equipe deste mês.', 'NOT_FOUND');
  }
  const [raw, pilot, pending] = await Promise.all([
    rawMonth(deps, context.workspace_id, competence, input.employeeUid),
    pilotDates(deps, context.workspace_id, competence, input.employeeUid),
    pendingRequestDates(deps.hrDb, context.workspace_id, competence, input.employeeUid),
  ]);
  const unitIds = [...new Set([...raw.values()].flatMap((item) => dayUnits(item, employee)))].sort();
  // Todos os dias do mês precisam estar ao alcance de quem confirma, também na repetição.
  if (![...raw.values()].every((item) => reachesDay(context, dayUnits(item, employee)))) {
    throw fail('PTRP_BANK_REVIEW_FORBIDDEN', 'Você não tem acesso a todas as unidades deste mês.', 'AUTHORIZATION');
  }
  await assertTimeCoverage(context, unitIds);
  if (done) return done;
  const at = deps.now().toISOString();
  const current = documentBefore.data() as OvertimeDecisionDocument | undefined;
  const decisions: OvertimeDecisions = { ...(current?.days ?? {}) };
  let approved: OvertimeDecision[] = [];
  let confirmation: OvertimeDecisionDocument['confirmation'] = null;
  if (input.action === 'confirmBankReview') {
    if (reviewFingerprint(reviewLines(raw, decisions), raw) !== input.fingerprint) {
      throw fail('PTRP_BANK_REVIEW_CHANGED', 'Os lançamentos mudaram desde a leitura. Atualize e confira.', 'CONFLICT');
    }
    const blockers = confirmationBlockers(raw, decisions, { ended: competenceEnded(competence, at), pilot });
    if (blockers.length) throw fail('PTRP_BANK_REVIEW_BLOCKED', blockers.join(' '), 'CONFLICT');
    confirmation = { by: context.decoded.uid, at, fingerprint: reviewFingerprint(reviewLines(raw, decisions), raw), policies: policyKeys(raw) };
  } else if (input.action === 'decideOvertimeBatch') {
    const today = businessToday(deps.now());
    approved = undecidedOvertime(raw.values(), decisions, (date) => pilot.has(date) || closureLock.lockedOn(closureBefore, date)).flatMap(({ date }) => {
      const item = raw.get(date)!;
      const option = batchOption(item.day, item.policy, input.destination);
      if (!option || blockedReason(date, today, pending(date), false, overtimeOptions(item.day, item.policy).options)) return [];
      return [approvalOf(item, decidableOvertimeMinutes(item.day, item.policy), option, input.reason, context.decoded.uid, at)];
    });
    if (!approved.length) throw fail('PTRP_OVERTIME_BATCH_EMPTY', 'Nenhum dia pendente aceita esse destino agora.', 'CONFLICT');
    for (const decision of approved) decisions[decision.date] = decision;
    confirmation = current?.confirmation ?? null;
  } else if (!current?.confirmation) throw fail('PTRP_BANK_REVIEW_NOT_FOUND', 'Não há confirmação neste mês.', 'NOT_FOUND');
  return deps.hrDb.runTransaction(async (tx) => {
    const [closure, snapshot] = await tx.getAll(closureLock.ref, ref);
    const latest = snapshot.data() as OvertimeDecisionDocument | undefined;
    const repeated = settled(lockedMonth(closure) || approved.some((decision) => closureLock.lockedOn(closure, decision.date)), latest);
    if (repeated) return repeated;
    if ((latest?.history.length ?? 0) >= HISTORY_LIMIT) throw fail('PTRP_OVERTIME_HISTORY_LIMIT', 'Há alterações demais neste mês. Fale com o desenvolvimento.', 'CONFLICT');
    const record: OvertimeDecisionDocument = {
      schemaVersion: 1, workspaceId: context.workspace_id, competence, employeeUid: input.employeeUid,
      unitIds: [...new Set([...(latest?.unitIds ?? []), ...unitIds])].sort(),
      actorUids: [...new Set([...(latest?.actorUids ?? []), context.decoded.uid])].sort(),
      revision: (latest?.revision ?? 0) + 1, days: decisions, confirmation,
      history: [...(latest?.history ?? []), { operationId: input.operationId, requestHash,
        action: input.action === 'confirmBankReview' ? 'confirmed' : input.action === 'decideOvertimeBatch' ? 'decided' : 'unconfirmed', date: competence, by: context.decoded.uid, at, decision: null,
        ...(approved.length ? { approved } : {}) }],
      updatedAt: at,
    };
    tx.set(ref, record);
    return { revision: record.revision, approved: approved.length };
  });
}

/** Grava ou desfaz a escolha de um dia do mês aberto. As opções e o tempo extra são recalculados no servidor. */
export async function actOnOvertimeDecision(context: ServerUserContext, input: OvertimeDecisionInput | OvertimeRevokeInput,
  injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'close');
  if (!overtimeDecisionEnabled()) throw fail('PTRP_OVERTIME_DECISION_PENDING', 'A escolha da hora extra por dia está desligada.', 'CONFLICT');
  if (!allowedToDecide(context, input.employeeUid)) throw fail('PTRP_OVERTIME_DECISION_FORBIDDEN', 'Sem permissão para definir a hora extra desta pessoa.', 'AUTHORIZATION');
  const deps = { ...defaults, ...injected };
  const user = await employeeInScope(deps, context, input.employeeUid);
  const competence = input.date.slice(0, 7);
  const ref = overtimeDecisionRef(deps.hrDb, context.workspace_id, competence, input.employeeUid);
  const closureLock = await personClosureLock(deps, context.workspace_id, input.employeeUid, input.date);
  const requestHash = sha256(input.action === 'decideOvertime'
    ? [input.action, input.employeeUid, input.date, input.sourceMinutes, input.parts, input.reason]
    : [input.action, input.employeeUid, input.date]);
  /** Repetição devolve o que foi gravado; mês fechado e revisão velha são recusados. */
  const settled = (closed: boolean, current: OvertimeDecisionDocument | undefined) => {
    const replay = current?.history.find((act) => act.operationId === input.operationId);
    if (replay) {
      if (replay.requestHash !== requestHash) throw fail('PTRP_OVERTIME_OPERATION_CONFLICT', 'Esta operação já foi usada com outros dados.', 'CONFLICT');
      return { revision: current!.revision, decision: replay.decision };
    }
    if (closed) throw fail('PTRP_OVERTIME_CLOSED', 'O mês está fechado. Reabra a competência para mudar a hora extra.', 'CONFLICT');
    if ((current?.revision ?? 0) !== input.expectedRevision) throw fail('PTRP_OVERTIME_REVISION_CONFLICT', 'Outra pessoa mudou a hora extra deste mês. Atualize e confira.', 'CONFLICT');
    return null;
  };
  // Conferido antes das leituras pesadas e de novo dentro da transação.
  const [closureBefore, documentBefore] = await deps.hrDb.getAll(closureLock.ref, ref);
  const done = settled(closureLock.stateOf(closureBefore).closed, documentBefore.data() as OvertimeDecisionDocument | undefined);
  if (done) {
    // A repetição também respeita o acesso às unidades já registradas.
    if (!reachesDay(context, (documentBefore.get('unitIds') as string[]) ?? [])) throw fail('PTRP_OVERTIME_DECISION_FORBIDDEN', 'Você não tem acesso a todas as unidades deste dia.', 'AUTHORIZATION');
    await assertTimeCoverage(context, (documentBefore.get('unitIds') as string[]) ?? []);
    return done;
  }
  const state = await readCompetenceClosure(context, competence, deps);
  if (state.truncated || !state.people.some((person) => person.uid === input.employeeUid)) {
    throw fail('PTRP_OVERTIME_SUBJECT_INVALID', 'Pessoa fora da equipe deste mês.', 'NOT_FOUND');
  }
  const [raw, pilot, pending] = await Promise.all([
    rawMonth(deps, context.workspace_id, competence, input.employeeUid),
    pilotDates(deps, context.workspace_id, competence, input.employeeUid),
    pendingRequestDates(deps.hrDb, context.workspace_id, competence, input.employeeUid),
  ]);
  const item = raw.get(input.date);
  const unitIds = dayUnits(item, user);
  if (!reachesDay(context, unitIds)) {
    throw fail('PTRP_OVERTIME_DECISION_FORBIDDEN', 'Você não tem acesso a todas as unidades deste dia.', 'AUTHORIZATION');
  }
  await assertTimeCoverage(context, unitIds);
  const at = deps.now().toISOString();
  let decision: OvertimeDecision | null = null;
  if (input.action === 'decideOvertime') {
    if (!item || !item.policy) throw fail('PTRP_OVERTIME_DAY_CHANGED', 'O dia mudou desde a leitura. Atualize e confira.', 'CONFLICT');
    const blocked = blockedReason(input.date, businessToday(deps.now()), pending(input.date), pilot.has(input.date), overtimeOptions(item.day, item.policy).options);
    if (blocked) throw fail('PTRP_OVERTIME_DAY_BLOCKED', blocked, 'CONFLICT');
    if (decidableOvertimeMinutes(item.day, item.policy) !== input.sourceMinutes) throw fail('PTRP_OVERTIME_DAY_CHANGED', 'O tempo extra do dia mudou desde a leitura. Atualize e confira.', 'CONFLICT');
    decision = { date: input.date, sourceMinutes: input.sourceMinutes, policy: { id: item.policy.id, version: item.policy.version },
      parts: input.parts, reason: input.reason, decidedBy: context.decoded.uid, decidedAt: at };
    const problem = decisionProblem(item.day, item.policy, decision);
    if (problem) throw fail('PTRP_OVERTIME_DECISION_INVALID', problem, 'VALIDATION');
  }
  return deps.hrDb.runTransaction(async (tx) => {
    // O fechamento lê as escolhas e grava este documento na mesma transação dele: as duas escritas não se cruzam.
    const [closure, snapshot] = await tx.getAll(closureLock.ref, ref);
    const current = snapshot.data() as OvertimeDecisionDocument | undefined;
    const repeated = settled(closureLock.stateOf(closure).closed, current);
    if (repeated) return repeated;
    if ((current?.history.length ?? 0) >= HISTORY_LIMIT) throw fail('PTRP_OVERTIME_HISTORY_LIMIT', 'Há alterações demais neste mês. Fale com o desenvolvimento.', 'CONFLICT');
    const days = { ...(current?.days ?? {}) };
    if (decision) days[input.date] = decision;
    else {
      if (!days[input.date]) throw fail('PTRP_OVERTIME_DECISION_NOT_FOUND', 'Não há escolha gravada neste dia.', 'NOT_FOUND');
      delete days[input.date];
    }
    const record: OvertimeDecisionDocument = {
      schemaVersion: 1, workspaceId: context.workspace_id, competence, employeeUid: input.employeeUid,
      unitIds: [...new Set([...(current?.unitIds ?? []), ...unitIds])].sort(),
      actorUids: [...new Set([...(current?.actorUids ?? []), context.decoded.uid])].sort(),
      revision: (current?.revision ?? 0) + 1, days, confirmation: current?.confirmation ?? null,
      history: [...(current?.history ?? []), { operationId: input.operationId, requestHash, action: decision ? 'decided' : 'revoked',
        date: input.date, by: context.decoded.uid, at, decision }],
      updatedAt: at,
    };
    tx.set(ref, record);
    return { revision: record.revision, decision };
  });
}
