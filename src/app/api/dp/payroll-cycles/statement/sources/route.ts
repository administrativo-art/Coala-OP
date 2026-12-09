import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { composeStatementSchema, statementSourceListSchema } from '@/features/dp/payroll-cycle/model';
import { composeRegionalStatement, listStatementSources, readStatementSourcePage } from '@/features/dp/payroll-cycle/statement-sources.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.statement.sources.read', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/statement/sources' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-regional-view' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-statement.sources', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.statement.sources.compose', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/statement/sources' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-statement-human-compose' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-statement.compose', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof statementSourceListSchema>, { workspaceId: string }>({ id: 'dp-payroll-statement-sources-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional-view', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYROLL_SOURCE_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = statementSourceListSchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_SOURCE_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof composeStatementSchema>, { workspaceId: string }>({ id: 'dp-payroll-statement-compose-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-statement-human-compose', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_SOURCE_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = composeStatementSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_COMPOSE_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const response = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  response(security.input.view === 'page'
    ? await readStatementSourcePage(security.actor, security.input)
    : await listStatementSources(security.actor, security.input)));
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  response(await composeRegionalStatement(security.actor, security.input)));
