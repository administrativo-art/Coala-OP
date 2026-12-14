import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, ClientRequest } from 'node:http';
import { Agent, request as nativeRequest, type RequestOptions } from 'node:https';
import { checkServerIdentity, createSecureContext } from 'node:tls';
import { CCG_PUBLIC_AUTHORITIES } from '../../src/lib/barcode/ccg/public-trust';
import { ccgPublicTrust, CCG_WSDL_URL, createCcgHttpsAdapter } from '../../src/lib/barcode/ccg/https-transport';
import type { CcgManagedCredential, CcgManagedIdentityResolver } from '../../src/lib/barcode/ccg/managed-identity';
import { CcgError } from '../../src/lib/barcode/ccg/contract';
import { lookupCcgWithTransport } from '../../src/lib/barcode/ccg/client';

const scope = { workspaceId: 'synthetic_workspace', issuerId: 'synthetic_issuer', cnpj: '00000000000100' };
const wsdl = Buffer.from('<?xml version="1.0"?><w:definitions xmlns:w="http://schemas.xmlsoap.org/wsdl/" targetNamespace="urn:OFFLINE_ONLY"/>');
let directory: string; let credential: CcgManagedCredential; let instant: Date;
let sourceKeyHash: string; let sourceCertificateHash: string;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'coala-ccg-synthetic-'));
  const cert = join(directory, 'synthetic-cert.pem'), key = join(directory, 'synthetic-key.pem');
  const process = spawnSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-subj', '/CN=CCG_OFFLINE_TEST_ONLY', '-days', '1'], { stdio: 'ignore' });
  assert.equal(process.status, 0); await chmod(key, 0o600); await chmod(cert, 0o600);
  const certificateChainPem = await readFile(cert);
  credential = { scope, purpose: 'ccg_wsdl_discovery', certificateChainPem, privateKeyPem: await readFile(key) };
  sourceKeyHash = createHash('sha256').update(credential.privateKeyPem).digest('hex');
  sourceCertificateHash = createHash('sha256').update(credential.certificateChainPem).digest('hex');
  instant = new Date(Date.parse(new X509Certificate(certificateChainPem).validFrom) + 1000);
});
after(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

function identity(value: CcgManagedCredential = credential): CcgManagedIdentityResolver {
  return { async withCredential(requested, purpose, signal, use) {
    assert.deepEqual(requested, scope); assert.equal(purpose, 'ccg_wsdl_discovery'); assert.ok(signal instanceof AbortSignal);
    return use(value);
  } };
}

function http(options: { status?: number; body?: Buffer; headers?: Record<string, string>; hang?: boolean; failure?: boolean } = {}) {
  let calls = 0; let policy: RequestOptions | undefined;
  const request = ((url: URL, init: RequestOptions, callback: (response: IncomingMessage) => void) => {
    calls++; assert.equal(url.href, CCG_WSDL_URL); policy = init;
    assert.doesNotThrow(() => createSecureContext((init.agent as Agent).options));
    if (options.failure) throw new Error('SECRET_CERTIFICATE HTTPS_OPTIONS');
    const req = new EventEmitter() as ClientRequest;
    let destroyed = false;
    req.destroy = () => { destroyed = true; req.emit('close'); return req; };
    req.end = (() => { if (!options.hang) queueMicrotask(() => {
      if (destroyed) return;
      const response = Object.assign(new EventEmitter(), { statusCode: options.status ?? 200, headers: options.headers ?? {} }) as IncomingMessage;
      callback(response); if (destroyed) return;
      response.emit('data', options.body ?? wsdl); if (destroyed) return;
      response.emit('end'); req.emit('close');
    }); return req; }) as ClientRequest['end'];
    return req;
  }) as unknown as typeof nativeRequest;
  return { request, calls: () => calls, policy: () => policy! };
}

function assertOwnedDisposed(policy: RequestOptions) {
  const agent = policy.agent as Agent;
  assert.notEqual(agent.options.key, credential.privateKeyPem); assert.notEqual(agent.options.cert, credential.certificateChainPem);
  assert.ok((agent.options.key as Buffer).every(value => value === 0)); assert.ok((agent.options.cert as Buffer).every(value => value === 0));
  assert.match(credential.privateKeyPem.toString(), /BEGIN PRIVATE KEY/); assert.match(credential.certificateChainPem.toString(), /BEGIN CERTIFICATE/);
  assert.equal(createHash('sha256').update(credential.privateKeyPem).digest('hex'), sourceKeyHash);
  assert.equal(createHash('sha256').update(credential.certificateChainPem).digest('hex'), sourceCertificateHash);
}

test('trust exclusivo valida hashes DER e cadeia pública sem modificar CAs globais', () => {
  const trust = ccgPublicTrust(); assert.equal(trust.length, 2);
  for (const [index, cert] of trust.entries()) assert.equal(createHash('sha256').update(new X509Certificate(cert).raw).digest('hex'), CCG_PUBLIC_AUTHORITIES[index].derSha256);
  assert.equal(new X509Certificate(trust[1]).verify(new X509Certificate(trust[0]).publicKey), true);
});

test('descoberta usa política TLS/host fixos, mTLS gerido, uma requisição e artefato/hash sem identidade privada', async () => {
  const fake = http();
  const result = await createCcgHttpsAdapter(identity(), { request: fake.request, clock: () => instant }).discoverWsdl(scope);
  assert.equal(fake.calls(), 1); assert.equal(result.httpStatus, 200); assert.equal(result.outcome, 'artifact');
  assert.equal(result.sha256, createHash('sha256').update(wsdl).digest('hex')); assert.deepEqual(result.artifact, wsdl);
  assert.equal(result.bindingVerified, false);
  const policy = fake.policy(); const agent = policy.agent as Agent;
  assert.equal(policy.method, 'GET'); assert.equal(policy.rejectUnauthorized, true); assert.equal(policy.minVersion, 'TLSv1.2');
  assert.equal(policy.servername, 'dfe-servico.svrs.rs.gov.br'); assert.equal(policy.checkServerIdentity, checkServerIdentity);
  assert.equal(agent.options.rejectUnauthorized, true); assert.deepEqual(agent.options.ca, ccgPublicTrust());
  assertOwnedDisposed(policy);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE KEY|CERTIFICATE|synthetic_issuer|00000000000100/);
});

test('escopo, propósito, certificado ausente/expirado e chave incompatível falham antes de rede', async () => {
  const wrongKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  for (const value of [
    undefined, { ...credential, scope: { ...scope, issuerId: 'other' } },
    { ...credential, scope: { ...scope, workspaceId: 'other' } }, { ...credential, scope: { ...scope, cnpj: '11111111111111' } },
    { ...credential, purpose: 'time_recording_signature' }, { ...credential, certificateChainPem: Buffer.from('SECRET_INVALID_CERT') },
    { ...credential, privateKeyPem: Buffer.from(wrongKey) },
  ]) {
    const fake = http();
    const resolver: CcgManagedIdentityResolver = { async withCredential(_scope, _purpose, _signal, use) { return use(value as CcgManagedCredential); } };
    await assert.rejects(createCcgHttpsAdapter(resolver, { request: fake.request, clock: () => instant }).discoverWsdl(scope), error => error instanceof CcgError && error.code === 'IDENTITY_INVALID' && !error.message.includes('SECRET'));
    assert.equal(fake.calls(), 0);
  }
  const fake = http();
  await assert.rejects(createCcgHttpsAdapter(identity(), { request: fake.request, clock: () => new Date('2099-01-01T00:00:00Z') }).discoverWsdl(scope), CcgError);
  assert.equal(fake.calls(), 0);
});

test('refusa redirect/teto/timeout e sanitiza erros;403 preserva status/hash sem corpo ou retry', async () => {
  const refusal = http({ status: 403, body: Buffer.from('SECRET_SERVER_BODY') });
  const result = await createCcgHttpsAdapter(identity(), { request: refusal.request, clock: () => instant }).discoverWsdl(scope);
  assert.equal(result.httpStatus, 403); assert.equal(result.outcome, 'http_refusal'); assert.equal(result.artifact, undefined);
  assert.equal(refusal.calls(), 1); assert.doesNotMatch(JSON.stringify(result), /SECRET/);
  assertOwnedDisposed(refusal.policy());
  const rejections: NonNullable<Parameters<typeof http>[0]>[] = [{ status: 302 }, { body: Buffer.alloc(65537) }, { headers: { 'content-length': '65537' } },
    { headers: { 'content-encoding': 'gzip' } }, { body: Buffer.from('<html>SECRET</html>') }, { failure: true }, { hang: true }];
  for (const options of rejections) {
    const fake = http(options);
    await assert.rejects(createCcgHttpsAdapter(identity(), { request: fake.request, clock: () => instant, timeoutMs: 15 }).discoverWsdl(scope), error => error instanceof CcgError && !error.message.includes('SECRET') && !('cause' in error));
    assert.equal(fake.calls(), 1);
    assertOwnedDisposed(fake.policy());
  }
});

test('consulta SOAP permanece bloqueada antes de resolver identidade ou enviar; resolver tardio não envia após timeout', async () => {
  let resolved = 0;
  const resolver: CcgManagedIdentityResolver = { async withCredential(_scope, _purpose, _signal, use) { resolved++; return use(credential); } };
  const fake = http(); const adapter = createCcgHttpsAdapter(resolver, { request: fake.request, clock: () => instant });
  await assert.rejects(lookupCcgWithTransport('7891234567895', adapter), error => error instanceof CcgError && error.code === 'BINDING_UNVERIFIED');
  assert.equal(resolved, 0); assert.equal(fake.calls(), 0);
  const late: CcgManagedIdentityResolver = { async withCredential(_scope, _purpose, _signal, use) {
    await new Promise(resolve => setTimeout(resolve, 25)); return use(credential);
  } };
  await assert.rejects(createCcgHttpsAdapter(late, { request: fake.request, clock: () => instant, timeoutMs: 5 }).discoverWsdl(scope), error => error instanceof CcgError && error.code === 'TIMEOUT');
  await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(fake.calls(), 0);
});
