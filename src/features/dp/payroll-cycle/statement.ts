import { createHash } from 'node:crypto';
import { z } from 'zod';

import { generateStructuredOutput } from '@/ai/google-genai';
import { renderSystemPrompt } from '@/ai/prompts/registry';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { payrollSemanticHash } from './semantic-hash';

const printed = z.string().trim().max(240);
const cents = z.number().int().min(0).max(1_000_000_000_00);
export const statementLineSchema = z.object({ code: printed.nullable(), description: printed,
  side: z.enum(['earning', 'deduction', 'unknown']), reference: printed.nullable(), amountCents: cents.nullable(),
  unreadable: z.boolean() }).strict();
const totalSchema = z.object({ label: printed, amountCents: cents.nullable() }).strict();
export const statementPrintedPersonSchema = z.object({ employerCnpj: z.string().regex(/^\d{14}$/).nullable(),
  registration: printed.nullable(), printedName: printed.nullable(), printedCompetence: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).nullable(),
  ambiguous: z.boolean(), continuesOnNextPage: z.boolean(),
  lines: z.array(statementLineSchema).max(100), totals: z.array(totalSchema).max(30), bases: z.array(totalSchema).max(30),
  warnings: z.array(printed).max(20) }).strict();
export const statementPageSchema = z.object({ schemaVersion: z.literal(2), pageNumber: z.number().int().positive(),
  people: z.array(statementPrintedPersonSchema).max(50), warnings: z.array(printed).max(30) }).strict();
export type StatementPageSuggestion = z.infer<typeof statementPageSchema>;
export type StatementPrintedPerson = z.infer<typeof statementPrintedPersonSchema>;
const pageInputSchema = z.object({ pageNumber: z.number().int().min(1).max(1000), text: z.string().min(1).max(20_000) }).strict();

/** AI output is a bounded suggestion. Caller must prove complete page coverage and human identity/review. */
export async function suggestStatementPage(raw: unknown,
  generate: (input: z.infer<typeof pageInputSchema>) => Promise<StatementPageSuggestion> = async (input) => {
    assertPayrollExternalProvider('ai');
    return generateStructuredOutput({
    input, inputSchema: pageInputSchema, outputSchema: statementPageSchema,
    systemInstruction: renderSystemPrompt('hr.payroll.statement-extraction', {}), temperature: 0, maxOutputTokens: 16_000,
  });
  }): Promise<StatementPageSuggestion> {
  const input = pageInputSchema.parse(raw);
  const result = statementPageSchema.parse(await generate(input));
  if (result.pageNumber !== input.pageNumber) throw new Error('A transcrição devolveu outra página.');
  return result;
}

/** Printed register + employer is a comparison key, never a canonical employee identity. */
export function printedStatementKey(person: StatementPrintedPerson) {
  if (person.ambiguous || !person.employerCnpj || !person.registration) return null;
  return `${person.employerCnpj}:${person.registration}`;
}
export type Finding = { printedKey: string | null; code: string | null; side: string; reference: string | null;
  description: string; amountCents: number | null; issue: string };
const hash = payrollSemanticHash;
export function statementFindingFingerprint(finding: Finding) { return hash(finding); }
export function statementFindingId(entryId: string, index: number, finding: Finding) {
  return hash({ entryId, index, finding: statementFindingFingerprint(finding) });
}
export function payrollRubricCatalogId(workspaceId: string, employerCnpj: string, code: string) {
  return createHash('sha256').update(JSON.stringify([workspaceId, employerCnpj, code.trim()])).digest('hex');
}
export function manuallyAcceptableStatementFindings(findings: readonly Finding[]) {
  return findings.length > 0 && findings.every((finding) => finding.issue === 'line_requires_source_rule');
}
export function compareStatementFindings(previous: readonly Finding[], current: readonly Finding[]) {
  const remaining = new Map<string, number>();
  for (const finding of current) { const key = statementFindingFingerprint(finding); remaining.set(key, (remaining.get(key) ?? 0) + 1); }
  const resolved: Finding[] = [], continued: Finding[] = [];
  for (const finding of previous) {
    const key = statementFindingFingerprint(finding), count = remaining.get(key) ?? 0;
    if (count) { continued.push(finding); remaining.set(key, count - 1); }
    else resolved.push(finding);
  }
  const fresh: Finding[] = [];
  for (const finding of current) {
    const key = statementFindingFingerprint(finding), count = remaining.get(key) ?? 0;
    if (count) { fresh.push(finding); remaining.set(key, count - 1); }
  }
  return { resolved, continued, fresh };
}

const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export function statementTotalKind(label: string): 'gross' | 'deductions' | 'net' | null {
  const value = normalized(label);
  if (/^(total de )?(proventos|vencimentos|rendimentos|bruto)$/.test(value)) return 'gross';
  if (/^(total de )?(descontos|deducoes)$/.test(value)) return 'deductions';
  if (/^(total )?(liquido|a receber|valor liquido)$/.test(value)) return 'net';
  return null;
}

/** Document math only. It never claims tax/rubric compliance without a system source and approved rule. */
export function analyzePrintedPerson(person: StatementPrintedPerson) {
  const findings: Finding[] = [];
  const printedKey = printedStatementKey(person);
  const add = (issue: string, line?: StatementPrintedPerson['lines'][number]) => findings.push({ printedKey,
    code: line?.code ?? null, side: line?.side ?? 'unknown', reference: line?.reference ?? null,
    description: line?.description ?? '', amountCents: line?.amountCents ?? null, issue });
  if (!printedKey || !person.printedName || person.continuesOnNextPage) add('identity_or_page_incomplete');
  if (!person.lines.length) add('no_lines');
  for (const line of person.lines) {
    if (!line.code || line.side === 'unknown' || line.unreadable || line.amountCents === null) add('line_incomplete', line);
    else add('line_requires_source_rule', line);
  }
  const totalMap = new Map<'gross' | 'deductions' | 'net', number>();
  for (const total of person.totals) {
    const kind = statementTotalKind(total.label);
    if (!kind || total.amountCents === null || totalMap.has(kind)) add('total_unclassified_or_duplicate');
    else totalMap.set(kind, total.amountCents);
  }
  const earning = person.lines.filter((line) => line.side === 'earning' && line.amountCents !== null)
    .reduce((sum, line) => sum + line.amountCents!, 0);
  const deduction = person.lines.filter((line) => line.side === 'deduction' && line.amountCents !== null)
    .reduce((sum, line) => sum + line.amountCents!, 0);
  if (totalMap.size !== 3 || totalMap.get('gross') !== earning || totalMap.get('deductions') !== deduction
    || totalMap.get('net') !== earning - deduction) add('totals_inconsistent_or_missing');
  if (person.bases.some((base) => base.amountCents === null || !base.label)) add('base_incomplete');
  if (person.warnings.length) add('source_warning');
  return { printedKey, grossCents: earning, deductionsCents: deduction, netCents: earning - deduction,
    totalKinds: Object.fromEntries(totalMap), findings, status: 'needs_rule' as const,
    ruleCoverage: 'document_math_only' as const };
}

type ReviewedPerson = { subjectKey: string; statementHash: string; reviewerUid: string | null;
  status: 'confirmed' | 'unresolved' | 'needs_rule'; reviewedLineCount: number; lineCount: number };
/** Approval must cover the frozen team, exact source hash, every line and a human reviewer. */
export function statementApprovalGate(expectedSubjectKeys: readonly string[], statementHash: string, reviewed: readonly ReviewedPerson[]) {
  if (!/^[a-f0-9]{64}$/.test(statementHash) || !expectedSubjectKeys.length || reviewed.length !== expectedSubjectKeys.length) return false;
  const expected = new Set(expectedSubjectKeys);
  if (expected.size !== expectedSubjectKeys.length) return false;
  const seen = new Set<string>();
  for (const person of reviewed) {
    if (!expected.has(person.subjectKey) || seen.has(person.subjectKey) || person.statementHash !== statementHash
      || person.status !== 'confirmed' || !person.reviewerUid || person.lineCount !== person.reviewedLineCount) return false;
    seen.add(person.subjectKey);
  }
  return seen.size === expected.size;
}
