import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, readdir, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadCcgWsdlDiscovery } from '../../../scripts/financial/payment-cli-ccg-discovery';
import { paymentCliErrorMessage, paymentCliFetch } from '../../../scripts/financial/payment-cli-transport';

const xml = Buffer.from('<definitions xmlns="http://schemas.xmlsoap.org/wsdl/"/>');
const hash = createHash('sha256').update(xml).digest('hex');
const payload = { httpStatus: 200, outcome: 'artifact', sha256: hash, bytes: xml.length, bindingVerified: false, artifactBase64: xml.toString('base64') };
const endpoint = 'https://op.coalashakes.com/api/integrations/ccg/wsdl-discovery';

test('CLI consulta sóAPI fixa e grava/reutiliza WSDL privado por hash sem credencial ou material bruto na saída', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'coala-ccg-writer-'));
  try {
    const fake: typeof fetch = async (url, init) => { assert.equal(url, endpoint); assert.equal(init?.method, 'GET'); assert.equal((init?.headers as Record<string,string>).Authorization, 'Bearer FAKE_TOKEN'); return Response.json({ ...payload, key: 'SECRET_KEY' }); };
    const result = await downloadCcgWsdlDiscovery('FAKE_TOKEN', directory, fake);
    assert.ok('path' in result); if (!('path' in result)) return;
    assert.deepEqual(await readFile(result.path), xml); assert.equal((await stat(result.path)).mode & 0o777, 0o600);
    assert.equal((await stat(directory)).mode & 0o777, 0o700); assert.equal(result.reused, false);
    const repeated = await downloadCcgWsdlDiscovery('FAKE_TOKEN', directory, fake);
    assert.ok('reused' in repeated); if ('reused' in repeated) assert.equal(repeated.reused, true);
    assert.doesNotMatch(JSON.stringify(result), /SECRET|FAKE_TOKEN|artifactBase64|Authorization/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('recusa hash/symlink/diretório público sem sobrescrever e limita JSON/artefato', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'coala-ccg-writer-'));
  try {
    await assert.rejects(downloadCcgWsdlDiscovery('FAKE', directory, async () => Response.json({ ...payload, sha256: 'f'.repeat(64) })));
    assert.deepEqual(await readdir(directory), []);
    const target = join(directory, 'outside'); await writeFile(target, 'PRESERVED', { mode: 0o600 });
    const output = join(directory, `ccg-wsdl-${hash}.wsdl`); await symlink(target, output);
    await assert.rejects(downloadCcgWsdlDiscovery('FAKE', directory, async () => Response.json(payload)));
    assert.equal(await readFile(target, 'utf8'), 'PRESERVED'); await unlink(output);
    await chmod(directory, 0o755); await assert.rejects(downloadCcgWsdlDiscovery('FAKE', directory, async () => Response.json(payload))); await chmod(directory, 0o700);
    await assert.rejects(downloadCcgWsdlDiscovery('FAKE', directory, async () => new Response('x'.repeat(131073), { headers: { 'content-type': 'application/json' } })));
    const first = await downloadCcgWsdlDiscovery('FAKE', directory, async () => Response.json(payload));
    assert.ok('path' in first); if (!('path' in first)) return;
    await writeFile(first.path, 'TAMPERED'); await assert.rejects(downloadCcgWsdlDiscovery('FAKE', directory, async () => Response.json(payload)));
    assert.equal(await readFile(first.path, 'utf8'), 'TAMPERED');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('403 remoto tem sóstatus/hash;API403/404,erros e variantes de rota não vazam nem seguem destino arbitrário', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'coala-ccg-writer-'));
  try {
    const refusal = await downloadCcgWsdlDiscovery('FAKE', directory, async () => Response.json({ ...payload, httpStatus: 403, outcome: 'http_refusal', artifactBase64: undefined, detail: 'SECRET_IIS' }));
    assert.equal(refusal.httpStatus, 403); assert.doesNotMatch(JSON.stringify(refusal), /SECRET/); assert.deepEqual(await readdir(directory), []);
    for (const status of [403,404]) await assert.rejects(downloadCcgWsdlDiscovery('FAKE', directory, async () => new Response('SECRET_DETAIL', { status })), error => !paymentCliErrorMessage(error).includes('SECRET'));
    await assert.rejects(downloadCcgWsdlDiscovery('FAKE', directory, async () => { throw new Error('SECRET_TOKEN'); }), error => !paymentCliErrorMessage(error).includes('SECRET'));
    for (const [url, init] of [[`${endpoint}?host=evil`, { method:'GET' }], [endpoint, { method:'POST' }], [endpoint.replace('wsdl-discovery','arbitrary'), { method:'GET' }]] as [string,RequestInit][]) await assert.rejects(paymentCliFetch(url, init, async () => assert.fail('nenhuma rede')));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
