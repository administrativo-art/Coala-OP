import assert from 'node:assert/strict';
import test from 'node:test';

import { downloadPayrollSignedBytes } from '../../src/features/dp/payroll-cycle/signed-download';

test('download assinado valida cada redirect e limita stream antes de acumular bytes', async () => {
  let calls = 0;
  const redirect = (async (_url: string, init: RequestInit) => {
    calls++;
    assert.equal(init.redirect, 'manual');
    return Response.redirect('https://evil.example/secret.pdf', 302);
  }) as typeof fetch;
  await assert.rejects(downloadPayrollSignedBytes('https://api.autentique.com.br/document.pdf', redirect),
    { code: 'DP_PAYSLIP_SIGNED_URL_INVALID' });
  assert.equal(calls, 1, 'destino estrangeiro nunca é acessado');
  const oversized = (async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(30 * 1024 * 1024 + 1)); controller.close(); },
  }), { status: 200 })) as typeof fetch;
  await assert.rejects(downloadPayrollSignedBytes('https://storage.googleapis.com/demo.pdf', oversized),
    { code: 'DP_PAYSLIP_SIGNED_BYTES_LIMIT' });
  const valid = (async () => new Response('%PDF-1.4\n%%EOF', { status: 200 })) as typeof fetch;
  assert.equal((await downloadPayrollSignedBytes('https://api.autentique.com.br/document.pdf', valid)).subarray(0, 5).toString(), '%PDF-');
});
