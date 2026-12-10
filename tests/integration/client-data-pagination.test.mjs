import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository', databaseId: 'coala' });
const { authAdmin, dbAdmin: db } = await import('../../src/lib/firebase-admin.ts');
const returns = await import('../../src/app/api/stock/return-requests/route.ts');
const bootstrap = await import('../../src/app/api/client/bootstrap/route.ts');
const context = { params: Promise.resolve({}) };
const prefix = 'data-demand';
const password = 'data-demand-test-password';

async function signIn(uid) {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.match(host, /^(127\.0\.0\.1|localhost):\d+$/);
  const response = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${uid}@example.test`, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200); return (await response.json()).idToken;
}
function req(path, token, init = {}) {
  return new NextRequest(`http://localhost${path}`, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } });
}

test('bounded return pages preserve legacy rows, permissions and server-owned creation; directory pages preserve unit scope', async (t) => {
  const refs = []; const actors = ['reader', 'denied', 'own'].map((role) => `${prefix}-${role}`);
  const put = (collection, id, data) => { const ref = db.collection(collection).doc(id); refs.push(ref); return ref.set(data); };
  t.after(async () => {
    await Promise.all(refs.map((ref) => ref.delete()));
    await Promise.all(actors.map((uid) => authAdmin.deleteUser(uid).catch(() => undefined)));
  });
  for (const uid of actors) {
    await authAdmin.createUser({ uid, email: `${uid}@example.test`, password });
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await put('profiles', uid, { permissions: uid.endsWith('denied') ? {} : {
      stock: { returns: { view: true, add: true, updateStatus: true } },
      dp: { collaborators: { view: true, ownProfileOnly: uid.endsWith('own') } },
    } });
    await put('users', uid, { id: uid, username: uid, email: `${uid}@example.test`, profileId: uid,
      sessionVersion: 0, isActive: true, unitAccessScope: 'selected', unitAccessUnitIds: ['unit-a'],
      assignedKioskIds: ['unit-a'], profileCompliance: { status: 'complete', policyVersion: 1 } });
  }
  await Promise.all(Array.from({ length: 220 }, (_, index) => put('users', `aa-${prefix}-${String(index).padStart(3, '0')}`,
    { username: `Pessoa ${index}`, assignedKioskIds: [index < 200 ? 'unit-b' : 'unit-a'], isActive: true })));
  await Promise.all(Array.from({ length: 55 }, (_, index) => put('returnRequests', `${prefix}-${String(index).padStart(3, '0')}`,
    { numero: `RET-${index}`, status: 'em_andamento', tipo: 'devolucao', createdAt: '2026-12-10T12:00:00.000Z',
      updatedAt: '2026-12-10T12:00:00.000Z', ...(index % 2 ? { isArchived: false } : {}) })));
  const [reader, denied, own] = await Promise.all(actors.map(signIn));
  assert.equal((await returns.GET(req('/api/stock/return-requests'), context)).status, 401);
  assert.equal((await returns.GET(req('/api/stock/return-requests', denied), context)).status, 403);
  assert.equal((await returns.GET(req('/api/stock/return-requests?limit=100000', reader), context)).status, 400);
  const before = await db.collection('returnRequests').doc(`${prefix}-000`).get();
  const firstResponse = await returns.GET(req('/api/stock/return-requests', reader), context);
  assert.equal(firstResponse.status, 200); const first = await firstResponse.json();
  assert.equal(first.requests.length, 50); assert.ok(first.nextCursor);
  const secondResponse = await returns.GET(req(`/api/stock/return-requests?${new URLSearchParams({ cursor: first.nextCursor })}`, reader), context);
  assert.equal(secondResponse.status, 200); const second = await secondResponse.json();
  const ids = [...first.requests, ...second.requests].map((row) => row.id);
  assert.equal(ids.length, 55); assert.equal(new Set(ids).size, 55); assert.ok(ids.includes(`${prefix}-000`));
  assert.equal(second.nextCursor, null);
  const after = await before.ref.get(); assert.ok(before.updateTime.isEqual(after.updateTime));

  const pageOneResponse = await bootstrap.GET(req('/api/client/bootstrap?collections=users', reader), context);
  assert.equal(pageOneResponse.status, 200); const pageOne = await pageOneResponse.json();
  assert.equal(pageOne.users.length, 0); assert.ok(pageOne.usersNextCursor);
  const pageTwoResponse = await bootstrap.GET(req(`/api/client/bootstrap?${new URLSearchParams({ collections: 'users', cursor: pageOne.usersNextCursor })}`, reader), context);
  assert.equal(pageTwoResponse.status, 200); const pageTwo = await pageTwoResponse.json();
  assert.equal(pageTwo.usersNextCursor, null);
  assert.ok(pageTwo.users.some((person) => person.id === actors[0]));
  assert.equal(pageTwo.users.filter((person) => person.id.startsWith(`aa-${prefix}`)).length, 20);
  assert.ok(pageTwo.users.every((person) => !person.id.startsWith(`aa-${prefix}`) || Number(person.id.slice(-3)) >= 200));
  const ownResponse = await bootstrap.GET(req('/api/client/bootstrap?collections=users', own), context);
  assert.deepEqual((await ownResponse.json()).users.map((person) => person.id), [actors[2]]);
  const deniedCreate = await returns.POST(req('/api/stock/return-requests', denied, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tipo: 'devolucao', insumoId: 'p1', lote: 'L1', quantidade: 1, motivo: 'Produto avariado no recebimento' }) }), context);
  assert.equal(deniedCreate.status, 403);
});
