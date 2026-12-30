import test from 'node:test';
import assert from 'node:assert/strict';
import { GoogleAuth } from 'google-auth-library';
import { interPaymentReconciliation } from '../lib/inter-payment-jobs.js';
import { interStatementSync } from '../lib/inter-statement-jobs.js';

const origin = 'https://studio-qsrxz2aeqa-uc.a.run.app';
const event = { scheduleTime: '2026-12-19T12:30:00Z' };
const run = () => interStatementSync.run(event);

test('agenda pagamentos e extrato a cada meia hora no fuso de Belém', () => {
  const payment = interPaymentReconciliation.__endpoint.scheduleTrigger;
  const statement = interStatementSync.__endpoint.scheduleTrigger;
  assert.equal(payment.schedule, '*/30 * * * *');
  assert.equal(statement.schedule, '*/30 6-23 * * *');
  assert.equal(payment.timeZone, 'America/Belem');
  assert.equal(statement.timeZone, 'America/Belem');
});

function setup(t) {
  // Este arquivo roda em processo isolado pelo node --test.
  process.env.GCLOUD_PROJECT = 'smart-converter-752gf';
  process.env.FUNCTIONS_EMULATOR = 'false';
  process.env.INTER_RECONCILIATION_SECRET = 'app-sintetico';
  process.env.INTER_STATEMENT_SYNC_URL = 'https://outro.invalid/';
  const identity = t.mock.method(GoogleAuth.prototype, 'getIdTokenClient', async () => ({
    getRequestHeaders: async () => new Headers({ authorization: 'Bearer oidc-sintetico' }),
  }));
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({status:'idle'}));
  return {identity,send};
}

test('envia um POST para o serviço fixo e preserva as duas autorizações e a janela', async t => {
  const {identity,send} = setup(t);
  await run();
  assert.deepEqual(identity.mock.calls.map(c => c.arguments), [[origin]]);
  assert.equal(send.mock.callCount(), 1);
  const [url, options] = send.mock.calls[0].arguments;
  assert.equal(url, origin + '/api/jobs/inter/statements/sync');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(options.headers, {
    Authorization: 'Bearer app-sintetico',
    'X-Serverless-Authorization': 'Bearer oidc-sintetico',
    'X-Inter-Scheduled-At': event.scheduleTime,
  });
});

test('bloqueia ambiente divergente, emulador e segredo vazio antes da identidade', async t => {
  const {identity,send} = setup(t);
  for (const [key,value] of [['GCLOUD_PROJECT','dev'],['FUNCTIONS_EMULATOR','true'],['INTER_RECONCILIATION_SECRET',' ']]) {
    const saved = process.env[key];
    process.env[key] = value;
    await assert.rejects(run(), /Ambiente|Credencial/);
    process.env[key] = saved;
  }
  assert.equal(identity.mock.callCount(),0);
  assert.equal(send.mock.callCount(),0);
});

test('falha de identidade não expõe o erro do provedor nem dispara a rota', async t => {
  const {identity,send} = setup(t);
  identity.mock.mockImplementation(async () => { throw Error('privado'); });
  await assert.rejects(run(), /^Error: Identidade de serviço indisponível para o extrato Inter\.$/);
  identity.mock.mockImplementation(async () => ({ getRequestHeaders: async () => new Headers() }));
  await assert.rejects(run(), /Identidade/);
  assert.equal(send.mock.callCount(),0);
});

test('preserva apenas o status se o descarte falhar', async t => {
  const {send} = setup(t);
  send.mock.mockImplementation(async () => ({
    ok:false, status:500, body:{cancel:async () => {throw Error('privado');}},
  }));
  await assert.rejects(run(), {message:'Sincronização do extrato Inter respondeu HTTP 500.'});
  assert.equal(send.mock.callCount(),1);
});

const runId = '12345678-1234-4123-8123-123456789abc';
test('rejeita formatos inesperados sem gravar campos livres', async t => {
  const {send} = setup(t);
  const log = t.mock.method(console,'log',()=>{});
  const cases = [null, [], {}, 'privado', {status:'idle',event:'privado'},
    {status:'updated',event:'privado',runId}, {status:'partial',event:'partial',runId:'privado'}];
  for (const value of cases) {
    send.mock.mockImplementation(async () => Response.json(value));
    await assert.rejects(run(), {message:'Resposta inválida ao sincronizar o extrato Inter.'});
  }
  assert.equal(log.mock.callCount(),0);
  assert.equal(send.mock.callCount(),cases.length);
});

test('aceita os resultados do backend e registra só os campos técnicos', async t => {
  const {send} = setup(t);
  const log = t.mock.method(console,'log',()=>{});
  for (const [status,outcome] of [['partial','partial'],['partial','catch_up_pending'],
    ['updated','completed'],['updated','normalized'],['outdated','outdated'],
    ['partial','retry_scheduled'],['outdated','retry_exhausted']]) {
    const expected = {status,event:outcome,runId};
    send.mock.mockImplementation(async () => Response.json({...expected,extra:'privado'}));
    await run();
    assert.deepEqual(log.mock.calls.at(-1).arguments,['[interStatementSync]',expected]);
  }
});

for (const status of [302,403,500,200,'timeout']) {
  test('sem repetição ou vazamento em falha ' + status, async t => {
    const {send} = setup(t);
    send.mock.mockImplementation(async () => {
      if (status === 'timeout') throw Error('privado');
      return new Response('privado', {status});
    });
    await assert.rejects(run(), status === 'timeout' ? /Falha de transporte/ :
      status === 200 ? /Resposta inválida/ : new RegExp('HTTP ' + status));
    assert.equal(send.mock.callCount(),1);
  });
}
