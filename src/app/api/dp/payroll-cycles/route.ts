import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';

import { payrollCycleQuerySchema, preparePayrollCycleSchema, type RegionalPayrollCycle } from '@/features/dp/payroll-cycle/model';
import { receiptRequestStatusOf } from '@/features/dp/payroll-cycle/receipt-request-model';
import { prepareRegionalPayrollCycle, readRegionalPayrollCycle } from '@/features/dp/payroll-cycle/service.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const path = '/api/dp/payroll-cycles' as const;
type Resource = { workspaceId: string };
type Query = z.infer<typeof payrollCycleQuerySchema>;
type Prepare = z.infer<typeof preparePayrollCycleSchema>;
const dto = (cycle: RegionalPayrollCycle) => ({ id: cycle.id, competence: cycle.competence,
  organizationKey: cycle.organizationKey, closureVersion: cycle.closureVersion, personCount: cycle.personCount,
  status: cycle.status, macro: cycle.macro, micro: cycle.micro, revision: cycle.revision,
  receiptRequestStatus: receiptRequestStatusOf(cycle),
  portalMemberId: cycle.portalMemberId ?? null, portalOfficeId: cycle.portalOfficeId ?? null,
  portalEnabledAt: cycle.portalEnabledAt ?? null });

const getContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.read', version: 1,
  surface: { method: 'GET', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-regional' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-cycle.query', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized' });
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, Query, Resource>({
  id: 'dp-payroll-cycles-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = payrollCycleQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Consulta inválida.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-cycles.prepare', version: 1,
  surface: { method: 'POST', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-regional' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-cycle.prepare', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, Prepare, Resource>({
  id: 'dp-payroll-cycles-prepare-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-regional', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = preparePayrollCycleSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Pedido inválido.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) => {
  const result = await readRegionalPayrollCycle(security.actor, security.input);
  return NextResponse.json(result ? { cycle: dto(result.cycle), stale: result.stale } : { cycle: null, stale: false },
    { headers: { 'Cache-Control': 'private, no-store' } });
});
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) => {
  const cycle = await prepareRegionalPayrollCycle(security.actor, security.input);
  return NextResponse.json({ cycle: dto(cycle) }, { headers: { 'Cache-Control': 'private, no-store' } });
});
