import assert from 'node:assert/strict';
import test from 'node:test';
import { BarcodeValidator } from '../../src/lib/barcode/barcode-validator';
import { assertCcgProductionReady, CCG_MAX_RESPONSE_BYTES, CcgError } from '../../src/lib/barcode/ccg/contract';
import { parseCcgResponse } from '../../src/lib/barcode/ccg/response';
import { lookupCcgWithTransport } from '../../src/lib/barcode/ccg/client';

const validCode = (prefix: string) => Array.from({ length: 10 }, (_, i) => `${prefix}${i}`).find(code => BarcodeValidator.validate(code).ok)!;
const gtin = validCode('789123456789');
const now = '2026-12-14T16:00:00.000Z';
const metadata = '<verAplic>TEST1.0</verAplic><cStat>9490</cStat><xMotivo>Consulta sintética</xMotivo><dhResp>2026-12-14T13:00:00-03:00</dhResp>';
const data = `<GTIN>${gtin}</GTIN><tpGTIN>13</tpGTIN><xProd>Produto sintético &amp; teste</xProd><NCM>00000000</NCM>`;
const wrap = (body: string) => `<retConsGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00">${body}</retConsGTIN>`;
const response = (count = 0, status = '9490') => wrap(metadata.replace('9490', status) + data + Array.from({ length: count }, (_, i) => `<CEST>000000${i}</CEST>`).join(''));
const bytes = (xml: string) => new TextEncoder().encode(xml);
const soap = (inner: string) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><ccgConsGTINResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin"><nfeResultMsg>${inner}</nfeResultMsg></ccgConsGTINResponse></s:Body></s:Envelope>`;

test('XSD fixado:0/1/3CEST preservados, sem escolher único CEST nem alterar modelos/cache existentes', () => {
  for (const count of [0, 1, 3]) {
    const result = parseCcgResponse(response(count), gtin, now);
    assert.equal(result.outcome, 'success'); assert.equal(result.cest.length, count);
    assert.equal(result.ncm, '00000000'); assert.equal(result.gtin, gtin);
    assert.equal(result.xProd, 'Produto sintético & teste');
    assert.equal(result.cStat, '9490'); assert.equal(result.dhResp, '2026-12-14T13:00:00-03:00');
    assert.equal(result.retrievedAt, now); assert.equal(result.contract.bindingVerified, true);
    assert.equal(result.transportVerification, 'not_proven');
  }
  assert.doesNotThrow(assertCcgProductionReady);
});

test('parciais9497/9498 nunca oferecem NCM rejeitado; rejeições suprimem dados fiscais', () => {
  for (const status of ['9497', '9498']) {
    const result = parseCcgResponse(response(1, status), gtin, now);
    assert.equal(result.outcome, 'partial'); assert.equal(result.ncm, undefined);
    assert.equal(result.statusAllowsFiscalData, false);
    assert.equal(result.gtin, gtin); assert.ok(result.warnings.includes('partial_documentation_conflict'));
  }
  const rejection = parseCcgResponse(response(1, '9494'), gtin, now);
  assert.equal(rejection.outcome, 'rejected'); assert.equal(rejection.gtin, undefined);
  assert.equal(rejection.ncm, undefined); assert.deepEqual(rejection.cest, []);
  const missing = parseCcgResponse(wrap(metadata), gtin, now);
  assert.equal(missing.outcome, 'partial'); assert.equal(missing.statusAllowsFiscalData, false);
});

test('tpGTIN divergente do comprimento do GTIN retornado invalida sucesso e respostas parciais', () => {
  for (const status of ['9490', '9497', '9498']) {
    for (const type of ['8', '12', '14']) {
      const xml = response(1, status).replace('<tpGTIN>13</tpGTIN>', `<tpGTIN>${type}</tpGTIN>`);
      assert.throws(() => parseCcgResponse(xml, gtin, now), error => error instanceof CcgError && error.code === 'XML_INVALID');
    }
  }
});

test('parser recusa DTD/ENTITY, codificação, excesso, duplicatas, ordem/namespace e datas fora do XSD', () => {
  for (const xml of [
    '<!DOCTYPE retConsGTIN [<!ENTITY x SYSTEM "file:///SECRET">]>' + response(),
    '<?xml version="1.0" encoding="UTF-16"?>' + response(),
    response(4), response().replace('<cStat>9490</cStat>', '<cStat>9490</cStat><cStat>9490</cStat>'),
    response().replace('http://www.portalfiscal.inf.br/nfe', 'https://example.invalid'),
    response().replace(data, '<CEST>0000000</CEST>' + data),
    response().replace('2026-12-14T13:00:00-03:00', '2026-02-30T13:00:00-03:00'),
    response().replace('<NCM>00000000</NCM>', '<NCM>SECRET_VALUE</NCM>'),
    response().replace('&amp;', '&UNDECLARED;'),
    response().replace('</retConsGTIN>', '<unexpected>SECRET_VALUE</unexpected></retConsGTIN>'),
  ]) assert.throws(() => parseCcgResponse(xml, gtin, now), error => error instanceof CcgError && !error.message.includes('SECRET'));
  assert.throws(() => parseCcgResponse('x'.repeat(CCG_MAX_RESPONSE_BYTES + 1), gtin, now), error => error instanceof CcgError && error.code === 'RESPONSE_TOO_LARGE');
  const other = validCode('790123456789');
  assert.throws(() => parseCcgResponse(response().replace(gtin, other), gtin, now), error => error instanceof CcgError && error.code === 'GTIN_MISMATCH');
});

test('SOAP Fault não expõe fault detail ou certificado e wrapper de sucesso desconhecido não é adivinhado', () => {
  const fault = '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><s:Fault><s:Reason><s:Text>SECRET_CERTIFICATE</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>';
  assert.throws(() => parseCcgResponse(fault, gtin, now), error => error instanceof CcgError && error.code === 'SOAP_FAULT' && !error.message.includes('SECRET'));
  assert.throws(() => parseCcgResponse(`<unknownWrapper>${response()}</unknownWrapper>`, gtin, now));
});

test('cliente injetável limita chamada/tempo/tamanho, não repete656 e não serializa ou carrega certificado', async () => {
  let calls = 0;
  const result = await lookupCcgWithTransport(gtin, { async exchange(request) {
    calls++; assert.equal(request.gtin, gtin); assert.equal(request.redirect, 'error');
    assert.equal(request.mutualTlsRequired, true); assert.equal(request.maxResponseBytes, 65536);
    assert.ok(request.signal instanceof AbortSignal); return bytes(soap(wrap(metadata.replace('9490', '656'))));
  } }, () => new Date(now));
  assert.equal(calls, 1); assert.equal(result.cStat, '656'); assert.equal(result.outcome, 'rejected');
  await assert.rejects(lookupCcgWithTransport(gtin, { async exchange() { throw new Error('SECRET_KEY RAW_TLS_ERROR'); } }), error => error instanceof CcgError && error.code === 'TRANSPORT_FAILED' && !error.message.includes('SECRET'));
  await assert.rejects(lookupCcgWithTransport(gtin, { async exchange() { return new Uint8Array(65537); } }), error => error instanceof CcgError && error.code === 'RESPONSE_TOO_LARGE');
  let aborted = false;
  await assert.rejects(lookupCcgWithTransport(gtin, { async exchange(request) {
    request.signal.addEventListener('abort', () => { aborted = true; }); return new Promise<Uint8Array>(() => {});
  } }, () => new Date(now), 10), error => error instanceof CcgError && error.code === 'TIMEOUT');
  assert.equal(aborted, true);
  await assert.rejects(lookupCcgWithTransport('invalid', { async exchange() { assert.fail('não deve consultar'); } }), CcgError);
});
