import { CCG_ERROR_MESSAGES, CcgError, validateCcgGtin } from '../../src/lib/barcode/ccg/contract';
import { ccgLookupPublicSchema } from '../../src/lib/barcode/ccg/public-result';
import { PaymentCliError, paymentCliFetch } from './payment-cli-transport';

const endpoint = 'https://op.coalashakes.com/api/integrations/ccg/gtin-lookup';
const maxJsonBytes = 16 * 1024;
async function boundedJson(response: Response): Promise<Record<string, unknown>> {
  try {
    if (!response.body || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw new Error();
    const length = response.headers.get('content-length');
    if (length && (!/^\d+$/.test(length) || Number(length) > maxJsonBytes)) throw new Error();
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
    try { while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length;
      if (size > maxJsonBytes) throw new Error(); chunks.push(part.value); } }
    finally { await reader.cancel().catch(() => undefined); }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value;
  } catch { throw new PaymentCliError('Resposta da consulta CCG inválida ou acima do limite local.'); }
}

/** Validation precedes session/token access. One authenticated Coala GET, never external SOAP from the CLI. */
export async function runCcgGtinLookup(gtin: string, getToken: () => Promise<string>, fetcher: typeof fetch = fetch) {
  try { validateCcgGtin(gtin); } catch (failure) {
    throw new PaymentCliError(failure instanceof CcgError && Object.hasOwn(CCG_ERROR_MESSAGES, failure.code) ? CCG_ERROR_MESSAGES[failure.code] : 'GTIN inválido para consulta CCG.');
  }
  let token: string;
  try { token = await getToken(); } catch { throw new PaymentCliError('Não foi possível autenticar a consulta CCG pela sessão oficial; credenciais omitidas.'); }
  const response = await paymentCliFetch(`${endpoint}?gtin=${gtin}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, fetcher);
  if (!response.ok) {
    let code: unknown;
    try { const value = await boundedJson(response); code = value.error && typeof value.error === 'object' ? (value.error as Record<string, unknown>).code : undefined; } catch { /* No raw response may become an error. */ }
    if (response.status === 503 && typeof code === 'string' && /^CCG_REMOTE_HTTP_[45]\d{2}$/.test(code)) throw new PaymentCliError(`Serviço CCG recusou a consulta (HTTP ${code.slice(-3)}); nenhum dado fiscal foi confirmado.`);
    throw new PaymentCliError(`Consulta CCG no Coala recusada (HTTP ${response.status}); nenhuma repetição ou alteração realizada.`);
  }
  const parsed = ccgLookupPublicSchema.safeParse(await boundedJson(response));
  if (!parsed.success || parsed.data.requestedGtin !== gtin) throw new PaymentCliError('Retorno CCG diverge do status, contrato ou GTIN solicitado.');
  return parsed.data;
}
