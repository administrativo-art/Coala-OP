import { exactStatementCents } from "@/lib/integrations/inter/statement-money";
import { createHash } from "node:crypto";
import { interStatementTransactionDocumentId, statementIdentity, statementReferenceExternalId } from "@/lib/integrations/inter/statements.server";

export type InterCreditIdentity = Record<string, { key: string; valueKey: string }>;
const opaqueKey = /^inter_[a-f0-9]{48}$/;

export function creditIdentity(accountId: string, references: Record<string, string>): InterCreditIdentity {
  return Object.fromEntries(Object.entries(references).map(([type, value]) => [type, {
    key: interStatementTransactionDocumentId(accountId, statementReferenceExternalId(type, value)),
    valueKey: interStatementTransactionDocumentId(accountId, statementReferenceExternalId("settlement-value", value)),
  }]));
}

export function readCreditIdentity(value: unknown): InterCreditIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = Object.entries(value);
  return entries.every(([, entry]) => entry && typeof entry === "object" && opaqueKey.test(entry.key) && opaqueKey.test(entry.valueKey))
    ? Object.fromEntries(entries) : {};
}

export function creditKeys(identity: InterCreditIdentity) {
  return Object.fromEntries(Object.entries(identity).map(([type, { key }]) => [type, key]));
}

export function combineCreditIdentity(first: InterCreditIdentity, second: InterCreditIdentity): InterCreditIdentity | null {
  for (const [type, known] of Object.entries(first)) {
    const other = second[type];
    if (other && (known.key !== other.key || known.valueKey !== other.valueKey)) return null;
  }
  return { ...first, ...second };
}

export function creditLocatorKeys(identity: InterCreditIdentity, includeRequest = false) {
  return [...new Set(Object.entries(identity).flatMap(([type, reference]) =>
    type === "codigoSolicitacao" ? includeRequest ? [reference.key] : [] : [reference.key, reference.valueKey]))];
}

function creditRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function readCumulativeStatementCreditIdentity(accountId: string, input: {
  event?: Record<string, unknown>;
  auxiliaries?: (Record<string, unknown> | undefined)[];
  incoming?: Record<string, string>;
}) {
  const sources = [input.event, ...(input.auxiliaries ?? [])];
  const raw = statementIdentity(creditRecord(input.event?.bankStatementData), true);
  if (raw.conflict) return null;
  let identity = creditIdentity(accountId, raw.references);
  for (const source of sources) {
    const stored = source?.creditIdentity;
    const parsed = readCreditIdentity(stored);
    if (stored !== undefined && Object.keys(parsed).length !== Object.keys(creditRecord(stored)).length) return null;
    const combined = combineCreditIdentity(identity, parsed);
    if (!combined) return null;
    identity = combined;
  }
  const complete = combineCreditIdentity(identity, creditIdentity(accountId, input.incoming ?? {}));
  return complete && sources.every((source) => coversCreditKeys(complete, creditRecord(source?.referenceKeys))
    && coversCreditKeys(complete, creditRecord(source?.creditReviewKeys))) ? complete : null;
}

export function coversCreditKeys(identity: InterCreditIdentity, legacy: Record<string, unknown>) {
  return Object.entries(legacy).every(([type, key]) => identity[type]?.key === key);
}

export function shareCreditIdentity(first: InterCreditIdentity, second: InterCreditIdentity) {
  return Object.entries(first).some(([type, known]) => type !== "codigoSolicitacao" && second[type]?.key === known.key);
}

export function distinctCreditIdentity(first: InterCreditIdentity, second: InterCreditIdentity) {
  const values = Object.values(first).map((entry) => entry.valueKey);
  return !Object.values(second).some((entry) => values.includes(entry.valueKey))
    && Object.entries(first).some(([type, known]) => type !== "codigoSolicitacao" && second[type] && second[type].key !== known.key);
}

export function strictCreditCents(value: unknown): number | null {
  const cents = exactStatementCents(value);
  return cents !== null && cents > 0 ? cents : null;
}

export type CanonicalInterCredit = { date: string; amountCents: number; identity: InterCreditIdentity };

export function verifyCanonicalCredit(current: CanonicalInterCredit, known: CanonicalInterCredit) {
  if (current.date !== known.date || current.amountCents !== known.amountCents || !shareCreditIdentity(current.identity, known.identity)) return null;
  const identity = combineCreditIdentity(current.identity, known.identity);
  return identity && { ...current, identity };
}

export function creditFingerprint(accountId: string, proof: CanonicalInterCredit) {
  return createHash("sha256").update(JSON.stringify([
    accountId, proof.date, proof.amountCents, Object.entries(proof.identity).sort(([a], [b]) => a.localeCompare(b)),
  ])).digest("hex");
}

export function readCanonicalCredit(value: unknown): CanonicalInterCredit | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const identity = readCreditIdentity(raw.identity);
  if (typeof raw.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)
    || typeof raw.amountCents !== "number" || strictCreditCents(raw.amountCents / 100) !== raw.amountCents
    || !Object.keys(identity).length) return null;
  return { date: raw.date, amountCents: raw.amountCents, identity };
}
