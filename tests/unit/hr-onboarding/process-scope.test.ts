import assert from 'node:assert/strict';
import test from 'node:test';
import type { User, PermissionSet } from '../../../src/types';
import { canAccessOnboardingProcess } from '../../../src/features/hr/onboarding/process-scope';
import { canCreateTechnicalSheets, canEditTechnicalSheets, canDeleteTechnicalSheets } from '../../../src/lib/commercial-permissions';

const actor = { workspaceId: 'coala', userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['a'] } as User, isDefaultAdmin: false };

test('admissão exige unidade permitida e recusa legado sem workspace', () => {
  assert.equal(canAccessOnboardingProcess(actor, { unitId: 'a' }), false);
  assert.equal(canAccessOnboardingProcess(actor, { workspaceId: 'coala', unitId: 'b' }), false);
  assert.equal(canAccessOnboardingProcess(actor, { workspaceId: 'coala' }), false);
  assert.equal(canAccessOnboardingProcess({ ...actor, workspaceId: 'outro' }, { unitId: 'a' }), false);
  const admin = { ...actor, isDefaultAdmin: true };
  assert.equal(canAccessOnboardingProcess(admin, { workspaceId: 'coala' }), true);
  for (const workspaceId of [undefined, null, '', 'outro', 123]) {
    assert.equal(canAccessOnboardingProcess(admin, { workspaceId, unitId: 'a' }), false);
  }
  assert.equal(canAccessOnboardingProcess(admin, undefined), false);
});

test('simulação não concede escrita em fichas técnicas e cada ação depende de sua própria permissão', () => {
  for (const [i, allows] of [canCreateTechnicalSheets, canEditTechnicalSheets, canDeleteTechnicalSheets].entries()) {
    for (const [j, key] of ['create', 'edit', 'delete', 'view'].entries()) {
      const permissions = { pricing: { simulate: true, view: true }, commercial: { technicalSheets: { [key]: true } } } as unknown as PermissionSet;
      assert.equal(allows(permissions), i === j);
    }
  }
});
