import { NextResponse, type NextRequest } from 'next/server';
import type { ServerUserContext } from '@/lib/auth-server';
import { requireRouteUser, parseRouteBody } from '@/lib/security/route-access.server';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { getUserDisplayName } from '@/lib/user-display';
import { salaryAdjustmentSchema, salaryIdSchema, type SalaryAdjustmentInput } from '@/features/hr/compensation/salary-history';
import { assertSalaryHistoryAccess } from '@/features/hr/compensation/salary-access.server';
import { adjustFunctionSalary, assertSalaryWorkspace, readSalaryHistory, salaryHistoryQuerySchema, parseSalaryValue } from '@/features/hr/compensation/salary-history.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ functionId: string }> };
const readContract = defineSecurityContract({ schemaVersion: 1, id: 'hr.function-salary-history.read', version: 1, surface: { method: 'GET', path: '/api/hr/functions/[functionId]/salary-history' }, exposure: 'authenticated', identity: { kind: 'active-user' }, authorization: { kind: 'custom', strategy: 'salary-read' }, resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'function-salary-history-query', unknownFields: 'reject' }, effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized' });
const writeContract = defineSecurityContract({ ...readContract, id: 'hr.function-salary-history.adjust', surface: { method: 'POST', path: '/api/hr/functions/[functionId]/salary-history' }, authorization: { kind: 'custom', strategy: 'salary-adjust' }, input: { kind: 'schema', schema: 'function-salary-adjustment', unknownFields: 'reject' }, effects: { mode: 'write', audit: 'server-authoritative' } });
async function loadFunction(functionId: string) {
  const doc = await hrDbAdmin.collection('jobFunctions').doc(functionId).get();
  if (!doc.exists) throw new AppError({ code: 'SALARY_FUNCTION_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Função não encontrada.', reportable: false });
  return doc.data()!;
}
const readEnforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, { functionId: string; cursor?: string }, Record<string, unknown>>(readContract, {
  authenticate: ({ request }) => requireRouteUser(request, 'SALARY_HISTORY'),
  parseInput: async ({ request, routeContext }) => {
    const query = parseSalaryValue(salaryHistoryQuerySchema.omit({ functionId: true }), Object.fromEntries(request.nextUrl.searchParams));
    return { ...query, functionId: parseSalaryValue(salaryIdSchema, (await routeContext.params).functionId) };
  },
  loadResource: ({ input }) => loadFunction(input.functionId),
  authorize: ({ actor }) => assertSalaryHistoryAccess(actor, 'read'),
  assertScope: ({ actor, resource }) => assertSalaryWorkspace(resource, actor.workspace_id),
});
const writeEnforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, { functionId: string; adjustment: SalaryAdjustmentInput }, Record<string, unknown>>(writeContract, {
  authenticate: ({ request }) => requireRouteUser(request, 'SALARY_HISTORY'),
  parseInput: async ({ request, routeContext }) => ({ functionId: parseSalaryValue(salaryIdSchema, (await routeContext.params).functionId), adjustment: await parseRouteBody(request, salaryAdjustmentSchema, 'SALARY_HISTORY') }),
  loadResource: ({ input }) => loadFunction(input.functionId),
  authorize: ({ actor }) => assertSalaryHistoryAccess(actor, 'adjust'),
  assertScope: ({ actor, resource }) => assertSalaryWorkspace(resource, actor.workspace_id),
});
export const GET = secureRoute({ contract: readContract, enforcer: readEnforcer }, async ({ security }) => NextResponse.json(await readSalaryHistory(hrDbAdmin, security.actor.workspace_id, security.input.functionId, security.input.cursor)));
export const POST = secureRoute({ contract: writeContract, enforcer: writeEnforcer }, async ({ security }) => {
  const { actor, input } = security;
  return NextResponse.json(await adjustFunctionSalary(hrDbAdmin, { workspaceId: actor.workspace_id, actorUserId: actor.userDoc.id, actorName: getUserDisplayName(actor.userDoc, actor.decoded.uid) }, input.functionId, input.adjustment));
});
