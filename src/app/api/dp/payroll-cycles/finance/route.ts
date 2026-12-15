import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { handoffPayrollReceiptToFinance, readPayrollFinancePreview, readRegionalPayrollPaymentStatus, readRegionalPayrollSummary } from '@/features/dp/payroll-cycle/finance.server';
import { payrollFinanceHandoffSchema, payrollFinancePreviewSchema, payrollFinanceStatusSchema, payrollFinanceSummarySchema } from '@/features/dp/payroll-cycle/model';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const getSchema = z.union([payrollFinanceStatusSchema, payrollFinancePreviewSchema, payrollFinanceSummarySchema]);
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.finance.read', version: 3,
  surface: { method: 'GET', path: '/api/dp/payroll-cycles/finance' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-regional-payment-status' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-finance.status', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.finance.handoff', version: 1,
  surface: { method: 'POST', path: '/api/dp/payroll-cycles/finance' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-finance-narrow-handoff' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-finance.handoff', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof getSchema>, { workspaceId: string }>({ id: 'dp-payroll-finance-status-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional-payment-status', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const query = request.nextUrl.searchParams;
    if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) throw new AppError({ code: 'DP_PAYROLL_FINANCE_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = getSchema.safeParse(uniqueQueryParams(query));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_FINANCE_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollFinanceHandoffSchema>, { workspaceId: string }>({ id: 'dp-payroll-finance-handoff-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-finance-narrow-handoff', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_FINANCE_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = payrollFinanceHandoffSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_FINANCE_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const response = (value: unknown) => NextResponse.json(value, { headers: { 'Cache-Control': 'private, no-store' } });
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  response(security.input.view === 'preview'
    ? await readPayrollFinancePreview(security.actor, security.input)
    : security.input.view === 'summary'
      ? await readRegionalPayrollSummary(security.actor, security.input)
      : await readRegionalPayrollPaymentStatus(security.actor, security.input)));
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) =>
  response(await handoffPayrollReceiptToFinance(security.actor, security.input)));
