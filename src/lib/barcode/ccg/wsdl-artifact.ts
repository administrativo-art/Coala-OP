import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { CCG_MAX_RESPONSE_BYTES, CcgError } from './contract';

/** Artifact validation only. It does not select namespace/action/wrappers for a SOAP request. */
export function assertCcgWsdlArtifact(artifact: Uint8Array) {
  try {
    if (artifact.byteLength > CCG_MAX_RESPONSE_BYTES) throw new Error();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(artifact);
    if (/<!|<\?(?!xml)/i.test(text) || XMLValidator.validate(text) !== true) throw new Error();
    const roots = new XMLParser({ preserveOrder: true, ignoreAttributes: false, ignoreDeclaration: true,
      parseTagValue: false, processEntities: false }).parse(text) as Record<string, unknown>[];
    if (roots.length !== 1) throw new Error();
    const rootName = Object.keys(roots[0]).find(key => key !== ':@') ?? '';
    const prefix = rootName.includes(':') ? rootName.split(':')[0] : '';
    const attributes = roots[0][':@'] as Record<string, string> | undefined;
    if (rootName.split(':').at(-1) !== 'definitions'
      || attributes?.[prefix ? `@_xmlns:${prefix}` : '@_xmlns'] !== 'http://schemas.xmlsoap.org/wsdl/') throw new Error();
  } catch { throw new CcgError('DISCOVERY_INVALID'); }
}
