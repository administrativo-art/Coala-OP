import { statementIdentityForEntry, type InterStatementEntry } from "@/lib/integrations/inter/statements.server";
import { creditIdentity, strictCreditCents, type CanonicalInterCredit } from "./inter-credit-identity";

export type InterCreditPairStatus = "confirmed" | "suspended" | "disputed";
export type InterCreditEvidenceSide = "statement" | "receipt";
export type InterCreditObservation = "consistent" | "contradictory" | "inconclusive";

export function interCreditPairTransition(
  current: { status: unknown; suspendedSides: unknown },
  side: InterCreditEvidenceSide,
  observation: InterCreditObservation,
): { status: InterCreditPairStatus; suspendedSides: InterCreditEvidenceSide[] } | null {
  if (current.status !== "confirmed" && current.status !== "suspended") return null;
  const knownSides = Array.isArray(current.suspendedSides)
    ? current.suspendedSides.filter((value): value is InterCreditEvidenceSide => value === "statement" || value === "receipt")
    : [];
  if (current.status === "suspended" && !knownSides.length) return null;
  const suspended = new Set(knownSides);
  if (observation === "contradictory") return { status: "disputed", suspendedSides: [...suspended].sort() };
  if (observation === "inconclusive") suspended.add(side);
  else suspended.delete(side);
  const status = suspended.size ? "suspended" : "confirmed";
  return status === current.status && suspended.size === knownSides.length ? null : { status, suspendedSides: [...suspended].sort() };
}

export function classifyInterCreditObservation(
  accountId: string, entry: InterStatementEntry, proof: CanonicalInterCredit,
): InterCreditObservation {
  const cents = strictCreditCents(Math.abs(entry.amount));
  if (entry.invalid || cents === null || !entry.date) return "inconclusive";
  const { observed, conflict } = statementIdentityForEntry(entry);
  const keys = Object.entries(observed).flatMap(([type, values]) => values.map((value) =>
    [type, creditIdentity(accountId, { [type]: value })[type].key] as const));
  const shared = keys.some(([type, key]) => type !== "codigoSolicitacao" && proof.identity[type]?.key === key);
  if (!shared) return "inconclusive";
  if (entry.amount < 0 || cents !== proof.amountCents || entry.date !== proof.date
    || keys.some(([type, key]) => proof.identity[type] && proof.identity[type].key !== key)) return "contradictory";
  return conflict ? "inconclusive" : "consistent";
}

const observationOrder: Record<InterCreditObservation, number> = { consistent: 0, inconclusive: 1, contradictory: 2 };

export function strongestInterCreditObservation(previous: InterCreditObservation | undefined, next: InterCreditObservation) {
  return previous && observationOrder[previous] >= observationOrder[next] ? previous : next;
}

export function interCreditPairWindowTransition(
  current: { status: unknown; suspendedSides: unknown },
  observations: Partial<Record<InterCreditEvidenceSide, InterCreditObservation>>,
) {
  const sides = ["statement", "receipt"] as const;
  const terminal = sides.find((side) => observations[side] === "contradictory");
  if (terminal) return interCreditPairTransition(current, terminal, "contradictory");
  let state = current;
  let next = null;
  for (const side of sides) {
    const observation = observations[side];
    if (!observation) continue;
    const transition = interCreditPairTransition(state, side, observation);
    if (transition) {
      state = transition;
      next = transition;
    }
  }
  return next;
}

export function recoverySuspendedSides(value: unknown): InterCreditEvidenceSide[] {
  return Array.isArray(value) ? (["receipt", "statement"] as const).filter((side) => value.includes(side)) : [];
}

export function interCreditRecoveryEligible(current: {
  status: unknown; suspendedSides: unknown; recoverySuspendedSides: unknown;
}) {
  const recovered = recoverySuspendedSides(current.recoverySuspendedSides);
  return current.status === "suspended" && Array.isArray(current.suspendedSides) && current.suspendedSides.length > 0
    && current.suspendedSides.every((side) => recovered.includes(side));
}
