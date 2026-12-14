import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { approveStatementSchema, bindStatementIdentitySchema, statementPageQuerySchema, statementPersonReviewSchema } from '@/features/dp/payroll-cycle/model';
import { analyzeStatementPageForReview, approveRegionalStatement, bindStatementIdentity, readStatementPage, recordStatementPersonReview } from '@/features/dp/payroll-cycle/review.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const postSchema = z.discriminatedUnion('action', [
  statementPageQuerySchema.extend({ action: z.literal('analyze') }),
  bindStatementIdentitySchema.extend({ action: z.literal('bind_identity') }),
  statementPersonReviewSchema.extend({ action: z.literal('review_person') }),
  approveStatementSchema.extend({ action: z.literal('approve') }),
]);
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.statement.read-page', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/statement' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-regional-view' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-statement.page', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.statement.action', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/statement' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-statement-human-action' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-statement.action', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof statementPageQuerySchema>, { workspaceId: string }>({ id: 'dp-payroll-statement-page-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional-view', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = statementPageQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_STATEMENT_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof postSchema>, { workspaceId: string }>({ id: 'dp-payroll-statement-action-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-statement-human-action', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_STATEMENT_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = postSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_STATEMENT_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const response = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  response(await readStatementPage(security.actor, security.input)));
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) => {
  const { action, ...input } = security.input;
  if (action === 'analyze') return response(await analyzeStatementPageForReview(security.actor, input));
  if (action === 'bind_identity') return response(await bindStatementIdentity(security.actor, input));
  if (action === 'review_person') return response(await recordStatementPersonReview(security.actor, input));
  return response(await approveRegionalStatement(security.actor, input));
});
