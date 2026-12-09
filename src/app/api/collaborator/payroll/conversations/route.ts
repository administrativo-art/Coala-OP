import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { payrollConversationActionSchema, payrollConversationReadSchema } from '@/features/dp/payroll-cycle/model';
import { actOnOwnPayrollConversation, readOwnPayrollConversation } from '@/features/dp/payroll-cycle/payroll-conversations.server';
import { payrollRouteOwner } from '@/features/dp/payroll-cycle/owner-route-security';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = (method: 'GET' | 'POST') => defineSecurityContract({ schemaVersion: 1,
  id: `collaborator.payroll.conversations.${method.toLowerCase()}`, version: 1,
  surface: { method, path: '/api/collaborator/payroll/conversations' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'owner', strategy: 'payroll-conversation-token-uid' }, resourceScope: { kind: 'owner' },
  input: { kind: 'schema', schema: `dp.payroll-conversation.own.${method.toLowerCase()}`, unknownFields: 'reject' },
  effects: { mode: method === 'GET' ? 'read' : 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollConversationReadSchema>, ReturnType<typeof payrollRouteOwner>>({ id: 'dp-payroll-own-conversation-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-conversation-token-uid', 'owner-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYSLIP_CONVERSATION_INPUT', kind: 'VALIDATION' });
    const parsed = payrollConversationReadSchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYSLIP_CONVERSATION_INPUT', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: payrollRouteOwner(actor) };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollConversationActionSchema>, ReturnType<typeof payrollRouteOwner>>({ id: 'dp-payroll-own-conversation-write-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-conversation-token-uid', 'owner-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYSLIP_CONVERSATION_INPUT', kind: 'VALIDATION' });
    const parsed = payrollConversationActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYSLIP_CONVERSATION_INPUT', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: payrollRouteOwner(actor) };
  } });
export const GET = secureRoute({ contract: contract('GET'), enforcer: getEnforcer }, async ({ security }) =>
  NextResponse.json(await readOwnPayrollConversation(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
export const POST = secureRoute({ contract: contract('POST'), enforcer: postEnforcer }, async ({ security }) =>
  NextResponse.json(await actOnOwnPayrollConversation(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
