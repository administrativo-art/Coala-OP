import "server-only";
import type { ServerUserContext } from "@/lib/auth-server";
import { hasFormalizationPermission, type FormalizationAction } from "@/lib/hr-formalization-permissions";
import { getUserDisplayName } from "@/lib/user-display";
import { canManageHrCatalog, canViewHr, type HrAccess } from "./server-access";

export function hrPermission(mode: "view" | "manage") {
  return (actor: ServerUserContext) => Boolean(
    mode === "view" ? canViewHr(actor.permissions, actor.isDefaultAdmin)
      : canManageHrCatalog(actor.permissions, actor.isDefaultAdmin),
  );
}
export function formalizationPermission(action: FormalizationAction) {
  return (actor: ServerUserContext) => Boolean(hasFormalizationPermission(actor.permissions, action, actor.isDefaultAdmin));
}
export function hrActor(actor: ServerUserContext): HrAccess {
  const { decoded, permissions, isDefaultAdmin, profileId, userDoc } = actor;
  return { workspaceId: actor.workspace_id, decoded, permissions, isDefaultAdmin, profileId, userDoc,
    actorName: getUserDisplayName(userDoc, decoded.uid), lookupError: null,
    canView: canViewHr(permissions, isDefaultAdmin), canManageCatalog: canManageHrCatalog(permissions, isDefaultAdmin) };
}
