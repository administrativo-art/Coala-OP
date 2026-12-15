import type { StockCountMeasurement } from "@/types";

/** A count entry is usable only when the completed session and the original movement agree. */
export type CountEntryProof = {
  sessionId: string; movementId: string; operationalDate: string; unitId: string;
  productId: string; lotId: string; quantity: number; quantityUnit: string;
  quantityBasis: { kind: "lot_quantity"; numerator: 1; denominator: 1; countingUnitKind: "package" };
};

type CountRow = { id: string; status?: string; operationalDate?: string; kioskId?: string; quantityContractVersion?: number; items?: Array<{
  lotId: string; productId: string; displayUnit: string; measurement?: StockCountMeasurement; physicalLots?: Array<{ lotId: string }>; adjustments?: Array<{ id: string; quantity?: number; movementId?: string }>;
}> };
type MovementRow = { id: string; sourceType?: string; sourceId?: string; type?: string; toKioskId?: string;
  operationalDate?: string; productId?: string; lotId?: string; quantityChange?: number; quantityUnit?: string;
  quantityBasis?: Partial<CountEntryProof["quantityBasis"]>; sourceAdjustmentId?: string;
  countingMeasurement?: StockCountMeasurement; countingQuantity?: number; countingGroupEntryId?: string; countingGroupQuantity?: number };

const lotBasis = { kind: "lot_quantity", numerator: 1, denominator: 1, countingUnitKind: "package" } as const;
function hasLotBasis(basis: MovementRow["quantityBasis"]) {
  return basis?.kind === lotBasis.kind && basis.numerator === lotBasis.numerator
    && basis.denominator === lotBasis.denominator && basis.countingUnitKind === lotBasis.countingUnitKind;
}
function hasPackageMeasure(measurement: StockCountMeasurement | undefined, productId: string, unit: string) {
  return measurement?.version === 2 && measurement.mode === "package" && measurement.factor === 1
    && measurement.productId === productId && measurement.unit === unit;
}

export function countEntryProof(session: CountRow, movement: MovementRow): CountEntryProof | null {
  if (session.status !== "completed" || session.quantityContractVersion !== 2 || !session.kioskId || !/^\d{4}-\d{2}-\d{2}$/.test(session.operationalDate ?? "")
    || movement.sourceType !== "stock_count" || movement.sourceId !== session.id
    || movement.type !== "ENTRADA_CORRECAO" || movement.toKioskId !== session.kioskId
    || movement.operationalDate !== session.operationalDate || !Number.isFinite(movement.quantityChange)
    || (movement.quantityChange ?? 0) <= 0 || !movement.quantityUnit
    || !movement.productId || !movement.lotId || !movement.sourceAdjustmentId || !hasLotBasis(movement.quantityBasis)
    || movement.countingQuantity !== movement.quantityChange || movement.countingGroupQuantity !== movement.quantityChange
    || movement.countingGroupEntryId !== movement.sourceAdjustmentId
    || !hasPackageMeasure(movement.countingMeasurement, movement.productId, movement.quantityUnit)) return null;
  const matches = (session.items ?? []).flatMap(item => (item.adjustments ?? []).flatMap(adjustment =>
    item.physicalLots?.some(lot => lot.lotId === movement.lotId) && item.productId === movement.productId
      && item.displayUnit === movement.quantityUnit && hasPackageMeasure(item.measurement, item.productId, item.displayUnit)
      && adjustment.id === movement.sourceAdjustmentId && adjustment.movementId === movement.id
      && adjustment.quantity === movement.quantityChange ? [item] : []));
  if (matches.length !== 1) return null;
  return { sessionId: session.id, movementId: movement.id, operationalDate: session.operationalDate!, unitId: session.kioskId!,
    productId: movement.productId!, lotId: movement.lotId!, quantity: movement.quantityChange!, quantityUnit: movement.quantityUnit,
    quantityBasis: lotBasis };
}

export function uniqueMatchingCountEntry(proofs: CountEntryProof[], expected: Pick<CountEntryProof, "operationalDate" | "unitId" | "productId" | "quantity" | "quantityUnit">) {
  const matches = proofs.filter(proof => proof.operationalDate === expected.operationalDate && proof.unitId === expected.unitId
    && proof.productId === expected.productId && proof.quantity === expected.quantity && proof.quantityUnit === expected.quantityUnit);
  return matches.length === 1 ? matches[0] : null;
}
