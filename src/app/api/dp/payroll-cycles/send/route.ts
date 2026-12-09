import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { sendPayrollCycleSchema } from '@/features/dp/payroll-cycle/model';
import { sendRegionalPayrollCycle } from '@/features/dp/payroll-cycle/send.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.send', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/send' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-regional-send' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-cycle.send', unknownFields: 'reject' },
  effects: { mode: 'external', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof sendPayrollCycleSchema>, { workspaceId: string }>({ id: 'dp-payroll-cycle-send-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional-send', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_SEND_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = sendPayrollCycleSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_SEND_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const POST = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await sendRegionalPayrollCycle(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
