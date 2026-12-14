import "server-only";

import { z } from "zod";
import { dbAdmin } from "@/lib/firebase-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability/app-error";
import { resolveExactSupplierCnpj, supplierGroupLinkDecision } from "./supplier-groups";

const id = z.string().min(1).max(200).regex(/^[^/]+$/);
export const supplierGroupActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(2).max(160) }).strict(),
  z.object({ action: z.literal("rename"), groupId: id, name: z.string().trim().min(2).max(160) }).strict(),
  z.object({ action: z.literal("link"), groupId: id, entityId: id, establishmentLabel: z.string().trim().min(1).max(100) }).strict(),
  z.object({ action: z.literal("unlink"), groupId: id, entityId: id }).strict(),
]);
export type SupplierGroupAction = z.infer<typeof supplierGroupActionSchema>;

function error(code: string, kind: "AUTHORIZATION" | "NOT_FOUND" | "CONFLICT" | "VALIDATION", safeMessage: string): never {
  throw new AppError({ code: `SUPPLIER_GROUP_${code}`, kind, safeMessage });
}
function canRead(actor: ServerUserContext) { return actor.isDefaultAdmin || actor.permissions.registration.view; }
function canEdit(actor: ServerUserContext) { return actor.isDefaultAdmin || actor.permissions.registration.entities.edit; }
function groupProjection(snapshot: FirebaseFirestore.DocumentSnapshot) {
  return { id: snapshot.id, name: String(snapshot.get("name") ?? ""), status: snapshot.get("status") === "inactive" ? "inactive" : "active" };
}
function entityProjection(snapshot: FirebaseFirestore.DocumentSnapshot) {
  return { id: snapshot.id, name: String(snapshot.get("name") ?? ""), document: String(snapshot.get("document") ?? ""), supplierGroupId: snapshot.get("supplierGroupId") ?? null, establishmentLabel: snapshot.get("establishmentLabel") ?? null };
}

export async function findSupplierEntityByCnpj(actor: ServerUserContext, cnpj: string) {
  if (!canRead(actor)) error("READ_FORBIDDEN", "AUTHORIZATION", "Sem permissão para consultar fornecedores.");
  if (!/^\d{14}$/.test(cnpj)) error("CNPJ_INVALID", "VALIDATION", "Informe o CNPJ completo.");
  const formatted = cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  // Two bounded exact queries. An empty response is inconclusive until normalized legacy coverage is proven.
  const [normalized, legacy] = await Promise.all([
    dbAdmin.collection("entities").where("workspaceId", "==", actor.workspace_id).where("documentNormalized", "==", cnpj).limit(3).get(),
    dbAdmin.collection("entities").where("workspaceId", "==", actor.workspace_id).where("document", "==", formatted).limit(3).get(),
  ]);
  const docs = [...normalized.docs, ...legacy.docs];
  const result = resolveExactSupplierCnpj(cnpj, docs.map((doc) => ({ id: doc.id, type: doc.get("type"), documentNormalized: doc.get("documentNormalized"), document: doc.get("document"), cnpj: doc.get("cnpj") })), process.env.ENTITY_DOCUMENT_NORMALIZED_COVERAGE_COMPLETE === "true", normalized.size === 3 || legacy.size === 3);
  const one = docs.find((doc) => doc.id === result.id);
  return { status: result.status, entities: one ? [entityProjection(one)] : [] };
}

export async function getSupplierGroup(actor: ServerUserContext, groupId: string, cursor?: string) {
  if (!canRead(actor)) error("READ_FORBIDDEN", "AUTHORIZATION", "Sem permissão para consultar fornecedores.");
  const parsed = id.safeParse(groupId);
  if (!parsed.success) error("GROUP_INVALID", "VALIDATION", "Grupo inválido.");
  const group = await dbAdmin.collection("supplierGroups").doc(groupId).get();
  if (!group.exists || group.get("workspaceId") !== actor.workspace_id) error("NOT_FOUND", "NOT_FOUND", "Grupo não encontrado.");
  let query = dbAdmin.collection("entities").where("workspaceId", "==", actor.workspace_id).where("supplierGroupId", "==", groupId).orderBy("__name__").limit(31);
  if (cursor) {
    if (!id.safeParse(cursor).success) error("CURSOR_INVALID", "VALIDATION", "Página inválida.");
    query = query.startAfter(cursor);
  }
  const page = await query.get();
  return { group: groupProjection(group), establishments: page.docs.slice(0, 30).map(entityProjection), nextCursor: page.size > 30 ? page.docs[29].id : null };
}

/** Directory for explicit selection, including groups without establishments. */
export async function listSupplierGroups(actor: ServerUserContext, cursor?: string) {
  if (!canRead(actor)) error("READ_FORBIDDEN", "AUTHORIZATION", "Sem permissão para consultar fornecedores.");
  const collection = dbAdmin.collection("supplierGroups");
  let after: FirebaseFirestore.DocumentSnapshot | undefined;
  if (cursor) {
    if (!id.safeParse(cursor).success) error("CURSOR_INVALID", "VALIDATION", "Página inválida.");
    after = await collection.doc(cursor).get();
    if (!after.exists || after.get("workspaceId") !== actor.workspace_id) error("CURSOR_INVALID", "VALIDATION", "Página inválida.");
  }
  let query = collection.where("workspaceId", "==", actor.workspace_id).orderBy("__name__").limit(31);
  if (after) query = query.startAfter(after);
  const page = await query.get();
  return { groups: page.docs.slice(0, 30).map(groupProjection), nextCursor: page.size > 30 ? page.docs[29].id : null };
}

export async function changeSupplierGroup(actor: ServerUserContext, input: SupplierGroupAction) {
  if (input.action === "create") {
    if (!actor.isDefaultAdmin && !actor.permissions.registration.entities.add) error("CREATE_FORBIDDEN", "AUTHORIZATION", "Sem permissão para criar grupos.");
    const ref = dbAdmin.collection("supplierGroups").doc();
    await ref.create({ name: input.name, status: "active", workspaceId: actor.workspace_id, createdAt: new Date().toISOString(), createdBy: actor.userDoc.id });
    return { id: ref.id };
  }
  if (!canEdit(actor)) error("EDIT_FORBIDDEN", "AUTHORIZATION", "Sem permissão para alterar fornecedores.");
  const groupRef = dbAdmin.collection("supplierGroups").doc(input.groupId);
  const entityRef = input.action === "rename" ? null : dbAdmin.collection("entities").doc(input.entityId);
  return dbAdmin.runTransaction(async (transaction) => {
    const group = await transaction.get(groupRef);
    if (!group.exists || group.get("workspaceId") !== actor.workspace_id || group.get("status") === "inactive") error("NOT_FOUND", "NOT_FOUND", "Grupo não encontrado.");
    if (input.action === "rename") {
      transaction.update(groupRef, { name: input.name, updatedAt: new Date().toISOString(), updatedBy: actor.userDoc.id });
      return { id: groupRef.id };
    }
    const entity = await transaction.get(entityRef!);
    if (!entity.exists || entity.get("type") !== "pessoa_juridica" || entity.get("workspaceId") !== actor.workspace_id
      || String(entity.get("documentNormalized") ?? entity.get("document") ?? entity.get("cnpj") ?? "").replace(/\D/g, "").length !== 14) error("ENTITY_INVALID", "CONFLICT", "Estabelecimento fiscal inválido.");
    const current = entity.get("supplierGroupId") ?? null;
    const decision = supplierGroupLinkDecision(current, input.groupId, input.action);
    if (decision === "already_linked") error("ALREADY_LINKED", "CONFLICT", "Estabelecimento já pertence a outro grupo.");
    if (decision === "link_changed") error("LINK_CHANGED", "CONFLICT", "O vínculo do estabelecimento mudou.");
    transaction.update(entityRef!, input.action === "link"
      ? { supplierGroupId: input.groupId, establishmentLabel: input.establishmentLabel, updatedAt: new Date().toISOString(), updatedBy: actor.userDoc.id }
      : { supplierGroupId: null, establishmentLabel: null, updatedAt: new Date().toISOString(), updatedBy: actor.userDoc.id });
    return { id: groupRef.id, entityId: entityRef!.id };
  });
}
