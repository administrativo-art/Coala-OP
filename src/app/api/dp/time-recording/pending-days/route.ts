import { NextResponse, type NextRequest } from 'next/server';

import { readOwnPendingDays } from '@/features/dp/time-review/pending-days.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Dias com pendência de ponto da própria pessoa, para o aviso fixo e a lista (web e Coala Go). */
const path = '/api/dp/time-recording/pending-days' as const;
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.time-recording.pending-days.read-own', version: 1,
  surface: { method: 'GET', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'owner' }, resourceScope: { kind: 'owner' },
  input: { kind: 'none' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, undefined,
  { workspaceId: string; employeeId: string }>({
  id: 'dp-rep-p-pending-days-read-own-v1',
  guarantees: ['authenticated-user', 'active-user', 'owner-checked', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if (!actor.isDefaultAdmin && (actor.permissions.dashboard.collaborator ?? actor.permissions.dashboard.view) !== true) {
      throw new AppError({ code: 'REP_P_PENDING_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para consultar seu ponto.' });
    }
    return { actor, input: undefined, resource: { workspaceId: actor.workspace_id, employeeId: actor.decoded.uid } };
  },
});

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const result = await readOwnPendingDays(security.actor);
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
});
