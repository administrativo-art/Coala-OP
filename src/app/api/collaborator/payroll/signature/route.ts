import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { ownPayrollSignatureActionSchema, ownPayrollSignatureQuerySchema } from '@/features/dp/payroll-cycle/model';
import { actOnOwnPayrollSignature, readOwnPayrollSignature } from '@/features/dp/payroll-cycle/payroll-signature.server';
import { payrollRouteOwner } from '@/features/dp/payroll-cycle/owner-route-security';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'collaborator.payroll.signature.read', version: 2,
  surface: { method: 'GET', path: '/api/collaborator/payroll/signature' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'owner', strategy: 'payroll-preview-token-uid' }, resourceScope: { kind: 'owner' },
  input: { kind: 'schema', schema: 'dp.payroll-signature.own-read', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof ownPayrollSignatureQuerySchema>, ReturnType<typeof payrollRouteOwner>>({ id: 'dp-payroll-signature-own-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-preview-token-uid', 'owner-checked', 'workspace-scoped',
    'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1))
      throw new AppError({ code: 'DP_PAYSLIP_SIGNATURE_QUERY', kind: 'VALIDATION' });
    const parsed = ownPayrollSignatureQuerySchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYSLIP_SIGNATURE_QUERY', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: payrollRouteOwner(actor) };
  } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) => {
  const result = await readOwnPayrollSignature(security.actor, security.input);
  if ('bytes' in result && result.bytes) return new NextResponse(new Uint8Array(result.bytes), { headers: {
    'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
});
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'collaborator.payroll.signature.decide', version: 2,
  surface: { method: 'POST', path: '/api/collaborator/payroll/signature' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'owner', strategy: 'payroll-preview-token-uid' }, resourceScope: { kind: 'owner' },
  input: { kind: 'schema', schema: 'dp.payroll-signature.own-action', unknownFields: 'reject' },
  effects: { mode: 'external', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof ownPayrollSignatureActionSchema>, ReturnType<typeof payrollRouteOwner>>({ id: 'dp-payroll-signature-own-action-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-preview-token-uid', 'owner-checked', 'workspace-scoped',
    'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = ownPayrollSignatureActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYSLIP_SIGNATURE_INPUT', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: payrollRouteOwner(actor) };
  } });
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  NextResponse.json(await actOnOwnPayrollSignature(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
