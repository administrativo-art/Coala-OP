import type { NextRequest } from 'next/server';
import { z } from 'zod';
import type { ServerUserContext } from '@/lib/auth-server';
import { resolveUnitAccess } from '@/lib/unit-access';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { configuredCcgScope, existingManagedCcgResolver, type CcgDiscoveryConfiguration } from './backend-discovery';
import { CCG_ERROR_MESSAGES, CcgError, validateCcgGtin } from './contract';
import { publicCcgLookup } from './public-result';
import { createCcgHttpsAdapter } from './https-transport';
import { lookupCcgWithTransport } from './client';
import type { CcgIssuerScope, CcgManagedIdentityResolver } from './managed-identity';
import { ccgResponseDetails } from './response-details';

export const ccgLookupQuerySchema = z.object({ gtin: z.string().refine(value => {
  try { validateCcgGtin(value); return true; } catch { return false; }
}) }).strict();
type Resource = { scope: CcgIssuerScope; configuration: CcgDiscoveryConfiguration };

export function createCcgLookupEnforcer(authenticate: (request: NextRequest) => Promise<ServerUserContext>, configuration: () => CcgDiscoveryConfiguration) {
  return defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, { gtin: string }, Resource>({
    id: 'ccg-gtin-lookup-admin-v1',
    guarantees: ['authenticated-user', 'active-user', 'authorization:ccg-managed-issuer-admin', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
    async enforce({ request }) {
      let actor: ServerUserContext;
      try { actor = await authenticate(request); } catch { throw new AppError({ code: 'CCG_AUTH_REQUIRED', kind: 'AUTHENTICATION', safeMessage: 'Autenticação necessária.' }); }
      if (actor.userDoc.isActive === false || !actor.isDefaultAdmin || !resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits) {
        throw new AppError({ code: 'CCG_LOOKUP_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Consulta CCG exige administração com escopo global.' });
      }
      const entries = [...request.nextUrl.searchParams.entries()];
      const parsed = ccgLookupQuerySchema.safeParse(Object.fromEntries(entries));
      if (request.body !== null || entries.length !== 1 || entries[0][0] !== 'gtin' || !parsed.success) {
        throw new AppError({ code: 'CCG_LOOKUP_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Informe somente um GTIN válido, com prefixo GS1 Brasil 789 ou 790; corpo não é permitido.' });
      }
      const config = configuration(); let scope: CcgIssuerScope;
      try { scope = configuredCcgScope(config); } catch { throw new AppError({ code: 'CCG_LOOKUP_DISABLED', kind: 'TRANSIENT_EXTERNAL', retryable: false, safeMessage: 'Consulta CCG não está habilitada para a identidade fiscal gerida.' }); }
      if (actor.workspace_id !== scope.workspaceId) throw new AppError({ code: 'CCG_LOOKUP_WORKSPACE_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Emitente fora do workspace autorizado.' });
      return { actor, input: parsed.data, resource: { scope, configuration: Object.freeze({ ...config }) } };
    },
  });
}

export async function executeCcgLookup(resource: Resource, gtin: string, readManagedPem: () => string | undefined,
  lookup = (resolver: CcgManagedIdentityResolver, scope: CcgIssuerScope, code: string) => lookupCcgWithTransport(code, createCcgHttpsAdapter(resolver, { scope }))) {
  try {
    validateCcgGtin(gtin);
    const expected = configuredCcgScope(resource.configuration);
    if (expected.workspaceId !== resource.scope.workspaceId || expected.issuerId !== resource.scope.issuerId || expected.cnpj !== resource.scope.cnpj) throw new CcgError('IDENTITY_INVALID');
    const result = await lookup(existingManagedCcgResolver(resource.configuration, readManagedPem, 'ccg_gtin_lookup'), resource.scope, gtin);
    return publicCcgLookup(result);
  } catch (failure) {
    if (failure instanceof CcgError && Object.hasOwn(CCG_ERROR_MESSAGES, failure.code)) {
      const status = failure.httpStatus;
      const remote = failure.code === 'HTTP_REFUSED' && typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : undefined;
      const details = ccgResponseDetails(failure.responseDetails);
      throw new AppError({ code: remote ? `CCG_REMOTE_HTTP_${remote}` : `CCG_${failure.code}`,
        kind: ['INPUT_INVALID', 'GTIN_PREFIX_UNSUPPORTED'].includes(failure.code) ? 'VALIDATION' : 'TRANSIENT_EXTERNAL', retryable: false,
        ...(details ? { metadata: { responseDetails: details } } : {}),
        safeMessage: remote ? `O serviço CCG recusou a requisição (HTTP ${remote}); nenhum dado fiscal foi confirmado.` : CCG_ERROR_MESSAGES[failure.code] });
    }
    throw new AppError({ code: 'CCG_LOOKUP_UNAVAILABLE', kind: 'TRANSIENT_EXTERNAL', retryable: false,
      safeMessage: 'Não foi possível concluir a consulta CCG; conteúdo técnico e credenciais omitidos.' });
  }
}
