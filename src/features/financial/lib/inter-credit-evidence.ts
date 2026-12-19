import { inspectStatementBatch, statementIdentityForEntry, type InterStatementEntry } from "@/lib/integrations/inter/statements.server";
import {
  combineCreditIdentity, coversCreditKeys, creditFingerprint, creditIdentity, creditKeys,
  distinctCreditIdentity, shareCreditIdentity, strictCreditCents, verifyCanonicalCredit,
  type CanonicalInterCredit, type InterCreditIdentity,
} from "./inter-credit-identity";

export function verifyDistinctInterRows(accountId: string, data: {
  statementDate: string; depositDate: string; amountCents: number; requestCode: string;
  knownKeys: Record<string, string>; knownIdentity?: InterCreditIdentity; knownReceipt?: CanonicalInterCredit;
}, rows: InterStatementEntry[]) {
  const requestRows = rows.filter((entry) => statementIdentityForEntry(entry).observed.codigoSolicitacao?.includes(data.requestCode));
  if (requestRows.length !== 1) return null;
  const { conflicting } = inspectStatementBatch(rows);
  const observed = rows.map((entry, index) => {
    const { references, observed, conflict } = statementIdentityForEntry(entry);
    const strongValues = Object.entries(observed).flatMap(([type, values]) => type === "codigoSolicitacao" ? []
      : values.map((value) => creditIdentity(accountId, { [type]: value })[type].valueKey));
    return { entry, references, identity: creditIdentity(accountId, references), strongValues,
      conflict: conflicting.has(index) || entry.invalid || conflict };
  });
  const exact = (item: typeof observed[number], date: string) =>
    !item.conflict && item.entry.date === date && strictCreditCents(item.entry.amount) === data.amountCents;
  const known = data.knownIdentity ?? {};
  const fromStatement = observed.filter((item) => exact(item, data.statementDate)
    && (shareCreditIdentity(item.identity, known)
      || Object.entries(data.knownKeys).some(([type, key]) => type !== "codigoSolicitacao" && item.identity[type]?.key === key)));
  const fromDeposit = observed.find((item) => item.entry === requestRows[0]);
  if (fromStatement.length !== 1 || !fromDeposit || !exact(fromDeposit, data.depositDate)) return null;
  const statementIdentity = combineCreditIdentity(known, fromStatement[0].identity);
  const receipt = { date: data.depositDate, amountCents: data.amountCents, identity: fromDeposit.identity };
  const canonicalReceipt = data.knownReceipt ? verifyCanonicalCredit(receipt, data.knownReceipt) : receipt;
  if (!statementIdentity || !coversCreditKeys(statementIdentity, data.knownKeys) || !canonicalReceipt
    || !distinctCreditIdentity(statementIdentity, canonicalReceipt.identity)) return null;
  const anchors = new Set([statementIdentity, canonicalReceipt.identity].flatMap((identity) =>
    Object.entries(identity).filter(([type]) => type !== "codigoSolicitacao").map(([, value]) => value.valueKey)));
  if (observed.some((item) => item !== fromStatement[0] && item !== fromDeposit
    && item.strongValues.some((value) => anchors.has(value)))) return null;
  const evidence = (date: string, identity: InterCreditIdentity) => {
    const proof = { date, amountCents: data.amountCents, identity };
    return { ...proof, keys: creditKeys(identity), fingerprint: creditFingerprint(accountId, proof) };
  };
  return {
    statementEvidence: evidence(data.statementDate, statementIdentity),
    depositEvidence: evidence(data.depositDate, canonicalReceipt.identity),
    depositReferences: fromDeposit.references,
  };
}
