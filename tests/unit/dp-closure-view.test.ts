import assert from 'node:assert/strict';
import test from 'node:test';

import { completedPeople, organizationClosureView, personClosureView, usesOrganizations } from '../../src/features/dp/time-adjustments/closure-view';

const document = { status: 'open', organizations: {
  'org:a': { status: 'closed', version: 2, manifestHash: 'a'.repeat(64), peopleCount: 1 },
  'org:b': { status: 'open', version: 1, manifestHash: 'b'.repeat(64) } },
  completions: { ana: { version: 2, parts: { 'org:a': 2 } }, bia: null as null, caio: { version: 1, parts: { 'org:b': 1 } } } };

test('o fechamento geral e a competência sem organização voltam intactos', () => {
  const whole = { status: 'closed', version: 3, manifestHash: 'x' };
  assert.equal(personClosureView(whole, 'ana'), whole);
  const open = { status: 'open', version: 1 };
  assert.equal(personClosureView(open, 'ana'), open);
  assert.equal(personClosureView(undefined, 'ana'), undefined);
  assert.equal(usesOrganizations(whole), false);
});

test('a pessoa só aparece fechada na versão que a completou, e nunca por parte reaberta', () => {
  const view = personClosureView(document, 'ana') as unknown as { status: string; version: number; organizationKey: string };
  assert.deepEqual([view.status, view.version, view.organizationKey], ['closed', 2, 'org:a']);
  for (const uid of ['bia', 'caio', 'ninguem']) assert.equal(personClosureView(document, uid), document);
});

test('a visão da organização leva a situação dela, e as conclusões desfeitas ficam de fora', () => {
  assert.equal((organizationClosureView(document, 'org:b') as { status: string }).status, 'open');
  assert.equal(organizationClosureView(document, 'org:z'), undefined);
  assert.deepEqual(completedPeople(document), [{ uid: 'ana', version: 2 }, { uid: 'caio', version: 1 }]);
});
