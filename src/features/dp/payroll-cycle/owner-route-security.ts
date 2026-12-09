import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';

/** Route-level owner evidence; services still verify the reciprocal HR and document links. */
export function payrollRouteOwner(actor: ServerUserContext) {
  const ownerUid = actor.decoded?.uid;
  if (actor.viewAs || actor.userDoc?.id !== ownerUid
    || !actor.authenticatedActor?.uid || actor.authenticatedActor.uid !== ownerUid
    || typeof ownerUid !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(ownerUid)
    || !actor.workspace_id) {
    throw new AppError({ code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED', kind: 'AUTHORIZATION',
      safeMessage: 'Consulta disponível somente ao próprio titular.' });
  }
  return { workspaceId: actor.workspace_id, ownerUid };
}
