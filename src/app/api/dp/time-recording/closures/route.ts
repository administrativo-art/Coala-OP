import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';

import { assertClosureAccess, closeCompetence, justifyClosureAlert, previewClosureAlerts, readCompetenceClosure } from '@/features/dp/time-adjustments/closure.server';
import { closureSubmitSchema, closureQuerySchema, type ClosureAlertReviewInput, type ClosureCloseInput, type OvertimeDecisionInput, type OvertimeRevokeInput, type BankReviewInput, type ClosureMarkInput, type OrganizationCloseSubmitInput } from '@/features/dp/time-adjustments/schemas';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { actOnClosureMark, readClosureMarks } from '@/features/dp/time-adjustments/closure-marks.server';
import { actOnBankReview, actOnOvertimeDecision, readOvertimeMonth } from '@/features/dp/time-bank/overtime-decision.server';
import { generateBankClosedCompetence, readPayrollReadiness } from '@/features/dp/time-bank/service.server';
import { assertOrganizationReadAccess, closeOrganizationCompetence } from '@/features/dp/time-adjustments/organization-closure.server';
import { readOrganizationOverview } from '@/features/dp/time-adjustments/organization-overview.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const path = '/api/dp/time-recording/closures' as const;
type Resource = { workspaceId: string };

const getContract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.time-recording.closures.read', version: 1,
  surface: { method: 'GET', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.time-closure.read' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.time-closure.query', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, { competence: string; alerts?: '1'; payroll?: '1'; organizations?: '1'; organizationKey?: string; overtimeOf?: string; marksOf?: string }, Resource>({
  id: 'dp-time-closure-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    assertClosureAccess(actor, 'read');
    const parsed = closureQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'PTRP_CLOSURE_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Competência inválida.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

const postContract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.time-recording.closures.close', version: 1,
  surface: { method: 'POST', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.time-closure.close' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.time-closure.close', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized',
});
const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, OrganizationCloseSubmitInput | ClosureCloseInput | ClosureAlertReviewInput | OvertimeDecisionInput | OvertimeRevokeInput | BankReviewInput | ClosureMarkInput, Resource>({
  id: 'dp-time-closure-close-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    assertClosureAccess(actor, 'close');
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'PTRP_CLOSURE_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = closureSubmitSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'PTRP_CLOSURE_INPUT_INVALID', kind: 'VALIDATION', safeMessage: parsed.error.issues[0]?.message ?? 'Fechamento inválido.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

async function readOrganizationPayroll(actor: ServerUserContext, competence: string, organizationKey?: string) {
  // A prontidão por organização mostra a situação da equipe dela: exige o mesmo acesso de fechar.
  if (organizationKey) await assertOrganizationReadAccess(actor, competence, organizationKey);
  return readPayrollReadiness(actor, competence, {}, organizationKey);
}

export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security }) =>
  NextResponse.json(security.input.marksOf ? await readClosureMarks(security.actor, { competence: security.input.competence, employeeUid: security.input.marksOf })
    : security.input.overtimeOf ? await readOvertimeMonth(security.actor, { competence: security.input.competence, employeeUid: security.input.overtimeOf })
    : security.input.organizations ? await readOrganizationOverview(security.actor, security.input.competence)
    : security.input.payroll ? await readOrganizationPayroll(security.actor, security.input.competence, security.input.organizationKey) : security.input.alerts ? await previewClosureAlerts(security.actor, security.input.competence) : await readCompetenceClosure(security.actor, security.input.competence), { headers: { 'Cache-Control': 'private, no-store' } }));
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) => {
  if ('action' in security.input && security.input.action === 'closeOrganization') {
    const { action: _action, ...input } = security.input;
    const entry = await closeOrganizationCompetence(security.actor, { ...input, organizationKey: input.organizationKey as ClosureOrganizationKey });
    // Como no fechamento geral, a apuração de quem teve o mês completado sai logo depois; falhas voltam para nova tentativa.
    const timeBank = await generateBankClosedCompetence(security.actor, input.competence, entry.version);
    return NextResponse.json({ organization: { key: input.organizationKey, status: entry.status, version: entry.version, closedAt: entry.closedAt }, timeBank },
      { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
  }
  if ('action' in security.input) return NextResponse.json(security.input.action === 'justifyAlert'
    ? await justifyClosureAlert(security.actor, security.input)
    : security.input.action === 'markMonth' || security.input.action === 'markWarning' || security.input.action === 'markAbono' || security.input.action === 'confirmAbsence' ? await actOnClosureMark(security.actor, security.input)
    : security.input.action === 'confirmBankReview' || security.input.action === 'reopenBankReview' || security.input.action === 'decideOvertimeBatch' ? await actOnBankReview(security.actor, security.input)
      : await actOnOvertimeDecision(security.actor, security.input),
  { headers: { 'Cache-Control': 'private, no-store' } });
  const closure = await closeCompetence(security.actor, security.input);
  const timeBank = await generateBankClosedCompetence(security.actor, closure.competence, closure.version);
  return NextResponse.json({ closure, timeBank }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
});
