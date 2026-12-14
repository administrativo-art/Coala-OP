import { NextResponse, type NextRequest } from 'next/server';
import type { ServerUserContext } from '@/lib/auth-server';
import { requireRouteUser, parseRouteBody } from '@/lib/security/route-access.server';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { jobFunctionPatchSchema, normalizeJobFunctionPatch, stripUndefined } from '@/features/hr/lib/schemas';
import { serializeHrValue } from '@/features/hr/lib/server-access';
import { assertCatalogManagement } from '@/features/hr/compensation/salary-access.server';
import { salaryConfigurationChanged, assertSalaryWorkspace, salaryError, parseSalaryValue } from '@/features/hr/compensation/salary-history.server';
import { salaryIdSchema } from '@/features/hr/compensation/salary-history';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { applyRecruitmentScoring, getRecruitmentScoringBlockMessage } from '@/lib/recruitment-scoring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ functionId: string }> };
type Patch = ReturnType<typeof normalizeJobFunctionPatch>;
const contract = defineSecurityContract({ schemaVersion: 1, id: 'hr.function.update', version: 1, surface: { method: 'PATCH', path: '/api/hr/functions/[functionId]' }, exposure: 'authenticated', identity: { kind: 'active-user' }, authorization: { kind: 'custom', strategy: 'hr-catalog-manage' }, resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'hr-function-patch', unknownFields: 'reject' }, effects: { mode: 'write', audit: 'none' }, errorExposure: 'sanitized' });
const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, { functionId: string; payload: Patch }, Record<string, unknown>>(contract, {
  authenticate: ({ request }) => requireRouteUser(request, 'HR_FUNCTION'),
  parseInput: async ({ request, routeContext }) => ({ functionId: parseSalaryValue(salaryIdSchema, (await routeContext.params).functionId), payload: normalizeJobFunctionPatch(parseSalaryValue(jobFunctionPatchSchema, await parseRouteBody(request, jobFunctionPatchSchema.innerType().strict(), 'HR_FUNCTION'))) }),
  loadResource: async ({ input }) => {
    const doc = await hrDbAdmin.collection('jobFunctions').doc(input.functionId).get();
    if (!doc.exists) salaryError('Função não encontrada.');
    return doc.data()!;
  },
  authorize: ({ actor }) => assertCatalogManagement(actor),
  assertScope: ({ actor, resource }) => assertSalaryWorkspace(resource, actor.workspace_id),
});
export const PATCH = secureRoute({ contract, enforcer }, async ({ security }) => {
  const { functionId, payload } = security.input;
  if (payload.parentId === functionId) salaryError('Uma função não pode ser pai dela mesma.');
  if (payload.formQuestions !== undefined) {
    const block = getRecruitmentScoringBlockMessage(applyRecruitmentScoring(payload.formQuestions, 'role_100').snapshot);
    if (block) salaryError(block);
  }
  const ref = hrDbAdmin.collection('jobFunctions').doc(functionId);
  await hrDbAdmin.runTransaction(async tx => {
    const doc = await tx.get(ref);
    if (!doc.exists) salaryError('Função não encontrada.');
    const current = doc.data()!;
    assertSalaryWorkspace(current, security.actor.workspace_id);
    if (salaryConfigurationChanged(current, payload)) salaryError('Use Registrar reajuste no histórico de remuneração para alterar salário ou adicional.');
    const patch = stripUndefined({ ...payload, workspaceId: security.actor.workspace_id, updatedBy: security.actor.userDoc.id, updatedAt: new Date().toISOString() });
    delete patch.salaryRange;
    delete patch.salaryCalculation;
    tx.update(ref, patch);
  });
  const saved = await ref.get();
  return NextResponse.json({ function: { id: saved.id, ...(serializeHrValue(saved.data()) as Record<string, unknown>) } });
});
