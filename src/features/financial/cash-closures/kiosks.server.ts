import "server-only";

import { FieldPath } from "firebase-admin/firestore";

import { dbAdmin } from "@/lib/firebase-admin";
import { WORKSPACE_ID } from "@/lib/workspace";

const KIOSK_PAGE_SIZE = 100;
const MAX_OPERATIONAL_KIOSKS = 1_000;
// Immutable operational unit IDs/filiais whose legacy ownership was verified; never infer ownership from names.
const LEGACY_COALA_KIOSKS = { tirirical: "17343", "joao-paulo": "17344", EzISBSwIv3mIH4mRXPGT: "39033" } as const;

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
  if (options?.workspaceId === "coala" && WORKSPACE_ID === "coala") {
    const ids = new Set(documents.map(document => document.id));
    const legacy = await dbAdmin.getAll(...Object.keys(LEGACY_COALA_KIOSKS).map(id => dbAdmin.collection("kiosks").doc(id)));
    for (const document of legacy) {
      if (!document.exists || ids.has(document.id) || document.get("workspaceId") !== undefined) continue;
      const expected = LEGACY_COALA_KIOSKS[document.id as keyof typeof LEGACY_COALA_KIOSKS];
      if (document.get("pdvFilialId") !== expected) continue;
      documents.push(document as FirebaseFirestore.QueryDocumentSnapshot);
    }
  }
  if (documents.length > maximum) {
    throw new Error("A quantidade de unidades ultrapassa o limite operacional do fechamento de caixa.");
  }
  return documents.sort((left, right) => left.id.localeCompare(right.id));
}
