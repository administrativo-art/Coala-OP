import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';

import { listResponsibilityCandidates } from '@/features/dp/responsibility-coverage/service.server';
import { responsibilityCandidateListSchema } from '@/features/dp/responsibility-coverage/schemas';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Input = ReturnType<typeof responsibilityCandidateListSchema.parse>;
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.responsibility-coverages.candidates', version: 1,
  surface: { method: 'GET', path: '/api/dp/responsibility-coverages/candidates' }, exposure: 'authenticated',
  identity: { kind: 'active-user' }, authorization: { kind: 'permission', action: 'dp.responsibilities.manage' },
  resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'dp.responsibility-coverages.candidates', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, Input,
  { workspaceId: string; scopeKind: Input['scopeKind']; scopeId: string }>({
  id: 'dp-responsibility-coverages-candidates-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => { throw new AppError({ code: 'AUTHENTICATION_REQUIRED', kind: 'AUTHENTICATION', cause }); });
    const parsed = responsibilityCandidateListSchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success || request.nextUrl.searchParams.size !== new Set(request.nextUrl.searchParams.keys()).size) {
      throw new AppError({ code: 'DP_RESPONSIBILITY_CANDIDATE_INPUT_INVALID', kind: 'VALIDATION' });
    }
    if (actor.permissions.dp.view !== true || (!actor.isDefaultAdmin && actor.permissions.dp.responsibilities.manage !== true)) {
      throw new AppError({ code: 'DP_RESPONSIBILITY_CANDIDATE_FORBIDDEN', kind: 'AUTHORIZATION' });
    }
    return { actor, input: parsed.data,
      resource: { workspaceId: actor.workspace_id, scopeKind: parsed.data.scopeKind, scopeId: parsed.data.scopeId } };
  },
});

export const GET = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await listResponsibilityCandidates(security.actor, security.input),
    { headers: { 'Cache-Control': 'private, no-store' } }));
