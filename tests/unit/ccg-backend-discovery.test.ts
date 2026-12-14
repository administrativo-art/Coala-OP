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
import { createCcgLookupEnforcer, executeCcgLookup } from '../../src/lib/barcode/ccg/backend-lookup';
import { parseCcgResponse } from '../../src/lib/barcode/ccg/response';
import { CcgError } from '../../src/lib/barcode/ccg/contract';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as nextServer from 'next/server';
import * as routeContract from '../../src/lib/security/route-contract';
import { secureRoute } from '../../src/lib/security/secure-route.server';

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

const lookupRequest = (query = '?gtin=7891234567895') => new NextRequest(`https://example.invalid/api/integrations/ccg/gtin-lookup${query}`);
test('lookup exige administrador ativo/global/workspace, flag própria e query GTIN estrita', async () => {
  const guard = createCcgLookupEnforcer(async () => actor, () => config);
  const result = await guard.enforce(execution(lookupRequest()));
  assert.equal(result.input.gtin, '7891234567895'); assert.equal(result.resource.scope.workspaceId, config.workspaceId);
  for (const value of [{ ...actor, isDefaultAdmin: false }, { ...actor, workspace_id: 'foreign' },
    { ...actor, userDoc: { ...actor.userDoc, isActive: false } }]) {
    await assert.rejects(createCcgLookupEnforcer(async () => value, () => config).enforce(execution(lookupRequest())), AppError);
  }
  for (const query of ['', '?gtin=7891234567895&gtin=7891234567895', '?gtin=7891234567895&host=SECRET',
    '?gtin=7891234567890', '?gtin=07891234567895', '?gtin=12345670']) await assert.rejects(guard.enforce(execution(lookupRequest(query))), AppError);
  const body = lookupRequest(); Object.defineProperty(body, 'body', { value: {} });
  await assert.rejects(guard.enforce(execution(body)), AppError);
  await assert.rejects(createCcgLookupEnforcer(async () => { throw new Error('SECRET'); }, () => config).enforce(execution(lookupRequest())), error => error instanceof AppError && !error.message.includes('SECRET'));
  await assert.rejects(createCcgLookupEnforcer(async () => actor, () => ({ ...config, enabled: false })).enforce(execution(lookupRequest())), AppError);
});

test('lookup usa somente propósito autorizado, projeta resultado e limpa cópias de material sintético', async () => {
  const scope = configuredCcgScope(config), resource = { configuration: config, scope };
  let reads = 0; let key: Buffer | undefined; let cert: Buffer | undefined;
  const result = await executeCcgLookup(resource, '7891234567895', () => { reads++; return pem; }, async (resolver, requested, code) =>
    resolver.withCredential(requested, 'ccg_gtin_lookup', new AbortController().signal, async credential => {
      key = credential.privateKeyPem; cert = credential.certificateChainPem;
      return { ...parseCcgResponse(`<retConsGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><verAplic>OFFLINE1</verAplic><cStat>9490</cStat><xMotivo>Consulta sintética</xMotivo><dhResp>2026-12-14T13:00:00-03:00</dhResp><GTIN>${code}</GTIN><tpGTIN>13</tpGTIN><xProd>Produto sintético</xProd><NCM>00000000</NCM></retConsGTIN>`, code, '2026-12-14T16:00:00Z'), privateKey: 'SECRET', rawSoap: 'SECRET' };
    }));
  assert.equal(reads, 1); assert.equal(result.ncm, '00000000'); assert.deepEqual(result.cest, []);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|PRIVATE KEY|CERTIFICATE/);
  assert.ok(key?.every(value => value === 0)); assert.ok(cert?.every(value => value === 0)); assert.match(pem, /BEGIN PRIVATE KEY/);
  let deniedReads = 0;
  await assert.rejects(existingManagedCcgResolver(config, () => { deniedReads++; return pem; }).withCredential(scope, 'ccg_gtin_lookup', new AbortController().signal, async () => 'never'));
  assert.equal(deniedReads, 0);
  for (const changed of [{ configuration: { ...config, enabled: false }, scope }, { configuration: config, scope: { ...scope, issuerId: 'foreign' } }]) {
    await assert.rejects(executeCcgLookup(changed, '7891234567895', () => { deniedReads++; return pem; }, async () => { throw new Error('must not run'); }), AppError);
  }
  assert.equal(deniedReads, 0);
});

test('erros lookup usam códigos públicos, sem detalhes remotos, causas ou retry automático', async () => {
  const resource = { configuration: config, scope: configuredCcgScope(config) };
  for (const failure of [new Error('SECRET_RUNTIME'), new CcgError('HTTP_REFUSED', 403), new CcgError('HTTP_REFUSED', 429), new CcgError('SOAP_FAULT')]) {
    let attempts = 0;
    await assert.rejects(executeCcgLookup(resource, '7891234567895', () => pem, async () => { attempts++; throw failure; }), error => {
      assert.ok(error instanceof AppError); assert.equal(error.cause, undefined); assert.doesNotMatch(error.message, /SECRET/);
      if (failure instanceof CcgError && failure.httpStatus) assert.equal(error.code, `CCG_REMOTE_HTTP_${failure.httpStatus}`);
      return true;
    }); assert.equal(attempts, 1);
  }
});

test('módulo real da rota compõe secureRoute em runtime, rejeita enforcer incompleto e mantém allowlist efetiva', async () => {
  // Evaluate the actual entrypoint with only auth/runtime/TLS effects injected;
  // contract and secureRoute remain the real implementations used by page-data collection.
  const source = readFileSync('src/app/api/integrations/ccg/gtin-lookup/route.ts', 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  let executed = 0, materialReads = 0;
  const load = (incomplete = false) => {
    const exports: { GET?: (request: NextRequest, context: unknown) => Promise<Response> } = {};
    const modules: Record<string, unknown> = {
      'next/server': nextServer,
      '@/lib/auth-server': { requireUser: async () => actor },
      '@/lib/security/route-contract': routeContract,
      '@/lib/security/secure-route.server': { secureRoute },
      '@/lib/barcode/ccg/backend-discovery.server': {
        ccgLookupRuntimeConfiguration: () => config,
        readExistingCcgManagedPem: () => { materialReads++; throw new Error('must not read real material'); },
      },
      '@/lib/barcode/ccg/backend-lookup': {
        createCcgLookupEnforcer: (...args: Parameters<typeof createCcgLookupEnforcer>) => {
          const enforcer = createCcgLookupEnforcer(...args);
          return incomplete ? { ...enforcer, guarantees: enforcer.guarantees.filter(value => value !== 'fields-allowlisted') } : enforcer;
        },
        executeCcgLookup: async (resource: { scope: { workspaceId: string } }, code: string) => {
          executed++; assert.equal(resource.scope.workspaceId, config.workspaceId); return { requestedGtin: code };
        },
      },
    };
    runInNewContext(compiled, { exports, require: (name: string) => {
      assert.ok(Object.hasOwn(modules, name), `Unexpected module: ${name}`); return modules[name];
    } });
    assert.equal(typeof exports.GET, 'function'); return exports.GET;
  };
  assert.throws(() => load(true), /fields-allowlisted/);
  const get = load(); assert.ok(get);
  const response = await get(lookupRequest(), {});
  assert.equal(response.status, 200); assert.deepEqual(await response.json(), { requestedGtin: '7891234567895' });
  const rejected = await get(lookupRequest('?gtin=7891234567895&host=evil'), {});
  assert.equal(rejected.status, 400); assert.equal(executed, 1); assert.equal(materialReads, 0);
});
