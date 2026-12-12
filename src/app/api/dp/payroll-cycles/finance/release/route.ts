import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { releasePayrollPaymentsToBank } from '@/features/dp/payroll-cycle/finance.server';
import { payrollFinanceReleaseSchema } from '@/features/dp/payroll-cycle/model';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.finance.release', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/finance/release' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-finance-release' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-finance.release', unknownFields: 'reject' },
  effects: { mode: 'external', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollFinanceReleaseSchema>, { workspaceId: string }>({ id: 'dp-payroll-finance-release-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-finance-release', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_FINANCE_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = payrollFinanceReleaseSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_FINANCE_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const POST = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await releasePayrollPaymentsToBank(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
