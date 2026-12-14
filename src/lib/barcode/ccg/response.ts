import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { BarcodeValidator } from '../barcode-validator';
import { CCG_CONTRACT, CCG_MAX_RESPONSE_BYTES, CCG_NAMESPACE, CcgError, type CcgResult } from './contract';

type XmlNode = { name: string; attributes: Record<string, string>; children: XmlNode[]; text: string };

function invalid(): never { throw new CcgError('XML_INVALID'); }
function parseXml(xml: string | Uint8Array): XmlNode {
  const bytes = typeof xml === 'string' ? Buffer.from(xml, 'utf8') : xml;
  if (bytes.byteLength > CCG_MAX_RESPONSE_BYTES) throw new CcgError('RESPONSE_TOO_LARGE');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return invalid(); }
  if (/<!/i.test(text)) return invalid(); // No DTD, ENTITY, CDATA or comments; response layout needs none.
  if (/&(?!(?:amp|lt|gt|apos|quot|#\d+|#x[0-9a-fA-F]+);)/.test(text)) return invalid();
  text = text.replace(/^\uFEFF/, '').replace(/^<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']UTF-8["'])?\s*\?>/i, '');
  if (text.includes('<?') || XMLValidator.validate(text) !== true) return invalid();
  let count = 0;
  const nodes = (rows: Record<string, unknown>[], depth: number): XmlNode[] => {
    if (depth > 8) return invalid();
    return rows.flatMap(row => {
      const keys = Object.keys(row).filter(key => key !== ':@');
      if (keys.length !== 1) return invalid();
      if (keys[0] === '#text') { if (String(row['#text']).trim()) return invalid(); return []; }
      if (++count > 64 || !Array.isArray(row[keys[0]])) return invalid();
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
    if (root.length !== 1) return invalid();
    return root[0];
  } catch (error) { if (error instanceof CcgError) throw error; return invalid(); }
}

const token = (value: string, max: number, min = 1) => value.length >= min && value.length <= max && /^[!-ÿ](?:[ -ÿ]*[!-ÿ])?$/.test(value);
function validResponseDate(value: string) {
  const match = /^(20\d{2})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)([+-](?:0\d|10|11):00|\+12:00)$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const calendar = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return calendar.getUTCFullYear() === Number(match[1]) && calendar.getUTCMonth() + 1 === Number(match[2]) && calendar.getUTCDate() === Number(match[3]);
}

/** Parses the XSD-fixed data payload. Success SOAP wrappers are deliberately unavailable until binding is proven. */
export function parseCcgResponse(xml: string | Uint8Array, requestedGtin: string, retrievedAt: string): CcgResult {
  const input = BarcodeValidator.validate(requestedGtin);
  if (!/^\d+$/.test(requestedGtin) || !input.ok) throw new CcgError('INPUT_INVALID');
  if (!Number.isFinite(Date.parse(retrievedAt))) return invalid();
  const root = parseXml(xml);
  const envelopePrefix = root.name.includes(':') ? root.name.split(':')[0] : '';
  const soapNamespace = root.attributes[envelopePrefix ? `@_xmlns:${envelopePrefix}` : '@_xmlns'];
  if (root.name.split(':').at(-1) === 'Envelope' && soapNamespace === 'http://www.w3.org/2003/05/soap-envelope'
    && root.children.some(body => body.name.split(':').at(-1) === 'Body' && body.children.some(child => child.name.split(':').at(-1) === 'Fault'))) throw new CcgError('SOAP_FAULT');
  if (root.name !== 'retConsGTIN' || root.attributes['@_xmlns'] !== CCG_NAMESPACE || root.attributes['@_versao'] !== '1.00'
    || Object.keys(root.attributes).length !== 2 || root.text.trim()) return invalid();
  const order = ['verAplic', 'cStat', 'xMotivo', 'dhResp', 'GTIN', 'tpGTIN', 'xProd', 'NCM', 'CEST'];
  const values = new Map<string, string[]>(); let previous = -1;
  for (const child of root.children) {
    const position = order.indexOf(child.name);
    if (position < previous || position < 0 || child.children.length || Object.keys(child.attributes).length) return invalid();
    previous = position;
    const rows = [...(values.get(child.name) ?? []), child.text];
    if (rows.length > (child.name === 'CEST' ? 3 : 1)) return invalid();
    values.set(child.name, rows);
  }
  const get = (name: string) => values.get(name)?.[0];
  const verAplic = get('verAplic'), cStat = get('cStat'), xMotivo = get('xMotivo'), dhResp = get('dhResp');
  if (!verAplic || !token(verAplic, 20) || !cStat || !/^\d{3,4}$/.test(cStat) || !xMotivo || !token(xMotivo, 255) || !dhResp || !validResponseDate(dhResp)) return invalid();
  const gtin = get('GTIN'), type = get('tpGTIN'), xProd = get('xProd'), ncm = get('NCM'), cest = values.get('CEST') ?? [];
  if ((gtin !== undefined && !BarcodeValidator.validate(gtin).ok) || (type !== undefined && !['8', '12', '13', '14'].includes(type))
    || (gtin !== undefined && type !== undefined && Number(type) !== gtin.length)
    || (xProd !== undefined && !token(xProd, 500, 2)) || (ncm !== undefined && !/^\d{8}$/.test(ncm)) || cest.some(code => !/^\d{7}$/.test(code))) return invalid();
  if (gtin && gtin.padStart(14, '0') !== requestedGtin.padStart(14, '0')) throw new CcgError('GTIN_MISMATCH');
  const partial = cStat === '9497' || cStat === '9498';
  const success = cStat === '9490';
  const usable = success && Boolean(gtin && type && xProd && ncm);
  const reveal = success || partial;
  return { source: 'sefaz_svrs_ccg', retrievedAt, contract: CCG_CONTRACT, transportVerification: 'not_proven', requestedGtin,
    layoutVersion: '1.00', verAplic, cStat, xMotivo, dhResp,
    outcome: success ? usable ? 'success' : 'partial' : partial ? 'partial' : 'rejected',
    ...(reveal && gtin ? { gtin } : {}), ...(reveal && type ? { tpGTIN: Number(type) as 8 | 12 | 13 | 14 } : {}),
    ...(reveal && xProd ? { xProd } : {}), ...(success && ncm ? { ncm } : {}), cest: reveal ? cest : [], statusAllowsFiscalData: usable,
    warnings: partial ? ['partial_documentation_conflict', 'rejected_fiscal_data_omitted'] : !success ? ['rejected_fiscal_data_omitted'] : usable ? [] : ['success_missing_optional_fields'] };
}
