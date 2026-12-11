import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { releasePayrollPreviewSchema, releaseReadinessSchema } from '@/features/dp/payroll-cycle/model';
import { readPayrollReleaseReadiness, releasePayrollPreview } from '@/features/dp/payroll-cycle/payroll-preview.server';
import { assertPayrollOperatorIdentity } from '@/features/dp/payroll-cycle/owner-route-security';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = (method: 'GET' | 'POST') => defineSecurityContract({ schemaVersion: 1,
  id: `dp.payroll-cycles.previews.${method.toLowerCase()}`, version: 2,
  surface: { method, path: '/api/dp/payroll-cycles/previews' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-preview-release' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: `dp.payroll-preview.${method.toLowerCase()}`, unknownFields: 'reject' },
  effects: { mode: method === 'GET' ? 'read' : 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
function enforcer<T extends z.ZodTypeAny>(method: 'GET' | 'POST', schema: T) {
  return defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, z.infer<T>, { workspaceId: string }>({
    id: `dp-payroll-preview-${method.toLowerCase()}-v2`, guarantees: ['authenticated-user', 'active-user',
      'authorization:payroll-preview-release', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
    async enforce({ request }) {
      const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
      assertPayrollOperatorIdentity(actor);
      const query = request.nextUrl.searchParams;
      if ([...query.keys()].some((key) => query.getAll(key).length !== 1)
        || method === 'POST' && [...query.keys()].length)
        throw new AppError({ code: 'DP_PAYROLL_PREVIEW_INPUT', kind: 'VALIDATION' });
      const raw = method === 'GET' ? uniqueQueryParams(query) : await request.json().catch(() => null);
      const parsed = schema.safeParse(raw);
      if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_PREVIEW_INPUT', kind: 'VALIDATION' });
      return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
    } });
}
const response = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
export const GET = secureRoute({ contract: contract('GET'), enforcer: enforcer('GET', releaseReadinessSchema) },
  async ({ security }) => response(await readPayrollReleaseReadiness(security.actor, security.input)));
export const POST = secureRoute({ contract: contract('POST'), enforcer: enforcer('POST', releasePayrollPreviewSchema) },
  async ({ security }) => response(await releasePayrollPreview(security.actor, security.input)));
