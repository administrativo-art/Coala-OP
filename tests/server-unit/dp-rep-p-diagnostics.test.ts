import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test, { type TestContext } from 'node:test';
import type { NextRequest } from 'next/server';
import { z } from 'zod';

import type { RepPClockReading } from '../../src/features/dp/rep-p/clock';
import { serverModuleLoader } from '../helpers/load-server-module';

function captureDiagnostics(t: TestContext) {
  const log: Record<string, unknown>[] = [];
  t.mock.method(console, 'info', (line: string) => log.push(JSON.parse(line)));
  return log;
}

function verifyFields(log: Record<string, unknown>[]) {
  assert.ok(log.length);
  for (const { durationMs, minuteUtc, event, ...rest } of log) {
    assert.equal(event, 'rep_p_diagnostic');
    assert.match(String(minuteUtc), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/);
    assert.ok(typeof durationMs === 'number' && Number.isInteger(durationMs) && durationMs >= 0);
    assert.deepEqual(Object.keys(rest).sort(), rest.operation === 'marking_post'
      ? ['operation', 'outcome', 'reason', 'stage'] : ['operation', 'outcome', 'reason']);
  }
}

function syntheticProbe() {
  const load = serverModuleLoader({
    'node:perf_hooks': { performance },
    'firebase-admin/firestore': {},
    '@/lib/firebase-rep-p-admin': {},
    './hlb-ntp-clock.server': { configuredRepPClock: () => null },
    './runtime-config': { repPOfficialMarkingEnabled: () => false },
  });
  const { checkRepPCollectorAvailability } = load('src/features/dp/rep-p/availability.server.ts') as
    typeof import('../../src/features/dp/rep-p/availability.server');
  const reading: RepPClockReading = {
    instant: new Date(), verifiedAt: new Date(), assurance: 'hlb_verified', observedOffsetMs: 12,
    source: 'private-clock-source', attestationId: 'a'.repeat(64), attestationMode: 'fresh', quorum: 2,
    observations: ['private-clock-one', 'private-clock-two'].map(server =>
      ({ server, status: 'accepted', offsetMs: 12, roundTripMs: 20, stratum: 1 })),
  };
  function probe(clockRead: () => Promise<RepPClockReading>, databaseRead: () => Promise<unknown>) {
    const repDb = { collection: () => ({ limit: () => ({ get: databaseRead }) }) } as unknown as
      NonNullable<Parameters<typeof checkRepPCollectorAvailability>[0]>['repDb'];
    return checkRepPCollectorAvailability({
      clock: { read: options => {
        assert.deepEqual(options, { requireFresh: true });
        return clockRead();
      } },
      repDb,
    });
  }
  return { probe, reading };
}

test('mede as duas leituras em paralelo e mantém a validação depois de ambas', async (t) => {
  const log = captureDiagnostics(t);
  const { probe, reading } = syntheticProbe();
  const database = Promise.withResolvers<unknown>();
  const pending = probe(() => Promise.resolve(reading), () => database.promise);
  await Promise.resolve();
  assert.deepEqual(log.map(row => row.operation), ['probe_fresh_clock_read']);
  database.resolve({ privateDocument: 'private-document-value' });
  assert.deepEqual(await pending, { status: 'ok', checkedAt: reading.instant.toISOString(), attestationId: reading.attestationId });
  assert.deepEqual(log.map(row => [row.operation, row.outcome]), [
    ['probe_fresh_clock_read', 'ok'], ['probe_firestore_read', 'ok'], ['probe_clock_validation', 'ok'],
  ]);
  verifyFields(log);
  assert.doesNotMatch(JSON.stringify(log), /private-|aaaaaaaa/);
});

for (const first of ['clock', 'database'] as const) {
  test(`a sonda falha imediatamente se ${first} falhar primeiro e mede a outra falha se ela chegar depois`, { timeout: 2000 }, async (t) => {
    const log = captureDiagnostics(t);
    const { probe } = syntheticProbe();
    const clock = Promise.withResolvers<RepPClockReading>();
    const database = Promise.withResolvers<unknown>();
    const pending = probe(() => clock.promise, () => database.promise);
    const firstError = new Error('private-first-error');
    const secondError = new Error('private-second-error');
    const [early, late] = first === 'clock' ? [clock, database] : [database, clock];
    const operations = first === 'clock'
      ? ['probe_fresh_clock_read', 'probe_firestore_read'] : ['probe_firestore_read', 'probe_fresh_clock_read'];

    early.reject(firstError);
    await assert.rejects(pending, (error: unknown) => error === firstError);
    assert.deepEqual(log.map(row => row.operation), operations.slice(0, 1));
    late.reject(secondError);
    await Promise.resolve();
    assert.deepEqual(log.map(row => [row.operation, row.outcome, row.reason]),
      operations.map(operation => [operation, 'unavailable', 'read_failed']));
    verifyFields(log);
    assert.doesNotMatch(JSON.stringify(log), /private-/);
  });
}

test('distingue a leitura bem-sucedida da atestação rejeitada', async (t) => {
  const log = captureDiagnostics(t);
  const { probe, reading } = syntheticProbe();
  await assert.rejects(probe(async () => ({ ...reading, assurance: 'unverified' }), async () => ({})), {
    code: 'REP_P_TIME_UNAVAILABLE',
  });
  assert.deepEqual(log.map(row => [row.operation, row.outcome, row.reason]), [
    ['probe_fresh_clock_read', 'ok', 'completed'],
    ['probe_firestore_read', 'ok', 'completed'],
    ['probe_clock_validation', 'unavailable', 'attestation_rejected'],
  ]);
  verifyFields(log);
});

const path = 'https://example.test/api/dp/time-recording/markings';
const input = {
  attemptId: 'private-attempt', executionUnitId: 'private-unit', workDate: '2026-12-18', channel: 'browser',
};

function syntheticRequest(init?: RequestInit) {
  const request = new Request(path, init);
  return Object.assign(request, { nextUrl: new URL(request.url) }) as NextRequest;
}

function markingRequests() {
  let calls = 0;
  let status: 'recorded' | 'replayed' = 'recorded';
  const load = serverModuleLoader({
    'node:perf_hooks': { performance },
    'next/server': { NextResponse: Response },
    zod: { z },
    './reporter': { reportSystemError: () => ({ eventId: 'private-error-event' }) },
    '@/lib/auth-server': {
      async requireUser(request: NextRequest) {
        if (!request.headers.has('authorization')) throw new Error('Authorization header ausente ou inválido.');
        return { workspace_id: 'private-workspace', decoded: { uid: 'private-user' } };
      },
    },
    '@/lib/security/mobile-app-attestation.server': {},
    '@/features/dp/rep-p/service.server': {
      async recordOwnRepPMarking() {
        calls += 1;
        if (markingError) throw markingError;
        return {
          status, receiptId: 'private-receipt', receiptStatus: 'pending',
          marking: { markingId: 'private-marking', nsr: 1, hash: 'private-hash' }, location: 'private-location',
        };
      },
    },
  });
  const { AppError } = load('src/lib/observability/app-error.ts') as typeof import('../../src/lib/observability/app-error');
  let markingError: Error | undefined;
  const { GET, POST } = load('src/app/api/dp/time-recording/markings/route.ts') as
    typeof import('../../src/app/api/dp/time-recording/markings/route');
  return {
    getCalls: () => calls,
    setReplay: () => { status = 'replayed'; },
    setClockFailure: () => {
      markingError = new AppError({ code: 'REP_P_TIME_UNAVAILABLE', kind: 'TRANSIENT_EXTERNAL', cause: new Error('private-clock-error') });
    },
    setUnexpectedFailure: () => { markingError = new Error('private-unexpected-error'); },
    post: (data = input, authorized = true) => POST(syntheticRequest({
      method: 'POST', body: JSON.stringify(data),
      headers: { ...(authorized ? { Authorization: 'Bearer private-token' } : {}),
        'x-request-id': 'private-request-id', 'x-correlation-id': 'private-correlation-id' },
    }), {}),
    getWithoutAuth: () => GET(syntheticRequest(), {}),
  };
}

test('POST mede resultado, replay, falhas de marcação e rejeições de entrada sem dados do pedido', async (t) => {
  const log = captureDiagnostics(t);
  const routes = markingRequests();

  assert.equal((await routes.post(input, false)).status, 401);
  assert.equal((await routes.post({ ...input, attemptId: '' })).status, 400);
  assert.equal((await routes.getWithoutAuth()).status, 401);
  assert.equal(routes.getCalls(), 0);

  const recorded = await routes.post();
  assert.equal(recorded.status, 201);
  assert.equal(recorded.headers.get('cache-control'), 'private, no-store');
  assert.equal(recorded.headers.get('x-request-id'), 'private-request-id');
  assert.equal((await recorded.json()).receiptId, 'private-receipt');
  routes.setReplay();
  const replayed = await routes.post();
  assert.equal(replayed.status, 200);
  assert.equal((await replayed.json()).status, 'replayed');
  routes.setClockFailure();
  const unavailable = await routes.post();
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error.code, 'REP_P_TIME_UNAVAILABLE');
  routes.setUnexpectedFailure();
  assert.equal((await routes.post()).status, 500);
  assert.equal(routes.getCalls(), 4);

  assert.deepEqual(log.map(row => [row.operation, row.stage, row.outcome, row.reason]), [
    ['marking_post', 'request', 'failed', 'authentication_required'],
    ['marking_post', 'request', 'failed', 'invalid_input'],
    ['marking_post', 'marking', 'recorded', 'completed'],
    ['marking_post', 'marking', 'replayed', 'completed'],
    ['marking_post', 'marking', 'failed', 'official_time_unavailable'],
    ['marking_post', 'marking', 'failed', 'unexpected_failure'],
  ]);
  verifyFields(log);
  assert.doesNotMatch(JSON.stringify(log), /private-/);
});

test('uma falha ao emitir diagnóstico preserva sucesso e erro de sonda e de POST', async (t) => {
  t.mock.method(console, 'info', () => { throw new Error('synthetic log failure'); });
  const { probe, reading } = syntheticProbe();
  assert.equal((await probe(async () => reading, async () => ({}))).status, 'ok');
  const unavailable = new Error('synthetic database failure');
  await assert.rejects(probe(async () => reading, async () => { throw unavailable; }), (error: unknown) => error === unavailable);
  const routes = markingRequests();
  assert.equal((await routes.post()).status, 201);
  routes.setClockFailure();
  assert.equal((await routes.post()).status, 503);
  assert.equal((await routes.post(input, false)).status, 401);
});
