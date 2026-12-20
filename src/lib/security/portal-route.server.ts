import "server-only";
import type { NextRequest } from "next/server";
import { AppError } from "../observability/app-error";
import { defineSecurityContract, type SecurityHttpMethod } from "./route-contract";
import { createStandardSecurityEnforcer } from "./enforcer";
import { localWorkspaceRecord } from "./workspace-membership.server";

type NoParams = { params: Promise<Record<string, never>> };
type TokenContext = { params: Promise<{token: string}> };
type Path = `/api/${string}`;
function surface(method: SecurityHttpMethod, path: Path, external = false) {
  const id = path.slice(5).replace(/[\[\]]/g, "").replaceAll("/", ".").replace(/\.+/g, ".").toLowerCase() + "." + method.toLowerCase();
  return {
    schemaVersion: 1, version: 1, id, surface: { method, path },
    authorization: { kind: "none" }, resourceScope: { kind: "none" }, input: { kind: "none" },
    effects: { mode: external ? "external" : method === "GET" ? "read" : "write", audit: "none" },
    errorExposure: "sanitized",
  } as const;
}
export function publicRoute<C = NoParams>(method: SecurityHttpMethod, path: Path) {
  const contract = defineSecurityContract({ ...surface(method, path), exposure:"public", identity:{kind:"none"} });
  return {contract, enforcer:createStandardSecurityEnforcer<NextRequest,C,unknown,undefined,undefined,undefined>(contract,{})};
}

export function guardedRoute<A>(method: SecurityHttpMethod, path: Path, authorizeRequest: (request: NextRequest) => Promise<A>, external = false) {
  const meta = surface(method, path, external);
  const contract = defineSecurityContract({ ...meta, exposure:"authenticated",
    identity:{kind:"custom",strategy:meta.id,guarantees:["authenticated-source"]} });
  return {contract, enforcer:createStandardSecurityEnforcer<NextRequest,NoParams,unknown,A,undefined,undefined>(contract,{
    authenticate: async ({request}) => {
      try { return await authorizeRequest(request); }
      catch (cause) {
        if (cause instanceof AppError) throw cause;
        throw new AppError({code:"OPERATION_AUTH_REQUIRED",kind:"AUTHENTICATION",cause});
      }
    },
  })};
}

export function portalRoute<A>(method: SecurityHttpMethod, path: Path, resolve: (token: string) => Promise<A>) {
  const meta = surface(method, path);
  const contract = defineSecurityContract({ ...meta, exposure:"public", identity:{kind:"public-token",purpose:meta.id} });
  return {contract,enforcer:createStandardSecurityEnforcer<NextRequest,TokenContext,unknown,NonNullable<A>,undefined,undefined>(contract,{
    authenticate: async ({routeContext}) => {
      const {token} = await routeContext.params;
      const invalid = () => new AppError({code:"PORTAL_INVALID_LINK",kind:"VALIDATION",httpStatus:404,safeMessage:"Link inválido ou expirado."});
      if (typeof token !== "string" || !token.trim() || token.length > 256 || token.includes("/")) throw invalid();
      const record = await resolve(token).catch(cause => {
        if (cause instanceof AppError) throw cause;
        throw invalid();
      });
      if (!record || !localWorkspaceRecord(record)) throw invalid();
      return record;
    },
  })};
}

export function onboardingLink(snapshot: FirebaseFirestore.QueryDocumentSnapshot | null, field: string) {
  if (!snapshot || !localWorkspaceRecord(snapshot.data())) return null;
  const value = snapshot.get(field);
  if (typeof value !== "string" || !(Date.parse(value) > Date.now())) {
    throw new AppError({code:"PORTAL_LINK_EXPIRED",kind:"VALIDATION",httpStatus:410,safeMessage:"Este link expirou. Solicite um novo link ao RH."});
  }
  return {snapshot, workspaceId:snapshot.get("workspaceId") ?? snapshot.get("workspace_id") ?? "coala"};
}
