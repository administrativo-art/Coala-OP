import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';
assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
// Sem credenciais do Inter: o envio precisa parar antes de qualquer chamada ao banco.
for (const key of Object.keys(process.env)) if (key.startsWith('INTER_')) delete process.env[key];
const { authAdmin, dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const PASSWORD = 'synthetic-password-123';
async function signIn(email) {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
  const token = (await response.json()).idToken;
  assert.ok(token);
  return token;
}
async function actor(uid, { isDefaultAdmin = false, permissions = {} } = {}) {
  const email = `${uid}@example.test`;
  await authAdmin.createUser({ uid, email, password: PASSWORD });
  await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    dbAdmin.collection('profiles').doc(uid).set({ isDefaultAdmin, permissions }),
    dbAdmin.collection('users').doc(uid).set({ username: `Ator ${uid}`, email, profileId: uid, isActive: true, sessionVersion: 0,
      profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  return signIn(email);
}
const request = (method, path, token, body) => new NextRequest(`http://localhost${path}`, {
  method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
});
let admin; let nobody;
test.before(async () => {
  admin = await actor('opsc-routes-admin', { isDefaultAdmin: true });
  nobody = await actor('opsc-routes-nobody', {});
});
test.after(async () => { await Promise.all(['opsc-routes-admin', 'opsc-routes-nobody'].map((uid) => authAdmin.deleteUser(uid).catch(() => {}))); });



const operations = [
  ['GET', '/api/assets/barcode-labels'],
  ['POST', '/api/assets/barcode-labels'],
  ['GET', '/api/assets/categories'],
  ['POST', '/api/assets/categories'],
  ['GET', '/api/catalogo'],
  ['GET', '/api/collaborator/dashboard'],
  ['GET', '/api/collaborator/schedule'],
  ['GET', '/api/stock/item-requests'],
  ['POST', '/api/stock/item-requests'],
  ['PATCH', '/api/stock/item-requests/[requestId]'],
  ['DELETE', '/api/stock/item-requests/[requestId]'],
  ['GET', '/api/stock/movement-history'],
  ['GET', '/api/stock/reposition-activities'],
  ['POST', '/api/stock/reposition-activities'],
  ['PATCH', '/api/stock/reposition-activities/[activityId]'],
  ['DELETE', '/api/stock/reposition-activities/[activityId]'],
  ['PATCH', '/api/stock/return-requests/[requestId]'],
  ['DELETE', '/api/stock/return-requests/[requestId]'],
  ['GET', '/api/uniforms'],
  ['PATCH', '/api/uniforms'],
  ['POST', '/api/uniforms/deliver'],
  ['POST', '/api/uniforms/return'],
  ['POST', '/api/uniforms/exchange'],
  ['GET', '/api/uniforms/terms/[id]'],
  ['PUT', '/api/products/[id]'],
  ['GET', '/api/products/barcode/[codigo]'],
  ['GET', '/api/processes'],
  ['GET', '/api/products/barcode/[codigo]/sources'],
  ['POST', '/api/stock/reposition-activities/[activityId]/finalize'],
  ['POST', '/api/stock/reposition-activities/[activityId]/reopen-audit'],
  ['POST', '/api/stock/reposition-activities/[activityId]/reopen-dispatch'],
  ['POST', '/api/stock/reposition-activities/[activityId]/revert'],
  ['POST', '/api/products'],
  ['GET', '/api/stock/count-sessions'],
  ['GET', '/api/stock/replenishment-policy'],
  ['GET', '/api/purchasing/pending-by-destination'],
  ['POST', '/api/purchasing/pending-by-destination/ignore'],
  ['GET', '/api/integrations/pdvlegal/filiais'],
  ['GET', '/api/integrations/pdvlegal/inspect'],
];
for (const [method, path] of operations) {
  test('operação de equipe ' + method + ' ' + path, async () => {
    const handler = await import('../../src/app' + path + '/route.ts');
    const params = {};
    const url = path.replace(/\[(\w+)\]/g, (_, key) => (params[key] = 'a85-id'));
    const call = token => handler[method](request(method, url, token), { params: Promise.resolve(params) });
    assert.equal((await call()).status, 401);
    const accepted = ['/api/processes','/api/stock/replenishment-policy'].includes(path);
    assert.equal((await call(nobody)).status, accepted ? 200 : 403);
    if (path.includes('[')) {
      params[Object.keys(params)[0]] = 'invalid/reference';
      assert.equal((await call(admin)).status, 400);
    }
  });
}

test('solicitação de item fora do ambiente não é devolvida nem excluída', async () => {
  const route = await import('../../src/app/api/stock/item-requests/[requestId]/route.ts');
  const listing = await import('../../src/app/api/stock/item-requests/route.ts');
  const ref = dbAdmin.collection('itemAdditionRequests').doc('foreign-req');
  try {
    const original = { workspaceId: 'other', kioskId: 'a', name: 'private-name' };
    await ref.set(original);
    const result = await listing.GET(request('GET', '/api/stock/item-requests', admin), { params: Promise.resolve({}) });
    assert.equal(result.status, 200);
    assert.doesNotMatch(await result.text(), /private-name/);
    const removed = await route.DELETE(request('DELETE', '/api/stock/item-requests/foreign-req', admin), { params: Promise.resolve({ requestId: ref.id }) });
    assert.equal(removed.status, 404);
    assert.deepEqual((await ref.get()).data(), original);
  } finally { await ref.delete(); }
});

test('reposição valida o documento, o lote de origem e a versão antes das alterações', async () => {
  const root = '/api/stock/reposition-activities';
  const ref = dbAdmin.collection('repositionActivities').doc('scope-check');
  const lot = dbAdmin.collection('lots').doc('scope-check');
  const params = {params:Promise.resolve({activityId:ref.id})};
  const data = {workspaceId:'other',status:'Aguardando despacho',kioskOriginId:'origin',kioskDestinationId:'dest',
    kioskOriginName:'Origem', kioskDestinationName:'Destino', items:[{baseProductId:'base',suggestedLots:[{lotId:lot.id,productId:'p',quantityToMove:1}]}]};
  const stock = {workspaceId:'other',kioskId:'origin',productId:'p',quantity:10,reservedQuantity:2};
  await ref.set(data);
  await lot.set(stock);
  try {
    for (const [method, sub] of [['PATCH',''],['DELETE',''],['POST','/finalize'],['POST','/reopen-audit'],['POST','/reopen-dispatch'],['POST','/revert']]) {
      const api = await import('../../src/app'+root+'/[activityId]'+sub+'/route.ts');
      const res = await api[method](request(method,root+'/'+ref.id+sub,admin,{}),params);
      assert.equal(res.status,404,method+sub);
      assert.deepEqual((await ref.get()).data(),data);
    }
    await ref.update({workspaceId:'coala'});
    const local = (await ref.get()).data();
    const api = await import('../../src/app/api/stock/reposition-activities/[activityId]/route.ts');
    const patch = body => api.PATCH(request('PATCH',root+'/'+ref.id,admin,body),params);
    assert.equal((await patch({workspaceId:'other'})).status,400);
    assert.equal((await patch({taskId:'other'})).status,400);
    assert.equal((await api.DELETE(request('DELETE',root+'/'+ref.id,admin),params)).status,404);
    assert.deepEqual((await ref.get()).data(),local);
    assert.deepEqual((await lot.get()).data(),stock);
    const {reopenDispatchServer} = await import('../../src/features/reposition/lib/server.ts');
    const old = (await ref.get()).updateTime;
    assert.equal((await patch({isSeparated:true})).status,200);
    await assert.rejects(reopenDispatchServer(ref.id,{userId:'id',username:'name'},old));
    assert.equal((await ref.get()).get('isSeparated'),true);
  } finally {await ref.delete();await lot.delete();}
});
