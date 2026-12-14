import { createPrivateKey, X509Certificate } from 'node:crypto';
import type { NextRequest } from 'next/server';
import type { ServerUserContext } from '@/lib/auth-server';
import { CnpjValidator } from '@/lib/company/cnpj-validator';
import { resolveUnitAccess } from '@/lib/unit-access';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
// Pure certificate identity validation only. No signing function or DP state is invoked.
// This reuse is an explicit Doc Brown review gate before commit; DP source is unchanged.
import { icpCertificateCnpj } from '@/features/dp/rep-p/icp-signer';
import { CcgError } from './contract';
import { createCcgHttpsAdapter } from './https-transport';
import type { CcgIssuerScope, CcgManagedIdentityResolver, CcgPurpose } from './managed-identity';

export type CcgDiscoveryConfiguration = Readonly<{ enabled: boolean; identitySource: string; expectedCnpj: string; workspaceId: string }>;
const issuerId = 'existing-managed-ecnpj';
type Resource = { scope: CcgIssuerScope; configuration: CcgDiscoveryConfiguration };
const unavailable = () => new AppError({ code: 'CCG_DISCOVERY_DISABLED', kind: 'TRANSIENT_EXTERNAL', retryable: false,
  safeMessage: 'Descoberta CCG não está habilitada para a identidade fiscal gerida.' });

export function configuredCcgScope(configuration: CcgDiscoveryConfiguration): CcgIssuerScope {
  if (!configuration.enabled || configuration.identitySource !== 'rep_p_existing_ecnpj'
    || !/^[A-Za-z0-9_-]{1,170}$/.test(configuration.workspaceId)
    || !/^\d{14}$/.test(configuration.expectedCnpj) || !CnpjValidator.validate(configuration.expectedCnpj).valid) throw unavailable();
  return Object.freeze({ workspaceId: configuration.workspaceId, issuerId, cnpj: configuration.expectedCnpj });
}

export function createCcgDiscoveryEnforcer(authenticate: (request: NextRequest) => Promise<ServerUserContext>, configuration: () => CcgDiscoveryConfiguration) {
  return defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, undefined, Resource>({
    id: 'ccg-wsdl-discovery-admin-v1',
    guarantees: ['authenticated-user', 'active-user', 'authorization:ccg-managed-issuer-admin', 'workspace-scoped', 'input-validated'],
    async enforce({ request }) {
      let actor: ServerUserContext;
      try { actor = await authenticate(request); } catch { throw new AppError({ code: 'CCG_AUTH_REQUIRED', kind: 'AUTHENTICATION', safeMessage: 'Autenticação necessária.' }); }
      if (actor.userDoc.isActive === false || !actor.isDefaultAdmin || !resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits) {
        throw new AppError({ code: 'CCG_DISCOVERY_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Descoberta CCG exige administração com escopo global.' });
      }
      if (request.nextUrl.search || request.body !== null) throw new AppError({ code: 'CCG_DISCOVERY_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Descoberta CCG não aceita parâmetros ou corpo.' });
      const config = configuration(); const scope = configuredCcgScope(config);
      if (actor.workspace_id !== scope.workspaceId) throw new AppError({ code: 'CCG_DISCOVERY_WORKSPACE_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Emitente fora do workspace autorizado.' });
      return { actor, input: undefined, resource: { scope, configuration: Object.freeze({ ...config }) } };
    },
  });
}

/** Reads only the already-managed runtime source, after purpose and expected taxpayer checks. */
export function existingManagedCcgResolver(configuration: CcgDiscoveryConfiguration, readManagedPem: () => string | undefined,
  allowedPurpose: CcgPurpose = 'ccg_wsdl_discovery'): CcgManagedIdentityResolver {
  return { async withCredential(scope, purpose, signal, use) {
    const expected = configuredCcgScope(configuration);
    if (!['ccg_wsdl_discovery', 'ccg_gtin_lookup'].includes(allowedPurpose) || purpose !== allowedPurpose
      || scope.workspaceId !== expected.workspaceId || scope.issuerId !== expected.issuerId || scope.cnpj !== expected.cnpj) throw new CcgError('IDENTITY_INVALID');
    let ownedKey: Buffer | undefined; let ownedCertificate: Buffer | undefined;
    try {
      if (signal.aborted) throw new CcgError('TIMEOUT');
      const pem = readManagedPem();
      if (!pem || Buffer.byteLength(pem) > 128 * 1024) throw new CcgError('IDENTITY_INVALID');
      const keys = pem.match(/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC )?PRIVATE KEY-----/g) ?? [];
      const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
      if (keys.length !== 1 || !certificates.length || certificates.length > 8) throw new CcgError('IDENTITY_INVALID');
      ownedKey = Buffer.from(keys[0]); const key = createPrivateKey(ownedKey);
      const leaf = certificates.find(value => new X509Certificate(value).checkPrivateKey(key));
      if (!leaf || icpCertificateCnpj(new X509Certificate(leaf)) !== expected.cnpj) throw new CcgError('IDENTITY_INVALID');
      ownedCertificate = Buffer.from([leaf, ...certificates.filter(value => value !== leaf)].join('\n'));
      if (signal.aborted) throw new CcgError('TIMEOUT');
      return await use({ scope: expected, purpose, certificateChainPem: ownedCertificate, privateKeyPem: ownedKey });
    } catch (error) { if (error instanceof CcgError) throw error; throw new CcgError('IDENTITY_INVALID'); }
    finally { ownedKey?.fill(0); ownedCertificate?.fill(0); }
  } };
}

export async function executeCcgDiscovery(resource: Resource, readManagedPem: () => string | undefined,
  discover = (resolver: CcgManagedIdentityResolver, scope: CcgIssuerScope) => createCcgHttpsAdapter(resolver).discoverWsdl(scope)) {
  try {
    const result = await discover(existingManagedCcgResolver(resource.configuration, readManagedPem), resource.scope);
    return { httpStatus: result.httpStatus, outcome: result.outcome, retrievedAt: result.retrievedAt,
      sha256: result.sha256, bytes: result.bytes, bindingVerified: false,
      ...(result.outcome === 'artifact' && result.artifact ? { artifactBase64: Buffer.from(result.artifact).toString('base64') } : {}) };
  } catch { throw new AppError({ code: 'CCG_DISCOVERY_UNAVAILABLE', kind: 'TRANSIENT_EXTERNAL', retryable: false,
    safeMessage: 'Não foi possível concluir a descoberta CCG; conteúdo técnico e credenciais omitidos.' }); }
}
