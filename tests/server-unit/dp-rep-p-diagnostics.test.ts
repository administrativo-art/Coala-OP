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
    if (rest.operation === 'probe_fresh_clock_read' || rest.operation === 'probe_firestore_read') {
      assert.equal(typeof rest.firstRead, 'boolean');
      assert.ok(Number.isInteger(rest.processAgeMs) && Number(rest.processAgeMs) >= 0);
      assert.ok(Number.isInteger(rest.loopActiveMs) && Number(rest.loopActiveMs) >= 0);
      delete rest.firstRead;
      delete rest.processAgeMs;
      delete rest.loopActiveMs;
    }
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

function syntheticClockDiagnostics() {
  const load = serverModuleLoader({
    'node:perf_hooks': { performance },
    'node:dgram': { createSocket: () => assert.fail('unexpected network') },
  });
  const { createObservatorioNacionalNtpClock, OBSERVATORIO_NACIONAL_NTP_SERVERS } =
    load('src/features/dp/rep-p/hlb-ntp-clock.server.ts') as typeof import('../../src/features/dp/rep-p/hlb-ntp-clock.server');
  const diagnostics = load('src/features/dp/rep-p/diagnostics.server.ts') as typeof import('../../src/features/dp/rep-p/diagnostics.server');
  const clock = (outcomes: (number | Error)[]) => createObservatorioNacionalNtpClock({
    query: async server => {
      const offset = outcomes[OBSERVATORIO_NACIONAL_NTP_SERVERS.findIndex(host => host === server)];
      if (offset instanceof Error) throw offset;
      return { server, verifiedAtMs: Date.now(), offsetMs: offset, stratum: 2, roundTripMs: 100 };
    },
  });
  return { ...diagnostics, clock };
}

test('as fontes conservam a ordem fixa e são classificadas sem expor endereços, motivos brutos ou amostras', async t => {
  const log = captureDiagnostics(t);
  const { clock, observeRepPProbeRead } = syntheticClockDiagnostics();
  const timeout = new Error('NTP_TIMEOUT');
  const rejected = new Error('NTP_ORIGIN_MISMATCH');
  const network = Object.assign(new Error('private-network'), { code: 'ENETUNREACH' });
  for (const [values, failure, sources] of [
    [[timeout, rejected, network, new Error('private-error')], 'no_usable_samples', ['timeout', 'invalid', 'transport', 'unknown']],
    [[0, timeout, rejected, network], 'insufficient_samples', ['usable', 'timeout', 'invalid', 'transport']],
    [[0, 5, 2000, 2020], 'ambiguous_quorum', ['usable', 'usable', 'usable', 'usable']],
  ] as const) {
    const current = clock([...values]);
    const promise = current.read({ requireFresh: true });
    const observed = observeRepPProbeRead('probe_fresh_clock_read', () => promise);
    assert.equal(observed, promise);
    await assert.rejects(observed, { code: 'REP_P_TIME_UNAVAILABLE' });
    const row = log.at(-1)!;
    assert.equal(row.quorumFailure, failure);
    assert.deepEqual([row.source1, row.source2, row.source3, row.source4], sources);
    assert.equal(row.firstRead, log.length === 1);
    assert.equal(row.reason, 'read_failed');
  }
  assert.equal(log.length, 3);
  assert.doesNotMatch(JSON.stringify(log), /private-|NTP_|ENETUNREACH|\d+\.\d+\.\d+\.\d+|offsetMs|attestation/);
});

test('sucesso com duas fontes preserva quórum e não detalha as fontes, mesmo após falha de outra leitura', async t => {
  const log = captureDiagnostics(t);
  const { clock, observeRepPProbeRead } = syntheticClockDiagnostics();
  const timeout = new Error('NTP_TIMEOUT');
  const good = clock([0, 3, timeout, timeout]);
  const bad = clock([timeout, timeout, timeout, timeout]);
  const [failed, passed] = await Promise.allSettled([bad, good].map(c =>
    observeRepPProbeRead('probe_fresh_clock_read', () => c.read({ requireFresh: true }))));
  assert.equal(failed.status, 'rejected');
  assert.equal(passed.status, 'fulfilled');
  assert.equal(passed.value.quorum, 2);
  const ok = log.find(row => row.outcome === 'ok')!;
  assert.ok(ok);
  assert.equal('source1' in ok, false);
  assert.equal('quorumFailure' in ok, false);
  assert.equal(log.length, 2);
});

test('falha ao inspecionar erro da fonte não altera recusa nem expõe mensagem', async t => {
  const log = captureDiagnostics(t);
  const { clock, observeRepPProbeRead } = syntheticClockDiagnostics();
  const error = Object.defineProperty(new Error(), 'message', { get() { throw new Error('private-failure'); } });
  await assert.rejects(observeRepPProbeRead('probe_fresh_clock_read', () =>
    clock([error, error, error, error]).read({ requireFresh: true })), { code: 'REP_P_TIME_UNAVAILABLE' });
  verifyFields(log);
  assert.doesNotMatch(JSON.stringify(log), /private-/);
});

test('não repassa detalhes de quórum para o diagnóstico da marcação nem para o banco', async t => {
  const log = captureDiagnostics(t);
  const { clock, startRepPMarkingDiagnostic, observeRepPProbeRead } = syntheticClockDiagnostics();
  const failure = await clock(Array(4).fill(new Error('NTP_TIMEOUT'))).read({ requireFresh: true }).catch(e => e);
  assert.equal(failure.code, 'REP_P_TIME_UNAVAILABLE');
  startRepPMarkingDiagnostic().failed('marking', failure);
  await assert.rejects(observeRepPProbeRead('probe_firestore_read', () => Promise.reject(failure)),
    (e: unknown) => e === failure);
  assert.equal(log[0].reason, 'official_time_unavailable');
  verifyFields(log);
  assert.doesNotMatch(JSON.stringify(failure), /source1|quorumFailure/);
});

test('mede primeira leitura por operação e atividade durante a espera sem repetir metadados em leituras rápidas', async t => {
  let elapsed = 0;
  const log = captureDiagnostics(t);
  const load = serverModuleLoader({
    'node:perf_hooks': { performance: { now: () => elapsed, eventLoopUtilization: () => ({ active: 41 }) } },
  });
  const { observeRepPProbeRead } = load('src/features/dp/rep-p/diagnostics.server.ts') as
    typeof import('../../src/features/dp/rep-p/diagnostics.server');
  for (const operation of ['probe_firestore_read', 'probe_fresh_clock_read'] as const) {
    for (const delay of [50, 100, 1000]) await observeRepPProbeRead(operation, async () => { elapsed += delay; });
  }
  assert.deepEqual(log.map(r => r.firstRead), [true, undefined, false, true, undefined, false]);
  assert.deepEqual(log.map(r => r.loopActiveMs), [41, undefined, 41, 41, undefined, 41]);
  assert.deepEqual(log.map(r => r.durationMs), [50, 100, 1000, 50, 100, 1000]);
});
