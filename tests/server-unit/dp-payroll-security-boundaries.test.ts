import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readBoundedPayrollAttachment, savePayrollOriginal } from '../../src/features/dp/payroll-cycle/inbound.server';
import { uniqueQueryParams } from '../../src/lib/security/unique-query-params';
import { createAndStoreConfirmedPaymentProof } from '../../src/lib/integrations/inter/proof.server';

test('query duplicada falha antes de colapsar seletor e stream sem comprimento cancela acima de 15 MiB', async () => {
  for (const key of ['cycleId', 'version', 'page', 'organizationKey', 'uid', 'cursor']) {
    const params = new URLSearchParams([[key, 'A'], [key, 'B']]);
    assert.throws(() => uniqueQueryParams(params), { code: 'DUPLICATE_QUERY_PARAMETER' });
  }
  assert.deepEqual(uniqueQueryParams(new URLSearchParams([['cycleId', 'A']])), { cycleId: 'A' });
  let cancelled = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024)); controller.enqueue(new Uint8Array(8 * 1024 * 1024)); },
    cancel() { cancelled += 1; },
  });
  assert.equal(await readBoundedPayrollAttachment(new Response(stream)), null);
  assert.equal(cancelled, 1);
  const small = Buffer.from('%PDF-1.4\n%%EOF');
  assert.deepEqual(await readBoundedPayrollAttachment(new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(small.subarray(0, 4)); controller.enqueue(small.subarray(4)); controller.close(); },
  }))), small);
});

test('produtor fixa hash e generation da escrita e reconcilia só bytes idênticos após resposta perdida', async () => {
  const request = { id: 'proof-demo', amount: 100, description: 'Salário sintético',
    status: 'paid', paidAt: '2026-12-10T12:00:00.000Z', sourceType: 'salary' } as Parameters<typeof createAndStoreConfirmedPaymentProof>[0];
  let saved: { bytes: Buffer; metadata: { paymentRequestId: string; sha256: string }; generation: string } | null = null;
  let attempts = 0;
  const file = {
    async save(bytes: Buffer, options: { preconditionOpts: { ifGenerationMatch: number };
      metadata: { metadata: { paymentRequestId: string; sha256: string } } }) {
      attempts += 1;
      assert.equal(options.preconditionOpts.ifGenerationMatch, 0);
      if (saved) throw Object.assign(new Error('already exists'), { code: 412 });
      saved = { bytes: Buffer.from(bytes), metadata: options.metadata.metadata, generation: '812' };
    },
    async getMetadata() { assert.ok(saved); return [{ generation: saved.generation, metadata: saved.metadata }]; },
    async download() { assert.ok(saved); return [saved.bytes]; },
  };
  const dependency = { file: (path: string) => {
    assert.equal(path, 'financial/payment-proofs/proof-demo/comprovante-pagamento.pdf');
    return file;
  } } as unknown as NonNullable<Parameters<typeof createAndStoreConfirmedPaymentProof>[1]>;
  const first = await createAndStoreConfirmedPaymentProof(request, dependency);
  const stored = saved as { bytes: Buffer; metadata: { paymentRequestId: string; sha256: string }; generation: string } | null;
  assert.ok(stored);
  assert.equal(first.proofSha256, createHash('sha256').update(stored.bytes).digest('hex'));
  assert.equal(first.proofGeneration, '812');
  assert.deepEqual(await createAndStoreConfirmedPaymentProof(request, dependency), first);
  assert.equal(attempts, 2);
  await assert.rejects(createAndStoreConfirmedPaymentProof({ ...request, paidAt: undefined }, dependency), /sem data/);
  assert.equal(attempts, 2, 'data ausente falha antes de qualquer escrita');
  stored.bytes = Buffer.from('%PDF-1.4\nchanged\n%%EOF');
  await assert.rejects(createAndStoreConfirmedPaymentProof(request, dependency), /diverge/);
  const oldProject = process.env.GCLOUD_PROJECT;
  process.env.GCLOUD_PROJECT = 'demo-coala-repository';
  try {
    await assert.rejects(createAndStoreConfirmedPaymentProof(request), { code: 'DP_PAYROLL_DEMO_PROVIDER_REQUIRED' });
  } finally {
    if (oldProject === undefined) delete process.env.GCLOUD_PROJECT;
    else process.env.GCLOUD_PROJECT = oldProject;
  }
});

test('original da folha cria uma vez e só retoma o objeto que ainda contém os mesmos bytes', async () => {
  const path = 'hr/payroll-cycles/demo/cycle/statements/source/demo.pdf';
  const bytes = Buffer.from('%PDF-1.4\n%%EOF'), sha256 = createHash('sha256').update(bytes).digest('hex');
  let stored: Buffer | null = null;
  const file = {
    async save(current: Buffer, options: { preconditionOpts: { ifGenerationMatch: number }; metadata: { metadata: { sha256: string } } }) {
      assert.equal(options.preconditionOpts.ifGenerationMatch, 0);
      assert.equal(options.metadata.metadata.sha256, sha256);
      if (stored) throw Object.assign(new Error('object already exists'), { code: 412 });
      stored = Buffer.from(current);
    },
    async getMetadata() { return [{ size: String(bytes.length), metadata: { sha256 } }]; },
    async download() { return [stored]; },
  };
  const fakeStorage = ((key: string) => { assert.equal(key, path); return file; }) as unknown as NonNullable<Parameters<typeof savePayrollOriginal>[3]>;
  await savePayrollOriginal(path, bytes, {}, fakeStorage);
  await savePayrollOriginal(path, bytes, {}, fakeStorage);
  stored = Buffer.alloc(bytes.length, 'x');
  await assert.rejects(savePayrollOriginal(path, bytes, {}, fakeStorage), { code: 'DP_PAYROLL_INBOUND_ARTIFACT_CONFLICT' });
});
