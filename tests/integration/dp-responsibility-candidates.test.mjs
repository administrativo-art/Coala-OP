import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';

import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { authAdmin, dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const candidateRoute = await import('../../src/app/api/dp/responsibility-coverages/candidates/route.ts');
const coverageRoute = await import('../../src/app/api/dp/responsibility-coverages/route.ts');

const password = 'synthetic-candidate-password';
const compliance = { status: 'complete', policyVersion: 1 };
async function createActor(uid, permissions, scope, cleanup) {
  const email = `${uid}@example.test`;
  await authAdmin.createUser({ uid, email, password });
  cleanup.uids.push(uid);
  await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    dbAdmin.collection('profiles').doc(uid).set({ permissions, isDefaultAdmin: false }),
    dbAdmin.collection('users').doc(uid).set({ username: `Ator ${uid}`, email, profileId: uid,
      isActive: true, sessionVersion: 0, profileCompliance: compliance, ...scope }),
  ]);
  cleanup.refs.push(dbAdmin.collection('profiles').doc(uid), dbAdmin.collection('users').doc(uid));
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(response.ok, true);
  return (await response.json()).idToken;
}
const request = (token, path, method = 'GET', body) => new NextRequest(`http://localhost${path}`, {
  method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

test('candidatos: perfil sem diretório pagina dados mínimos, filtra permissão/unidades e salva cobertura', { timeout: 120_000 }, async (t) => {
  const prefix = `candidate-${randomUUID().slice(0, 8)}`;
  const groupId = `${prefix}-group`, unitA = `${prefix}-a`, unitB = `${prefix}-b`;
  const cleanup = { refs: [], uids: [] };
  t.after(async () => {
    await Promise.all([...cleanup.refs.map((ref) => ref.delete()),
      ...cleanup.uids.map((uid) => authAdmin.deleteUser(uid).catch(() => undefined))]);
  });
  for (const [id, data] of [[groupId, { name: 'Grupo do ensaio' }]]) {
    const ref = dbAdmin.collection('dp_unitGroups').doc(id); cleanup.refs.push(ref); await ref.set(data);
  }
  for (const id of [unitA, unitB]) {
    const ref = dbAdmin.collection('dp_units').doc(id); cleanup.refs.push(ref); await ref.set({ name: id, groupId });
  }
  const manager = { dp: { view: true, responsibilities: { manage: true } } };
  const token = await createActor(`${prefix}-manager`, manager, { unitAccessScope: 'selected', unitAccessUnitIds: [unitA, unitB] }, cleanup);
  const noParent = await createActor(`${prefix}-no-parent`, { dp: { responsibilities: { manage: true } } },
    { unitAccessScope: 'selected', unitAccessUnitIds: [unitA, unitB] }, cleanup);
  const noManage = await createActor(`${prefix}-no-manage`, { dp: { view: true } },
    { unitAccessScope: 'selected', unitAccessUnitIds: [unitA, unitB] }, cleanup);
  const noScope = await createActor(`${prefix}-no-scope`, manager,
    { unitAccessScope: 'selected', unitAccessUnitIds: [unitA] }, cleanup);
  const eligibleId = `${prefix}-z-eligible`;
  for (const [uid, profile, user] of [
    [`${prefix}-a-inactive`, { dp: { view: true, requests: { review: true } } }, { isActive: false, unitIds: [unitA, unitB] }],
    [`${prefix}-b-no-permission`, { dp: { view: true } }, { isActive: true, unitIds: [unitA, unitB] }],
    [`${prefix}-c-no-scope`, { dp: { view: true, requests: { review: true } } }, { isActive: true, unitIds: [unitA] }],
    [eligibleId, { dp: { view: true, requests: { review: true } } }, { isActive: true, unitIds: [unitA, unitB] }],
  ]) {
    const profileRef = dbAdmin.collection('profiles').doc(uid), userRef = dbAdmin.collection('users').doc(uid);
    cleanup.refs.push(profileRef, userRef);
    await Promise.all([profileRef.set({ permissions: profile }),
      userRef.set({ username: uid === eligibleId ? 'Responsável elegível' : 'Não elegível', profileId: uid,
        email: `${uid}@example.test`, privateMarker: 'never-expose', ...user })]);
  }
  const path = `/api/dp/responsibility-coverages/candidates?activity=time&scopeKind=unit_group&scopeId=${groupId}&limit=1`;
  for (const denied of [null, noParent, noManage, noScope]) {
    const response = await candidateRoute.GET(request(denied, path));
    assert.notEqual(response.status, 200);
  }
  const invalid = await candidateRoute.GET(request(token, path + '&unexpected=1'));
  assert.equal(invalid.status, 400);
  let cursor = null, found = [], sawEmptyWithCursor = false;
  for (let page = 0; page < 15; page++) {
    const response = await candidateRoute.GET(request(token, path + (cursor ? `&cursor=${cursor}` : '')));
    assert.equal(response.status, 200);
    const body = await response.json();
    if (!body.candidates.length && body.nextCursor) sawEmptyWithCursor = true;
    for (const candidate of body.candidates) {
      assert.deepEqual(Object.keys(candidate).sort(), ['id', 'username']);
      found.push(candidate);
    }
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  assert.equal(sawEmptyWithCursor, true);
  assert.deepEqual(found, [{ id: eligibleId, username: 'Responsável elegível' }]);
  const save = await coverageRoute.PUT(request(token, '/api/dp/responsibility-coverages', 'PUT', {
    activity: 'time', scope: { kind: 'unit_group', id: groupId }, levels: [{ kind: 'people', personIds: [eligibleId] }],
    state: 'active', expectedVersion: 0, operationId: randomUUID(),
  }));
  assert.equal(save.status, 200);
  const saved = await save.json();
  const coverageRef = dbAdmin.collection('dp_responsibilityCoverages').doc(saved.id);
  cleanup.refs.push(coverageRef, dbAdmin.collection('dp_responsibilityCoverageAudit').doc(`${saved.id}_1`));
  assert.equal((await coverageRef.get()).get('state'), 'active');
});
