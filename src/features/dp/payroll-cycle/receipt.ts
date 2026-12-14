import { statementPrintedPersonSchema, statementTotalKind, type StatementPrintedPerson } from './statement';
import { payrollSemanticHash } from './semantic-hash';

export const receiptContentHash = payrollSemanticHash;

/** Two printed copies are one obligation only when every parsed field is identical. Keep both originals in the page image. */
export function normalizeReceiptCopies(people: readonly StatementPrintedPerson[]) {
  if (people.length === 1) return { people: [...people], sourceCount: 1, normalized: false };
  if (people.length !== 2 || people.some((person) => person.ambiguous || person.continuesOnNextPage
    || !person.registration || !person.employerCnpj || person.warnings.length)
    || payrollSemanticHash(people[0]) !== payrollSemanticHash(people[1]))
    return { people: [...people], sourceCount: people.length, normalized: false };
  return { people: [people[0]], sourceCount: 2, normalized: true };
}

function itemsEqual<T>(left: readonly T[], right: readonly T[]): boolean {
  if (left.length !== right.length) return false;
  const counts = new Map<string, number>();
  for (const item of left) {
    const key = payrollSemanticHash(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const item of right) {
    const key = payrollSemanticHash(item), count = counts.get(key) ?? 0;
    if (!count) return false;
    counts.set(key, count - 1);
  }
  return [...counts.values()].every((count) => count === 0);
}

/** Exact document-to-document check, including duplicate codes, references, amounts, bases and totals. */
export function compareReceiptWithApprovedStatement(rawReceipt: unknown, rawStatement: unknown) {
  const receipt = statementPrintedPersonSchema.safeParse(rawReceipt);
  const statement = statementPrintedPersonSchema.safeParse(rawStatement);
  if (!receipt.success || !statement.success) return { status: 'invalid' as const, differences: ['schema'] };
  const a: StatementPrintedPerson = receipt.data, b: StatementPrintedPerson = statement.data;
  const differences: string[] = [];
  if (a.ambiguous || b.ambiguous || a.continuesOnNextPage || b.continuesOnNextPage || a.warnings.length || b.warnings.length
    || !a.employerCnpj || !a.registration || !b.employerCnpj || !b.registration) differences.push('identity_or_page_incomplete');
  if (a.employerCnpj !== b.employerCnpj || a.registration !== b.registration) differences.push('accountant_identity');
  if (!a.printedCompetence || a.printedCompetence !== b.printedCompetence) differences.push('printed_competence');
  if (!itemsEqual(a.lines, b.lines)) differences.push('lines');
  if (!itemsEqual(a.bases, b.bases)) differences.push('bases');
  if (!itemsEqual(a.totals, b.totals)) differences.push('totals');
  return { status: differences.length ? 'divergent' as const : 'matched' as const, differences,
    receiptContentHash: receiptContentHash({ lines: a.lines, bases: a.bases, totals: a.totals,
      employerCnpj: a.employerCnpj, registration: a.registration, printedCompetence: a.printedCompetence }),
    statementContentHash: receiptContentHash({ lines: b.lines, bases: b.bases, totals: b.totals,
      employerCnpj: b.employerCnpj, registration: b.registration, printedCompetence: b.printedCompetence }) };
}

export function receiptApprovedNetCents(person: StatementPrintedPerson): number | null {
  const net = person.totals.filter((total) => statementTotalKind(total.label) === 'net');
  const earnings = person.lines.filter((line) => line.side === 'earning').reduce((sum, line) => sum + (line.amountCents ?? 0), 0);
  const deductions = person.lines.filter((line) => line.side === 'deduction').reduce((sum, line) => sum + (line.amountCents ?? 0), 0);
  if (net.length !== 1 || !Number.isSafeInteger(net[0].amountCents) || net[0].amountCents! <= 0
    || net[0].amountCents !== earnings - deductions || person.lines.some((line) => line.amountCents === null
      || !line.code || line.side === 'unknown' || line.unreadable)) return null;
  return net[0].amountCents;
}

/** A page containing more than one person cannot be copied into an owner's document. */
export function isolateReceiptPage(people: readonly StatementPrintedPerson[], pageWarnings: readonly string[],
  knownOtherRegistrations: readonly string[], pageText: string, operatorAttestedSinglePerson: boolean) {
  const mentionsOtherRegistration = (registration: string) => {
    if (registration === people[0]?.registration) return false;
    const escaped = registration.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:matr[ií]cula|registro|funcion[aá]rio|empregado)\\s*[:#-]?\\s*${escaped}(?![\\p{L}\\p{N}_-])`, 'iu').test(pageText);
  };
  if (!operatorAttestedSinglePerson || people.length !== 1 || pageWarnings.length || people[0].ambiguous
    || people[0].continuesOnNextPage || !people[0].registration || !people[0].employerCnpj
    || people[0].warnings.length || knownOtherRegistrations.some(mentionsOtherRegistration)) return { status: 'segregation_required' as const };
  return { status: 'isolated' as const, person: people[0] };
}
