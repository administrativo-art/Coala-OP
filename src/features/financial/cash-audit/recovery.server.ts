import "server-only";
import { randomUUID } from "node:crypto";
import type { ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { WORKSPACE_ID } from "@/lib/workspace";
import { canUseCashClosure } from "../cash-closures/access.server";
import { findUniqueCountEntry, recheckCountEntry } from "../../stock-count/count-entry-proof.server";
import type { CountEntryProof } from "../../stock-count/count-entry-proof";

function conflict(code: string): never { throw new AppError({ code: `CASH_AUDIT_${code}`, kind: "CONFLICT" }); }
function authorize(actor: ServerUserContext, unitId: string) {
  if (!actor.isDefaultAdmin || actor.workspace_id !== WORKSPACE_ID || !canUseCashClosure(actor, "view", unitId))
    throw new AppError({ code: "CASH_AUDIT_RECOVERY_FORBIDDEN", kind: "AUTHORIZATION" });
}
export async function readCashAuditSaga(actor: ServerUserContext, sourceId: string) {
  if (!actor.isDefaultAdmin || actor.workspace_id !== WORKSPACE_ID)
    throw new AppError({ code: "CASH_AUDIT_RECOVERY_FORBIDDEN", kind: "AUTHORIZATION" });
  const saga = await db.collection("cashAuditSagas").doc(sourceId).get();
  if (!saga.exists || saga.get("workspaceId") !== actor.workspace_id) conflict("SAGA_MISSING");
  authorize(actor, String(saga.get("unitId")));
  return { sourceId, unitId: saga.get("unitId") as string, expenseId: saga.get("expenseId") as string,
    status: saga.get("status") as string, reason: saga.get("reason") ?? null,
    version: Number(saga.get("version") ?? 0), updatedAt: saga.get("updatedAt") as string };
}

/** Resolves only the stock proof linkage; financial settlement and historical claims are immutable here. */
export async function recoverCashAuditSaga(actor: ServerUserContext, sourceId: string,
  input: { expectedVersion: number; reason: string }) {
  const summary = await readCashAuditSaga(actor, sourceId);
  if (summary.status === "verified") return summary;
  if (!["uncertain", "stock_recheck_required"].includes(summary.status)) conflict("SAGA_STATE_INVALID");
  if (summary.version !== input.expectedVersion) conflict("SAGA_VERSION_STALE");
  const purchaseRef = db.collection("localPurchases").doc(summary.expenseId);
  const purchase = await purchaseRef.get();
  const lines = purchase.get("items") as Array<{ productId: string; countQuantity: number; quantityUnit: string; countEntryReference: CountEntryProof }> | undefined;
  if (!purchase.exists || purchase.get("withdrawalSettlement.sourceId") !== sourceId
    || purchase.get("workspaceId") !== actor.workspace_id || purchase.get("unitId") !== summary.unitId
    || !Array.isArray(lines) || !lines.length || lines.length > 100) conflict("PURCHASE_CHANGED");
  const prior = lines.map(row => row.countEntryReference);
  if (prior.some((row, index) => !row?.movementId || row.unitId !== summary.unitId
    || row.operationalDate !== purchase.get("purchaseDate") || row.productId !== lines[index].productId
    || row.quantity !== lines[index].countQuantity || row.quantityUnit !== lines[index].quantityUnit)
    || JSON.stringify(purchase.get("countEntryReferences")) !== JSON.stringify(prior)) conflict("PROOF_MISSING");
  const priorValid = await Promise.all(prior.map(row => recheckCountEntry(actor.workspace_id, row)));
  const next = await Promise.all(lines.map(async (line, index) => priorValid[index] ? prior[index] : findUniqueCountEntry({
    workspaceId: actor.workspace_id, unitId: summary.unitId, operationalDate: purchase.get("purchaseDate") as string,
    productId: line.productId, quantity: line.countQuantity, quantityUnit: line.quantityUnit,
  })));
  if (next.some(row => !row) || new Set(next.map(row => row!.movementId)).size !== next.length) conflict("PROOF_CURRENT_NOT_UNIQUE");
  const changed = next.some((row, index) => row!.movementId !== prior[index].movementId);
  if (changed && input.reason.trim().length < 10) conflict("REPLACEMENT_REASON_REQUIRED");
  const now = new Date().toISOString();
  await db.runTransaction(async tx => {
    const sagaRef = db.collection("cashAuditSagas").doc(sourceId);
    const [saga, currentPurchase, expense, classification] = await Promise.all([
      tx.get(sagaRef), tx.get(purchaseRef), tx.get(db.collection("expenses").doc(summary.expenseId)),
      tx.get(db.collection("cashClosures").doc(`${summary.unitId}_${purchase.get("purchaseDate")}`).collection("withdrawals").doc(sourceId)),
    ]);
    if (Number(saga.get("version") ?? 0) !== input.expectedVersion || saga.get("status") !== summary.status
      || saga.get("expenseId") !== summary.expenseId || currentPurchase.get("withdrawalSettlement.sourceId") !== sourceId
      || currentPurchase.get("workspaceId") !== actor.workspace_id || currentPurchase.get("unitId") !== summary.unitId
      || currentPurchase.get("purchaseDate") !== purchase.get("purchaseDate")
      || JSON.stringify(currentPurchase.get("items")) !== JSON.stringify(lines)
      || JSON.stringify(saga.get("countMovementIds")) !== JSON.stringify(prior.map(row => row.movementId))
      || expense.get("status") !== "paid" || expense.get("sourceSettlement.sourceId") !== sourceId
      || classification.get("expenseId") !== summary.expenseId || classification.get("active") !== true) conflict("SAGA_CHANGED");
    const oldRefs = prior.map(row => db.collection("cashAuditCountAllocations").doc(row.movementId));
    const newRefs = next.map(row => db.collection("cashAuditCountAllocations").doc(row!.movementId));
    const [oldClaims, newClaims] = await Promise.all([Promise.all(oldRefs.map(ref => tx.get(ref))), Promise.all(newRefs.map(ref => tx.get(ref)))]);
    if (oldClaims.some((row, index) => row.get("sourceId") !== sourceId || row.get("purchaseId") !== summary.expenseId
      || JSON.stringify(row.get("proof")) !== JSON.stringify(prior[index]))) conflict("HISTORICAL_CLAIM_CHANGED");
    if (newClaims.some((row, index) => row.exists && (row.get("sourceId") !== sourceId
      || row.get("purchaseId") !== summary.expenseId || JSON.stringify(row.get("proof")) !== JSON.stringify(next[index])))) conflict("REPLACEMENT_CLAIMED");
    for (const [index, row] of prior.entries()) if (row.movementId !== next[index]!.movementId)
      tx.update(oldRefs[index], { status: "invalid_blocked", replacedAt: now });
    for (const [index, row] of next.entries()) if (!newClaims[index].exists)
      tx.create(newRefs[index], { workspaceId: actor.workspace_id, unitId: summary.unitId,
        operationalDate: purchase.get("purchaseDate"), movementId: row!.movementId, sourceId,
        purchaseId: summary.expenseId, proof: row, status: "reserved", createdAt: now });
    tx.update(purchaseRef, { countEntryReferences: next,
      items: lines.map((line, index) => ({ ...line, countEntryReference: next[index] })),
      cashAuditSagaStatus: "stock_recheck_required", updatedAt: now });
    tx.update(sagaRef, { status: "stock_recheck_required", reason: "ADMIN_RECHECK", version: input.expectedVersion + 1,
      countMovementIds: next.map(row => row!.movementId), updatedAt: now });
    const audit = db.collection("cashClosureAuditLogs").doc(randomUUID());
    tx.create(audit, { id: audit.id, workspaceId: actor.workspace_id, closureId: classification.get("source.closureId"),
      sourceId, expenseId: summary.expenseId, action: changed ? "cash_audit_proof_replacement_requested" : "cash_audit_proof_recheck_requested",
      reason: input.reason, userId: actor.userDoc.id, actorNamespace: "main.users", createdAt: now,
      oldMovementIds: prior.map(row => row.movementId), newMovementIds: next.map(row => row!.movementId) });
  });
  const valid = await Promise.all(next.map(row => recheckCountEntry(actor.workspace_id, row!)));
  if (valid.some(row => !row)) {
    await db.collection("cashAuditSagas").doc(sourceId).update({ status: "uncertain", reason: "COUNT_RECHECK_UNCERTAIN", updatedAt: new Date().toISOString() });
    conflict("COUNT_RECHECK_UNCERTAIN");
  }
  await db.runTransaction(async tx => {
    const sagaRef = db.collection("cashAuditSagas").doc(sourceId), saga = await tx.get(sagaRef);
    if (saga.get("status") !== "stock_recheck_required" || saga.get("version") !== input.expectedVersion + 1) conflict("SAGA_CHANGED");
    const refs = next.map(row => db.collection("cashAuditCountAllocations").doc(row!.movementId));
    const claims = await Promise.all(refs.map(ref => tx.get(ref)));
    if (claims.some((row, index) => row.get("sourceId") !== sourceId || JSON.stringify(row.get("proof")) !== JSON.stringify(next[index]))) conflict("ALLOCATION_CHANGED");
    const verifiedAt = new Date().toISOString();
    tx.update(sagaRef, { status: "verified", reason: null, version: input.expectedVersion + 2, verifiedAt, updatedAt: verifiedAt });
    tx.update(purchaseRef, { cashAuditSagaStatus: "verified", updatedAt: verifiedAt });
    for (const ref of refs) tx.update(ref, { status: "verified", verifiedAt });
    const audit = db.collection("cashClosureAuditLogs").doc(randomUUID());
    tx.create(audit, { id: audit.id, workspaceId: actor.workspace_id, closureId: `${summary.unitId}_${purchase.get("purchaseDate")}`,
      sourceId, expenseId: summary.expenseId, action: "cash_audit_proof_verified", reason: input.reason,
      userId: actor.userDoc.id, actorNamespace: "main.users", createdAt: verifiedAt,
      movementIds: next.map(row => row!.movementId) });
  });
  return readCashAuditSaga(actor, sourceId);
}
