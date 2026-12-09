import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { confirmRubricSchema, rubricQuerySchema } from '@/features/dp/payroll-cycle/model';
import { confirmPayrollRubric, readPayrollRubric } from '@/features/dp/payroll-cycle/rubrics.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const getQuerySchema = rubricQuerySchema.extend({ version: z.coerce.number().int().positive(),
  lineIndex: z.coerce.number().int().min(0).max(99) });
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.rubrics.read', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/rubrics' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-rubric-regional-view' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-rubric.source', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.rubrics.confirm', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/rubrics' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-rubric-human-confirm' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-rubric.confirm', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof getQuerySchema>, { workspaceId: string }>({ id: 'dp-payroll-rubric-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-rubric-regional-view', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYROLL_RUBRIC_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = getQuerySchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RUBRIC_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof confirmRubricSchema>, { workspaceId: string }>({ id: 'dp-payroll-rubric-confirm-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-rubric-human-confirm', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_RUBRIC_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = confirmRubricSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RUBRIC_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const response = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  response(await readPayrollRubric(security.actor, security.input)));
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  response(await confirmPayrollRubric(security.actor, security.input)));
