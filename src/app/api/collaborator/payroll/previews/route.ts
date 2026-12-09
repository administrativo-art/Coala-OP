import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { ownPayrollPreviewQuerySchema } from '@/features/dp/payroll-cycle/model';
import { readOwnPayrollPreview } from '@/features/dp/payroll-cycle/payroll-preview.server';
import { payrollRouteOwner } from '@/features/dp/payroll-cycle/owner-route-security';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'collaborator.payroll.previews.read', version: 1,
  surface: { method: 'GET', path: '/api/collaborator/payroll/previews' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'owner', strategy: 'payroll-preview-token-uid' }, resourceScope: { kind: 'owner' },
  input: { kind: 'schema', schema: 'dp.payroll-preview.own', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof ownPayrollPreviewQuerySchema>, ReturnType<typeof payrollRouteOwner>>({ id: 'dp-payroll-preview-own-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-preview-token-uid', 'owner-checked', 'workspace-scoped',
    'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1))
      throw new AppError({ code: 'DP_PAYROLL_PREVIEW_QUERY', kind: 'VALIDATION' });
    const parsed = ownPayrollPreviewQuerySchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_PREVIEW_QUERY', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: payrollRouteOwner(actor) };
  } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  NextResponse.json(await readOwnPayrollPreview(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
