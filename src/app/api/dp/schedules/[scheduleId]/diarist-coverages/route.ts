import { NextResponse, type NextRequest } from 'next/server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import {
  getCoverageCandidate, getDiaristCoverage, listCoverageCandidates, listDiaristCoverages, mutateDiaristCoverages, requireDiaristCoverageAccess,
} from '@/features/dp/diarists/coverages.server';
import {
  diaristCoverageMutationSchema, diaristCoveragesQuerySchema, diaristDocumentIdSchema,
} from '@/features/dp/diarists/schemas';
import { resolveCoverageScope, type CoverageScope } from '@/features/dp/diarists/store.server';
import type { DiaristCoverageMutation } from '@/features/dp/diarists/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };
type Context = { params: Promise<{ scheduleId: string }> };
type Query = ReturnType<typeof diaristCoveragesQuerySchema.parse>;

const getContract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.diarist-coverages.get', version: 1,
  surface: { method: 'GET', path: '/api/dp/schedules/[scheduleId]/diarist-coverages' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.schedules.view' }, resourceScope: { kind: 'unit' },
  input: { kind: 'schema', schema: 'dp.diarist.coverages-query', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const postContract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.diarist-coverages.post', version: 1,
  surface: { method: 'POST', path: '/api/dp/schedules/[scheduleId]/diarist-coverages' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.schedules.publish' }, resourceScope: { kind: 'unit' },
  input: { kind: 'schema', schema: 'dp.diarist.coverages-mutation', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized',
});

const getEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, Query, CoverageScope>({
  id: 'dp-diarist-coverages-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'unit-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
    requireDiaristCoverageAccess(actor);
    const id = diaristDocumentIdSchema.safeParse((await routeContext.params).scheduleId);
    const parsed = diaristCoveragesQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!id.success || !parsed.success) throw new AppError({ code: 'DP_DIARIST_COVERAGE_QUERY_INVALID', kind: 'VALIDATION', safeMessage: 'Revise os filtros de cobertura.' });
    if ('candidates' in parsed.data || 'candidateId' in parsed.data) requireDiaristCoverageAccess(actor, true);
    return { actor, input: parsed.data, resource: await resolveCoverageScope(actor, id.data) };
  },
});

const postEnforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, DiaristCoverageMutation, CoverageScope>({
  id: 'dp-diarist-coverages-write-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'unit-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
    requireDiaristCoverageAccess(actor, true);
    const id = diaristDocumentIdSchema.safeParse((await routeContext.params).scheduleId);
    const parsed = diaristCoverageMutationSchema.safeParse(await request.json().catch(() => null));
    if (!id.success || !parsed.success) throw new AppError({ code: 'DP_DIARIST_COVERAGE_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Revise as datas, o turno, a diarista e o motivo da cobertura.' });
    return { actor, input: parsed.data, resource: await resolveCoverageScope(actor, id.data) };
  },
});

export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security: { actor, input, resource } }) => {
  if ('candidateId' in input) return NextResponse.json(await getCoverageCandidate(actor, input.candidateId), { headers });
  if ('candidates' in input) return NextResponse.json(await listCoverageCandidates(actor, input.cursor), { headers });
  if ('coverageId' in input) return NextResponse.json(await getDiaristCoverage(actor, resource, input.coverageId), { headers });
  return NextResponse.json(await listDiaristCoverages(actor, resource, input.cursor), { headers });
});

export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security: { actor, input, resource } }) =>
  NextResponse.json(await mutateDiaristCoverages(actor, resource.scheduleId, input), { headers }));
