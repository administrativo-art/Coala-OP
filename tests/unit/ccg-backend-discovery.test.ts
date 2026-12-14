import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import type { ServerUserContext } from '../../src/lib/auth-server';
import { AppError } from '../../src/lib/observability/app-error';
import { configuredCcgScope, createCcgDiscoveryEnforcer, executeCcgDiscovery, existingManagedCcgResolver, type CcgDiscoveryConfiguration } from '../../src/lib/barcode/ccg/backend-discovery';
import { CCG_WSDL_URL } from '../../src/lib/barcode/ccg/https-transport';
import type { RouteSecurityContract } from '../../src/lib/security/route-contract';

const config: CcgDiscoveryConfiguration = { enabled: true, identitySource: 'rep_p_existing_ecnpj', expectedCnpj: '12345678000195', workspaceId: 'synthetic_workspace' };
const actor = { isDefaultAdmin: true, workspace_id: config.workspaceId, userDoc: { id: 'synthetic_admin', isActive: true } } as ServerUserContext;
const request = (query = '') => new NextRequest(`https://example.invalid/api/integrations/ccg/wsdl-discovery${query}`);
const execution = (req = request()) => ({ request: req, routeContext: {}, observation: {}, contract: {} as RouteSecurityContract });
let directory: string; let pem: string;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'coala-ccg-backend-'));
  const key = join(directory, 'synthetic-key.pem'), cert = join(directory, 'synthetic-cert.pem');
  const generated = spawnSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
    '-subj', `/CN=CCG_TEST_ONLY:${config.expectedCnpj}`, '-days', '1'], { stdio: 'ignore' });
  assert.equal(generated.status, 0); await chmod(key, 0o600); await chmod(cert, 0o600);
  pem = `${await readFile(key, 'utf8')}\n${await readFile(cert, 'utf8')}`;
});
after(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

test('enforcer exige auth ativa/admin/workspace e não aceita emissor,secretref,host,GTIN ou corpo do caller', async () => {
  const good = createCcgDiscoveryEnforcer(async () => actor, () => config);
  const context = await good.enforce(execution()); assert.equal(context.resource.scope.cnpj, config.expectedCnpj);
  for (const value of [
    { ...actor, isDefaultAdmin: false }, { ...actor, workspace_id: 'foreign' },
    { ...actor, userDoc: { ...actor.userDoc, isActive: false } },
  ]) await assert.rejects(createCcgDiscoveryEnforcer(async () => value, () => config).enforce(execution()), AppError);
  await assert.rejects(createCcgDiscoveryEnforcer(async () => { throw new Error('SECRET_AUTH'); }, () => config).enforce(execution()), error => error instanceof AppError && !error.message.includes('SECRET'));
  for (const query of ['?gtin=123', '?host=evil', '?secretRef=SECRET', '?cnpj=123', '?issuerId=other']) await assert.rejects(good.enforce(execution(request(query))), AppError);
  const bodyRequest = request();
  Object.defineProperty(bodyRequest, 'body', { value: {} });
  await assert.rejects(good.enforce(execution(bodyRequest)), AppError);
});

test('flags e vínculo esperado falham fechados antes de carregar material gerido', async () => {
  for (const changed of [{ enabled: false }, { identitySource: '' }, { identitySource: 'arbitrary-secret' }, { expectedCnpj: '' }, { expectedCnpj: '00000000000000' }]) {
    let reads = 0;
    const cfg = { ...config, ...changed };
    await assert.rejects(existingManagedCcgResolver(cfg, () => { reads++; return pem; }).withCredential(configuredCcgScope(config), 'ccg_wsdl_discovery', new AbortController().signal, async () => 'never'));
    assert.equal(reads, 0);
  }
  let reads = 0; const resolver = existingManagedCcgResolver(config, () => { reads++; return pem; });
  await assert.rejects(resolver.withCredential({ ...configuredCcgScope(config), issuerId: 'other' }, 'ccg_wsdl_discovery', new AbortController().signal, async () => 'never'));
  assert.equal(reads, 0);
});

test('runtime parser confirma CNPJ/chave em cópia efêmera e limpeza não altera fonte compartilhada', async () => {
  const original = pem;
  for (const failure of [false, true]) {
    let capturedKey: Buffer | undefined; let capturedCertificate: Buffer | undefined;
    const operation = existingManagedCcgResolver(config, () => pem).withCredential(configuredCcgScope(config), 'ccg_wsdl_discovery', new AbortController().signal, async credential => {
      capturedKey = credential.privateKeyPem; capturedCertificate = credential.certificateChainPem;
      assert.match(capturedKey.toString(), /BEGIN PRIVATE KEY/); assert.match(capturedCertificate.toString(), /BEGIN CERTIFICATE/);
      if (failure) throw new Error('SECRET_CALLBACK');
      return 'public-result';
    });
    if (failure) await assert.rejects(operation, error => !String(error).includes('SECRET'));
    else assert.equal(await operation, 'public-result');
    assert.ok(capturedKey?.every(value => value === 0)); assert.ok(capturedCertificate?.every(value => value === 0));
    assert.equal(pem, original);
  }
  for (const value of [undefined, 'SECRET_INVALID_PEM']) await assert.rejects(existingManagedCcgResolver(config, () => value).withCredential(configuredCcgScope(config), 'ccg_wsdl_discovery', new AbortController().signal, async () => 'never'), error => !String(error).includes('SECRET'));
  const other = { ...config, expectedCnpj: '11222333000181' };
  await assert.rejects(existingManagedCcgResolver(other, () => pem).withCredential(configuredCcgScope(other), 'ccg_wsdl_discovery', new AbortController().signal, async () => 'never'));
});

test('execução backend só projeta artefato público/metadados e nunca causa,PEM ou recusa IIS', async () => {
  const resource = { configuration: config, scope: configuredCcgScope(config) };
  const result = await executeCcgDiscovery(resource, () => pem, async (resolver, scope) => resolver.withCredential(scope, 'ccg_wsdl_discovery', new AbortController().signal, async () => ({
    source: CCG_WSDL_URL, retrievedAt: '2026-12-14T12:00:00Z', httpStatus: 403, sha256: 'a'.repeat(64), bytes: 1, outcome: 'http_refusal' as const, bindingVerified: false as const,
    privateKey: 'SECRET', iisDetail: 'SECRET_IIS',
  })));
  assert.equal(result.httpStatus, 403); assert.equal(result.artifactBase64, undefined); assert.doesNotMatch(JSON.stringify(result), /SECRET|PRIVATE KEY|CERTIFICATE/);
  await assert.rejects(executeCcgDiscovery(resource, () => pem, async () => { throw new Error('SECRET_RUNTIME'); }), error => error instanceof AppError && !error.message.includes('SECRET') && (error.cause === undefined));
});
