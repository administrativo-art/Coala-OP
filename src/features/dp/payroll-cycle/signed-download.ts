import { AppError } from '@/lib/observability/app-error';

const MAX_BYTES = 30 * 1024 * 1024;
export const allowedPayrollSignedUrl = (value: string) => {
  try { const url = new URL(value); return url.protocol === 'https:'
    && ['painel.autentique.com.br', 'api.autentique.com.br', 'storage.googleapis.com'].includes(url.hostname); }
  catch { return false; }
};
const fail = (code: string, message: string) => new AppError({ code, kind: 'TRANSIENT_EXTERNAL', safeMessage: message });

/** No automatic redirect, unbounded arrayBuffer or redirect to an arbitrary host. */
export async function downloadPayrollSignedBytes(url: string, fetcher: typeof fetch): Promise<Buffer> {
  let current = url;
  for (let redirects = 0; redirects <= 2; redirects += 1) {
    if (!allowedPayrollSignedUrl(current)) throw fail('DP_PAYSLIP_SIGNED_URL_INVALID', 'Origem assinada não autorizada.');
    const response = await fetcher(current, { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || redirects === 2) throw fail('DP_PAYSLIP_SIGNED_REDIRECT_INVALID', 'Redirecionamento do arquivo assinado inválido.');
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok || !response.body) throw fail('DP_PAYSLIP_SIGNED_DOWNLOAD', 'Arquivo assinado ainda indisponível.');
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BYTES)
      throw fail('DP_PAYSLIP_SIGNED_BYTES_LIMIT', 'Arquivo assinado excede o limite.');
    const reader = response.body.getReader();
    const chunks: Buffer[] = []; let length = 0;
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.byteLength;
        if (length > MAX_BYTES) throw fail('DP_PAYSLIP_SIGNED_BYTES_LIMIT', 'Arquivo assinado excede o limite.');
        chunks.push(Buffer.from(next.value));
      }
    } catch (cause) { await reader.cancel().catch(() => undefined); throw cause; }
    return Buffer.concat(chunks, length);
  }
  throw fail('DP_PAYSLIP_SIGNED_REDIRECT_INVALID', 'Redirecionamento do arquivo assinado inválido.');
}
