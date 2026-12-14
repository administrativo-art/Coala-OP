import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { sendPayrollCycleSchema, sendPayrollPreviewSchema } from '@/features/dp/payroll-cycle/model';
import { readRegionalPayrollSendPreview, sendRegionalPayrollCycle } from '@/features/dp/payroll-cycle/send.server';
import { assertPayrollOperatorIdentity } from '@/features/dp/payroll-cycle/owner-route-security';
import { readBoundedPayrollAttachment } from '@/features/dp/payroll-cycle/inbound.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.send', version: 2,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/send' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-regional-send' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-cycle.send', unknownFields: 'reject' },
  effects: { mode: 'external', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof sendPayrollCycleSchema>, { workspaceId: string }>({ id: 'dp-payroll-cycle-send-v2',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional-send', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    assertPayrollOperatorIdentity(actor);
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_SEND_QUERY_INVALID', kind: 'VALIDATION' });
    const bytes = await readBoundedPayrollAttachment(new Response(request.body, { headers: request.headers }), 700 * 1024);
    let raw: unknown;
    try { raw = JSON.parse(bytes?.toString('utf8') ?? ''); } catch { raw = null; }
    const parsed = sendPayrollCycleSchema.safeParse(raw);
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_SEND_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const POST = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await sendRegionalPayrollCycle(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));

const previewContract = defineSecurityContract({ ...contract, id: 'dp.payroll-cycles.send-preview', version: 1,
  surface: { ...contract.surface, method: 'GET' }, input: { kind: 'schema', schema: 'dp.payroll-cycle.send-preview', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' } });
const previewEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof sendPayrollPreviewSchema>, { workspaceId: string }>({ id: 'dp-payroll-cycle-send-preview-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional-send', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    assertPayrollOperatorIdentity(actor);
    const params = [...request.nextUrl.searchParams];
    const parsed = sendPayrollPreviewSchema.safeParse(Object.fromEntries(params));
    if (params.length !== 1 || !parsed.success) throw new AppError({ code: 'DP_PAYROLL_SEND_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const GET = secureRoute({ contract: previewContract, enforcer: previewEnforcer }, async ({ security }) =>
  NextResponse.json(await readRegionalPayrollSendPreview(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
