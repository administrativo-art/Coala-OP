import 'server-only';

import { Timestamp, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';

import type { ServerUserContext } from '@/lib/auth-server';
import { canAccessUnit } from '@/lib/unit-access';

import { confirmedGoalBonusCents, goalBonusCompetenceWindow, goalBonusParticipantId,
  type GoalBonusPeriod, type GoalBonusReference, type GoalBonusUnavailableReason } from './goal-bonus';
import type { RegionalPayrollCycle } from './model';
import { payrollSemanticHash } from './semantic-hash';

const PERIOD_LIMIT = 60;
const PARTICIPATION_LIMIT = 20;
const EVENT_LIMIT = 10;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,180}$/.test(value);
const formatDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem', year: 'numeric', month: '2-digit', day: '2-digit' });
const timestampKey = (stamp: Timestamp | undefined) => stamp ? `${stamp.seconds}:${stamp.nanoseconds}` : null;
const after = (left: Timestamp, right: Timestamp) => left.seconds > right.seconds
  || left.seconds === right.seconds && left.nanoseconds > right.nanoseconds;
const timestampAt = (doc: DocumentSnapshot, path: string): Timestamp | undefined => {
  const value: unknown = doc.get(path);
  return value instanceof Timestamp ? value : undefined;
};

type Subject = { uid: string; employeeId: string };
type Dependencies = { mainDb: Firestore; hrDb: Firestore };
type PeriodScope = { kioskId: string; unitId: string; unitName: string | null;
  event: DocumentSnapshot; stamp: Timestamp; status: GoalBonusPeriod['status'] };

function workspaceCompatible(doc: DocumentSnapshot, workspaceId: string) {
  return ['workspaceId', 'workspace_id'].every((field) => doc.get(field) === undefined || doc.get(field) === workspaceId);
}

/** The status service writes the audit event and the period in the same commit. */
async function provePeriodScope(tx: Transaction, db: Firestore, actor: ServerUserContext, period: DocumentSnapshot): Promise<PeriodScope | null> {
  const kioskId: unknown = period.get('kioskId'), status: unknown = period.get('status');
  if (!id(kioskId) || !workspaceCompatible(period, actor.workspace_id)) return null;
  const action = status === 'closed' ? 'goal_period_closed' : status === 'cancelled' ? 'goal_period_cancelled'
    : status === 'active' ? 'goal_period_reopened' : null;
  const stamp = timestampAt(period, status === 'active' ? 'updatedAt' : 'closedAt');
  if (!action || !stamp || !period.updateTime) return null;
  const [eventPage, kiosk, units] = await Promise.all([
    tx.get(db.collection('actionLogs').where('workspace_id', '==', actor.workspace_id)
      .where('module', '==', 'goals').where('action', '==', action)
      .where('metadata.period_id', '==', period.id).where('timestamp', '==', stamp).select(
      'workspace_id', 'user_id', 'module', 'action', 'metadata.period_id', 'metadata.kiosk_id', 'ttl').limit(EVENT_LIMIT + 1)),
    tx.get(db.collection('kiosks').doc(kioskId)),
    tx.get(db.collection('dp_units').where('externalId', '==', kioskId).limit(2)),
  ]);
  const events = eventPage.docs.filter((event) => event.get('module') === 'goals' && event.get('action') === action
    && event.get('metadata.period_id') === period.id && event.get('metadata.kiosk_id') === kioskId
    && event.createTime.isEqual(period.updateTime!)
    && event.updateTime.isEqual(event.createTime)
    && (status === 'active' || event.get('user_id') === period.get('closedBy')));
  const event = events[0], unit = units.docs[0];
  const ttl = event && timestampAt(event, 'ttl');
  if (eventPage.size > EVENT_LIMIT || events.length !== 1 || event.get('workspace_id') !== actor.workspace_id
    || !ttl || ttl.toMillis() <= period.readTime.toMillis() || units.size !== 1 || !kiosk.exists
    || !workspaceCompatible(kiosk, actor.workspace_id) || !workspaceCompatible(unit, actor.workspace_id)
    || !id(unit.id) || unit.get('externalSource') !== 'kiosk' || unit.get('isArchived') === true
    || kiosk.get('pdvLinkManagedByUnitId') !== unit.id
    || !kiosk.updateTime || after(kiosk.updateTime, event.createTime) || after(unit.updateTime, event.createTime)
    || !canAccessUnit(actor.userDoc, unit.id, { isDefaultAdmin: actor.isDefaultAdmin })) return null;
  const name: unknown = unit.get('name');
  return { kioskId, unitId: unit.id, unitName: typeof name === 'string' ? name.slice(0, 120) : null,
    event, stamp, status: status === 'active' ? 'reopened' : status === 'cancelled' ? 'cancelled' : 'unconfirmed' };
}

function personPeriod(period: DocumentSnapshot, subject: Subject, scope: PeriodScope, competence: string): GoalBonusPeriod | null {
  const start = timestampAt(period, 'startDate'), end = timestampAt(period, 'endDate');
  if (!start || !end) return null;
  const startDate = formatDate.format(start.toDate()), endDate = formatDate.format(end.toDate());
  if (!startDate.startsWith(`${competence}-`) || endDate < startDate) return null;

  const bonus = period.get('closureSnapshot.bonus') as { version?: unknown; source?: unknown; methodId?: unknown; participants?: unknown } | undefined;
  const methodId = scope.status === 'unconfirmed' && id(bonus?.methodId)
    && timestampAt(period, 'closureSnapshot.capturedAt')?.isEqual(scope.stamp)
    && timestampAt(period, 'closureSnapshot.bonus.capturedAt')?.isEqual(scope.stamp) ? bonus.methodId : null;
  const cents = methodId ? confirmedGoalBonusCents(bonus, subject.uid) : null;
  const verified = cents !== null;
  return { periodId: period.id, unitId: scope.unitId, unitName: scope.unitName, startDate, endDate,
    status: verified ? 'verified' : scope.status, amountCents: verified ? cents : null,
    provenance: { kioskId: scope.kioskId, eventId: scope.event.id, closedAt: scope.status === 'reopened' ? null : scope.stamp.toDate().toISOString(),
      revision: timestampKey(period.updateTime)!, methodId: verified ? methodId : null,
      snapshotVersion: verified ? 1 : null, source: verified ? 'closure' : null } };
}

function reference(cycle: RegionalPayrollCycle, subject: Subject, periods: GoalBonusPeriod[],
  reason: GoalBonusUnavailableReason | null, candidates: ReadonlyArray<readonly [string, string | null]> = []): GoalBonusReference {
  const total = periods.reduce((sum, period) => sum + (period.amountCents ?? 0), 0);
  const unavailable = reason ?? (Number.isSafeInteger(total) ? null : 'unconfirmed_period');
  const content = { competence: cycle.competence, periods, reason: unavailable, totalCents: unavailable === null ? total : null };
  return { ...content, hash: payrollSemanticHash({ workspaceId: cycle.workspaceId,
    subjectKeys: [`main.users:${subject.uid}`, `hr.employees:${subject.employeeId}`], ...content, candidates }) };
}

/** One bounded month scan covers frozen participants even after removal from employeeGoals. */
export async function readPayrollGoalBonuses(deps: Dependencies, actor: ServerUserContext, cycle: RegionalPayrollCycle,
  subjects: readonly Subject[], hrTransaction?: Transaction): Promise<GoalBonusReference[]> {
  if (!subjects.length) return [];
  const valid = (person: Subject) => id(person.uid) && id(person.employeeId)
    && cycle.workspaceId === actor.workspace_id && cycle.subjectKeys.includes(`main.users:${person.uid}`);
  const eligible = [...new Map(subjects.filter(valid).map((person) => [person.employeeId, person])).values()];
  const employees = eligible.length ? await (hrTransaction ?? deps.hrDb).getAll(
    ...eligible.map(({ employeeId }) => deps.hrDb.collection('employees').doc(employeeId)),
    { fieldMask: ['auth_uid', 'workspaceId', 'workspace_id'] }) : [];
  const employeeMap = new Map(employees.map((doc) => [doc.id, doc]));
  const [start, end] = goalBonusCompetenceWindow(cycle.competence);
  const db = deps.mainDb;
  return db.runTransaction(async (tx) => {
    const uids = [...new Set(eligible.map(({ uid }) => uid))];
    const users = uids.length ? await tx.getAll(...uids.map((uid) => db.collection('users').doc(uid)),
      { fieldMask: ['hrEmployeeId', 'workspaceId', 'workspace_id'] }) : [];
    const userMap = new Map(users.map((doc) => [doc.id, doc]));
    const linked = (subject: Subject) => {
      const user = userMap.get(subject.uid), employee = employeeMap.get(subject.employeeId);
      return valid(subject) && user?.exists && employee?.exists && workspaceCompatible(user, cycle.workspaceId)
        && workspaceCompatible(employee, cycle.workspaceId) && user.get('hrEmployeeId') === employee.id
        && employee.get('auth_uid') === user.id;
    };
    if (!subjects.some(linked)) return subjects.map((subject) => reference(cycle, subject, [], 'identity_unproven'));
    const page = await tx.get(db.collection('goalPeriods').where('startDate', '>=', start).where('startDate', '<', end)
      .select('kioskId', 'workspaceId', 'workspace_id', 'status', 'startDate', 'endDate', 'closedAt', 'closedBy', 'updatedAt',
        'closureSnapshot.capturedAt', 'closureSnapshot.bonus.version', 'closureSnapshot.bonus.source',
        'closureSnapshot.bonus.methodId', 'closureSnapshot.bonus.capturedAt', 'closureSnapshot.bonus.participants')
      .limit(PERIOD_LIMIT + 1));
    if (page.size > PERIOD_LIMIT) return subjects.map((subject) => reference(cycle, subject, [], linked(subject) ? 'period_limit' : 'identity_unproven'));

    const scopes = new Map<string, Promise<PeriodScope | null>>();
    const resolvePerson = async (subject: Subject) => {
      if (!linked(subject)) return reference(cycle, subject, [], 'identity_unproven');
      const matched = new Set(page.docs.filter((period) => {
        const participants: unknown = period.get('closureSnapshot.bonus.participants');
        return Array.isArray(participants) && participants.some((participant: unknown) => goalBonusParticipantId(participant) === subject.uid);
      }).map((period) => period.id));
      // Current assignments only locate periods with missing person evidence. They never supply a value.
      const otherIds = page.docs.filter((period) => !matched.has(period.id)).map((period) => period.id);
      const memberships = new Map<string, Set<unknown>>();
      for (let index = 0; index < otherIds.length; index += 30) {
        const found = await tx.get(db.collection('employeeGoals').where('employeeId', '==', subject.uid)
          .where('periodId', 'in', otherIds.slice(index, index + 30)).select('periodId', 'kioskId').limit(PARTICIPATION_LIMIT + 1));
        if (found.size > PARTICIPATION_LIMIT) return reference(cycle, subject, [], 'participation_limit');
        for (const doc of found.docs) {
          const periodId = String(doc.get('periodId')), kiosks = memberships.get(periodId) ?? new Set<unknown>();
          kiosks.add(doc.get('kioskId'));
          memberships.set(periodId, kiosks);
        }
      }

      const candidates = page.docs.filter((period) => matched.has(period.id) || memberships.has(period.id))
        .sort((a, b) => a.id.localeCompare(b.id));
      if (!candidates.length) return reference(cycle, subject, [], 'no_reference');
      const projections = await Promise.all(candidates.map(async (period) => {
        const memberKiosks = memberships.get(period.id);
        if (memberKiosks && (memberKiosks.size !== 1 || !memberKiosks.has(period.get('kioskId')))) return null;
        let proof = scopes.get(period.id);
        if (!proof) {
          proof = provePeriodScope(tx, db, actor, period);
          scopes.set(period.id, proof);
        }
        const scope = await proof;
        return scope && personPeriod(period, subject, scope, cycle.competence);
      }));
      const periods = projections.filter((period): period is GoalBonusPeriod => period !== null);
      const reason = periods.length !== candidates.length ? 'scope_unproven'
        : periods.some((period) => period.status !== 'verified') ? 'unconfirmed_period' : null;
      return reference(cycle, subject, periods, reason, candidates.map((period) => [period.id, timestampKey(period.updateTime)] as const));
    };
    const result: GoalBonusReference[] = [];
    for (let index = 0; index < subjects.length; index += 20) {
      result.push(...await Promise.all(subjects.slice(index, index + 20).map(resolvePerson)));
    }
    return result;
  }, { readOnly: true });
}
