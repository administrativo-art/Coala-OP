import assert from 'node:assert/strict';
import test from 'node:test';
import { CCG_MAX_RESPONSE_BYTES, CcgError } from '../../src/lib/barcode/ccg/contract';
import { parseCcgSoapResponse } from '../../src/lib/barcode/ccg/response';
import { ccgResponseDetails, type CcgResponseDetails } from '../../src/lib/barcode/ccg/response-details';
import { executeCcgLookup } from '../../src/lib/barcode/ccg/backend-lookup';
import { configuredCcgScope } from '../../src/lib/barcode/ccg/backend-discovery';
import { AppError } from '../../src/lib/observability/app-error';
import { reportSystemError } from '../../src/lib/observability/reporter';
import { StructuredConsoleSink } from '../../src/lib/observability/error-sink';
import { toErrorResponse } from '../../src/lib/observability/api-error';

const code = '7891234567895', instant = '2026-12-14T16:00:00Z';
const inner = '<retConsGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><verAplic>OFFLINE1</verAplic><cStat>9490</cStat><xMotivo>Resposta sintética</xMotivo><dhResp>2026-12-14T13:00:00-03:00</dhResp><GTIN>7891234567895</GTIN><tpGTIN>13</tpGTIN><xProd>REMOTE_PRIVATE_PRODUCT</xProd><NCM>00000000</NCM></retConsGTIN>';
const wrap = (value = inner) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><ccgConsGTINResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin"><nfeResultMsg>${value}</nfeResultMsg></ccgConsGTINResponse></s:Body></s:Envelope>`;
function failure(xml: string | Uint8Array) {
  try { parseCcgSoapResponse(xml, code, instant); } catch (error) { assert.ok(error instanceof CcgError); return error; }
  throw new Error('Expected rejection');
}

test('primeiro estágio distingue XML, wrapper e campo sem promover resposta antes rejeitada', () => {
  const cases: [string | Uint8Array, CcgResponseDetails][] = [
    [new Uint8Array([0xff]), { stage: 'xml', reason: 'utf8' }],
    ['<?xml version="1.1"?>' + wrap(), { stage: 'xml', reason: 'declaration' }],
    ['<!DOCTYPE x [<!ENTITY q SYSTEM "file:///REMOTE_SECRET">]>' + wrap(), { stage: 'xml', reason: 'doctype_entity' }],
    [wrap('<![CDATA[REMOTE_SECRET]]>'), { stage: 'xml', reason: 'comment_cdata' }],
    ['<!--REMOTE_SECRET-->' + wrap(), { stage: 'xml', reason: 'comment_cdata' }],
    [wrap().replace('Resposta sintética', '&REMOTE_SECRET;'), { stage: 'xml', reason: 'entity' }],
    [wrap().slice(0, -1), { stage: 'xml', reason: 'syntax' }],
    ['x'.repeat(CCG_MAX_RESPONSE_BYTES + 1), { stage: 'xml', reason: 'size' }],
    [wrap().replaceAll('http://www.w3.org/2003/05/soap-envelope', 'http://schemas.xmlsoap.org/soap/envelope/'), { stage: 'soap_envelope', reason: 'namespace', namespace: 'soap11' }],
    [wrap().replace('xmlns:s="http://www.w3.org/2003/05/soap-envelope"', 'xmlns:s="urn:REMOTE_SECRET"'), { stage: 'soap_envelope', reason: 'namespace', namespace: 'other' }],
    [wrap().replaceAll('s:Envelope', 'Envelope').replace('xmlns:s="http://www.w3.org/2003/05/soap-envelope"', ''), { stage: 'soap_envelope', reason: 'namespace', namespace: 'missing' }],
    [wrap().replace('<s:Body>', '<s:Header><REMOTE_UNKNOWN/></s:Header><s:Body>'), { stage: 'soap_header', reason: 'count', count: 1 }],
    [wrap().replaceAll('s:Body', 's:REMOTE_UNKNOWN'), { stage: 'soap_body', reason: 'element' }],
    [wrap().replace(inner, '').replace('<nfeResultMsg></nfeResultMsg>', ''), { stage: 'soap_result', reason: 'count', count: 0 }],
    [wrap(''), { stage: 'soap_result', reason: 'empty', count: 0 }],
    [wrap('&lt;REMOTE_SECRET/&gt;'), { stage: 'soap_result', reason: 'text' }],
    [wrap('REMOTE_SECRET' + inner), { stage: 'soap_result', reason: 'mixed' }],
    [wrap('<REMOTE_UNKNOWN/>'), { stage: 'return', reason: 'element' }],
    [wrap(inner.replace('versao="1.00"', 'versao="REMOTE_SECRET"')), { stage: 'return', reason: 'version' }],
    [wrap(inner.replace('<verAplic>OFFLINE1</verAplic>', '')), { stage: 'field', reason: 'missing', field: 'verAplic' }],
    [wrap(inner.replace('<cStat>9490</cStat>', '<cStat>9490</cStat><cStat>9490</cStat>')), { stage: 'field', reason: 'duplicate', field: 'cStat', count: 2 }],
    [wrap(inner.replace('<verAplic>OFFLINE1</verAplic><cStat>9490</cStat>', '<cStat>9490</cStat><verAplic>OFFLINE1</verAplic>')), { stage: 'field', reason: 'order', field: 'verAplic' }],
    [wrap(inner.replace('<NCM>', '<NCM xmlns="urn:REMOTE_SECRET">')), { stage: 'field', reason: 'namespace', namespace: 'other', field: 'NCM' }],
    [wrap(inner.replace('<NCM>00000000</NCM>', '<REMOTE_UNKNOWN>REMOTE_SECRET</REMOTE_UNKNOWN>')), { stage: 'field', reason: 'element' }],
    [wrap(inner.replace('00000000</NCM>', 'REMOTE_SECRET</NCM>')), { stage: 'field', reason: 'length', field: 'NCM', statusClass: '9490', ncmLengthClass: 'long' }],
    [wrap(inner.replace('00000000</NCM>', 'ABCDABCD</NCM>')), { stage: 'field', reason: 'pattern', field: 'NCM', statusClass: '9490', ncmLengthClass: 'eight' }],
    [wrap(inner.replace('2026-12-14T13:00:00-03:00', '2026-02-31T13:00:00-03:00')), { stage: 'field', reason: 'date', field: 'dhResp' }],
    [wrap(inner.replace('7891234567895</GTIN>', '7891234567890</GTIN>')), { stage: 'field', reason: 'checksum', field: 'GTIN' }],
    [wrap(inner.replace('<tpGTIN>13</tpGTIN>', '<tpGTIN>14</tpGTIN>')), { stage: 'field', reason: 'length', field: 'tpGTIN' }],
    [wrap(inner.replace('</retConsGTIN>', '<CEST>0000000</CEST>'.repeat(5) + '</retConsGTIN>')), { stage: 'field', reason: 'duplicate', field: 'CEST', count: 'many' }],
  ];
  for (const [xml, expected] of cases) {
    const error = failure(xml); assert.deepEqual(error.responseDetails, expected);
    assert.equal(error.code, expected.reason === 'size' ? 'RESPONSE_TOO_LARGE' : 'XML_INVALID');
    assert.doesNotMatch(JSON.stringify(error), /REMOTE_|00000000|7891234567895|file:|DOCTYPE|CDATA/);
    assert.equal('cause' in error, false);
  }
  assert.equal(parseCcgSoapResponse(wrap(), code, instant).ncm, '00000000');
});

test('projeção tipada rejeita valores/nomes desconhecidos e limita metadados antes do sanitizador', () => {
  const input = { stage: 'field', reason: 'pattern', field: 'REMOTE_UNKNOWN', namespace: 'urn:REMOTE_SECRET', mime: 'REMOTE_HEADER', count: 100000, statusCode: 700, statusClass: 'REMOTE_STATUS', ncmLengthClass: 'REMOTE_LENGTH',
    body: 'REMOTE_SECRET', headers: 'REMOTE_SECRET', privateKey: 'REMOTE_SECRET' };
  assert.deepEqual(ccgResponseDetails(input), { stage: 'field', reason: 'pattern' });
  assert.equal(ccgResponseDetails({ stage: 'REMOTE_SECRET', reason: 'pattern' }), undefined);
  assert.equal(ccgResponseDetails({ stage: 'field', reason: 'REMOTE_SECRET' }), undefined);
  assert.deepEqual(ccgResponseDetails({ stage: 'http', reason: 'mime', statusClass: '9490', ncmLengthClass: 'eight' }), { stage: 'http', reason: 'mime' });
});

test('projetor lê cada campo uma vez, preserva snapshot válido e rejeita getters adulterados/que lançam', () => {
  const valid = { stage: 'field', reason: 'pattern', field: 'NCM', namespace: 'other', mime: 'xml', count: 'many', statusCode: 200, statusClass: '9490', ncmLengthClass: 'eight' } as const;
  const fields = Object.keys(valid) as (keyof typeof valid)[];
  const reads = new Map<string, number>(); const input: Record<string, unknown> = {};
  for (const key of fields) Object.defineProperty(input, key, { get() {
    const count = (reads.get(key) ?? 0) + 1; reads.set(key, count);
    return count === 1 ? valid[key] : 'REMOTE_ARBITRARY';
  } });
  Object.defineProperty(input, 'rawSoap', { get() { throw new Error('REMOTE_ARBITRARY'); } });
  const result = ccgResponseDetails(input);
  assert.deepEqual(result, valid); assert.equal(Object.isFrozen(result), true);
  assert.doesNotMatch(JSON.stringify(result), /REMOTE_|rawSoap/);
  for (const key of fields) assert.equal(reads.get(key), 1, key);

  for (const key of fields) {
    let count = 0;
    const altered = { ...valid };
    Object.defineProperty(altered, key, { get() { count++; return count === 1 ? 'REMOTE_ARBITRARY' : valid[key]; } });
    const projected = ccgResponseDetails(altered);
    if (key === 'stage' || key === 'reason') assert.equal(projected, undefined);
    else { assert.ok(projected); assert.equal(Object.hasOwn(projected, key), false); }
    assert.equal(count, 1, key);

    let thrownReads = 0;
    Object.defineProperty(altered, key, { configurable: true, get() { thrownReads++; throw new Error('REMOTE_ARBITRARY'); } });
    assert.equal(ccgResponseDetails(altered), undefined); assert.equal(thrownReads, 1);
  }
});

test('executor→AppError→sanitizador→sink conserva categoria útil, sem detalhe na resposta pública', async () => {
  const configuration = { enabled: true, identitySource: 'rep_p_existing_ecnpj', expectedCnpj: '12345678000195', workspaceId: 'synthetic_workspace' };
  const resource = { configuration, scope: configuredCcgScope(configuration) };
  for (const remote of [failure(wrap('')), failure(wrap(inner.replace('<NCM>00000000</NCM>', '<NCM/>'))), new CcgError('XML_INVALID', undefined, { stage: 'http', reason: 'mime', mime: 'html', statusCode: 200 })]) {
    let captured: AppError | undefined;
    await assert.rejects(executeCcgLookup(resource, code, () => { throw new Error('must not read material'); }, async () => { throw remote; }), error => {
      assert.ok(error instanceof AppError); captured = error; return true;
    });
    assert.ok(captured); assert.equal(captured.code, 'CCG_XML_INVALID'); assert.equal(captured.httpStatus, 503); assert.equal(captured.cause, undefined);
    const lines: string[] = [];
    const sink = new StructuredConsoleSink({ log: line => lines.push(line), error: line => lines.push(line) }, {});
    reportSystemError({ error: captured, source: 'synthetic_ccg', environment: 'test', release: 'offline', sink, now: () => new Date(instant) });
    assert.equal(lines.length, 1);
    const event = JSON.parse(lines[0]);
    assert.deepEqual(event.metadataSanitized, { responseDetails: remote.responseDetails });
    assert.equal(event.errorCode, 'CCG_XML_INVALID');
    assert.doesNotMatch(lines[0], /REMOTE_|PRIVATE KEY|CERTIFICATE|7891234567895|rawSoap|doctype_entity/);
    // Reporter reuses this exact error's captured reference; no runtime environment is read here.
    const response = toErrorResponse(captured, 'synthetic-request', undefined, { source: 'synthetic_ccg', sink });
    const publicBody = await response.text(); assert.equal(response.status, 503);
    assert.doesNotMatch(publicBody, /responseDetails|namespace|stage|reason|mime|statusClass|ncmLengthClass|REMOTE_|<s:|PRIVATE KEY/);
    assert.equal(lines.length, 1);
  }
});
