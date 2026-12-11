import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import type { ServerUserContext } from '@/lib/auth-server';
import { assertPayrollOperatorIdentity, payrollRouteOwner } from '@/features/dp/payroll-cycle/owner-route-security';

// Only the Next build marker is replaced for direct Node imports. secureRoute and
// its contract/enforcer registration run unchanged for every route below.
await import('../helpers/server-only-node-hook.mjs');

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name === 'route.ts' ? [path] : [];
  });
}

test('todas as rotas da folha registram contrato e enforcer durante o bootstrap', async () => {
  const roots = [
    'src/app/api/collaborator/payroll',
    'src/app/api/dp/payroll-cycles',
    'src/app/api/jobs/dp-payroll',
  ];
  const files = roots.flatMap((root) => routeFiles(resolve(root))).sort();
  assert.ok(files.length >= 20);
  for (const file of files) {
    const route = await import(pathToFileURL(file).href);
    assert.ok(['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].some((method) => typeof route[method] === 'function'), file);
  }
});

test('operador da folha precisa agir com a própria identidade e sem ViewAs', () => {
  const actor = { decoded: { uid: 'operator-1' }, userDoc: { id: 'operator-1' },
    authenticatedActor: { uid: 'operator-1', email: null, username: 'Operator' },
    workspace_id: 'workspace-1', viewAs: null } as unknown as ServerUserContext;
  assert.doesNotThrow(() => assertPayrollOperatorIdentity(actor));
  for (const patch of [
    { viewAs: { targetUserId: 'other', targetUsername: 'Other', readOnly: true } },
    { userDoc: { id: 'other' } },
    { userDoc: undefined },
    { decoded: {} },
    { decoded: { uid: 'other' } },
    { authenticatedActor: undefined },
    { authenticatedActor: { uid: 'other', email: null, username: 'Other' } },
    { workspace_id: '' },
  ]) {
    assert.throws(() => assertPayrollOperatorIdentity({ ...actor, ...patch } as unknown as ServerUserContext),
      { code: 'DP_PAYROLL_OPERATOR_CONTEXT_DENIED' });
  }
});

test('titular da rota deriva do token e rejeita viewAs ou identidade divergente', () => {
  // requireUser reads main.users/{token.uid}; the user document may legitimately
  // lack its optional workspaceId field, while the context has canonical workspace_id.
  const actor = { decoded: { uid: 'person-1' }, userDoc: { id: 'person-1' },
    authenticatedActor: { uid: 'person-1', email: null, username: 'Person' },
    workspace_id: 'workspace-1', viewAs: null } as unknown as ServerUserContext;
  assert.deepEqual(payrollRouteOwner(actor), { workspaceId: 'workspace-1', ownerUid: 'person-1' });
  assert.throws(() => payrollRouteOwner({ ...actor, viewAs: { targetUserId: 'other-person',
    targetUsername: 'Other', readOnly: true } } as ServerUserContext),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
  assert.throws(() => payrollRouteOwner({ ...actor, userDoc: { id: 'other-person' } } as ServerUserContext),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
  assert.throws(() => payrollRouteOwner({ ...actor, decoded: { uid: 'other-person' },
    userDoc: { id: 'other-person' } } as ServerUserContext),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
  assert.throws(() => payrollRouteOwner({ ...actor, decoded: {} } as unknown as ServerUserContext),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
  assert.throws(() => payrollRouteOwner({ ...actor, authenticatedActor: undefined } as ServerUserContext),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
  assert.throws(() => payrollRouteOwner({ ...actor, userDoc: undefined } as unknown as ServerUserContext),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
  assert.throws(() => payrollRouteOwner({ ...actor, decoded: { uid: 'person/other' } } as ServerUserContext),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
});
