import assert from 'node:assert/strict';
import test from 'node:test';

import { closureOrganizationOfUnit, closureOrganizationOn, closureUnitOn, type ClosurePersonLink, type ClosureUnitCatalog } from '../../src/features/dp/time-adjustments/closure-organization';

const catalog: ClosureUnitCatalog = {
  units: new Map<string, { organizationId?: string; groupId?: string }>([
    ['unit-a', { organizationId: 'org-1' }], ['unit-b', { groupId: 'group-2' }], ['unit-solo', {}],
  ]),
  unitGroups: new Map([['group-2', { organizationId: 'org-2' }]]),
};
const link = (patch: Partial<ClosurePersonLink> = {}): ClosurePersonLink =>
  ({ current: { unitId: 'unit-b' }, contractualPeriods: [], historyPeriods: [], ...patch });

test('organization comes from the unit or its group; unit without organization and no unit are their own groups', () => {
  assert.equal(closureOrganizationOfUnit(catalog, 'unit-a'), 'org:org-1');
  assert.equal(closureOrganizationOfUnit(catalog, 'unit-b'), 'org:org-2');
  assert.equal(closureOrganizationOfUnit(catalog, 'unit-solo'), 'unit:unit-solo');
  assert.equal(closureOrganizationOfUnit(catalog, null), 'none');
  assert.throws(() => closureOrganizationOfUnit(catalog, 'unit-missing'), { code: 'PTRP_CLOSURE_LINK_INCONSISTENT' });
});

test('a mid-month change splits the days between organizations, even for days before the first dated change', () => {
  const moved = link({ contractualPeriods: [{ validFrom: '2026-11-16', fields: { unitId: 'unit-b' } }],
    beforeFirstPeriod: { unitId: 'unit-a' } });
  assert.equal(closureOrganizationOn(moved, catalog, '2026-11-15'), 'org:org-1');
  assert.equal(closureOrganizationOn(moved, catalog, '2026-11-16'), 'org:org-2');
});

test('a first change that did not touch the unit keeps the same unit before it', () => {
  const roleOnly = link({ contractualPeriods: [{ validFrom: '2026-11-16', fields: { unitId: 'unit-a' } }], beforeFirstPeriod: {} });
  assert.equal(closureUnitOn(roleOnly, '2026-11-01'), 'unit-a');
});

test('published history wins over the audit value and the current record before the first dated change', () => {
  const person = link({ contractualPeriods: [{ validFrom: '2026-11-16', fields: { unitId: 'unit-b' } }],
    historyPeriods: [{ validFrom: '2026-01-01', unitId: 'unit-solo' }], beforeFirstPeriod: { unitId: 'unit-a' } });
  assert.equal(closureUnitOn(person, '2026-11-01'), 'unit-solo');
  assert.equal(closureUnitOn(person, '2026-11-20'), 'unit-b');
});

test('without dated data the current record is used, falling back to the employer unit', () => {
  assert.equal(closureUnitOn(link(), '2026-11-01'), 'unit-b');
  assert.equal(closureUnitOn(link({ current: { employerUnitId: 'unit-a' } }), '2026-11-01'), 'unit-a');
  assert.equal(closureOrganizationOn(link({ current: {} }), catalog, '2026-11-01'), 'none');
});

test('overlapping or missing dated periods and invalid dates stop instead of guessing an organization', () => {
  const overlap = link({ contractualPeriods: [{ validFrom: '2026-11-01', fields: {} }, { validFrom: '2026-11-10', fields: {} }] });
  const gap = link({ contractualPeriods: [{ validFrom: '2026-11-01', validTo: '2026-11-05', fields: {} }] });
  for (const [person, date] of [[overlap, '2026-11-12'], [gap, '2026-11-20'], [link(), '2026-02-30']] as const) {
    assert.throws(() => closureUnitOn(person, date), { code: 'PTRP_CLOSURE_LINK_INCONSISTENT' });
  }
});

test('unidade apagada por alteração datada é cadastro inconsistente, como no vínculo do ponto', () => {
  const link = { current: { unitId: 'a' }, historyPeriods: [],
    contractualPeriods: [{ validFrom: '2026-11-10', fields: { unitId: '', employerUnitId: 'matriz' } }] };
  assert.throws(() => closureUnitOn(link, '2026-11-15'), { code: 'PTRP_CLOSURE_LINK_INCONSISTENT' });
});

test('alteração datada que não traz unidade mantém a do histórico', () => {
  const link = { current: {}, historyPeriods: [{ validFrom: '2026-01-01', unitId: 'unit-a' }],
    contractualPeriods: [{ validFrom: '2026-11-10', fields: { jobRoleId: 'cargo' } as Record<string, unknown> }] };
  assert.equal(closureUnitOn(link, '2026-11-15'), 'unit-a');
});

test('identificador de organização com espaços é cadastro inconsistente', () => {
  const dirty: ClosureUnitCatalog = { units: new Map([['u', { organizationId: ' org-1' }]]), unitGroups: new Map() };
  assert.throws(() => closureOrganizationOfUnit(dirty, 'u'), { code: 'PTRP_CLOSURE_LINK_INCONSISTENT' });
});
