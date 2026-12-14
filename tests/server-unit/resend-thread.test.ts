import assert from 'node:assert/strict';
import test from 'node:test';

import { resendThreadHeaders, sendEmail } from '../../src/lib/email/resend';

test('Resend aceita somente Message-IDs válidos e preserva referências sem duplicar', () => {
  assert.deepEqual(resendThreadHeaders({ inReplyTo: '<reply@example.test>', references: ['<root@example.test>', '<reply@example.test>'] }),
    { 'In-Reply-To': '<reply@example.test>', References: '<root@example.test> <reply@example.test>' });
  assert.throws(() => resendThreadHeaders({ inReplyTo: '<x@example.test>\r\nBcc: victim@example.test' }));
  assert.throws(() => resendThreadHeaders({ inReplyTo: 'resend-email-id' }));
});

test('envio de resposta passa threading e idempotência ao provedor sem envio real', async () => {
  const oldFetch = globalThis.fetch;
  const oldKey = process.env.RESEND_API_KEY;
  let seen: { headers: Headers; body: Record<string, unknown> } | null = null;
  process.env.RESEND_API_KEY = 'demo-test-key';
  globalThis.fetch = async (_url, init) => {
    seen = { headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> };
    return Response.json({ id: 'email-demo' });
  };
  try {
    const result = await sendEmail({ to: 'contador@example.test', subject: 'Re: Folha', html: '<p>Resposta</p>',
      thread: { inReplyTo: '<message@example.test>' }, idempotencyKey: 'payroll_cycle_1_v1' });
    assert.equal(result.id, 'email-demo');
    assert.equal(seen!.headers.get('Idempotency-Key'), 'payroll_cycle_1_v1');
    assert.deepEqual(seen!.body.headers, { 'In-Reply-To': '<message@example.test>', References: '<message@example.test>' });
    await assert.rejects(sendEmail({ to: 'contador@example.test', subject: 'Folha', html: '<p>x</p>',
      thread: { inReplyTo: '<message@example.test>' } }));
    await assert.rejects(sendEmail({ to: 'contador@example.test', subject: 'Re: Folha', html: '<p>x</p>', idempotencyKey: 'bad\nkey' }));
  } finally {
    globalThis.fetch = oldFetch;
    if (oldKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = oldKey;
  }
});
