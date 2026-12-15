import assert from 'node:assert/strict';
import test from 'node:test';
import { CcgError } from '../../src/lib/barcode/ccg/contract';
import { parseCcgSoapResponse } from '../../src/lib/barcode/ccg/response';
import { ccgLookupPublicSchema, publicCcgLookup } from '../../src/lib/barcode/ccg/public-result';

const gtin = '7891234567895', now = '2026-12-14T16:00:00Z';
function xml(status: string, ncm: string | undefined, cest: string[] = [], identity = gtin) {
  return `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><ccgConsGTINResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin"><nfeResultMsg><retConsGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><verAplic>OFFLINE1</verAplic><cStat>${status}</cStat><xMotivo>Synthetic response</xMotivo><dhResp>2026-12-14T13:00:00-03:00</dhResp><GTIN>${identity}</GTIN><tpGTIN>${identity.length}</tpGTIN><xProd>Synthetic item</xProd>${ncm === undefined ? '' : `<NCM>${ncm}</NCM>`}${cest.map(value => `<CEST>${value}</CEST>`).join('')}</retConsGTIN></nfeResultMsg></ccgConsGTINResponse></s:Body></s:Envelope>`;
}
const parse = (source: string) => parseCcgSoapResponse(source, gtin, now);

test('rejeições conhecidas preservam status/motivo/identidade solicitada sem expor placeholders NCM/CEST', () => {
  for (const status of ['9491', '9492', '9493', '9494', '9495', '9496', '656']) {
    for (const ncm of [undefined, '', '1', 'ABCDABCD', '000000000', '00000000']) {
      const result = publicCcgLookup(parse(xml(status, ncm, ['', '1', 'ABCDABC'])));
      assert.equal(result.cStat, status); assert.equal(result.xMotivo, 'Synthetic response');
      assert.equal(result.requestedGtin, gtin); assert.equal(result.outcome, 'rejected');
      assert.equal(result.ncm, undefined); assert.deepEqual(result.cest, []); assert.equal(result.statusAllowsFiscalData, false);
      assert.equal(result.gtin, undefined); assert.equal(result.xProd, undefined);
      assert.deepEqual(result.warnings, ['rejected_fiscal_data_omitted']);
      assert.equal(ccgLookupPublicSchema.safeParse({ ...result, warnings: [] }).success, false);
      assert.equal(ccgLookupPublicSchema.safeParse({ ...result, ncm: '00000000' }).success, false);
      assert.equal(ccgLookupPublicSchema.safeParse({ ...result, cest: ['0000000'] }).success, false);
    }
  }
});

test('parciais omitem qualquer NCM e preservam somente candidatos CEST conformes, com avisos obrigatórios', () => {
  for (const status of ['9497', '9498']) for (const ncm of [undefined, '', '1', 'ABCDABCD', '00000000']) {
    for (const rawCest of [[], ['0000000'], ['0000000', '0000001', '0000002'], ['', '0000001', 'ABCDABC']]) {
      const result = publicCcgLookup(parse(xml(status, ncm, rawCest)));
      assert.equal(result.ncm, undefined); assert.equal(result.outcome, 'partial'); assert.equal(result.statusAllowsFiscalData, false);
      assert.deepEqual(result.cest, rawCest.filter(value => /^\d{7}$/.test(value)));
      assert.deepEqual(result.warnings, ['partial_documentation_conflict', 'rejected_fiscal_data_omitted']);
      for (const warnings of [[], ['partial_documentation_conflict'], ['rejected_fiscal_data_omitted']]) {
        assert.equal(ccgLookupPublicSchema.safeParse({ ...result, warnings }).success, false);
      }
      assert.equal(ccgLookupPublicSchema.safeParse({ ...result, statusAllowsFiscalData: true }).success, false);
      assert.equal(ccgLookupPublicSchema.safeParse({ ...result, ncm: '00000000' }).success, false);
      assert.equal(ccgLookupPublicSchema.safeParse({ ...result, cest: ['bad'] }).success, false);
    }
  }
});

test('9490 continua estrito sem trim/pad; diagnóstico NCM só enumera classe de status/comprimento', () => {
  const absent = publicCcgLookup(parse(xml('9490', undefined)));
  assert.equal(absent.outcome, 'partial'); assert.equal(absent.statusAllowsFiscalData, false);
  for (const [ncm, lengthClass] of [['', 'empty'], ['1', 'short'], ['0000000', 'short'], ['ABCDABCD', 'eight'],
    ['000000000', 'long'], [' 00000000', 'long'], ['00000000 ', 'long']]) {
    assert.throws(() => parse(xml('9490', ncm)), error => {
      assert.ok(error instanceof CcgError); assert.equal(error.code, 'XML_INVALID');
      assert.deepEqual(error.responseDetails, { stage: 'field', reason: ncm.length === 8 ? 'pattern' : 'length', field: 'NCM', statusClass: '9490', ncmLengthClass: lengthClass });
      return true;
    });
  }
  const good = publicCcgLookup(parse(xml('9490', '00000000', ['0000000'])));
  assert.equal(good.ncm, '00000000'); assert.deepEqual(good.cest, ['0000000']); assert.equal(good.statusAllowsFiscalData, true);
  for (const cest of ['', '1', 'ABCDABC', '00000000', ' 0000000']) assert.throws(() => parse(xml('9490', '00000000', [cest])), CcgError);
});

test('tolerância não alcança identidade/XML/namespace/atributos/ordem/cardinalidade ou status desconhecido', () => {
  for (const status of ['9491', '9497', '9498']) {
    const original = xml(status, '', ['bad']);
    for (const changed of [original.replace('<NCM>', '<NCM xmlns="urn:other">'), original.replace('<NCM>', '<NCM attr="x">'),
      original.replace('<NCM></NCM>', '<NCM><nested/></NCM>'), original.replace('<NCM></NCM>', '<NCM/><NCM/>'),
      original.replace('<NCM></NCM><CEST>bad</CEST>', '<CEST>bad</CEST><NCM/>'),
      xml(status, '', ['', '', '', '']), '<!DOCTYPE x>' + original]) assert.throws(() => parse(changed), CcgError);
    assert.throws(() => parse(xml(status, '', [], '17891234567892')), error => error instanceof CcgError && error.code === 'GTIN_MISMATCH');
  }
  assert.throws(() => parse(xml('9999', '')), error => error instanceof CcgError && error.responseDetails?.statusClass === 'other' && error.responseDetails.ncmLengthClass === 'empty');
  assert.throws(() => parse(xml('9999', '00000000', ['bad'])), CcgError);
  const unknown = publicCcgLookup(parse(xml('9999', '00000000', ['0000000'])));
  assert.equal(unknown.outcome, 'rejected'); assert.equal(unknown.ncm, undefined); assert.deepEqual(unknown.cest, []);
  assert.deepEqual(unknown.warnings, ['rejected_fiscal_data_omitted']);
  assert.equal(ccgLookupPublicSchema.safeParse({ ...unknown, warnings: [] }).success, false);
});
