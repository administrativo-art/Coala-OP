import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { receiptCorrectionPreviewSchema, sendReceiptCorrectionsSchema } from '@/features/dp/payroll-cycle/model';
import { previewReceiptCorrections, sendReceiptCorrections } from '@/features/dp/payroll-cycle/receipt-corrections.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const getSchema = z.object({ cycleId: z.string().regex(/^[a-f0-9]{64}$/), version: z.coerce.number().int().positive(),
  receiptHash: z.string().regex(/^[a-f0-9]{64}$/),
  pageIds: z.string().max(20 * 65).transform((value) => value.split(',')) }).strict()
  .pipe(receiptCorrectionPreviewSchema);
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.receipts.corrections.preview', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/receipts/corrections' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-receipt-human-corrections' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-receipt.corrections.preview', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.receipts.corrections.send', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/receipts/corrections' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-receipt-human-corrections' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-receipt.corrections.send', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof getSchema>, { workspaceId: string }>({ id: 'dp-payroll-receipt-correction-preview-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-receipt-human-corrections', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_CORRECTION_INPUT', kind: 'VALIDATION' });
    const parsed = getSchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_CORRECTION_INPUT', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof sendReceiptCorrectionsSchema>, { workspaceId: string }>({ id: 'dp-payroll-receipt-correction-send-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-receipt-human-corrections', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_CORRECTION_INPUT', kind: 'VALIDATION' });
    const parsed = sendReceiptCorrectionsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_CORRECTION_INPUT', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const response = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  response(await previewReceiptCorrections(security.actor, security.input)));
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  response(await sendReceiptCorrections(security.actor, security.input)));
