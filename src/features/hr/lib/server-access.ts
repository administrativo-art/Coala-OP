import { NextRequest } from "next/server";
import { type DecodedIdToken } from "firebase-admin/auth";

import {
  type PermissionSet,
  type User,
} from "@/types";
import { requireUser } from "@/lib/auth-server";
import { getUserDisplayName } from "@/lib/user-display";
import {
  hasFormalizationPermission,
  type FormalizationAction,
} from "@/lib/hr-formalization-permissions";

export function canViewHr(permissions: PermissionSet, isDefaultAdmin: boolean) {
  return (
    isDefaultAdmin ||
    hasFormalizationPermission(permissions, "view", isDefaultAdmin) ||
    permissions.recruitment?.view ||
    permissions.recruitment?.pipeline?.view ||
    permissions.dp.view ||
    permissions.dp.collaborators.view ||
    permissions.dp.collaborators.edit ||
    permissions.settings.manageUsers
  );
}

export function canManageHrCatalog(permissions: PermissionSet, isDefaultAdmin: boolean) {
  return (
    isDefaultAdmin ||
    permissions.recruitment?.manage ||
    permissions.recruitment?.pipeline?.manage ||
    permissions.dp.collaborators.edit ||
    permissions.settings.manageUsers
  );
}

export function serializeHrValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(serializeHrValue);
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        serializeHrValue(entry),
      ])
    );
  }
  return value;
}

export type HrAccess = {
  workspaceId: string;
  decoded: DecodedIdToken;
  isDefaultAdmin: boolean;
  profileId: string | null;
  userDoc: User;
  actorName: string;
  permissions: PermissionSet;
  canView: boolean;
  canManageCatalog: boolean;
  lookupError: string | null;
};

export async function assertHrAccess(
  req: NextRequest,
  mode: "view" | "manage" = "view"
): Promise<HrAccess> {
  let lookupError: string | null = null;
  let context;

  try {
    context = await requireUser(req);
  } catch (error) {
    lookupError =
      error instanceof Error ? error.message : "Falha ao validar acesso ao RH.";
    throw new Error(lookupError, { cause: error });
  }

  const { decoded, permissions, isDefaultAdmin, profileId, userDoc } = context;
  const access: HrAccess = {
    workspaceId: context.workspace_id,
    decoded,
    isDefaultAdmin,
    profileId,
    userDoc,
    actorName: getUserDisplayName(userDoc, decoded.uid),
    permissions,
    canView: canViewHr(permissions, isDefaultAdmin),
    canManageCatalog: canManageHrCatalog(permissions, isDefaultAdmin),
    lookupError,
  };

  if (mode === "view" && !access.canView) {
    throw new Error(access.lookupError ?? "Sem permissão para acessar o RH.");
  }

  if (mode === "manage" && !access.canManageCatalog) {
    throw new Error(
      access.lookupError ?? "Sem permissão para gerenciar cargos e funções."
    );
  }

  return access;
}

export async function assertFormalizationAccess(
  req: NextRequest,
  action: FormalizationAction,
): Promise<HrAccess> {
  const context = await requireUser(req);
  const { decoded, permissions, isDefaultAdmin, profileId, userDoc } = context;
  if (!hasFormalizationPermission(permissions, action, isDefaultAdmin)) {
    throw new Error("Sem permissão para executar esta ação na formalização admissional.");
  }
  return {
    workspaceId: context.workspace_id,
    decoded,
    isDefaultAdmin,
    profileId,
    userDoc,
    actorName: getUserDisplayName(userDoc, decoded.uid),
    permissions,
    canView: canViewHr(permissions, isDefaultAdmin),
    canManageCatalog: canManageHrCatalog(permissions, isDefaultAdmin),
    lookupError: null,
  };
}
