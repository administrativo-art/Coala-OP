import { assertCcgProductionReady, CCG_ENDPOINT, CCG_MAX_RESPONSE_BYTES, CCG_TIMEOUT_MS, CcgError, validateCcgGtin } from './contract';
import { parseCcgSoapResponse } from './response';

/** Isolated transport boundary; callers cannot supply an alternative endpoint or SOAP body. */
export interface CcgMtlsTransport {
  exchange(request: Readonly<{ endpoint: typeof CCG_ENDPOINT; gtin: string; layoutVersion: '1.00';
    mutualTlsRequired: true; redirect: 'error'; timeoutMs: number; maxResponseBytes: number; signal: AbortSignal }>): Promise<Uint8Array>;
}

/** One explicit exchange, with no global cache, persistence or retry. */
export async function lookupCcgWithTransport(gtin: string, transport: CcgMtlsTransport, clock: () => Date = () => new Date(), timeoutMs = CCG_TIMEOUT_MS) {
  validateCcgGtin(gtin); assertCcgProductionReady();
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > CCG_TIMEOUT_MS) throw new CcgError('INPUT_INVALID');
  const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new CcgError('TIMEOUT')); }, timeoutMs); });
    const bytes = await Promise.race([transport.exchange({ endpoint: CCG_ENDPOINT, gtin, layoutVersion: '1.00', mutualTlsRequired: true,
      redirect: 'error', timeoutMs, maxResponseBytes: CCG_MAX_RESPONSE_BYTES, signal: controller.signal }), timeout]);
    return parseCcgSoapResponse(bytes, gtin, clock().toISOString());
  } catch (error) { if (error instanceof CcgError) throw error; throw new CcgError('TRANSPORT_FAILED'); }
  finally { if (timer) clearTimeout(timer); }
}
