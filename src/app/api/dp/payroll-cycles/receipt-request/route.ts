import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';

import { receiptRequestQuerySchema, sendReceiptRequestSchema } from '@/features/dp/payroll-cycle/model';
import { assertPayrollOperatorIdentity } from '@/features/dp/payroll-cycle/owner-route-security';
import { readReceiptRequest, sendReceiptRequest } from '@/features/dp/payroll-cycle/receipt-request.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const path = '/api/dp/payroll-cycles/receipt-request' as const;
const headers = { 'Cache-Control': 'private, no-store' };
type Resource = { workspaceId: string };

const operator = async (request: NextRequest) => {
  const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
  assertPayrollOperatorIdentity(actor);
  return actor;
};

const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.receipt-request.read', version: 1,
  surface: { method: 'GET', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-receipt-request-read' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-receipt-request.query', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, z.infer<typeof receiptRequestQuerySchema>, Resource>({
  id: 'dp-payroll-receipt-request-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-receipt-request-read', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await operator(request);
    const parsed = receiptRequestQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_REQUEST_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.receipt-request.send', version: 1,
  surface: { method: 'POST', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-send-accountant' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-receipt-request.send', unknownFields: 'reject' },
  effects: { mode: 'external', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, z.infer<typeof sendReceiptRequestSchema>, Resource>({
  id: 'dp-payroll-receipt-request-send-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-send-accountant', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await operator(request);
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_REQUEST_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = sendReceiptRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_REQUEST_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Revise o pedido: a mensagem precisa ter de 20 a 5000 caracteres.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  NextResponse.json(await readReceiptRequest(security.actor, security.input), { headers }));
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  NextResponse.json(await sendReceiptRequest(security.actor, security.input), { headers }));
