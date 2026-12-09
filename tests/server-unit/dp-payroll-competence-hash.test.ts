import assert from 'node:assert/strict';
import test from 'node:test';

import { pageProvesCompetence, printedPayrollCompetences } from '../../src/features/dp/payroll-cycle/printed-competence';
import { payrollSemanticHash } from '../../src/features/dp/payroll-cycle/semantic-hash';

test('competência impressa precisa de rótulo único no documento', () => {
  assert.deepEqual(printedPayrollCompetences('Competência: 11/2026; emissão 12/2026'), ['2026-11']);
  assert.equal(pageProvesCompetence('Referência: novembro de 2026', '2026-11'), true);
  assert.equal(pageProvesCompetence('Competência: 10/2026', '2026-11'), false);
  assert.equal(pageProvesCompetence('Competência: 11/2026; Período: 10/2026', '2026-11'), false);
  assert.equal(pageProvesCompetence('Pagamento em 11/2026', '2026-11'), false);
});

test('hash semântico persiste após ordenação recursiva de mapas Firestore', () => {
  const before = { evidence: { source: 'email', detail: { hash: 'a', page: 2 } }, lines: [{ code: 'A', amount: 1 }, { code: 'B', amount: 2 }] };
  const after = { lines: [{ amount: 1, code: 'A' }, { amount: 2, code: 'B' }], evidence: { detail: { page: 2, hash: 'a' }, source: 'email' } };
  assert.equal(payrollSemanticHash(before), payrollSemanticHash(after));
  assert.notEqual(payrollSemanticHash(before), payrollSemanticHash({ ...after, lines: [...after.lines].reverse() }));
});
