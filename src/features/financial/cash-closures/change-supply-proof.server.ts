import "server-only";
import { createHash } from "node:crypto";
import { cashSupplyMovementFingerprint, cashSupplyReservations } from "./supply-classification";
import type { CashClosureCashMovement } from "./types";
import type { WithdrawalClassification } from "./withdrawal-classification";

/** Specific digest for newly persisted change evidence; legacy manual fingerprints stay untouched. */
export function changeSupplyDigest(canonicalMovement: string) {
  return createHash("sha256").update(canonicalMovement).digest("hex");
}
export function cashChangeReservations(rows: readonly WithdrawalClassification[], movements: readonly CashClosureCashMovement[]) {
  return cashSupplyReservations(rows.map(row => ({ ...row, changeSupplyEvidence: row.changeSupplyEvidence?.flatMap(evidence => {
    if (!/^[a-f0-9]{64}$/.test(evidence.movementFingerprint)) return [evidence];
    const movement = movements.find(item => item.id === evidence.movementId);
    if (!movement) return [];
    const canonical = cashSupplyMovementFingerprint(movement);
    return changeSupplyDigest(canonical) === evidence.movementFingerprint ? [{ ...evidence, movementFingerprint: canonical }] : [];
  }) })));
}
