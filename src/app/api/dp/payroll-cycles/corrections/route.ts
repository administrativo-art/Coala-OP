import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { sendStatementCorrectionsSchema } from '@/features/dp/payroll-cycle/model';
import { sendStatementCorrections } from '@/features/dp/payroll-cycle/corrections.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.corrections.send', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/corrections' }, exposure: 'authenticated',
  identity: { kind: 'active-user' }, authorization: { kind: 'custom', strategy: 'payroll-send-corrections' },
  resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'dp.payroll-statement.corrections', unknownFields: 'reject' },
  effects: { mode: 'external', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof sendStatementCorrectionsSchema>, { workspaceId: string }>({ id: 'dp-payroll-corrections-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-send-corrections', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_CORRECTIONS_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = sendStatementCorrectionsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_CORRECTIONS_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const POST = secureRoute({ contract, enforcer }, async ({ security }) => NextResponse.json(
  await sendStatementCorrections(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
