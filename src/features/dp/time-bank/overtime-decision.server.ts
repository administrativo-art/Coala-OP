import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { businessToday } from '@/features/dp/rep-p/month-days';
import { assertClosureAccess, readCompetenceClosure } from '@/features/dp/time-adjustments/closure.server';
import { readRepPPilotMarkingsForBank } from '@/features/dp/rep-p/service.server';
import { competenceEnded, competenceRange, sha256 } from '@/features/dp/time-adjustments/closure-core';
import { canReview } from '@/features/dp/time-adjustments/service.server';
import { bankReviewConfirmEnabled, overtimeDecisionEnabled } from '@/features/dp/time-config/rollout.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUnit, canAccessUserByUnit, getLinkedUnitIds } from '@/lib/unit-access';

import { applyWeeklyOvertimeLimits, type BankDay, type BankPolicy } from './core';
import { applyOvertimeDecision, decidableOvertimeMinutes, decisionProblem, overtimeOptions, type MonthReview, type OvertimeDecisions, type OvertimeDayView, type OvertimeDecision, type OvertimeMonthView, type OvertimeOption } from './overtime-decision';
import { overtimeDecisionRef, type OvertimeDecisionDocument } from './overtime-decision-store.server';
import type { BankReviewInput, OvertimeDecisionInput, OvertimeRevokeInput } from '@/features/dp/time-adjustments/schemas';
import { computeBankMonth, pendingRequestDates } from './service.server';
import { personClosureLock, readPersonClosure } from '../time-adjustments/closure-lock.server';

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

type RawDay = { day: BankDay; policy: BankPolicy | null; unitIds: string[] };
/**
 * A prévia da tela soma as batidas de ensaio e o fechamento não: nesses dias a escolha valeria num cálculo e no
 * outro não, então ela fica indisponível.
 */
async function pilotDates(deps: Dependencies, workspaceId: string, competence: string, employeeUid: string) {
  const { start, end } = competenceRange(competence);
  const pilot = await readRepPPilotMarkingsForBank(workspaceId, employeeUid, start, end, { pilotDb: deps.hrDb });
  if (pilot.truncated) throw fail('PTRP_OVERTIME_INPUT_LIMIT', 'Há batidas de ensaio demais para conferir a hora extra com segurança.', 'CONFLICT');
  return new Set(pilot.markings.map((marking) => marking.workDate));
}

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

/** O que a confirmação aprovaria e o que a impede. */
function confirmationPlan(raw: Map<string, RawDay>, decisions: OvertimeDecisions, context: { today: string; ended: boolean;
  pending: (date: string) => string | null; pilot: Set<string> }) {
  const blockers: string[] = [];
  if (!context.ended) blockers.push('O mês ainda não terminou.');
  const outdated: string[] = [];
  const blocked: string[] = [];
  const approvals: Array<{ item: RawDay; sourceMinutes: number; option: OvertimeOption }> = [];
  for (const [date, item] of raw) {
    const sourceMinutes = decidableOvertimeMinutes(item.day, item.policy);
    const decision = decisions[date];
    if (decision && sourceMinutes && decisionProblem(item.day, item.policy, decision)) outdated.push(date);
    if (decision || !sourceMinutes || !item.day.lines.some((line) => line.reason === 'pending_approval')) continue;
    const { suggestion, options } = overtimeOptions(item.day, item.policy);
    if (blockedReason(date, context.today, context.pending(date), context.pilot.has(date), options) || !suggestion) blocked.push(date);
    else approvals.push({ item, sourceMinutes, option: suggestion });
  }
  const list = (dates: string[]) => dates.sort().map((date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`).join(', ');
  if (outdated.length) blockers.push(`Confira de novo a hora extra de ${list(outdated)}.`);
  if (blocked.length) blockers.push(`Há hora extra que não pode ser aprovada agora em ${list(blocked)}.`);
  return { approvals, blockers };
}

const approvalOf = (item: RawDay, sourceMinutes: number, option: OvertimeOption, by: string, at: string): OvertimeDecision => ({
  date: item.day.date, sourceMinutes, policy: { id: item.policy!.id, version: item.policy!.version },
  parts: [{ destination: option.destination, categoryId: option.categoryId, minutes: sourceMinutes }],
  reason: 'Aprovada na confirmação do banco e extras do mês.', decidedBy: by, decidedAt: at });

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

/** O mesmo cálculo da prévia, só com batidas oficiais e antes de qualquer escolha. */
async function rawMonth(deps: Dependencies, workspaceId: string, competence: string, employeeUid: string) {
  const days = new Map<string, RawDay>();
  const computed = await computeBankMonth(deps, workspaceId, competence, null, employeeUid,
    { officialOnly: true, onRawDay: (day, policy, unitIds) => days.set(day.date, { day, policy, unitIds }) });
  // O descanso de 11h depende de dois dias e entra depois de todos: aqui ele volta ao dia bruto, sem mexer na hora extra.
  for (const result of computed.days) {
    const item = days.get(result.date);
    const rest = result.lines.filter((line) => line.reason === 'rest_suppressed');
    if (!item || !rest.length && !result.restReview) continue;
    days.set(result.date, { ...item, day: { ...item.day, lines: [...item.day.lines, ...rest],
      ...(result.restReview ? { restReview: result.restReview } : {}) } });
  }
  return days;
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
  const closure = await readPersonClosure(deps, context.workspace_id, query.employeeUid, query.competence);
  const closed = closure.closed;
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
    if ((!sourceMinutes && !decision) || !reachesDay(context, dayUnits(item, employee))) return [];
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
  const plan = confirmationPlan(raw, decisions, { today, ended: competenceEnded(query.competence, deps.now().toISOString()), pending, pilot });
  const seen = new Set(visible.map((item) => item.day.date));
  // A confirmação vale para o mês inteiro: quem não vê todos os dias não confirma, nem recebe datas ou totais deles.
  const partial = visible.length !== raw.size;
  if (partial) plan.blockers.splice(0, plan.blockers.length, 'Há dias de unidades que você não acessa.');
  const approvals = partial ? [] : plan.approvals;
  // O resultado depois de aprovar: o teto semanal pode mandar parte para conferência.
  const approved = approvals.map(({ item, sourceMinutes, option }) => approvalOf(item, sourceMinutes, option, context.decoded.uid, deps.now().toISOString()));
  const after = reviewLines(raw, { ...decisions, ...Object.fromEntries(approved.map((decision) => [decision.date, decision])) });
  const confirmation = document?.confirmation ?? null;
  const review: MonthReview = {
    lines: lines.filter((item) => seen.has(item.date)),
    nightMinutes: visible.reduce((total, item) => total + item.day.nightMinutes, 0), partialAccess: partial,
    ...(visible.some((item) => item.day.nightSplit) ? { nightBonusMinutes: visible.reduce((total, item) => total + (item.day.nightBonusMinutes ?? 0), 0) } : {}),
    restReviews: visible.flatMap((item) => item.day.restReview ? [{ date: item.day.date, ...item.day.restReview }] : [])
      .sort((left, right) => left.date.localeCompare(right.date)),
    // Acesso parcial: só a política dos dias visíveis; nada calculado sobre os outros (carimbo, confirmação, totais).
    policies: await reviewPolicies(deps, new Map([...raw].filter(([date]) => seen.has(date)))),
    fingerprint: partial ? '' : fingerprint,
    confirmation: confirmation && !partial ? { by: confirmation.by, at: confirmation.at, current: confirmation.fingerprint === fingerprint } : null,
    confirmEnabled: bankReviewConfirmEnabled(), toApprove: approvals.length,
    toApproveMinutes: approvals.reduce((total, item) => total + item.sourceMinutes, 0),
    openMinutesAfter: partial ? 0 : openMinutes(after), confirmBlockers: plan.blockers,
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
 * "Confirmar banco e extras" (decisão de 25/11/2026): registra a revisão do mês da pessoa e aprova, na faixa sugerida,
 * as extras que ainda pediam aprovação. As aprovações usam as mesmas escolhas por dia, num único ato do histórico.
 * Não cria bloqueio de fechamento. "Reabrir conferência" retira a confirmação e mantém as escolhas.
 */
export async function actOnBankReview(context: ServerUserContext, input: BankReviewInput, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'close');
  if (!bankReviewConfirmEnabled()) throw fail('PTRP_BANK_REVIEW_PENDING', 'A confirmação de banco e extras está desligada.', 'CONFLICT');
  if (!allowedToDecide(context, input.employeeUid)) throw fail('PTRP_BANK_REVIEW_FORBIDDEN', 'Sem permissão para confirmar o banco e as extras desta pessoa.', 'AUTHORIZATION');
  const deps = { ...defaults, ...injected };
  const employee = await employeeInScope(deps, context, input.employeeUid);
  const { competence } = input;
  const ref = overtimeDecisionRef(deps.hrDb, context.workspace_id, competence, input.employeeUid);
  const closureLock = await personClosureLock(deps, context.workspace_id, input.employeeUid, competence);
  const requestHash = sha256([input.action, input.employeeUid, competence, input.action === 'confirmBankReview' ? input.fingerprint : null]);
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
  const done = settled(closureLock.stateOf(closureBefore).closed, documentBefore.data() as OvertimeDecisionDocument | undefined);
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
    const plan = confirmationPlan(raw, decisions, { today: businessToday(deps.now()), ended: competenceEnded(competence, at), pending, pilot });
    if (plan.blockers.length) throw fail('PTRP_BANK_REVIEW_BLOCKED', plan.blockers.join(' '), 'CONFLICT');
    approved = plan.approvals.map(({ item, sourceMinutes, option }) => approvalOf(item, sourceMinutes, option, context.decoded.uid, at));
    for (const decision of approved) decisions[decision.date] = decision;
    confirmation = { by: context.decoded.uid, at, fingerprint: reviewFingerprint(reviewLines(raw, decisions), raw), policies: policyKeys(raw) };
  } else if (!current?.confirmation) throw fail('PTRP_BANK_REVIEW_NOT_FOUND', 'Não há confirmação neste mês.', 'NOT_FOUND');
  return deps.hrDb.runTransaction(async (tx) => {
    const [closure, snapshot] = await tx.getAll(closureLock.ref, ref);
    const latest = snapshot.data() as OvertimeDecisionDocument | undefined;
    const repeated = settled(closureLock.stateOf(closure).closed, latest);
    if (repeated) return repeated;
    if ((latest?.history.length ?? 0) >= HISTORY_LIMIT) throw fail('PTRP_OVERTIME_HISTORY_LIMIT', 'Há alterações demais neste mês. Fale com o desenvolvimento.', 'CONFLICT');
    const record: OvertimeDecisionDocument = {
      schemaVersion: 1, workspaceId: context.workspace_id, competence, employeeUid: input.employeeUid,
      unitIds: [...new Set([...(latest?.unitIds ?? []), ...unitIds])].sort(),
      actorUids: [...new Set([...(latest?.actorUids ?? []), context.decoded.uid])].sort(),
      revision: (latest?.revision ?? 0) + 1, days: decisions, confirmation,
      history: [...(latest?.history ?? []), { operationId: input.operationId, requestHash,
        action: input.action === 'confirmBankReview' ? 'confirmed' : 'unconfirmed', date: competence, by: context.decoded.uid, at, decision: null,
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
