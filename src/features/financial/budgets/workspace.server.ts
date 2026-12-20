import "server-only";
import { WORKSPACE_ID } from "@/lib/workspace";
import { BudgetDomainError } from "./errors";

// O banco coala-financeiro tem registros históricos sem campo de ambiente.
// Somente o ambiente de origem do banco pode consumir esses registros.
export function belongsToBudgetWorkspace(doc: FirebaseFirestore.DocumentSnapshot) {
  if (!doc.exists || !WORKSPACE_ID) return false;
  const workspace = doc.get("workspaceId");
  return workspace === WORKSPACE_ID || (workspace == null && WORKSPACE_ID === "coala");
}

export function assertBudgetWorkspace(doc: FirebaseFirestore.DocumentSnapshot) {
  if (doc.exists && !belongsToBudgetWorkspace(doc)) throw new BudgetDomainError("Registro financeiro não encontrado.");
}

export async function localBudgetDocuments(query: FirebaseFirestore.Query, limit: number, tx?: FirebaseFirestore.Transaction) {
  const docs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
  const deadline = Date.now() + 10000;
  while (docs.length <= limit) {
    if (Date.now() >= deadline) throw new BudgetDomainError("Limite de leitura atingido. Revise a segregação do catálogo.");
    const size = Math.min(500, Math.max(cursor ? 100 : 1, limit + 1 - docs.length));
    const page: FirebaseFirestore.Query = (cursor ? query.startAfter(cursor) : query).limit(size);
    const snapshot: FirebaseFirestore.QuerySnapshot = tx ? await tx.get(page) : await page.get();
    if (Date.now() >= deadline) throw new BudgetDomainError("Prazo de leitura atingido. Tente novamente.");
    docs.push(...snapshot.docs.filter(belongsToBudgetWorkspace));
    if (snapshot.size < size) break;
    cursor = snapshot.docs.at(-1);
  }
  return docs;
}
