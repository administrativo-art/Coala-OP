import assert from 'node:assert/strict';
import test from 'node:test';
import { serverModuleLoader } from '../helpers/load-server-module';

type Row = Record<string, unknown>;

/** Banco em memória com só o que a rotina usa: filtros, ordenação por data, leitura e criação por ID. */
function memoryDb(collections: Record<string, Map<string, Row>>) {
  const of = (name: string) => (collections[name] ??= new Map());
  const snapshot = (name: string, id: string) => {
    const value = of(name).get(id);
    return { id, exists: value !== undefined, data: () => value, get: (field: string) => value?.[field], ref: reference(name, id) };
  };
  const reference = (name: string, id: string): { name: string; id: string; get: () => Promise<unknown> } =>
    ({ name, id, get: async () => snapshot(name, id) });
  const query = (name: string, filters: Array<[string, string, unknown]> = []) => ({
    doc: (id: string) => reference(name, id),
    add: async (value: Row) => { of(name).set(`added-${of(name).size}`, value); },
    where: (field: string, op: string, value: unknown) => query(name, [...filters, [field, op, value]]),
    orderBy: () => query(name, filters),
    limit: () => query(name, filters),
    get: async () => {
      const docs = [...of(name)].filter(([, row]) => filters.every(([field, op, value]) => op === '==' ? row[field] === value
        : op === '>=' ? String(row[field]) >= String(value) : String(row[field]) <= String(value)))
        .map(([id]) => snapshot(name, id));
      return { size: docs.length, docs };
    },
  });
  return {
    collection: (name: string) => query(name),
    runTransaction: async <T>(run: (tx: unknown) => Promise<T>) => run({
      get: (ref: { get: () => Promise<unknown> }) => ref.get(),
      create: (ref: { name: string; id: string }, value: Row) => { of(ref.name).set(ref.id, value); },
      set: (ref: { name: string; id: string }, value: Row) => { of(ref.name).set(ref.id, value); },
      update: (ref: { name: string; id: string }, value: Row) => { of(ref.name).set(ref.id, { ...of(ref.name).get(ref.id), ...value }); },
    }),
  };
}

const missingDay = (date: string) => ({ date, incidents: ['missing'], absence: null, shift: null, markings: [], breakMinutes: null, workedMinutes: 0 });

async function runJob(options: { participants: string; now: string; shifts: Array<{ userId: string; date: string }>;
  requests?: Array<{ uid: string; date: string }>; failingSchedule?: string }) {
  const main: Record<string, Map<string, Row>> = {
    dp_schedules: new Map([['november', { year: 2026, month: 11 }], ['december', { year: 2026, month: 12 }]]),
    users: new Map(['tester', 'outsider'].map((uid) => [uid, { isActive: true }])),
  };
  const hr: Record<string, Map<string, Row>> = { dp_timeReviewRequests: new Map((options.requests ?? []).map((item) =>
    [`${item.uid}-${item.date}`, { workspaceId: 'coala', employeeUid: item.uid, date: item.date, status: 'open', origin: 'dp' }])) };
  const pushes: string[] = [], evaluated: string[] = [];
  const stubs: Record<string, unknown> = {
    '@/lib/firebase-admin': { dbAdmin: memoryDb(main) }, '@/lib/firebase-rh-admin': { hrDbAdmin: memoryDb(hr) },
    '@/lib/dp-schedule-publication': { hasPublishedScheduleVersion: () => true },
    '@/features/dp/schedules/official-revision.server': { readOfficialScheduleShifts: async ({ scheduleId }: { scheduleId: string }) => {
      if (scheduleId === options.failingSchedule) throw new Error('DP_OFFICIAL_REVISION_INCOMPLETE');
      return { shifts: options.shifts.filter((shift) => shift.date.slice(5, 7) === (scheduleId === 'november' ? '11' : '12'))
        .map((shift) => ({ ...shift, type: 'work', startTime: '08:00', endTime: '14:00', unitId: null })) };
    } },
    '@/features/dp/rep-p/time-recording-month.server': { readPersonMonthDays: async ({ uid, month }: { uid: string; month: string }) => {
      evaluated.push(uid);
      return { adjustments: [], monthDays: { days: options.shifts.filter((shift) => shift.userId === uid && shift.date.startsWith(month))
        .map((shift) => missingDay(shift.date)) } };
    } },
    '@/features/dp/rep-p/month-days': { businessToday: (now: Date) => now.toISOString().slice(0, 10), DAY_ALGORITHM_VERSION: 1 },
    '@/features/dp/rep-p/time-zones': { isBrazilTimeZone: () => false },
    '@/features/dp/rep-p/employee-time-access.server': {}, '@/features/dp/absences/coverage/service.server': {},
    '@/lib/unit-access': {}, '@/lib/observability/reporter': { reportSystemError: () => {} },
    '@/features/mobile/push/send.server': { sendUserPush: async ({ recipientUid }: { recipientUid: string }) => { pushes.push(recipientUid); } },
  };
  const keys = ['DP_TIME_REVIEW_ENABLED', 'DP_TIME_PARTICIPANTS', 'DP_TIME_POLICY_RULES_ENABLED'] as const;
  const saved = keys.map((key) => process.env[key]);
  process.env.DP_TIME_REVIEW_ENABLED = 'true'; process.env.DP_TIME_PARTICIPANTS = options.participants;
  delete process.env.DP_TIME_POLICY_RULES_ENABLED;
  try {
    const service = serverModuleLoader(stubs)('src/features/dp/time-review/service.server.ts') as typeof import('../../src/features/dp/time-review/service.server');
    const result = await service.runTimeReviewJob('coala', { now: new Date(options.now) });
    const bells = [...(main.userNotifications ?? new Map<string, Row>()).values()].map((row) => `${row.ownerUid}|${row.sourceEventId}`).sort();
    return { result, bells, pushes, evaluated, requests: [...hr.dp_timeReviewRequests.values()] };
  } finally {
    keys.forEach((key, index) => { if (saved[index] === undefined) delete process.env[key]; else process.env[key] = saved[index]; });
  }
}

test('quem não participa do ponto não é lido, não ganha pedido nem aviso; sem turno hoje o aviso fica só no sino', async () => {
  const run = await runJob({ participants: 'tester@2026-11-01', now: '2026-11-25T11:00:00.000Z',
    shifts: [{ userId: 'tester', date: '2026-11-24' }, { userId: 'outsider', date: '2026-11-24' }, { userId: 'outsider', date: '2026-11-25' }] });
  assert.deepEqual(run.evaluated, ['tester']);
  assert.deepEqual(run.requests.map((item) => [item.employeeUid, item.date]), [['tester', '2026-11-24']]);
  assert.deepEqual(run.bells, ['tester|time-review:daily:2026-11-24']);
  assert.deepEqual(run.pushes, []);
});

test('com turno publicado no dia do envio o aviso também vai para o celular, inclusive na virada do mês', async () => {
  const run = await runJob({ participants: 'tester@2026-11-01', now: '2026-12-01T11:00:00.000Z',
    shifts: [{ userId: 'tester', date: '2026-11-30' }, { userId: 'tester', date: '2026-12-01' }] });
  assert.deepEqual(run.bells, ['tester|time-review:daily:2026-11-30', 'tester|time-review:monthly:2026-11-01']);
  assert.deepEqual(run.pushes, ['tester', 'tester']);
});

test('pedidos guardados de quem não participa ficam intactos e fora do lembrete', async () => {
  const run = await runJob({ participants: 'tester@2026-11-24', now: '2026-11-28T11:00:00.000Z', shifts: [],
    requests: [{ uid: 'tester', date: '2026-11-23' }, { uid: 'tester', date: '2026-11-25' }, { uid: 'outsider', date: '2026-11-25' }] });
  assert.deepEqual(run.evaluated, ['tester']);
  assert.deepEqual(run.bells, ['tester|time-review:weekly:2026-11-23']);
  assert.equal(run.result.notified, 1);
  assert.ok(run.requests.every((item) => item.status === 'open'));
});

test('no dia 1º, falha ao ler a escala do mês novo não impede os pedidos nem o resumo; os avisos ficam no sino', async () => {
  const run = await runJob({ participants: 'tester@2026-11-01', now: '2026-12-01T11:00:00.000Z', failingSchedule: 'december',
    shifts: [{ userId: 'tester', date: '2026-11-30' }, { userId: 'tester', date: '2026-12-01' }] });
  assert.equal(run.result.opened, 1);
  assert.deepEqual(run.bells, ['tester|time-review:daily:2026-11-30', 'tester|time-review:monthly:2026-11-01']);
  assert.deepEqual(run.pushes, []);
});
