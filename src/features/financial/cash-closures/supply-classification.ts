import type {
  CashClosureCashMovement,
  CashClosureLine,
  CashClosureOperatorStatus,
  CashSupplyClassification,
} from "./types";
import { compareClosureTimestamps } from "./date";

type CashSupplyLine = Pick<CashClosureLine, "date" | "metadata">;
type CashFinanceLine = CashSupplyLine & Pick<CashClosureLine, "expectedCents" | "reportedCents">;

export const CASH_SUPPLY_CLASSIFICATION_EFFECTIVE_DATE = "2026-08-01";

export function requiresCashSupplyClassification(date: string) {
  return date >= CASH_SUPPLY_CLASSIFICATION_EFFECTIVE_DATE;
}

export function cashSupplyMovementFingerprint(movement: CashClosureCashMovement) {
  return JSON.stringify([
    movement.id,
    movement.kind,
    movement.amountCents,
    movement.occurredAt,
    movement.date,
    movement.operatorId,
    movement.terminalId,
  ]);
}

export function cashSupplyMovements(line: CashSupplyLine) {
  return (line.metadata.cashMovements ?? []).filter((movement) =>
    movement.kind === "supply" && !movement.cancelled,
  );
}

export function cashSupplyClassificationForMovement(
  line: CashSupplyLine,
  movement: CashClosureCashMovement,
) {
  const fingerprint = cashSupplyMovementFingerprint(movement);
  return (line.metadata.supplyClassifications ?? []).find((classification) =>
    classification.movementId === movement.id
      && classification.movementFingerprint === fingerprint,
  ) ?? null;
}

export function validCashSupplyClassifications(line: CashSupplyLine) {
  const byId = new Map(cashSupplyMovements(line).map((movement) => [movement.id, movement]));
  return (line.metadata.supplyClassifications ?? []).filter((classification) => {
    const movement = byId.get(classification.movementId);
    return movement
      ? classification.movementFingerprint === cashSupplyMovementFingerprint(movement)
      : false;
  });
}

export function cashFundCentsForLine(line: CashSupplyLine) {
  if (!requiresCashSupplyClassification(line.date)) return 0;
  const classifications = new Map(
    validCashSupplyClassifications(line).map((classification) => [classification.movementId, classification]),
  );
  return cashSupplyMovements(line).reduce((total, movement) =>
    total + (classifications.get(movement.id)?.kind === "cash_fund" ? movement.amountCents : 0), 0);
}

export function financeExpectedCentsForLine(line: CashFinanceLine) {
  return Math.max(0, line.expectedCents - cashFundCentsForLine(line));
}

export function financeReportedCentsForLine(line: CashFinanceLine) {
  if (line.reportedCents === null) return null;
  return Math.max(0, line.reportedCents - cashFundCentsForLine(line));
}

export function cashSupplyClassificationSummary(
  lines: CashClosureLine[],
  options: { operatorStatus?: CashClosureOperatorStatus } = {},
) {
  const supplies = lines.flatMap((line) => cashSupplyMovements(line).map((movement) => ({ line, movement })));
  const effective = lines.some((line) => requiresCashSupplyClassification(line.date));
  const required = effective && options.operatorStatus !== "approved";
  if (!effective) {
    return { required: false, total: supplies.length, pending: 0, cashFundCents: 0, supplyCents: 0 };
  }
  let pending = 0;
  let cashFundCents = 0;
  let supplyCents = 0;
  for (const { line, movement } of supplies) {
    const classification = cashSupplyClassificationForMovement(line, movement);
    if (!classification) {
      if (required) pending++;
    }
    else if (classification.kind === "cash_fund") cashFundCents += movement.amountCents;
    else supplyCents += movement.amountCents;
  }
  return { required, total: supplies.length, pending, cashFundCents, supplyCents };
}

export function preserveCashSupplyClassifications(
  existing: CashSupplyClassification[] | undefined,
  movements: CashClosureCashMovement[] | undefined,
) {
  if (!existing?.length || !movements?.length) return [];
  const fingerprints = new Map(
    movements
      .filter((movement) => movement.kind === "supply" && !movement.cancelled)
      .map((movement) => [movement.id, cashSupplyMovementFingerprint(movement)]),
  );
  return existing.filter((classification) =>
    fingerprints.get(classification.movementId) === classification.movementFingerprint,
  );
}

/** One rule-derived fund per canonical operator/day; no human identity or terminal/window inference. */
export function classifyAutomaticCashFund(input: {
  workspaceId: string; date: string; operatorId: string; now: string;
  existing?: CashSupplyClassification[]; movements?: CashClosureCashMovement[];
  reservations?: CashSupplyReservations;
}): CashSupplyClassification[] {
  const valid = preserveCashSupplyClassifications(input.existing, input.movements);
  const manual = valid.filter(row => row.source !== "automatic_fund");
  if (input.workspaceId !== "coala" || input.date < "2026-10-01" || manual.some(row => row.kind === "cash_fund")
    || input.reservations?.blockedOperators.has(input.operatorId) || input.reservations?.blockedOperators.has("*")) return manual;
  const classified = new Set(manual.map(row => row.movementId));
  const candidate = (input.movements ?? []).filter(movement => movement.kind === "supply" && !movement.cancelled
    && movement.identitySource === "provider" && movement.date === input.date && movement.operatorId === input.operatorId
    && /[T ]\d{2}:\d{2}/.test(movement.occurredAt) && Number.isFinite(Date.parse(movement.occurredAt))
    && movement.amountCents === 4000 && !classified.has(movement.id) && !input.reservations?.fingerprints.has(cashSupplyMovementFingerprint(movement)))
    .sort((left, right) => compareClosureTimestamps(left.occurredAt, right.occurredAt) || left.id.localeCompare(right.id))[0];
  if (!candidate) return manual;
  const fingerprint = cashSupplyMovementFingerprint(candidate);
  const previous = valid.find(row => row.source === "automatic_fund" && row.ruleVersion === "pdv-fund-40-v1"
    && row.movementId === candidate.id && row.movementFingerprint === fingerprint);
  return [...manual, previous ?? { movementId: candidate.id, movementFingerprint: fingerprint, kind: "cash_fund",
    source: "automatic_fund", ruleVersion: "pdv-fund-40-v1", classifiedAt: input.now, classifiedBy: null, classifiedByName: null }];
}

export type CashSupplyReservations = { fingerprints: ReadonlySet<string>; blockedOperators: ReadonlySet<string> };
/** A legacy change without movement identity must remain conservative, never silently become a fund. */
export function cashSupplyReservations(classifications: readonly {
  active?: boolean; source?: { operatorId?: string }; changeReturnedCents?: number;
  changeSupplyEvidence?: { movementId: string; movementFingerprint: string }[];
}[]): CashSupplyReservations {
  const fingerprints = new Set<string>(), blockedOperators = new Set<string>();
  for (const row of classifications) {
    if (!row.active || !row.changeReturnedCents) continue;
    if (!row.changeSupplyEvidence?.length) blockedOperators.add(row.source?.operatorId || "*");
    else for (const evidence of row.changeSupplyEvidence) fingerprints.add(evidence.movementFingerprint);
  }
  return { fingerprints, blockedOperators };
}
