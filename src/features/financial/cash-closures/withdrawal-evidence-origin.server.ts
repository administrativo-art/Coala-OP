import "server-only";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { cashClosureId } from "./persistence";
import { sourceExpenseGuard, withdrawalDocumentIdSchema } from "./withdrawal-classification";

export type WithdrawalEvidenceOrigin = {
  sourceId: string; fingerprint: string; workspaceId: string; unitId: string; date: string; amountCents: number;
};

type Snapshot = FirebaseFirestore.DocumentSnapshot;
type OriginRecords = { claim: Snapshot; mirror: Snapshot; preLink: Snapshot };

function originReferences(origin: WithdrawalEvidenceOrigin) {
  return [
    db.collection("financialSourceSettlements").doc(origin.sourceId),
    db.collection("cashClosures").doc(cashClosureId(origin.unitId, origin.date)).collection("withdrawals").doc(origin.sourceId),
    db.collection("localPurchaseWithdrawalLinks").doc(origin.sourceId),
  ];
}

function matchesSource(record: Snapshot, prefix: string, origin: WithdrawalEvidenceOrigin) {
  return record.get(`${prefix}.kind`) === "cash_withdrawal" && record.get(`${prefix}.sourceId`) === origin.sourceId
    && record.get(`${prefix}.fingerprint`) === origin.fingerprint && record.get(`${prefix}.workspaceId`) === origin.workspaceId
    && record.get(`${prefix}.unitId`) === origin.unitId && record.get(`${prefix}.settledOn`) === origin.date
    && record.get(`${prefix}.closureId`) === cashClosureId(origin.unitId, origin.date)
    && record.get(`${prefix}.identityVerified`) === true && record.get(`${prefix}.amountCents`) === origin.amountCents;
}

type FinancialOrigin = { kind: "open" | "conflict" } | { kind: "settled"; expenseId: string; paidCents: number; description: string; expenseGuard: string; supplierTaxId: string | null; reviewRequired: boolean };

async function inspectRecords(origin: WithdrawalEvidenceOrigin, records: OriginRecords,
  read: (ref: FirebaseFirestore.DocumentReference) => Promise<Snapshot>): Promise<FinancialOrigin> {
  const { claim, mirror, preLink } = records;
  if (!claim.exists && !mirror.exists && !preLink.exists) return { kind: "open" };
  if (!claim.exists || !mirror.exists || !matchesSource(claim, "source", origin) || !matchesSource(mirror, "source", origin)
    || typeof claim.get("active") !== "boolean" || claim.get("active") !== mirror.get("active")
    || claim.get("expenseId") !== mirror.get("expenseId") || claim.get("revision") !== mirror.get("revision")
    || claim.get("changeReturnedCents") !== mirror.get("changeReturnedCents")
    || claim.get("localPurchaseId") !== mirror.get("localPurchaseId")
    || claim.get("expenseGuard") !== mirror.get("expenseGuard")) return { kind: "conflict" };

  if (claim.get("active") === false) return { kind: preLink.exists ? "conflict" : "open" };
  const id = withdrawalDocumentIdSchema.safeParse(claim.get("expenseId"));
  if (!id.success || !Number.isSafeInteger(claim.get("revision")) || claim.get("revision") < 1) return { kind: "conflict" };
  if (preLink.exists && (preLink.get("sourceId") !== origin.sourceId || preLink.get("workspaceId") !== origin.workspaceId
    || preLink.get("unitId") !== origin.unitId || preLink.get("withdrawalDate") !== origin.date
    || preLink.get("purchaseId") !== claim.get("localPurchaseId"))) return { kind: "conflict" };
  const expense = await read(db.collection("expenses").doc(id.data));
  const data = expense.data();
  if (!data || data.status !== "paid" || data.paymentState !== "paid" || data.workspaceId !== origin.workspaceId || data.kioskId !== origin.unitId
    || !matchesSource(expense, "sourceSettlement", origin) || sourceExpenseGuard(data) !== claim.get("expenseGuard"))
    return { kind: "conflict" };
  const total = typeof data.totalValue === "number" ? Math.round(data.totalValue * 100) : 0;
  const withdrawalAmount = claim.get("source.amountCents");
  const change = claim.get("changeReturnedCents") ?? 0;
  if (!Number.isSafeInteger(withdrawalAmount) || !Number.isSafeInteger(change) || change < 0
    || !Number.isSafeInteger(total) || total <= 0 || total !== withdrawalAmount - change) return { kind: "conflict" };
  const localPurchaseId = claim.get("localPurchaseId");
  let reviewRequired = false;
  let supplierTaxId = typeof data.supplierTaxId === "string" ? data.supplierTaxId.replace(/\D/g, "") : null;
  if (localPurchaseId !== undefined && localPurchaseId !== null) {
    if (!withdrawalDocumentIdSchema.safeParse(localPurchaseId).success || data.localPurchaseId !== localPurchaseId)
      return { kind: "conflict" };
    const purchase = await read(db.collection("localPurchases").doc(localPurchaseId));
    if (!purchase.exists || purchase.get("workspaceId") !== origin.workspaceId || purchase.get("unitId") !== origin.unitId
      || purchase.get("withdrawalSettlement.sourceId") !== origin.sourceId
      || purchase.get("withdrawalSettlement.closureId") !== cashClosureId(origin.unitId, origin.date)
      || purchase.get("withdrawalSettlement.expenseId") !== id.data
      || purchase.get("withdrawalSettlement.settledOn") !== origin.date || purchase.get("totalCents") !== total)
      return { kind: "conflict" };
    const purchaseTaxId = purchase.get("supplierTaxId");
    if (typeof purchaseTaxId === "string" && purchaseTaxId) supplierTaxId = purchaseTaxId.replace(/\D/g, "");
    const saga = await read(db.collection("cashAuditSagas").doc(origin.sourceId));
    if (saga.exists && (saga.get("sourceId") !== origin.sourceId || saga.get("expenseId") !== id.data
      || saga.get("workspaceId") !== origin.workspaceId || saga.get("unitId") !== origin.unitId)) return { kind: "conflict" };
    reviewRequired = saga.exists ? saga.get("status") !== "verified" : purchase.get("stockEntryStatus") === "pending";
  }
  return { kind: "settled", expenseId: id.data, paidCents: total, description: typeof data.description === "string" ? data.description : "",
    expenseGuard: claim.get("expenseGuard"), supplierTaxId, reviewRequired };
}

/** Batch documentary eligibility separately from financial reconciliation. No settlement data is returned to the app. */
export async function listWithdrawalsEligibleForPhoto(origins: WithdrawalEvidenceOrigin[]) {
  const allowed = new Set<string>();
  for (let offset = 0; offset < origins.length; offset += 30) {
    const batch = origins.slice(offset, offset + 30);
    const photos = await db.getAll(...batch.map(origin => db.collection("cashWithdrawalEvidence").doc(origin.sourceId)),
      { fieldMask: ["submissionIds"] });
    const available = batch.filter((_, index) => !photos[index].exists || (Array.isArray(photos[index].get("submissionIds"))
      && photos[index].get("submissionIds").length === 0));
    if (!available.length) continue;
    const records = await db.getAll(...available.flatMap(originReferences));
    await Promise.all(available.map(async (origin, index) => {
      const [claim, mirror, preLink] = records.slice(index * 3, index * 3 + 3);
      const proof = await inspectRecords(origin, { claim, mirror, preLink }, ref => ref.get());
      if (proof.kind !== "conflict") allowed.add(origin.sourceId);
    }));
  }
  return allowed;
}

/** Run against the same transaction that will accept documentary evidence, or while checking an existing decision. */
export async function readWithdrawalFinancialOrigin(origin: WithdrawalEvidenceOrigin, tx?: FirebaseFirestore.Transaction) {
  const read = (ref: FirebaseFirestore.DocumentReference) => tx ? tx.get(ref) : ref.get();
  const [claim, mirror, preLink] = await Promise.all(originReferences(origin).map(read));
  return inspectRecords(origin, { claim, mirror, preLink }, read);
}
