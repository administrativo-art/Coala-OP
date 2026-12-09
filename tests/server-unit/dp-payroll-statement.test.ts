import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzePrintedPerson, compareStatementFindings, manuallyAcceptableStatementFindings, printedStatementKey, statementApprovalGate, statementPageSchema,
  suggestStatementPage } from '../../src/features/dp/payroll-cycle/statement';

test('transcrição é sugestão limitada e conserva referência impressa sem converter tempo', async () => {
  const person = { employerCnpj: '12345678000190', registration: 'A-42', printedName: 'Pessoa impressa', printedCompetence: '2026-11', ambiguous: false,
    continuesOnNextPage: false, lines: [{ code: 'HE', description: 'Hora extra', side: 'earning', reference: '14h01', amountCents: 12000, unreadable: false }],
    totals: [{ label: 'Líquido', amountCents: 12000 }], bases: [], warnings: [] } as const;
  const page = { schemaVersion: 2, pageNumber: 2, people: [person], warnings: [] } as const;
  const result = await suggestStatementPage({ pageNumber: 2, text: 'Extrato sintético' }, async () => statementPageSchema.parse(page));
  assert.equal(result.people[0].lines[0].reference, '14h01');
  assert.equal(printedStatementKey(result.people[0]), '12345678000190:A-42');
  assert.equal(printedStatementKey({ ...result.people[0], ambiguous: true }), null);
  await assert.rejects(suggestStatementPage({ pageNumber: 2, text: 'Extrato sintético' }, async () => statementPageSchema.parse({ ...page, pageNumber: 3 })));
  assert.equal(statementPageSchema.safeParse({ ...page, people: [{ ...person, lines: [{ ...person.lines[0], amountCents: '120.00' }] }] }).success, false);
});

test('análise canônica bloqueia arrays vazios, total falso e fonte monetária sem regra', () => {
  const base = { employerCnpj: '12345678000190', registration: 'CONT-1', printedName: 'Pessoa impressa', printedCompetence: '2026-11',
    ambiguous: false, continuesOnNextPage: false, lines: [], totals: [], bases: [], warnings: [] };
  assert.equal(analyzePrintedPerson(base).findings.some((finding) => finding.issue === 'no_lines'), true);
  assert.equal(analyzePrintedPerson(base).findings.some((finding) => finding.issue === 'totals_inconsistent_or_missing'), true);
  const one = { ...base, lines: [{ code: 'A', description: 'Rubrica', side: 'earning' as const,
    reference: '1', amountCents: 100, unreadable: false }], totals: [
      { label: 'Total de proventos', amountCents: 100 }, { label: 'Total de descontos', amountCents: 0 },
      { label: 'Líquido', amountCents: 101 }] };
  assert.equal(analyzePrintedPerson(one).findings.some((finding) => finding.issue === 'totals_inconsistent_or_missing'), true);
  assert.equal(analyzePrintedPerson({ ...one, totals: [{ ...one.totals[0] }, one.totals[1], { ...one.totals[2], amountCents: 100 }] }).status,
    'needs_rule', 'soma documental não equivale a fonte monetária confirmada');
});

test('comparação vN distingue resolvido, continua e novo preservando duplicatas', () => {
  const base = { printedKey: '12345678000190:A-42', code: 'HE', side: 'earning', reference: '14h01', description: 'Hora extra', amountCents: 12000 };
  const a = { ...base, issue: 'Valor diverge' }, b = { ...base, issue: 'Base diverge' };
  const result = compareStatementFindings([a, a, b], [a, { ...base, issue: 'Novo alerta' }]);
  assert.deepEqual(result.continued, [a]);
  assert.deepEqual(result.resolved, [a, b]);
  assert.equal(result.fresh.length, 1);
});

test('aceite humano não cobre erro aritmético, linha ilegível ou identidade incompleta', () => {
  const person = statementPageSchema.parse({ schemaVersion: 2, pageNumber: 1, warnings: [], people: [{
    employerCnpj: '12345678000190', registration: 'A-1', printedName: 'Demo', printedCompetence: '2026-11', ambiguous: false, continuesOnNextPage: false,
    lines: [{ code: 'R1', description: 'Código impresso', side: 'earning', reference: '1', amountCents: 10000, unreadable: false }],
    totals: [{ label: 'Total de proventos', amountCents: 10000 }, { label: 'Total de descontos', amountCents: 0 },
      { label: 'Líquido', amountCents: 10000 }], bases: [], warnings: [] } ] }).people[0];
  assert.equal(manuallyAcceptableStatementFindings(analyzePrintedPerson(person).findings), true);
  assert.equal(manuallyAcceptableStatementFindings(analyzePrintedPerson({ ...person,
    totals: [{ ...person.totals[0], amountCents: 9000 }, ...person.totals.slice(1)] }).findings), false);
  assert.equal(manuallyAcceptableStatementFindings(analyzePrintedPerson({ ...person, continuesOnNextPage: true }).findings), false);
  assert.equal(manuallyAcceptableStatementFindings(analyzePrintedPerson({ ...person,
    lines: [{ ...person.lines[0], unreadable: true }] }).findings), false);
});

test('ok do extrato exige equipe inteira, mesmo hash, todas as linhas e humano', () => {
  const hash = 'a'.repeat(64), keys = ['main.users:ana', 'main.users:bia'];
  const rows = keys.map((subjectKey) => ({ subjectKey, statementHash: hash, reviewerUid: 'operador', status: 'confirmed' as const,
    reviewedLineCount: 2, lineCount: 2 }));
  assert.equal(statementApprovalGate(keys, hash, rows), true);
  assert.equal(statementApprovalGate(keys, hash, rows.slice(0, 1)), false);
  assert.equal(statementApprovalGate(keys, hash, [rows[0], rows[0]]), false);
  assert.equal(statementApprovalGate(keys, hash, [rows[0], { ...rows[1], status: 'needs_rule' }]), false);
  assert.equal(statementApprovalGate(keys, hash, [rows[0], { ...rows[1], reviewerUid: null }]), false);
  assert.equal(statementApprovalGate(keys, hash, [rows[0], { ...rows[1], reviewedLineCount: 1 }]), false);
});
