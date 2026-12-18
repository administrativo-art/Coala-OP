import { createHash } from "node:crypto";

export function pdvOperatorScopeKey(pdvFilialId: string, operatorId: string) {
  return createHash("sha256").update(JSON.stringify(["pdvlegal.usuariopdv", pdvFilialId, operatorId])).digest("hex");
}
