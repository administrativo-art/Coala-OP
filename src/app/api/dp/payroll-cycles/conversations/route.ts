import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { payrollStaffConversationSchema, payrollStaffQueueSchema } from '@/features/dp/payroll-cycle/model';
import { readStaffPayrollConversations, replyPayrollConversation } from '@/features/dp/payroll-cycle/payroll-conversations.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = (method: 'GET' | 'POST') => defineSecurityContract({ schemaVersion: 1,
  id: `dp.payroll-cycles.conversations.${method.toLowerCase()}`, version: 1,
  surface: { method, path: '/api/dp/payroll-cycles/conversations' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'named-payslip-coverage-and-respond-grant' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: `dp.payroll-conversation.staff.${method.toLowerCase()}`, unknownFields: 'reject' },
  effects: { mode: method === 'GET' ? 'read' : 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollStaffQueueSchema>, { workspaceId: string }>({ id: 'dp-payroll-staff-conversation-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:named-payslip-coverage-and-respond-grant', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYSLIP_STAFF_INPUT', kind: 'VALIDATION' });
    const parsed = payrollStaffQueueSchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYSLIP_STAFF_INPUT', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollStaffConversationSchema>, { workspaceId: string }>({ id: 'dp-payroll-staff-conversation-write-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:named-payslip-coverage-and-respond-grant', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYSLIP_STAFF_INPUT', kind: 'VALIDATION' });
    const parsed = payrollStaffConversationSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYSLIP_STAFF_INPUT', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const GET = secureRoute({ contract: contract('GET'), enforcer: getEnforcer }, async ({ security }) =>
  NextResponse.json(await readStaffPayrollConversations(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
export const POST = secureRoute({ contract: contract('POST'), enforcer: postEnforcer }, async ({ security }) =>
  NextResponse.json(await replyPayrollConversation(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
