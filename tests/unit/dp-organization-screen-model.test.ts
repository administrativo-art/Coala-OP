import assert from 'node:assert/strict';
import test from 'node:test';

import { daysLabel, organizationBlocked, organizationLabel, organizationOptions } from '../../src/features/dp/time-adjustments/organization-screen-model';
import type { OrganizationOverview } from '../../src/features/dp/time-adjustments/organization-overview';

const units = [{ id: 'u1', name: 'Quiosque' }];
const organizations = [{ id: 'a', name: 'Regional 1' }, { id: 'b', name: 'Quiosque' }];
const label = (key: string) => organizationLabel(key, units, organizations);

test('nome da organização, da unidade sem organização e do grupo sem unidade', () => {
  assert.equal(label('org:a'), 'Regional 1');
  assert.equal(label('unit:u1'), 'Quiosque');
  assert.equal(label('none'), 'Sem unidade financeira');
  assert.equal(label('org:x'), 'Organização sem nome');
});

test('nomes repetidos ganham número e o grupo sem unidade fica por último', () => {
  const overview = { organizations: [{ key: 'none' }, { key: 'unit:u1' }, { key: 'org:b' }, { key: 'org:a' }] } as unknown as OrganizationOverview;
  assert.deepEqual(organizationOptions(overview, label).map((item) => item.label), ['Quiosque', 'Quiosque (2)', 'Regional 1', 'Sem unidade financeira']);
});

test('dias em intervalos', () => {
  assert.equal(daysLabel(['2026-11-03', '2026-11-01', '2026-11-02', '2026-11-20']), '01/11 a 03/11, 20/11');
  assert.equal(daysLabel([]), '');
});

test('pedido aberto ou cadastro inconsistente impede fechar', () => {
  const clear = { pending: { adjustments: 0, absences: 0, shiftSwaps: 0 } } as never;
  assert.equal(organizationBlocked(clear, 0), false);
  assert.equal(organizationBlocked(clear, 1), true);
});
