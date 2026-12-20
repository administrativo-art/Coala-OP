import "server-only";
import { WORKSPACE_ID } from "../workspace";
import type { ServerUserContext } from "../auth-server";

export function localWorkspaceRecord(data: unknown) {
  if (!WORKSPACE_ID || !data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  const keys = ["workspaceId", "workspace_id"].filter(key => Object.hasOwn(record, key));
  // Registros anteriores à separação de ambientes pertencem à instalação original.
  return keys.length ? keys.every(key => record[key] === WORKSPACE_ID) : WORKSPACE_ID === "coala";
}

export function currentWorkspaceMember(actor: ServerUserContext) {
  return actor.workspace_id === WORKSPACE_ID && localWorkspaceRecord(actor.userDoc)
    && localWorkspaceRecord(actor.decoded);
}
