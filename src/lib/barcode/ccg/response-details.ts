const stages = ['http', 'xml', 'soap_envelope', 'soap_header', 'soap_body', 'soap_response', 'soap_result', 'return', 'field'] as const;
const reasons = ['status', 'mime', 'encoding', 'size', 'utf8', 'declaration', 'doctype_entity', 'comment_cdata', 'entity', 'syntax', 'depth', 'nodes', 'shape', 'namespace', 'attributes', 'text', 'empty', 'mixed', 'element', 'count', 'version', 'missing', 'duplicate', 'order', 'length', 'pattern', 'date', 'checksum', 'mismatch', 'fault', 'stream', 'aborted', 'timeout', 'transport'] as const;
export const CCG_RESPONSE_FIELDS = ['verAplic', 'cStat', 'xMotivo', 'dhResp', 'GTIN', 'tpGTIN', 'xProd', 'NCM', 'CEST'] as const;
const namespaces = ['expected', 'soap11', 'other', 'missing'] as const;
const mimes = ['soap', 'xml', 'html', 'other', 'missing'] as const;
const statusClasses = ['9490', '9491', '9492', '9493', '9494', '9495', '9496', '9497', '9498', '656', 'other'] as const;
const ncmLengthClasses = ['empty', 'short', 'eight', 'long'] as const;
export type CcgResponseStage = typeof stages[number];
export type CcgResponseDetails = Readonly<{
  stage: CcgResponseStage; reason: typeof reasons[number];
  field?: typeof CCG_RESPONSE_FIELDS[number]; namespace?: typeof namespaces[number];
  mime?: typeof mimes[number]; count?: 0 | 1 | 2 | 3 | 'many'; statusCode?: number;
  statusClass?: typeof statusClasses[number]; ncmLengthClass?: typeof ncmLengthClasses[number];
}>;

/** Only categorical values; remote strings, names, headers and payloads never cross this boundary. */
export function ccgResponseDetails(input: unknown): CcgResponseDetails | undefined {
  try {
    if (!input || typeof input !== 'object') return undefined;
    const value = input as Record<string, unknown>;
    const { stage, reason, field, namespace, mime, count, statusCode, statusClass, ncmLengthClass } = value;
    const member = <T extends string>(choices: readonly T[], item: unknown): item is T => typeof item === 'string' && choices.includes(item as T);
    if (!member(stages, stage) || !member(reasons, reason)) return undefined;
    const ncmFailure = stage === 'field' && field === 'NCM' && (reason === 'length' || reason === 'pattern');
    return Object.freeze({ stage, reason,
      ...(member(CCG_RESPONSE_FIELDS, field) ? { field } : {}),
      ...(member(namespaces, namespace) ? { namespace } : {}),
      ...(member(mimes, mime) ? { mime } : {}),
      ...([0, 1, 2, 3, 'many'].includes(count as number | string) ? { count: count as CcgResponseDetails['count'] } : {}),
      ...(typeof statusCode === 'number' && Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599 ? { statusCode } : {}),
      ...(ncmFailure && member(statusClasses, statusClass) ? { statusClass } : {}),
      ...(ncmFailure && member(ncmLengthClasses, ncmLengthClass) ? { ncmLengthClass } : {}),
    });
  } catch { return undefined; }
}
export const boundedCcgCount = (count: number): 0 | 1 | 2 | 3 | 'many' => count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count === 3 ? 3 : 'many';
export function ccgMimeCategory(value: string): typeof mimes[number] {
  if (!value) return 'missing';
  if (/^application\/soap\+xml(?:\s*;|$)/i.test(value)) return 'soap';
  if (/^(?:application|text)\/xml(?:\s*;|$)/i.test(value)) return 'xml';
  if (/^text\/html(?:\s*;|$)/i.test(value)) return 'html';
  return 'other';
}

export function ccgStatusClass(value: string): NonNullable<CcgResponseDetails['statusClass']> {
  return statusClasses.find(status => status !== 'other' && status === value) ?? 'other';
}
export function ccgNcmLengthClass(length: number): NonNullable<CcgResponseDetails['ncmLengthClass']> {
  return length === 0 ? 'empty' : length < 8 ? 'short' : length === 8 ? 'eight' : 'long';
}
