import assert from 'node:assert/strict';
import test from 'node:test';
import { runCcgGtinLookup } from '../../../scripts/financial/payment-cli-ccg-lookup';
import { PaymentCliError, paymentCliFetch } from '../../../scripts/financial/payment-cli-transport';
import { publicCcgLookup } from '../../../src/lib/barcode/ccg/public-result';
import { parseCcgResponse } from '../../../src/lib/barcode/ccg/response';

const code = '7891234567895';
function data(gtin = code, status = '9490') {
  return publicCcgLookup(parseCcgResponse(`<retConsGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><verAplic>OFFLINE1</verAplic><cStat>${status}</cStat><xMotivo>Consulta sintética</xMotivo><dhResp>2026-12-14T13:00:00-03:00</dhResp><GTIN>${gtin}</GTIN><tpGTIN>${gtin.length}</tpGTIN><xProd>Produto sintético</xProd><NCM>00000000</NCM><CEST>0000000</CEST></retConsGTIN>`, gtin, '2026-12-14T16:00:00Z'));
}
const json = (value: unknown, status = 200) => Response.json(value, { status });

test('CLI valida antes de autenticar e faz um GET interno sem SOAP/certificado/body', async () => {
  let auth = 0, calls = 0;
  const token = async () => { auth++; return 'SYNTHETIC_TOKEN'; };
  for (const invalid of ['', '7891234567890', '0' + code, code + '&host=evil', '12345670']) {
    await assert.rejects(runCcgGtinLookup(invalid, token, async () => { calls++; return json({}); }), PaymentCliError);
  }
  assert.equal(auth, 0); assert.equal(calls, 0);
  for (const gtin of [code, '17891234567892']) {
    const result = await runCcgGtinLookup(gtin, token, async (url, init) => {
      calls++; assert.equal(String(url), `https://op.coalashakes.com/api/integrations/ccg/gtin-lookup?gtin=${gtin}`);
      assert.equal(init?.method, 'GET'); assert.equal(init.body, undefined);
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer SYNTHETIC_TOKEN');
      return json({ ...data(gtin), rawSoap: 'SECRET_XML', privateKey: 'SECRET_PEM' });
    });
    assert.equal(result.requestedGtin, gtin); assert.doesNotMatch(JSON.stringify(result), /SECRET|TOKEN|rawSoap/);
  }
  assert.equal(auth, 2); assert.equal(calls, 2);
});

test('CLI não repete656/HTTP e omite erro de autenticação, causa e corpo remoto', async () => {
  let calls = 0;
  await assert.rejects(runCcgGtinLookup(code, async () => { throw new Error('SECRET_AUTH'); }, async () => { calls++; return json({}); }), error => error instanceof PaymentCliError && !error.message.includes('SECRET'));
  assert.equal(calls, 0);
  const result = await runCcgGtinLookup(code, async () => 'TOKEN', async () => { calls++; return json(data(code, '656')); });
  assert.equal(result.cStat, '656'); assert.equal(result.ncm, undefined); assert.equal(calls, 1);
  for (const status of [403, 429, 502]) {
    let attempts = 0;
    await assert.rejects(runCcgGtinLookup(code, async () => 'TOKEN', async () => { attempts++; return json({ error: { code: status === 502 ? 'CCG_REMOTE_HTTP_403' : 'SECRET_CODE', message: 'SECRET_RAW' } }, status); }), error => error instanceof PaymentCliError && !error.message.includes('SECRET') && !('cause' in error));
    assert.equal(attempts, 1);
  }
});

test('CLI rejeita retorno incompatível, mime/tamanho inválido e campos fiscais de rejeição', async () => {
  const good = data();
  for (const response of [json({ ...good, requestedGtin: '17891234567892' }), json({ ...good, cStat: '9493' }),
    json({ ...good, contract: { ...good.contract, wsdlSha256: '0'.repeat(64) } }), new Response('SECRET_HTML'),
    new Response('x'.repeat(16385), { headers: { 'content-type': 'application/json' } }),
    new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': '16385' } })]) {
    await assert.rejects(runCcgGtinLookup(code, async () => 'TOKEN', async () => response), error => error instanceof PaymentCliError && !error.message.includes('SECRET'));
  }
});

test('CLI só identifica recusa externa no HTTP503 do contrato;401/403 continuam recusas Coala', async () => {
  for (const status of [401, 403, 429, 502, 503]) {
    let attempts = 0;
    await assert.rejects(runCcgGtinLookup(code, async () => 'TOKEN', async () => {
      attempts++; return json({ error: { code: 'CCG_REMOTE_HTTP_403', message: 'SECRET_REMOTE' } }, status);
    }), error => {
      assert.ok(error instanceof PaymentCliError); assert.doesNotMatch(error.message, /SECRET/);
      if (status === 503) assert.match(error.message, /^Serviço CCG recusou a consulta \(HTTP 403\)/);
      else assert.match(error.message, new RegExp(`^Consulta CCG no Coala recusada \\(HTTP ${status}\\)`));
      return true;
    });
    assert.equal(attempts, 1);
  }
});

test('allowlist aceita só GET/query única canônica no Coala; rejeita variantes antes do fetch', async () => {
  const root = 'https://op.coalashakes.com/api/integrations/ccg/gtin-lookup'; let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return json({}); };
  await paymentCliFetch(`${root}?gtin=${code}`, { method: 'GET' }, fetcher);
  await paymentCliFetch('https://op.coalashakes.com/api/integrations/ccg/wsdl-discovery', { method: 'GET' }, fetcher);
  assert.equal(calls, 2);
  for (const url of [`${root}?gtin=${code}&host=evil`, `${root}?gtin=${code}&gtin=${code}`, `${root}?gtin=${code}#SECRET`, `${root}/?gtin=${code}`, `${root}?gtin=%37${code.slice(1)}`, 'https://evil.invalid/api/integrations/ccg/gtin-lookup?gtin=' + code]) {
    await assert.rejects(paymentCliFetch(url, { method: 'GET' }, fetcher), PaymentCliError);
  }
  await assert.rejects(paymentCliFetch(`${root}?gtin=${code}`, { method: 'POST' }, fetcher), PaymentCliError);
  await assert.rejects(paymentCliFetch(`${root}?gtin=${code}`, { method: 'GET', body: '{}' }, fetcher), PaymentCliError);
  assert.equal(calls, 2);
});
