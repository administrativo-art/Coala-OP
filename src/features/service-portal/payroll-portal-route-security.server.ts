import 'server-only';

import type { NextRequest } from 'next/server';
import type { z } from 'zod';
import { assertPayrollOperatorIdentity } from '@/features/dp/payroll-cycle/owner-route-security';
import { readBoundedPayrollAttachment } from '@/features/dp/payroll-cycle/inbound.server';
import { assertPayrollCyclePermission } from '@/features/dp/payroll-cycle/service.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';
import { authenticatePortalSession } from './auth.server';
import { assertPortalOrigin, PORTAL_COOKIE } from './route-security.server';
import { authorizePortalPayrollUpload } from './payroll-portal-upload.server';
import { portalPayrollUpload } from './payroll-portal-schemas';
import type { PortalPrincipal } from './types';

export const portalPayrollHeaders = { 'Cache-Control': 'private, no-store' };
const external = 'provider-payroll-release';
const internal = 'regional-payroll-operator';
export function portalPayrollContract(method: 'GET' | 'POST', path: `/api/${string}`, channel: 'portal' | 'rh' | 'upload') {
  return defineSecurityContract({ schemaVersion: 1, id: 'payroll-portal.' + channel + '.' + method.toLowerCase(), version: 2,
    surface: { method, path }, exposure: 'authenticated', identity: channel === 'rh' ? { kind: 'active-user' }
      : { kind: 'custom', strategy: 'service-provider-session', guarantees: ['authenticated-user', 'active-user'] },
    authorization: { kind: 'custom', strategy: channel === 'rh' ? internal : external }, resourceScope: { kind: 'workspace' },
    input: { kind: 'schema', schema: 'payroll-portal.' + channel + '.' + method.toLowerCase(), unknownFields: 'reject' },
    effects: { mode: channel === 'upload' ? 'external' : method === 'GET' ? 'read' : 'write',
      audit: method === 'GET' ? 'none' : 'server-authoritative' }, errorExposure: 'sanitized' });
}
const invalid = () => new AppError({ code: 'DP_PAYROLL_PORTAL_INPUT', kind: 'VALIDATION', safeMessage: 'Revise os dados informados.' });
async function strictInput<T>(request: NextRequest, schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  asQuery = request.method === 'GET', maxBytes = 16 * 1024) {
  let raw: unknown;
  if (asQuery) raw = uniqueQueryParams(request.nextUrl.searchParams);
  else {
    if (request.nextUrl.search || request.headers.get('content-type')?.toLowerCase().split(';')[0].trim() !== 'application/json') throw invalid();
    const bytes = await readBoundedPayrollAttachment(new Response(request.body, { headers: request.headers }), maxBytes);
    try { raw = JSON.parse(bytes?.toString('utf8') ?? ''); } catch { throw invalid(); }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw invalid();
  return parsed.data;
}
async function requirePortalActor(request: NextRequest) {
  if (request.method !== 'GET') assertPortalOrigin(request);
  const token = request.cookies.get(PORTAL_COOKIE)?.value;
  if (!token) throw new AppError({ code: 'PROVIDER_SESSION_REQUIRED', kind: 'AUTHENTICATION', safeMessage: 'Entre no Portal do Contador.' });
  return authenticatePortalSession(token);
}

const externalGuarantees = ['identity:service-provider-session', 'authenticated-user', 'active-user',
  'authorization:provider-payroll-release', 'workspace-scoped', 'input-validated', 'fields-allowlisted'] as const;

export function portalPayrollEnforcer<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>) {
  return defineSecurityEnforcer<NextRequest, unknown, unknown, PortalPrincipal, T, { workspaceId: string }>({
    id: 'payroll-portal-session-v2', guarantees: externalGuarantees,
    async enforce({ request }) {
      const actor = await requirePortalActor(request);
      return { actor, input: await strictInput(request, schema), resource: { workspaceId: actor.workspaceId } };
    },
  });
}

export function operatorPayrollEnforcer<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, action: (input: T) => 'view' | 'sendToAccountant' | 'sendCorrections') {
  return defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, T, { workspaceId: string }>({
    id: 'payroll-portal-operator-v2',
    guarantees: ['authenticated-user', 'active-user', 'authorization:regional-payroll-operator', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
    async enforce({ request }) {
      if (request.method !== 'GET') assertPortalOrigin(request);
      const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
      assertPayrollOperatorIdentity(actor);
      assertPayrollCyclePermission(actor, 'view');
      const input = await strictInput(request, schema, request.method === 'GET', 700 * 1024);
      assertPayrollCyclePermission(actor, action(input));
      return { actor, input, resource: { workspaceId: actor.workspace_id } };
    },
  });
}

export const portalPayrollUploadEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, PortalPrincipal,
  z.infer<typeof portalPayrollUpload>, Awaited<ReturnType<typeof authorizePortalPayrollUpload>>>({
  id: 'payroll-portal-pdf-v2', guarantees: externalGuarantees,
  async enforce({ request }) {
    const actor = await requirePortalActor(request);
    const input = await strictInput(request, portalPayrollUpload, true);
    return { actor, input, resource: await authorizePortalPayrollUpload(actor, input, undefined, () => requirePortalActor(request)) };
  },
});
