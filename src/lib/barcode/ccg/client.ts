import { BarcodeValidator } from '../barcode-validator';
import { CCG_ENDPOINT, CCG_MAX_RESPONSE_BYTES, CCG_TIMEOUT_MS, CcgError } from './contract';
import { parseCcgResponse } from './response';

/** Transport boundary only: no certificate/secret loader or guessed SOAP binding is supplied. */
export interface CcgMtlsTransport {
  exchange(request: Readonly<{ endpoint: typeof CCG_ENDPOINT; gtin: string; layoutVersion: '1.00';
    mutualTlsRequired: true; redirect: 'error'; timeoutMs: number; maxResponseBytes: number; signal: AbortSignal }>): Promise<Uint8Array>;
}

/** Explicit dependency required; currently usable with offline adapters. No global cache, persistence or retry. */
export async function lookupCcgWithTransport(gtin: string, transport: CcgMtlsTransport, clock: () => Date = () => new Date(), timeoutMs = CCG_TIMEOUT_MS) {
  if (!/^\d+$/.test(gtin) || !BarcodeValidator.validate(gtin).ok) throw new CcgError('INPUT_INVALID');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > CCG_TIMEOUT_MS) throw new CcgError('INPUT_INVALID');
  const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new CcgError('TIMEOUT')); }, timeoutMs); });
    const bytes = await Promise.race([transport.exchange({ endpoint: CCG_ENDPOINT, gtin, layoutVersion: '1.00', mutualTlsRequired: true,
      redirect: 'error', timeoutMs, maxResponseBytes: CCG_MAX_RESPONSE_BYTES, signal: controller.signal }), timeout]);
    return parseCcgResponse(bytes, gtin, clock().toISOString());
  } catch (error) { if (error instanceof CcgError) throw error; throw new CcgError('TRANSPORT_FAILED'); }
  finally { if (timer) clearTimeout(timer); }
}
