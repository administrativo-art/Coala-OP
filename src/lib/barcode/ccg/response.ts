import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { BarcodeValidator } from '../barcode-validator';
import { CCG_BINDING, CCG_CONTRACT, CCG_MAX_RESPONSE_BYTES, CCG_NAMESPACE, CCG_SOAP_NAMESPACE, CcgError, validateCcgGtin, type CcgResult } from './contract';

import { boundedCcgCount, ccgStatusClass, ccgNcmLengthClass, CCG_RESPONSE_FIELDS, type CcgResponseDetails, type CcgResponseStage } from './response-details';

type XmlNode = { name: string; attributes: Record<string, string>; children: XmlNode[]; text: string };

function invalid(stage: CcgResponseStage, reason: CcgResponseDetails['reason'], extra: Omit<CcgResponseDetails, 'stage' | 'reason'> = {}): never {
  throw new CcgError('XML_INVALID', undefined, { stage, reason, ...extra });
}
function parseXml(xml: string | Uint8Array): XmlNode {
  const bytes = typeof xml === 'string' ? Buffer.from(xml, 'utf8') : xml;
  if (bytes.byteLength > CCG_MAX_RESPONSE_BYTES) throw new CcgError('RESPONSE_TOO_LARGE', undefined, { stage: 'xml', reason: 'size' });
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return invalid('xml', 'utf8'); }
  if (/<!/i.test(text)) {
    const first = text.match(/<!--|<!\[CDATA\[|<!DOCTYPE|<!ENTITY|<!/i)?.[0].toUpperCase();
    return invalid('xml', first === '<!--' || first === '<![CDATA[' ? 'comment_cdata' : first === '<!DOCTYPE' || first === '<!ENTITY' ? 'doctype_entity' : 'declaration');
  } // Acceptance unchanged: no DTD, ENTITY, CDATA or comments.
  if (/&(?!(?:amp|lt|gt|apos|quot|#\d+|#x[0-9a-fA-F]+);)/.test(text)) return invalid('xml', 'entity');
  text = text.replace(/^\uFEFF/, '').replace(/^<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']UTF-8["'])?\s*\?>/i, '');
  if (text.includes('<?')) return invalid('xml', 'declaration');
  if (XMLValidator.validate(text) !== true) return invalid('xml', 'syntax');
  let count = 0;
  const nodes = (rows: Record<string, unknown>[], depth: number): XmlNode[] => {
    if (depth > 8) return invalid('xml', 'depth');
    return rows.flatMap(row => {
      const keys = Object.keys(row).filter(key => key !== ':@');
      if (keys.length !== 1) return invalid('xml', 'shape');
      if (keys[0] === '#text') { if (String(row['#text']).trim()) return invalid('xml', 'text'); return []; }
      if (++count > 64) return invalid('xml', 'nodes');
      if (!Array.isArray(row[keys[0]])) return invalid('xml', 'shape');
      const childRows = row[keys[0]] as Record<string, unknown>[];
      const content = childRows.filter(child => Object.hasOwn(child, '#text'));
      return [{ name: keys[0], attributes: (row[':@'] ?? {}) as Record<string, string>,
        text: content.map(child => String(child['#text'])).join(''),
        children: nodes(childRows.filter(child => !Object.hasOwn(child, '#text')), depth + 1) }];
    });
  };
  try {
    const parsed = new XMLParser({ preserveOrder: true, ignoreAttributes: false, parseTagValue: false,
      parseAttributeValue: false, trimValues: false, processEntities: true, htmlEntities: false }).parse(text);
    const root = nodes(parsed, 0);
    if (root.length !== 1) return invalid('xml', 'count', { count: boundedCcgCount(root.length) });
    return root[0];
  } catch (error) { if (error instanceof CcgError) throw error; return invalid('xml', 'syntax'); }
}

const token = (value: string, max: number, min = 1) => value.length >= min && value.length <= max && /^[!-ÿ](?:[ -ÿ]*[!-ÿ])?$/.test(value);
function validResponseDate(value: string) {
  const match = /^(20\d{2})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)([+-](?:0\d|10|11):00|\+12:00)$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const calendar = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return calendar.getUTCFullYear() === Number(match[1]) && calendar.getUTCMonth() + 1 === Number(match[2]) && calendar.getUTCDate() === Number(match[3]);
}

type Namespaces = Record<string, string>;
function expanded(node: XmlNode, inherited: Namespaces, stage: CcgResponseStage) {
  const namespaces = { ...inherited };
  for (const [key, value] of Object.entries(node.attributes)) {
    if (key === '@_xmlns') namespaces[''] = value;
    else if (key.startsWith('@_xmlns:')) namespaces[key.slice(8)] = value;
  }
  const parts = node.name.split(':');
  if (parts.length > 2 || (parts.length === 2 && !namespaces[parts[0]])) return invalid(stage, 'namespace', { namespace: 'missing' });
  return { local: parts.at(-1)!, namespace: namespaces[parts.length === 2 ? parts[0] : ''], namespaces };
}
function namespaceCategory(actual: string | undefined, expected: string): NonNullable<CcgResponseDetails['namespace']> {
  return actual === expected ? 'expected' : !actual ? 'missing' : actual === 'http://schemas.xmlsoap.org/soap/envelope/' ? 'soap11' : 'other';
}
function attributes(node: XmlNode, stage: CcgResponseStage, allowed: string[] = [], field?: CcgResponseDetails['field']) {
  if (Object.keys(node.attributes).some(key => key !== '@_xmlns' && !key.startsWith('@_xmlns:') && !allowed.includes(key))) return invalid(stage, 'attributes', { ...(field ? { field } : {}) });
}
function container(node: XmlNode, inherited: Namespaces, namespace: string, local: string, stage: CcgResponseStage) {
  const name = expanded(node, inherited, stage);
  if (name.namespace !== namespace) return invalid(stage, 'namespace', { namespace: namespaceCategory(name.namespace, namespace) });
  if (name.local !== local) return invalid(stage, 'element');
  if (node.text.trim()) return invalid(stage, node.children.length ? 'mixed' : 'text');
  attributes(node, stage); return name.namespaces;
}
function soapPayload(root: XmlNode) {
  const envelope = container(root, {}, CCG_SOAP_NAMESPACE, 'Envelope', 'soap_envelope');
  const children = [...root.children];
  if (children[0] && expanded(children[0], envelope, 'soap_header').local === 'Header') {
    const header = children.shift()!; container(header, envelope, CCG_SOAP_NAMESPACE, 'Header', 'soap_header');
    if (header.children.length) return invalid('soap_header', 'count', { count: boundedCcgCount(header.children.length) });
  }
  if (children.length !== 1) return invalid('soap_body', 'count', { count: boundedCcgCount(children.length) });
  const body = children[0], bodyNs = container(body, envelope, CCG_SOAP_NAMESPACE, 'Body', 'soap_body');
  if (body.children.length !== 1) return invalid('soap_response', 'count', { count: boundedCcgCount(body.children.length) });
  const response = body.children[0]; const responseName = expanded(response, bodyNs, 'soap_response');
  if (responseName.namespace === CCG_SOAP_NAMESPACE && responseName.local === 'Fault') throw new CcgError('SOAP_FAULT', undefined, { stage: 'soap_response', reason: 'fault' });
  const responseNs = container(response, bodyNs, CCG_BINDING.namespace, CCG_BINDING.response, 'soap_response');
  if (response.children.length !== 1) return invalid('soap_result', 'count', { count: boundedCcgCount(response.children.length) });
  const result = response.children[0]; const resultNs = container(result, responseNs, CCG_BINDING.namespace, CCG_BINDING.output, 'soap_result');
  if (result.children.length !== 1) return invalid('soap_result', result.children.length ? 'count' : 'empty', { count: boundedCcgCount(result.children.length) });
  return { root: result.children[0], namespaces: resultNs };
}

function parseReturn(root: XmlNode, inherited: Namespaces, requestedGtin: string, retrievedAt: string): CcgResult {
  validateCcgGtin(requestedGtin);
  if (!Number.isFinite(Date.parse(retrievedAt))) return invalid('return', 'date');
  const rootName = expanded(root, inherited, 'return');
  if (rootName.local !== 'retConsGTIN') return invalid('return', 'element');
  if (rootName.namespace !== CCG_NAMESPACE) return invalid('return', 'namespace', { namespace: namespaceCategory(rootName.namespace, CCG_NAMESPACE) });
  if (root.attributes['@_versao'] !== '1.00') return invalid('return', 'version');
  if (root.text.trim()) return invalid('return', root.children.length ? 'mixed' : 'text');
  attributes(root, 'return', ['@_versao']);
  const order = CCG_RESPONSE_FIELDS;
  const values = new Map<string, string[]>(); let previous = -1;
  for (const child of root.children) {
    const name = expanded(child, rootName.namespaces, 'field');
    const field = order.find(value => value === name.local); const position = field ? order.indexOf(field) : -1;
    if (name.namespace !== CCG_NAMESPACE) return invalid('field', 'namespace', { namespace: namespaceCategory(name.namespace, CCG_NAMESPACE), ...(field ? { field } : {}) });
    if (position < previous && position >= 0) return invalid('field', 'order', { field });
    if (position < 0) return invalid('field', 'element');
    if (child.children.length) return invalid('field', child.text.trim() ? 'mixed' : 'element', { field });
    attributes(child, 'field', [], field); previous = position;
    const rows = [...(values.get(name.local) ?? []), child.text];
    if (rows.length > (name.local === 'CEST' ? 3 : 1)) return invalid('field', 'duplicate', { field, count: boundedCcgCount(rows.length) });
    values.set(name.local, rows);
  }
  const get = (name: string) => values.get(name)?.[0];
  const verAplic = get('verAplic'), cStat = get('cStat'), xMotivo = get('xMotivo'), dhResp = get('dhResp');
  function requiredText(field: CcgResponseDetails['field'], value: string | undefined, max: number): asserts value is string {
    if (!value) return invalid('field', 'missing', { field });
    if (!token(value, max)) return invalid('field', value.length > max ? 'length' : 'pattern', { field });
  }
  requiredText('verAplic', verAplic, 20);
  if (!cStat) return invalid('field', 'missing', { field: 'cStat' });
  if (!/^\d{3,4}$/.test(cStat)) return invalid('field', 'pattern', { field: 'cStat' });
  requiredText('xMotivo', xMotivo, 255);
  if (!dhResp) return invalid('field', 'missing', { field: 'dhResp' });
  if (!validResponseDate(dhResp)) return invalid('field', 'date', { field: 'dhResp' });
  const statusClass = ccgStatusClass(cStat);
  const partial = statusClass === '9497' || statusClass === '9498', success = statusClass === '9490';
  const knownRejection = ['9491', '9492', '9493', '9494', '9495', '9496', '656'].includes(statusClass);
  const gtin = get('GTIN'), type = get('tpGTIN'), xProd = get('xProd');
  // Read-only tolerance of fiscal placeholders in known negative/partial replies, not XSD conformance.
  const ncm = knownRejection || partial ? undefined : get('NCM');
  const rawCest = values.get('CEST') ?? [];
  const cest = knownRejection ? [] : partial ? rawCest.filter(value => /^\d{7}$/.test(value)) : rawCest;
  if (gtin !== undefined) {
    if (!/^\d+$/.test(gtin)) return invalid('field', 'pattern', { field: 'GTIN' });
    if (!BarcodeValidator.validate(gtin).ok) return invalid('field', [8, 12, 13, 14].includes(gtin.length) ? 'checksum' : 'length', { field: 'GTIN' });
  }
  if (type !== undefined && !['8', '12', '13', '14'].includes(type)) return invalid('field', 'pattern', { field: 'tpGTIN' });
  if (gtin !== undefined && type !== undefined && Number(type) !== gtin.length) return invalid('field', 'length', { field: 'tpGTIN' });
  if (xProd !== undefined && !token(xProd, 500, 2)) return invalid('field', xProd.length < 2 || xProd.length > 500 ? 'length' : 'pattern', { field: 'xProd' });
  if (ncm !== undefined && !/^\d{8}$/.test(ncm)) return invalid('field', ncm.length !== 8 ? 'length' : 'pattern', { field: 'NCM', statusClass, ncmLengthClass: ccgNcmLengthClass(ncm.length) });
  if (cest.some(code => !/^\d{7}$/.test(code))) return invalid('field', cest.some(code => code.length !== 7) ? 'length' : 'pattern', { field: 'CEST' });
  if (gtin && gtin !== requestedGtin) throw new CcgError('GTIN_MISMATCH', undefined, { stage: 'field', reason: 'mismatch', field: 'GTIN' });
  const usable = success && Boolean(gtin && type && xProd && ncm); const reveal = success || partial;
  return { source: 'sefaz_svrs_ccg', retrievedAt, contract: CCG_CONTRACT, transportVerification: 'not_proven', requestedGtin,
    layoutVersion: '1.00', verAplic, cStat, xMotivo, dhResp,
    outcome: success ? usable ? 'success' : 'partial' : partial ? 'partial' : 'rejected',
    ...(reveal && gtin ? { gtin } : {}), ...(reveal && type ? { tpGTIN: Number(type) as 8 | 12 | 13 | 14 } : {}),
    ...(reveal && xProd ? { xProd } : {}), ...(success && ncm ? { ncm } : {}), cest: reveal ? cest : [], statusAllowsFiscalData: usable,
    warnings: partial ? ['partial_documentation_conflict', 'rejected_fiscal_data_omitted'] : !success ? ['rejected_fiscal_data_omitted'] : usable ? [] : ['success_missing_optional_fields'] };
}

/** Pinned inner XSD payload; can also inspect the proven SOAP wrapper without guessing alternatives. */
export function parseCcgResponse(xml: string | Uint8Array, requestedGtin: string, retrievedAt: string): CcgResult {
  const root = parseXml(xml); const name = expanded(root, {}, 'return');
  if (name.namespace === CCG_SOAP_NAMESPACE && name.local === 'Envelope') {
    const payload = soapPayload(root); return parseReturn(payload.root, payload.namespaces, requestedGtin, retrievedAt);
  }
  return parseReturn(root, {}, requestedGtin, retrievedAt);
}
/** Real lookup requires the complete SOAP1.2 wrapper pinned by the official WSDL. */
export function parseCcgSoapResponse(xml: string | Uint8Array, requestedGtin: string, retrievedAt: string): CcgResult {
  const payload = soapPayload(parseXml(xml)); return parseReturn(payload.root, payload.namespaces, requestedGtin, retrievedAt);
}
