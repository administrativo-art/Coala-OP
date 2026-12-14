import assert from 'node:assert/strict';
import test from 'node:test';

import { compareReceiptWithApprovedStatement, isolateReceiptPage, normalizeReceiptCopies } from '../../src/features/dp/payroll-cycle/receipt';
import type { StatementPrintedPerson } from '../../src/features/dp/payroll-cycle/statement';

const person: StatementPrintedPerson = { employerCnpj: '12345678000190', registration: 'CONT-17', printedName: 'Pessoa', printedCompetence: '2026-11', ambiguous: false,
  continuesOnNextPage: false, lines: [
    { code: '001', description: 'Salário', side: 'earning', reference: '30 dias', amountCents: 200000, unreadable: false },
    { code: '002', description: 'Desconto', side: 'deduction', reference: '10%', amountCents: 20000, unreadable: false },
  ], bases: [{ label: 'INSS', amountCents: 200000 }], totals: [
    { label: 'Bruto', amountCents: 200000 }, { label: 'Descontos', amountCents: 20000 }, { label: 'Líquido', amountCents: 180000 },
  ], warnings: [] };

test('recibo confere cada código, referência, valor, base e total do extrato aprovado', () => {
  assert.equal(compareReceiptWithApprovedStatement(person, person).status, 'matched');
  assert.deepEqual(compareReceiptWithApprovedStatement({ ...person, lines: [{ ...person.lines[0], reference: '29 dias' }, person.lines[1]] }, person).differences, ['lines']);
  assert.deepEqual(compareReceiptWithApprovedStatement({ ...person, bases: [{ label: 'INSS', amountCents: 199999 }] }, person).differences, ['bases']);
  assert.deepEqual(compareReceiptWithApprovedStatement({ ...person, totals: [...person.totals.slice(0, 2), { label: 'Líquido', amountCents: 180001 }] }, person).differences, ['totals']);
  assert.deepEqual(compareReceiptWithApprovedStatement({ ...person, registration: 'CONT-18' }, person).differences, ['accountant_identity']);
  assert.deepEqual(compareReceiptWithApprovedStatement({ ...person, printedCompetence: '2026-10' }, person).differences, ['printed_competence']);
});

test('página compartilhada ou identidade incerta bloqueia extração ao titular', () => {
  assert.equal(isolateReceiptPage([person], [], [], 'CONT-17', true).status, 'isolated');
  assert.equal(isolateReceiptPage([person, { ...person, registration: 'CONT-18' }], [], [], 'CONT-17 CONT-18', true).status, 'segregation_required');
  assert.equal(isolateReceiptPage([person], [], ['CONT-18'], 'Matrícula CONT-17 Matrícula CONT-18', true).status, 'segregation_required');
  assert.equal(isolateReceiptPage([person], [], [], 'CONT-17', false).status, 'segregation_required');
  const short = { ...person, registration: '1' };
  assert.equal(isolateReceiptPage([short], [], ['2', '12'], 'Matrícula 1, competência 2026-12, valor 2,12', true).status, 'isolated');
  assert.equal(isolateReceiptPage([short], [], ['2', '12'], 'Matrícula 1; matrícula 2', true).status, 'segregation_required');
});

test('duas vias rigorosamente iguais normalizam uma obrigação sem apagar o original', () => {
  assert.deepEqual(normalizeReceiptCopies([person, structuredClone(person)]),
    { people: [person], sourceCount: 2, normalized: true });
  assert.equal(normalizeReceiptCopies([person, { ...person, printedName: 'Outra pessoa' }]).normalized, false);
  assert.equal(normalizeReceiptCopies([person, { ...person, lines: [
    { ...person.lines[0], amountCents: 199999 }, person.lines[1] ] }]).normalized, false);
});
