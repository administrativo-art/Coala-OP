import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { listPayrollContactOptions } from '@/features/dp/payroll-cycle/contact.server';
import { payrollContactOptionsSchema } from '@/features/dp/payroll-cycle/model';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-contacts.options', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-contacts/options' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-contact' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-contact.options', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollContactOptionsSchema>, { workspaceId: string }>({ id: 'dp-payroll-contact-options-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-contact', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const params = request.nextUrl.searchParams;
    if (params.size !== new Set(params.keys()).size) throw new AppError({ code: 'DP_PAYROLL_CONTACT_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = payrollContactOptionsSchema.safeParse(Object.fromEntries(params.entries()));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_CONTACT_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const GET = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await listPayrollContactOptions(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
