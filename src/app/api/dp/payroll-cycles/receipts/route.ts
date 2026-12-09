import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { receiptListSchema, receiptPageQuerySchema, reviewReceiptSchema } from '@/features/dp/payroll-cycle/model';
import { analyzeReceiptPage, listRegionalReceipts, readReceiptPage, readReceiptReview, readReceiptVisualPage, reviewReceipt } from '@/features/dp/payroll-cycle/receipts.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const getSchema = z.union([receiptPageQuerySchema.extend({ view: z.enum(['page', 'analysis', 'visual']) }), receiptListSchema]);
const postSchema = z.discriminatedUnion('action', [
  receiptPageQuerySchema.extend({ action: z.literal('analyze') }),
  reviewReceiptSchema.extend({ action: z.literal('review') }),
]);
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.receipts.read', version: 1,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/receipts' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-receipt-regional-view' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-receipt.page', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.receipts.action', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/receipts' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-receipt-human-review' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-receipt.action', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof getSchema>, { workspaceId: string }>({ id: 'dp-payroll-receipt-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-receipt-regional-view', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = getSchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof postSchema>, { workspaceId: string }>({ id: 'dp-payroll-receipt-action-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-receipt-human-review', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = postSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_RECEIPT_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const response = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) => {
  const { view, ...input } = security.input;
  if (view === 'visual') {
    const visual = await readReceiptVisualPage(security.actor, input);
    return new NextResponse(new Uint8Array(visual.png), { headers: { 'Content-Type': 'image/png',
      'Cache-Control': 'private, no-store', 'X-Receipt-Visual-Hash': visual.visualHash,
      'X-Receipt-Source-Hash': visual.receiptHash } });
  }
  return response(view === 'page' ? await readReceiptPage(security.actor, input)
    : view === 'analysis' ? await readReceiptReview(security.actor, input)
      : await listRegionalReceipts(security.actor, security.input));
});
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) => {
  const { action, ...input } = security.input;
  return response(action === 'analyze' ? await analyzeReceiptPage(security.actor, input) : await reviewReceipt(security.actor, input));
});
