import "server-only";
import { dbAdmin } from "@/lib/firebase-admin";
import { countEntryProof, uniqueMatchingCountEntry, type CountEntryProof } from "./count-entry-proof";

/** Bounded by day, unit and completed state. Legacy sessions without an explicit day are excluded. */
export async function findUniqueCountEntry(input: {
  workspaceId: string; unitId: string; operationalDate: string; productId: string; quantity: number; quantityUnit: string;
}): Promise<CountEntryProof | null> {
  const sessions = await dbAdmin.collection("stockAuditSessions").where("workspaceId", "==", input.workspaceId)
    .where("kioskId", "==", input.unitId).where("status", "==", "completed")
    .where("operationalDate", "==", input.operationalDate).limit(201).get();
  if (sessions.size > 200) return null;
  const proofs: CountEntryProof[] = [];
  let movementReads = 0;
  for (const session of sessions.docs) {
    const ids = (session.get("items") ?? []).flatMap((item: { productId?: string; adjustments?: Array<{ movementId?: string }> }) =>
      item.productId === input.productId ? (item.adjustments ?? []).flatMap(row => row.movementId ? [row.movementId] : []) : []);
    movementReads += ids.length;
    if (movementReads > 500) return null;
    const movements = ids.length ? await dbAdmin.getAll(...ids.map((id: string) => dbAdmin.collection("movementHistory").doc(id))) : [];
    for (const movement of movements) {
      if (!movement.exists) continue;
      const proof = countEntryProof({ id: session.id, ...session.data() } as Parameters<typeof countEntryProof>[0],
        { id: movement.id, ...movement.data() } as Parameters<typeof countEntryProof>[1]);
      if (proof) proofs.push(proof);
    }
  }
  return uniqueMatchingCountEntry(proofs, input);
}
