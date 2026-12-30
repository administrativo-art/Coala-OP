import type { ServerUserContext } from '@/lib/auth-server';
import { resolveUnitAccess } from '@/lib/unit-access';

export function canManageDiarists(actor: ServerUserContext) {
  return !actor.viewAs
    && (actor.isDefaultAdmin || (actor.permissions.dp?.view === true && actor.permissions.dp?.diarists?.manage === true))
    && resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits;
}

export function canViewDiaristCoverages(actor: ServerUserContext) {
  return !actor.viewAs && (actor.isDefaultAdmin || actor.permissions.dp?.schedules?.view === true);
}

export function canPublishDiaristCoverages(actor: ServerUserContext) {
  return canViewDiaristCoverages(actor) && (actor.isDefaultAdmin
    || (actor.permissions.dp?.schedules?.edit === true && actor.permissions.dp?.schedules?.publish === true));
}
