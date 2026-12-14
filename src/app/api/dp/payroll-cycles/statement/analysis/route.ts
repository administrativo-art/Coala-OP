import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { statementPageQuerySchema } from '@/features/dp/payroll-cycle/model';
import { readStatementAnalysis } from '@/features/dp/payroll-cycle/review.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.statement.analysis', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/statement/analysis' }, exposure: 'authenticated',
  identity: { kind: 'active-user' }, authorization: { kind: 'custom', strategy: 'payroll-regional-view' },
  resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'dp.payroll-statement.analysis', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof statementPageQuerySchema>, { workspaceId: string }>({ id: 'dp-payroll-statement-analysis-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional-view', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = statementPageQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_ANALYSIS_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const GET = secureRoute({ contract, enforcer }, async ({ security }) => NextResponse.json(
  await readStatementAnalysis(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
