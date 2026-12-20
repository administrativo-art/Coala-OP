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
  admin = await actor('projects-routes-admin', { isDefaultAdmin: true });
  nobody = await actor('projects-routes-nobody', {});
});
test.after(async () => { await Promise.all(['projects-routes-admin', 'projects-routes-nobody'].map((uid) => authAdmin.deleteUser(uid).catch(() => {}))); });



const operations = [
  ['POST', '/api/forms/analytics/occurrences/[occurrenceId]/reject-resolution'],
  ['GET', '/api/forms/bootstrap'],
  ['POST', '/api/forms/events/trigger'],
  ['GET', '/api/forms/executions'],
  ['POST', '/api/forms/executions'],
  ['GET', '/api/forms/executions/[executionId]'],
  ['PATCH', '/api/forms/executions/[executionId]'],
  ['POST', '/api/forms/executions/[executionId]/claim'],
  ['GET', '/api/forms/models'],
  ['POST', '/api/forms/models'],
  ['PATCH', '/api/forms/models/[modelId]'],
  ['DELETE', '/api/forms/models/[modelId]'],
  ['GET', '/api/forms/navigation'],
  ['GET', '/api/forms/projects'],
  ['POST', '/api/forms/projects'],
  ['PATCH', '/api/forms/projects/[projectId]'],
  ['DELETE', '/api/forms/projects/[projectId]'],
  ['POST', '/api/forms/projects/ensure-units'],
  ['GET', '/api/forms/subtypes'],
  ['POST', '/api/forms/subtypes'],
  ['GET', '/api/forms/subtypes/[subtypeId]'],
  ['PATCH', '/api/forms/subtypes/[subtypeId]'],
  ['GET', '/api/forms/templates'],
  ['POST', '/api/forms/templates'],
  ['GET', '/api/forms/templates/[templateId]'],
  ['PATCH', '/api/forms/templates/[templateId]'],
  ['GET', '/api/forms/templates/[templateId]/application'],
  ['PATCH', '/api/forms/templates/[templateId]/application'],
  ['GET', '/api/forms/types'],
  ['POST', '/api/forms/types'],
  ['GET', '/api/forms/types/[typeId]'],
  ['PATCH', '/api/forms/types/[typeId]'],
  ['POST', '/api/forms/upload'],
  ['PATCH', '/api/forms/upload'],
  ['GET', '/api/tasks'],
  ['POST', '/api/tasks'],
  ['PATCH', '/api/tasks/[taskId]'],
  ['DELETE', '/api/tasks/[taskId]'],
  ['PATCH', '/api/tasks/[taskId]/status'],
  ['GET', '/api/tasks/navigation'],
  ['GET', '/api/tasks/projects'],
  ['POST', '/api/tasks/projects'],
  ['PATCH', '/api/tasks/projects/[projectId]'],
  ['DELETE', '/api/tasks/projects/[projectId]'],
  ['POST', '/api/tasks/purchase-receipt-sync'],
  ['GET', '/api/tasks/statuses'],
  ['POST', '/api/tasks/statuses'],
  ['PATCH', '/api/tasks/statuses/[statusId]'],
  ['DELETE', '/api/tasks/statuses/[statusId]'],
  ['GET', '/api/tasks/subprojects'],
  ['POST', '/api/tasks/subprojects'],
  ['PATCH', '/api/tasks/subprojects/[subprojectId]'],
  ['DELETE', '/api/tasks/subprojects/[subprojectId]'],
];
for (const [method, path] of operations) {
  test('tarefas e formulários ' + method + ' ' + path, async () => {
    const handler = await import('../../src/app' + path + '/route.ts');
    const params = {};
    const url = path.replace(/\[(\w+)\]/g, (_, key) => (params[key] = 'a85-id'));
    const call = token => handler[method](request(method, url, token), { params: Promise.resolve(params) });
    assert.equal((await call()).status, 401);
    const denied = await call(nobody);
    if (path.endsWith('/upload')) assert.ok([400,403,404].includes(denied.status));
    else if (path.endsWith('/status') || path.includes('/executions/')) assert.equal(denied.status, 404);
    else assert.equal(denied.status, 403);
    if (path.includes('[')) {
      params[Object.keys(params)[0]] = 'invalid/reference';
      assert.equal((await call(admin)).status, 400);
    }
  });
}

test('workspace do projeto é validado antes de alterar ou excluir', async () => {
  const route = await import('../../src/app/api/tasks/projects/[projectId]/route.ts');
  const ref = dbAdmin.collection('task_projects').doc('foreign-test');
  const data = { workspace_id: 'other', name: 'protected' };
  try {
    await ref.set(data);
    for (const method of ['PATCH','DELETE']) {
      const result = await route[method](request(method, '/api/tasks/projects/' + ref.id, admin, { name: 'changed' }), { params: Promise.resolve({ projectId: ref.id }) });
      assert.equal(result.status, 404);
      assert.deepEqual((await ref.get()).data(), data);
    }
    await ref.update({workspace_id:'coala'});
    const updated = await route.PATCH(request('PATCH','/api/tasks/projects/'+ref.id,admin,{name:'local'}),{params:Promise.resolve({projectId:ref.id})});
    assert.equal(updated.status,200);
    assert.equal((await ref.get()).get('name'),'local');
  } finally { await ref.delete(); }
});

test('tarefa de compra só sincroniza com o vínculo da origem no ambiente',async () => {
  const {invalidateFlagsCache} = await import('../../src/lib/feature-flags.ts');
  const {POST} = await import('../../src/app/api/tasks/purchase-receipt-sync/route.ts');
  const flag = dbAdmin.collection('feature_flags').doc('synthetic-purchase');
  const ref = dbAdmin.collection('purchase_receipts').doc('synthetic-receipt');
  const data = {purchaseOrderId:'order',supplierId:'supplier',receiptMode:'future_delivery',status:'awaiting_delivery'};
  const call = changes => POST(request('POST','/api/tasks/purchase-receipt-sync',admin,{receiptId:ref.id,...data,...changes}),{params:Promise.resolve({})});
  await flag.set({workspace_id:'coala',key:'tasks_from_purchase_receipt_enabled',enabled:true});
  invalidateFlagsCache();
  try {
    const tasks = dbAdmin.collection('tasks');
    const before = (await tasks.get()).size;
    await ref.set({...data,workspaceId:'other'});
    assert.equal((await call({})).status,404);
    await ref.update({workspaceId:'coala'});
    for (const field of ['supplierId','purchaseOrderId','status']) assert.equal((await call({[field]:'different'})).status,404);
    assert.equal((await tasks.get()).size,before);
    const res = await call({});
    assert.equal(res.status,200);
    assert.equal((await tasks.get()).size,before+1);
  } finally {await ref.delete();await flag.delete();invalidateFlagsCache();}
});

test('exclusão de projeto revalida pai, filhos e tarefas antes de excluir o conjunto', async () => {
  const {DELETE} = await import('../../src/app/api/tasks/projects/[projectId]/route.ts');
  const id = 'project-synthetic-scope';
  const refs = ['task_projects','task_statuses','task_subprojects','tasks'].map(c=>dbAdmin.collection(c).doc(id));
  const [project,status,subproject,task] = refs;
  const remove = () => DELETE(request('DELETE','/api/tasks/projects/'+id,admin),{params:Promise.resolve({projectId:id})});
  const state = () => Promise.all(refs.map(async ref=>(await ref.get()).data()));
  try {
    await project.set({workspace_id:'coala',name:'local'});
    for (const ref of [status,subproject,task]) await ref.set({workspace_id:'coala',project_id:id});
    for (const ref of [task,subproject,status]) {
      if (ref!==task) await ref.update({workspace_id:'other'});
      const before = await state();
      assert.equal((await remove()).status,409);
      assert.deepEqual(await state(),before);
      if (ref===task) await task.delete();
      else await ref.update({workspace_id:'coala'});
    }
    assert.equal((await remove()).status,200);
    assert.deepEqual(await state(),refs.map(()=>undefined));
  } finally {await Promise.all(refs.map(ref=>ref.delete()));}
});
