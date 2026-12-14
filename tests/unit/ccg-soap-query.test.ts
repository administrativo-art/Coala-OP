import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { BarcodeValidator } from '../../src/lib/barcode/barcode-validator';
import { CCG_BINDING, CCG_MAX_RESPONSE_BYTES, CcgError, validateCcgGtin } from '../../src/lib/barcode/ccg/contract';
import { serializeCcgRequest } from '../../src/lib/barcode/ccg/soap';
import { parseCcgSoapResponse } from '../../src/lib/barcode/ccg/response';
import { publicCcgLookup, ccgLookupPublicSchema } from '../../src/lib/barcode/ccg/public-result';

const valid = (prefix: string) => Array.from({ length: 10 }, (_, i) => `${prefix}${i}`).find(code => BarcodeValidator.validate(code).ok)!;
const gtin = valid('789123456789'), now = '2026-12-14T16:00:00Z';
const inner = (count = 0, status = '9490', code = gtin) => `<retConsGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><verAplic>OFFLINE1</verAplic><cStat>${status}</cStat><xMotivo>Consulta sintética</xMotivo><dhResp>2026-12-14T13:00:00-03:00</dhResp><GTIN>${code}</GTIN><tpGTIN>${code.length}</tpGTIN><xProd>Produto sintético</xProd><NCM>00000000</NCM>${'<CEST>0000000</CEST>'.repeat(count)}</retConsGTIN>`;
const soap = (value: string) => `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><ccgConsGTINResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin"><nfeResultMsg>${value}</nfeResultMsg></ccgConsGTINResponse></s:Body></s:Envelope>`;

test('artefato oficial pinado fixa case/action/wrappers e serializer mantém GTIN8/12/13/14 sem truncar', () => {
  const artifact = readFileSync('docs/engineering/contracts/ccgConsGTIN.wsdl');
  assert.equal(artifact.length, 3591); assert.equal(createHash('sha256').update(artifact).digest('hex'), CCG_BINDING.wsdlSha256);
  assert.match(artifact.toString(), /targetNamespace="http:\/\/www.portalfiscal.inf.br\/nfe\/wsdl\/ccgConsGtin"/);
  assert.match(artifact.toString(), /soap12:operation soapAction="http:\/\/www.portalfiscal.inf.br\/nfe\/wsdl\/ccgConsGtin\/ccgConsGTIN"/);
  for (const code of [valid('7891234'), valid('00007891234'), gtin, valid('1789123456789')]) {
    assert.equal(validateCcgGtin(code), code);
    const xml = Buffer.from(serializeCcgRequest(code)).toString();
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>'));
    assert.ok(xml.includes('<ccgConsGTIN xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin"><nfeDadosMsg><consGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00">'));
    assert.ok(xml.includes(`<GTIN>${code}</GTIN></consGTIN></nfeDadosMsg></ccgConsGTIN>`));
    assert.doesNotMatch(xml, /DOCTYPE|ENTITY|SOAPAction|password|PRIVATE KEY/);
  }
  for (const code of [gtin + '<x/>', ' ' + gtin, '0' + gtin, valid('01234567890'), '00000000']) assert.throws(() => serializeCcgRequest(code), CcgError);
});

test('SOAP1.2 comprovado preserva0/1/3CEST e status9490..9498/656 sem fiscal rejeitado', () => {
  for (const count of [0, 1, 3]) {
    const result = parseCcgSoapResponse(soap(inner(count)), gtin, now);
    assert.equal(result.outcome, 'success'); assert.equal(result.cest.length, count); assert.equal(result.contract.bindingVerified, true);
    assert.equal(result.transportVerification, 'not_proven'); assert.equal(publicCcgLookup(result).contract.verification, 'manual_official_wsdl_sha256');
  }
  for (const status of ['9491', '9492', '9493', '9494', '9495', '9496', '9497', '9498', '656']) {
    const result = parseCcgSoapResponse(soap(inner(1, status)), gtin, now);
    assert.equal(result.cStat, status); assert.equal(result.ncm, undefined); assert.equal(result.statusAllowsFiscalData, false);
    if (['9497', '9498'].includes(status)) assert.equal(result.outcome, 'partial');
    else { assert.equal(result.outcome, 'rejected'); assert.equal(result.gtin, undefined); assert.deepEqual(result.cest, []); }
  }
});

test('parser rejeita wrappers/case/namespace desconhecidos, XXE, excessos e identidade GTIN13≠14', () => {
  for (const xml of [inner(), soap(inner()).replaceAll('ccgConsGTINResponse', 'ccgConsGtinResponse'),
    soap(inner()).replaceAll('nfeResultMsg', 'result'), soap(inner()).replace('nfe/wsdl/ccgConsGtin', 'nfe/wsdl/ccgConsGTIN'),
    soap(inner()).replace('</s:Body>', '<other/></s:Body>'), soap(inner(4)), '<!DOCTYPE x [<!ENTITY q SYSTEM "file:///SECRET">]>' + soap(inner()),
    soap(inner()).replace('<tpGTIN>13</tpGTIN>', '<tpGTIN>14</tpGTIN>')]) {
    assert.throws(() => parseCcgSoapResponse(xml, gtin, now), error => error instanceof CcgError && !error.message.includes('SECRET'));
  }
  assert.throws(() => parseCcgSoapResponse('x'.repeat(CCG_MAX_RESPONSE_BYTES + 1), gtin, now), CcgError);
  assert.throws(() => parseCcgSoapResponse(soap(inner(0, '9490', '0' + gtin)), gtin, now), error => error instanceof CcgError && error.code === 'GTIN_MISMATCH');
  const fault = '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><s:Fault><s:Reason><s:Text>SECRET_KEY</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>';
  assert.throws(() => parseCcgSoapResponse(fault, gtin, now), error => error instanceof CcgError && error.code === 'SOAP_FAULT' && !error.message.includes('SECRET'));
});

test('DTO público remove campos inesperados e não aceita NCM de rejeição ou contrato adulterado', () => {
  const data = publicCcgLookup(parseCcgSoapResponse(soap(inner(3)), gtin, now));
  const clean = ccgLookupPublicSchema.parse({ ...data, rawSoap: 'SECRET_XML', key: 'PRIVATE KEY', contract: { ...data.contract, cert: 'SECRET_PEM' } });
  assert.doesNotMatch(JSON.stringify(clean), /SECRET|PRIVATE KEY|rawSoap/);
  assert.equal(ccgLookupPublicSchema.safeParse({ ...data, cStat: '9493' }).success, false);
  assert.equal(ccgLookupPublicSchema.safeParse({ ...data, requestedGtin: valid('790123456789') }).success, false);
  assert.equal(ccgLookupPublicSchema.safeParse({ ...data, contract: { ...data.contract, wsdlSha256: '0'.repeat(64) } }).success, false);
});
