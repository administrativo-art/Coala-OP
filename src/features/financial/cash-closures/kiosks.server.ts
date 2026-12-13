import "server-only";

import { FieldPath } from "firebase-admin/firestore";

import { dbAdmin } from "@/lib/firebase-admin";

const KIOSK_PAGE_SIZE = 100;
const MAX_OPERATIONAL_KIOSKS = 1_000;

export async function listCashClosureKioskDocuments(options?: { workspaceId: string; maxDocuments: number }) {
  const maximum = options?.maxDocuments ?? MAX_OPERATIONAL_KIOSKS;
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > MAX_OPERATIONAL_KIOSKS) throw new Error("Limite de unidades inválido.");
  const documents: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let cursor: string | null = null;
  while (documents.length <= maximum) {
    const remaining = maximum + 1 - documents.length;
    let query: FirebaseFirestore.Query = dbAdmin.collection("kiosks")
      .orderBy(FieldPath.documentId())
      .limit(Math.min(KIOSK_PAGE_SIZE, remaining));
    if (options) query = query.where("workspaceId", "==", options.workspaceId);
    if (cursor) query = query.startAfter(cursor);
    const snapshot = await query.get();
    documents.push(...snapshot.docs);
    if (snapshot.empty || snapshot.size < Math.min(KIOSK_PAGE_SIZE, remaining)) break;
    cursor = snapshot.docs.at(-1)?.id ?? null;
    if (!cursor) break;
  }
  if (documents.length > maximum) {
    throw new Error("A quantidade de unidades ultrapassa o limite operacional do fechamento de caixa.");
  }
  return documents;
}
