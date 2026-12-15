import "server-only";
import { dbAdmin } from "@/lib/firebase-admin";
import { countEntryProof, uniqueMatchingCountEntry, type CountEntryProof } from "./count-entry-proof";

/** Read only the stock-count linkage and quantities; movement actor IDs, names and notes stay in stock. */
async function readCountMovementProofs(ids: string[]) {
  if (!ids.length || ids.some(id => typeof id !== "string" || !id || id.includes("/"))) return [];
  const movements = dbAdmin.collection("movementHistory");
  return dbAdmin.getAll(...ids.map(id => movements.doc(id)), { fieldMask: [
    "sourceType", "sourceId", "type", "toKioskId", "operationalDate", "productId", "lotId", "quantityChange",
    "quantityUnit", "sourceAdjustmentId", "countingQuantity", "countingGroupEntryId", "countingGroupQuantity",
    "quantityBasis.kind", "quantityBasis.numerator", "quantityBasis.denominator", "quantityBasis.countingUnitKind",
    "countingMeasurement.version", "countingMeasurement.mode", "countingMeasurement.factor",
    "countingMeasurement.productId", "countingMeasurement.unit",
  ] });
}

/** Bounded by day, unit and completed state. Legacy sessions without an explicit day are excluded. */
export async function listProvenCountEntries(input: {
  workspaceId: string; unitId: string; operationalDate: string; productId?: string;
}): Promise<CountEntryProof[] | null> {
  const sessions = await dbAdmin.collection("stockAuditSessions").where("workspaceId", "==", input.workspaceId)
    .where("kioskId", "==", input.unitId).where("status", "==", "completed")
    .where("operationalDate", "==", input.operationalDate).limit(201).get();
  if (sessions.size > 200) return null;
  const proofs: CountEntryProof[] = [];
  let movementReads = 0;
  for (const session of sessions.docs) {
    const ids = (session.get("items") ?? []).flatMap((item: { productId?: string; adjustments?: Array<{ movementId?: string }> }) =>
      (!input.productId || item.productId === input.productId) ? (item.adjustments ?? []).flatMap(row => row.movementId ? [row.movementId] : []) : []);
    movementReads += ids.length;
    if (movementReads > 500) return null;
    const movements = await readCountMovementProofs(ids);
    for (const movement of movements) {
      if (!movement.exists) continue;
      const proof = countEntryProof({ id: session.id, ...session.data() } as Parameters<typeof countEntryProof>[0],
        { id: movement.id, ...movement.data() } as Parameters<typeof countEntryProof>[1]);
      if (proof) proofs.push(proof);
    }
  }
  return proofs;
}

export async function findUniqueCountEntry(input: {
  workspaceId: string; unitId: string; operationalDate: string; productId: string; quantity: number; quantityUnit: string;
}): Promise<CountEntryProof | null> {
  const proofs = await listProvenCountEntries(input);
  return proofs ? uniqueMatchingCountEntry(proofs, input) : null;
}

export async function recheckCountEntry(workspaceId: string, expected: CountEntryProof): Promise<boolean> {
  const session = await dbAdmin.collection("stockAuditSessions").doc(expected.sessionId).get();
  if (!session.exists || session.get("workspaceId") !== workspaceId) return false;
  const [movement] = await readCountMovementProofs([expected.movementId]);
  if (!movement?.exists) return false;
  const proof = countEntryProof({ id: session.id, ...session.data() } as Parameters<typeof countEntryProof>[0],
    { id: movement.id, ...movement.data() } as Parameters<typeof countEntryProof>[1]);
  return JSON.stringify(proof) === JSON.stringify(expected);
}
