import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AbsenceApprovalAssignments } from '../../src/components/dp/absence-approval-assignments';
import type { DPAbsencePolicy } from '../../src/types';

const legacyDp = { dp: [{ kind: 'people' as const, personIds: ['old-reviewer'] }] } satisfies DPAbsencePolicy['approvalAssignments'];
const render = (override: boolean, assignments = legacyDp) => renderToStaticMarkup(
  React.createElement(AbsenceApprovalAssignments, { value: assignments, onChange: () => {}, dpApprovalOverride: override,
    onDpApprovalOverrideChange: () => {}, roles: [], functions: [],
    people: [{ id: 'old-reviewer', username: 'Responsável anterior' }], attachment: 'not_required' }),
);

test('indicação legada de DP não liga exceção automaticamente e mantém gestor independente', () => {
  const html = render(false);
  assert.match(html, /gestor direto/i);
  assert.match(html, /indicação de DP antiga/i);
  assert.doesNotMatch(html, /Departamento Pessoal<\/p>/);
  assert.doesNotMatch(html, /checked=""/);
});

test('exceção explícita mostra o editor DP preservado', () => {
  const html = render(true);
  assert.match(html, /Departamento Pessoal<\/p>/);
  assert.match(html, /Responsável anterior/);
  assert.match(html, /checked=""/);
});
