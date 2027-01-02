import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/cash-closure-monitor.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = 'https://example.invalid/api/jobs/cash-closures/daily-sync';

function schedules(at, fetch) {
  const exports = {};
  const environment = { GCLOUD_PROJECT: 'smart-converter-752gf' };
  class ScheduledClock extends Date {
    constructor(...args) { super(...(args.length ? args : [at])); }
  }
  vm.runInNewContext(compiled, {
    exports, fetch, Date: ScheduledClock, AbortSignal, Intl, process: { env: environment },
    require(name) {
      if (name === 'firebase-functions/params') return {
        defineSecret: key => ({ value: () => `synthetic-${key}` }),
        defineString: () => ({ value: () => url }),
      };
      assert.equal(name, 'firebase-functions/v2/scheduler');
      return { onSchedule: (options, run) => ({ options, run }) };
    },
  });
  return exports;
}

test('verificador e vigilante usam o dia anterior na virada do ano em Belém', async () => {
  const calls = [];
  const backend = async (endpoint, options) => {
    assert.equal(endpoint, url);
    assert.equal(options.headers.Authorization, 'Bearer synthetic-CASH_CLOSURE_JOB_SECRET');
    const { mode } = JSON.parse(options.body);
    calls.push(mode);
    return Response.json({ date: '2026-12-31', state: mode === 'verify' ? 'healthy' : 'verified' });
  };
  const verify = schedules('2027-01-02T02:12:00Z', backend).cashClosureFinalCheck;
  const watch = schedules('2027-01-02T02:35:00Z', backend).cashClosureFinalWatch;
  assert.equal(verify.options.schedule, '12 23 * * *');
  assert.equal(watch.options.schedule, '35 23 * * *');
  assert.equal(verify.options.timeZone, 'America/Belem');
  assert.equal(watch.options.timeZone, 'America/Belem');
  await verify.run();
  await watch.run();
  assert.deepEqual(calls, ['verify', 'watch']);
});

test('vigilante avisa mesmo quando o backend está indisponível', async () => {
  const calls = [];
  const { cashClosureFinalWatch } = schedules('2027-01-03T02:35:00Z', async (endpoint, options) => {
    calls.push(endpoint);
    if (endpoint === url) throw new Error('falha de rede simulada');
    assert.equal(endpoint, 'https://api.resend.com/emails');
    assert.equal(options.headers['Idempotency-Key'], 'coala-cash-closure-watch-2027-01-01');
    return Response.json({ id: 'synthetic' }, { status: 202 });
  });
  await cashClosureFinalWatch.run();
  assert.equal(calls.length, 2);
});
