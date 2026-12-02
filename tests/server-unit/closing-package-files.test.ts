import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { listClosingPackageFiles, readClosingPackageFile } from '../../src/features/dp/time-adjustments/closing-package.server';

const pdf = Buffer.from('%PDF-enviado');
const hash = createHash('sha256').update(pdf).digest('hex');
const record = { closureVersion: 2, attempt: 2, status: 'sent', sentAt: '2026-12-02T10:00:00.000Z', signedAt: null,
  bundle: { storagePath: 'v2/t2/pacote.pdf', sha256: hash }, employerSignature: { storagePath: 'v2/t2/pacote.pdf.p7s' },
  signedStoragePath: null, signedSha256: null,
  attempts: [{ attempt: 1, endedStatus: 'refused', sentAt: '2026-12-01T10:00:00.000Z', bundle: { storagePath: 'v2/t1/pacote.pdf', sha256: 'outro' }, employerSignaturePath: null }] };

function deps() {
  const logs: Array<Record<string, unknown>> = [];
  const version = { collection: () => ({ doc: () => ({ get: async () => ({ data: () => record }) }) }) };
  return { logs, injected: {
    hrDb: { collection: () => ({ doc: () => ({ collection: () => ({ listDocuments: async () => [version] }) }) }) },
    mainDb: { collection: () => ({ add: async (value: Record<string, unknown>) => { logs.push(value); } }) },
    storage: { save: async () => {}, download: async () => pdf },
    now: () => new Date('2026-12-02T12:00:00.000Z'),
  } as never };
}
const context = (over: Record<string, unknown> = {}) => ({ workspace_id: 'w', decoded: { uid: 'dp' }, isDefaultAdmin: true, permissions: { dp: {} }, userDoc: {}, ...over }) as never;
const query = { competence: '2026-11', employeeUid: 'u1' };

test('lista os envios de cada versão sem expor caminhos de armazenamento', async () => {
  const { entries } = await listClosingPackageFiles(context(), query, deps().injected);
  assert.deepEqual(entries.map((item) => [item.version, item.attempt, item.status, item.current, item.files]),
    [[2, 2, 'sent', true, ['sent', 'company_signature']], [2, 1, 'refused', false, ['sent']]]);
  assert.doesNotMatch(JSON.stringify(entries), /pacote\.pdf/);
});

test('o download confere o hash e registra quem baixou', async () => {
  const run = deps();
  const file = await readClosingPackageFile(context(), { ...query, version: 2, attempt: 2, file: 'sent' }, run.injected);
  assert.equal(file.contentType, 'application/pdf');
  assert.deepEqual([run.logs.length, run.logs[0].action, run.logs[0].user_id], [1, 'closing_package_downloaded', 'dp']);
  await assert.rejects(readClosingPackageFile(context(), { ...query, version: 2, attempt: 1, file: 'sent' }, run.injected), { code: 'PTRP_PACKAGE_FILE_INTEGRITY' });
  assert.equal(run.logs.length, 1);
});

test('sem a permissão de conferência da folha nada é listado nem baixado', async () => {
  await assert.rejects(listClosingPackageFiles(context({ isDefaultAdmin: false }), query, deps().injected));
  await assert.rejects(readClosingPackageFile(context({ viewAs: { uid: 'x' } }), { ...query, version: 2, attempt: 2, file: 'sent' }, deps().injected));
});
