import { NextResponse, type NextRequest } from 'next/server';
import type { ServerUserContext } from '@/lib/auth-server';
import { requireRouteUser } from '@/lib/security/route-access.server';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { AppError } from '@/lib/observability/app-error';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { isOwnHrEmployeeId } from '@/lib/hr/person-link';
import { assertEmployeeUnitAccess } from '@/features/hr/lib/employee-document-access-server';
import { resolvePersonLink, type ResolvedPersonLink } from '@/features/hr/lib/person-link.server';
import { assertSalaryHistoryAccess } from '@/features/hr/compensation/salary-access.server';
import { salaryIdSchema, salarySnapshot } from '@/features/hr/compensation/salary-history';
import { assertSalaryWorkspace, readSalaryHistory, salaryError, salaryHistoryQuerySchema, parseSalaryValue } from '@/features/hr/compensation/salary-history.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ employeeId: string }> };
type Input = { employeeId: string; functionId?: string; cursor?: string };
const contract = defineSecurityContract({ schemaVersion: 1, id: 'rh.employee-function-salary-history.read', version: 1, surface: { method: 'GET', path: '/api/rh/employee-profile/[employeeId]/salary-history' }, exposure: 'authenticated', identity: { kind: 'active-user' }, authorization: { kind: 'custom', strategy: 'salary-profile-read' }, resourceScope: { kind: 'custom', strategy: 'salary-profile-unit' }, input: { kind: 'schema', schema: 'employee-function-salary-history-query', unknownFields: 'reject' }, effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized' });
const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, Input, ResolvedPersonLink>(contract, {
  authenticate: ({ request }) => requireRouteUser(request, 'SALARY_PROFILE'),
  parseInput: async ({ request, routeContext }) => {
    const query = parseSalaryValue(salaryHistoryQuerySchema, Object.fromEntries(request.nextUrl.searchParams));
    if (query.cursor && !query.functionId) salaryError('Informe a função da página solicitada.');
    return { ...query, employeeId: parseSalaryValue(salaryIdSchema, (await routeContext.params).employeeId) };
  },
  loadResource: async ({ input }) => {
    const link = await resolvePersonLink(input.employeeId);
    if (!link.employeeDocument?.exists || link.employeeId !== input.employeeId) throw new AppError({ code: 'SALARY_PROFILE_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Colaborador não encontrado no RH.', reportable: false });
    return link;
  },
  authorize: ({ actor, input, resource }) => {
    const own = resource.userId === actor.userDoc.id || isOwnHrEmployeeId(actor.userDoc, input.employeeId);
    assertSalaryHistoryAccess(actor, 'read', own);
    if (actor.permissions.dp?.collaborators?.ownProfileOnly && !actor.isDefaultAdmin && !own) throw new AppError({ code: 'SALARY_PROFILE_OWNER_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Acesso restrito ao próprio perfil.', reportable: false });
  },
  assertScope: async ({ actor, input }) => {
    await assertEmployeeUnitAccess(actor, input.employeeId).catch(cause => { throw new AppError({ code: 'SALARY_PROFILE_UNIT_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem acesso à unidade deste colaborador.', cause, reportable: false }); });
  },
});
export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const { input, resource, actor } = security;
  const ids = [...new Set((resource.userDocument?.get('jobFunctionIds') ?? []).filter((id: unknown): id is string => typeof id === 'string' && salaryIdSchema.safeParse(id).success))] as string[];
  if (ids.length > 5) salaryError('Mais de cinco funções vinculadas. Solicite conferência do cadastro.');
  if (input.functionId && !ids.includes(input.functionId)) throw new AppError({ code: 'SALARY_PROFILE_FUNCTION_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Função não vinculada ao perfil atual.', reportable: false });
  const selected = input.functionId ? [input.functionId] : ids;
  const functions = await Promise.all(selected.map(async functionId => {
    const doc = await hrDbAdmin.collection('jobFunctions').doc(functionId).get();
    if (!doc.exists) return { functionId, name: 'Função indisponível', current: null, entries: [], nextCursor: null };
    const data = doc.data()!;
    assertSalaryWorkspace(data, actor.workspace_id);
    const baseId = (data.salaryCalculation as { baseFunctionId?: string } | undefined)?.baseFunctionId;
    const base = baseId ? await hrDbAdmin.collection('jobFunctions').doc(salaryIdSchema.parse(baseId)).get() : null;
    if (base?.exists) assertSalaryWorkspace(base.data()!, actor.workspace_id);
    const current = salarySnapshot(data, base?.data());
    return { functionId, name: String(data.name ?? ''), current, ...await readSalaryHistory(hrDbAdmin, actor.workspace_id, functionId, input.cursor) };
  }));
  return NextResponse.json({ scope: 'current-function-reference', functions });
});
