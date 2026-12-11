import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';

/** DP operator acting as themselves: the token, the effective user and the user record are one identity. */
export function assertPayrollOperatorIdentity(actor: ServerUserContext) {
  const uid = actor.decoded?.uid;
  if (actor.viewAs || !uid || actor.userDoc?.id !== uid || actor.authenticatedActor?.uid !== uid || !actor.workspace_id) {
    throw new AppError({ code: 'DP_PAYROLL_OPERATOR_CONTEXT_DENIED', kind: 'AUTHORIZATION',
      safeMessage: 'Use a sua própria sessão para esta etapa da folha.' });
  }
}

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
