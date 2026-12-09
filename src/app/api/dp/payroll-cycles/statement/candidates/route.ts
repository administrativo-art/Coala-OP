import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { statementIdentityCandidatesSchema } from '@/features/dp/payroll-cycle/model';
import { listStatementIdentityCandidates } from '@/features/dp/payroll-cycle/review.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.statement.candidates', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/statement/candidates' }, exposure: 'authenticated',
  identity: { kind: 'active-user' }, authorization: { kind: 'custom', strategy: 'payroll-identity-bind' },
  resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'dp.payroll-statement.candidates', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof statementIdentityCandidatesSchema>, { workspaceId: string }>({ id: 'dp-payroll-statement-candidates-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-identity-bind', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = statementIdentityCandidatesSchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_CANDIDATES_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const GET = secureRoute({ contract, enforcer }, async ({ security }) => NextResponse.json(
  await listStatementIdentityCandidates(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
