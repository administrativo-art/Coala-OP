import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { ownerPayrollPaymentQuerySchema } from '@/features/dp/payroll-cycle/model';
import { readOwnPayrollPayment } from '@/features/dp/payroll-cycle/owner-payment.server';
import { payrollRouteOwner } from '@/features/dp/payroll-cycle/owner-route-security';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({ schemaVersion: 1, id: 'collaborator.payroll.payments.read-own', version: 1,
  surface: { method: 'GET', path: '/api/collaborator/payroll/payments' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-payment-token-owner' }, resourceScope: { kind: 'owner' },
  input: { kind: 'schema', schema: 'collaborator.payroll-payment-own', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof ownerPayrollPaymentQuerySchema>, { workspaceId: string; ownerUid: string }>({ id: 'collaborator-payroll-payment-owner-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-payment-token-owner', 'owner-checked', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYROLL_OWNER_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = ownerPayrollPaymentQuerySchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_OWNER_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: payrollRouteOwner(actor) };
  } });
export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const result = await readOwnPayrollPayment(security.actor, security.input);
  if ('bytes' in result && result.bytes) return new NextResponse(new Uint8Array(result.bytes), { headers: {
    'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${result.filename}"`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
});
