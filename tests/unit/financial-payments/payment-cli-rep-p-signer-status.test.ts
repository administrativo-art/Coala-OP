import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readRepPSignerStatus, runRepPSignerStatus } from '../../../scripts/financial/payment-cli-rep-p-signer-status';
import { paymentCliErrorMessage, paymentCliFetch } from '../../../scripts/financial/payment-cli-transport';

const endpoint = 'https://op.coalashakes.com/api/dp/time-recording/signer-status';
const metadata = { state: 'valid', cnpj: '00000000000100', notBefore: '2026-01-01T00:00:00.000Z', notAfter: '2027-01-01T00:00:00.000Z', daysRemaining: 18, warningDays: 60 };

test('comando reutiliza sessão por conta, faz GET fixo e projeta somente metadados permitidos', async () => {
  let authenticated = 0; let reads = 0;
  const result = await runRepPSignerStatus('operator@example.invalid', async email => {
    authenticated++; assert.equal(email, 'operator@example.invalid'); return 'SYNTHETIC_BEARER';
  }, async (url, init) => {
    reads++; assert.equal(url, endpoint); assert.equal(init?.method, 'GET'); assert.equal(init?.body, undefined);
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer SYNTHETIC_BEARER');
    assert.equal(init?.redirect, 'error'); assert.equal(init?.cache, 'no-store'); assert.ok(init?.signal);
    return Response.json({ ...metadata, privateKey: 'SECRET_PEM', certificate: 'SECRET_CERT', subject: 'SECRET_SUBJECT', token: 'SECRET_TOKEN', raw: { any: 'SECRET_RAW' } });
  });
  assert.equal(authenticated, 1); assert.equal(reads, 1);
  assert.deepEqual(result, { source: 'rep_p_signer_status', managedBy: 'backend', purpose: 'time_recording_signature', ccgEligibility: 'not_verified', ...metadata });
  assert.doesNotMatch(JSON.stringify(result), /SECRET_|SYNTHETIC_BEARER/);
  const cli = readFileSync(new URL('../../../scripts/financial/coala-authenticated-payment.mts', import.meta.url), 'utf8');
  assert.match(cli, /runRepPSignerStatus\(email, commandToken\)/);
});

test('transporte só permite GET exato de status no DP, sem variantes/queries/corpo', async () => {
  for (const [url, init] of [
    [endpoint, { method: 'POST' }], [endpoint, { method: 'GET', body: '{}' }],
    [`${endpoint}?raw=true`, { method: 'GET' }], [`${endpoint}#secret`, { method: 'GET' }],
    [`${endpoint}/`, { method: 'GET' }], [endpoint.replace('signer-status', 'context'), { method: 'GET' }],
  ] as [string, RequestInit][]) await assert.rejects(paymentCliFetch(url, init, async () => assert.fail('nenhuma rede')));
});

test('status não configurado/inválido,403/404 e erros não expõem payload ou causa', async () => {
  assert.equal((await readRepPSignerStatus('FAKE', async () => Response.json({ state: 'unconfigured', key: 'SECRET' }))).state, 'unconfigured');
  const invalid = await readRepPSignerStatus('FAKE', async () => Response.json({ state: 'invalid', issue: 'SECRET_ISSUE' }));
  assert.equal(invalid.state, 'invalid'); assert.doesNotMatch(JSON.stringify(invalid), /SECRET/);
  for (const status of [403, 404]) await assert.rejects(readRepPSignerStatus('FAKE', async () => new Response('SECRET_SERVER_BODY', { status })), error => {
    const message = paymentCliErrorMessage(error); assert.match(message, new RegExp(`HTTP ${status}`)); assert.doesNotMatch(message, /SECRET/); return true;
  });
  for (const fetcher of [async () => { throw new Error('SECRET_TRANSPORT'); }, async () => Response.json({ ...metadata, cnpj: 'SECRET_CERTIFICATE' }), async () => new Response('SECRET_NOT_JSON')]) {
    await assert.rejects(readRepPSignerStatus('FAKE', fetcher as typeof fetch), error => !paymentCliErrorMessage(error).includes('SECRET'));
  }
  await assert.rejects(runRepPSignerStatus('operator@example.invalid', async () => { throw new Error('SECRET_AUTH'); }), error => !paymentCliErrorMessage(error).includes('SECRET'));
});
