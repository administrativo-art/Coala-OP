import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
const { authAdmin, dbAdmin: db } = await import('../../src/lib/firebase-admin.ts');
const returns = await import('../../src/app/api/stock/return-requests/route.ts');
const recompute = await import('../../src/app/api/forms/analytics/jobs/recompute-daily/route.ts');
const anonymize = await import('../../src/app/api/forms/analytics/jobs/anonymize-due/route.ts');
const context = { params: Promise.resolve({}) };
const uid = 'firebase-cost-followup-user';
const deniedUid = 'firebase-cost-followup-denied';
const password = 'firebase-cost-followup-password';
const input = { tipo: 'devolucao', insumoId: 'firebase-cost-followup-product', lote: 'L1', quantidade: 2, motivo: 'Produto avariado no recebimento' };
const hash = (value) => createHash('sha256').update(value).digest('hex');
const idFor = (key) => `rr_${hash(JSON.stringify(['coala', uid, key]))}`;
function request(path, token, key, body = input) {
  return new NextRequest(`http://localhost${path}`, { method: 'POST', headers: {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(key ? { 'Idempotency-Key': key } : {}), 'Content-Type': 'application/json',
  }, body: JSON.stringify(body) });
}
async function signIn(user) {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${user}@example.test`, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).idToken;
}

test('return request is atomic, replayable, concurrent and permission-bound', async (t) => {
  const refs = [];
  const put = (c, id, data) => { const ref = db.collection(c).doc(id); refs.push(ref); return ref.set(data); };
  t.after(async () => {
    await Promise.all(refs.map((ref) => ref.delete()));
    await Promise.all([uid, deniedUid].map((id) => authAdmin.deleteUser(id).catch(() => undefined)));
  });
  for (const user of [uid, deniedUid]) {
    await authAdmin.createUser({ uid: user, email: `${user}@example.test`, password });
    await authAdmin.setCustomUserClaims(user, { profileId: user, sessionVersion: 0 });
    await put('profiles', user, { permissions: user === uid ? { stock: { returns: { add: true, view: true } } } : {} });
    await put('users', user, { id: user, username: user, email: `${user}@example.test`, profileId: user,
      sessionVersion: 0, isActive: true, profileCompliance: { status: 'complete', policyVersion: 1 } });
  }
  await put('products', input.insumoId, { name: 'Produto teste' });
  const [token, denied] = await Promise.all([signIn(uid), signIn(deniedUid)]);
  assert.equal((await returns.POST(request('/api/stock/return-requests', denied, 'denied'), context)).status, 403);
  const keys = ['parallel-one', 'parallel-two'];
  const responses = await Promise.all(keys.map((key) => returns.POST(request('/api/stock/return-requests', token, key), context)));
  assert.deepEqual(responses.map((response) => response.status), [201, 201]);
  const created = await Promise.all(responses.map((response) => response.json()));
  assert.equal(new Set(created.map((item) => item.request.numero)).size, 2);
  for (let i = 0; i < keys.length; i++) {
    assert.equal(created[i].request.id, idFor(keys[i]));
    const requestRef = db.collection('returnRequests').doc(idFor(keys[i])); refs.push(requestRef);
    const taskRef = db.collection('tasks').doc(`return_${idFor(keys[i])}`); refs.push(taskRef);
    assert.equal((await taskRef.get()).get('origin.id'), requestRef.id);
  }
  const projectRef = db.collection('task_projects').doc('coala__stock');
  const projectBeforeReplay = await projectRef.get();
  assert.equal(projectBeforeReplay.exists, true);
  const replay = await returns.POST(request('/api/stock/return-requests', token, keys[0]), context);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).request.numero, created[0].request.numero);
  assert.ok(projectBeforeReplay.updateTime.isEqual((await projectRef.get()).updateTime), 'replay must not prepare/write project');
  const conflict = await returns.POST(request('/api/stock/return-requests', token, keys[0], { ...input, quantidade: 3 }), context);
  assert.equal(conflict.status, 409);
  const countAfter = (await db.collection('counters').doc(`returnRequests_${new Date().toISOString().slice(0, 10)}`).get()).get('count');
  const blockerKey = 'blocked-commit';
  const blockerTask = db.collection('tasks').doc(`return_${idFor(blockerKey)}`); refs.push(blockerTask);
  await blockerTask.set({ marker: true });
  const failed = await returns.POST(request('/api/stock/return-requests', token, blockerKey), context);
  assert.equal(failed.status, 500);
  assert.equal((await db.collection('returnRequests').doc(idFor(blockerKey)).get()).exists, false);
  assert.equal((await db.collection('counters').doc(`returnRequests_${new Date().toISOString().slice(0, 10)}`).get()).get('count'), countAfter);
  assert.equal((await blockerTask.get()).get('marker'), true);
  await db.collection('products').doc(input.insumoId).delete();
  const replayAfterProductRemoval = await returns.POST(request('/api/stock/return-requests', token, keys[0]), context);
  assert.equal(replayAfterProductRemoval.status, 200);
  assert.equal((await replayAfterProductRemoval.json()).request.id, idFor(keys[0]));
});

test('analytics jobs require secret and POST, validate query, and run on empty demo workspace', async () => {
  const prior = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'demo-analytics-secret';
  try {
    for (const [route, path] of [[recompute, 'recompute-daily'], [anonymize, 'anonymize-due']]) {
      assert.equal(route.GET, undefined); // Next.js serves GET as 405; no read handler can write.
      const url = `/api/forms/analytics/jobs/${path}?workspace_id=demo-empty-followup`;
      assert.equal((await route.POST(new NextRequest(`http://localhost${url}`, { method: 'POST' }), context)).status, 401);
      const invalid = await route.POST(new NextRequest(`http://localhost${url}&unknown=1`, { method: 'POST', headers: { 'x-cron-secret': 'demo-analytics-secret' } }), context);
      assert.equal(invalid.status, 400);
      const valid = await route.POST(new NextRequest(`http://localhost${url}`, { method: 'POST', headers: { 'x-cron-secret': 'demo-analytics-secret' } }), context);
      assert.equal(valid.status, 200);
    }
  } finally {
    if (prior === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prior;
  }
});
