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
  admin = await actor('budget-routes-admin', { isDefaultAdmin: true });
  nobody = await actor('budget-routes-nobody', {});
});
test.after(async () => { await Promise.all(['budget-routes-admin', 'budget-routes-nobody'].map((uid) => authAdmin.deleteUser(uid).catch(() => {}))); });


test('A8.5 contratos de orçamento distinguem autenticação, permissão de ação e centros globais', async () => {
  const routes = [
    ['GET', '/api/financial/budget-inputs'],
    ['GET', '/api/financial/budget-projects'],
    ['POST', '/api/financial/budget-projects'],
    ['GET', '/api/financial/budget-projects/[id]'],
    ['PATCH', '/api/financial/budget-projects/[id]'],
    ['GET', '/api/financial/budget-projects/[id]/candidates'],
    ['DELETE', '/api/financial/budget-projects/[id]/expenses'],
    ['POST', '/api/financial/budget-projects/[id]/expenses'],
    ['POST', '/api/financial/budget-projects/[id]/stages'],
    ['GET', '/api/financial/budget-rules'],
    ['POST', '/api/financial/budget-rules'],
    ['PATCH', '/api/financial/budget-rules/[id]'],
    ['POST', '/api/financial/budget-rules/generate'],
    ['POST', '/api/financial/budget-rules/preview'],
    ['GET', '/api/financial/budgets'],
    ['POST', '/api/financial/budgets'],
    ['GET', '/api/financial/budgets/[id]'],
    ['PATCH', '/api/financial/budgets/[id]'],
    ['POST', '/api/financial/budgets/[id]/coverage'],
    ['GET', '/api/financial/budgets/cash-projections'],
    ['GET', '/api/financial/budgets/centers'],
    ['GET', '/api/financial/budgets/forecast-conversion'],
    ['POST', '/api/financial/budgets/forecast-conversion'],
    ['GET', '/api/financial/budgets/person-references'],
    ['POST', '/api/financial/budgets/person-references'],
  ];
  const uid = 'budget-limited';
  const limited = await actor(uid, { permissions: { financial: { view: true, settings: { view: true, manageBudgets: true } } } });
  const user = dbAdmin.collection('users').doc(uid);
  await user.update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a85'] });
  const input = dbAdmin.collection('baseProducts').doc('budget-a85');
  const other = dbAdmin.collection('baseProducts').doc('budget-not-local');
  try {
    await input.set({ workspaceId: 'coala', name: 'Sintético', unit: 'un' });
    await other.set({ workspaceId: 'other', name: 'Externo', unit: 'un' });
    for (const [method, path] of routes) {
      const route = await import('../../src/app' + path + '/route.ts');
      const call = token => route[method](request(method, path.replace('[id]', 'test'), token), { params: Promise.resolve({ id: 'test' }) });
      assert.equal((await call()).status, 401, path + ' ' + method);
      assert.equal((await call(nobody)).status, 403, path + ' ' + method);
      if (path === '/api/financial/budget-inputs') {
        const allowed = await call(admin);
        assert.equal(allowed.status, 200);
        const { inputs } = await allowed.json();
        assert.ok(inputs.some(doc => doc.id === input.id));
        assert.ok(!inputs.some(doc => doc.id === other.id));
      }
      if (path.startsWith('/api/financial/budget-projects')) {
        assert.equal((await call(limited)).status, 403, path + ' ' + method);
      }
    }
  } finally {
    await Promise.all([input.delete(), other.delete(), user.delete(), authAdmin.deleteUser(uid), dbAdmin.collection('profiles').doc(uid).delete()]);
  }
});

test('reparo administrativo confere o ambiente e duas execuções criam um único recebimento', async () => {
  const route = await import('../../src/app/api/admin/fix-receipts/route.ts');
  const call = token => route.POST(request('POST', '/api/admin/fix-receipts', token), { params: Promise.resolve({}) });
  const orders = dbAdmin.collection('purchase_orders');
  const local = orders.doc('a85-order'), other = orders.doc('a85-foreign');
  const receipts = dbAdmin.collection('purchase_receipts');
  const data = { status: 'confirmed', supplierId: 'fixture', totalEstimated: 100 };
  const item = local.collection('items').doc('part');
  try {
    await local.set({ ...data, workspaceId: 'coala' });
    await item.set({ baseItemId: 'test', unit: 'un', quantityOrdered: 1, unitPriceOrdered: 100 });
    await other.set({ ...data, workspaceId: 'other' });
    assert.equal((await call()).status, 401);
    assert.equal((await call(nobody)).status, 403);
    assert.equal((await receipts.where('purchaseOrderId', '==', local.id).get()).size, 0);
    const results = await Promise.all([call(admin), call(admin)]);
    for (const response of results) assert.equal(response.status, 200);
    const rows = await receipts.where('purchaseOrderId', '==', local.id).get();
    assert.equal(rows.size, 1);
    assert.equal(rows.docs[0].get('workspaceId'), 'coala');
    assert.equal((await receipts.where('purchaseOrderId', '==', other.id).get()).size, 0);
  } finally {
    for (const order of [local, other]) {
      const rows = await receipts.where('purchaseOrderId', '==', order.id).get();
      for (const row of rows.docs) await dbAdmin.recursiveDelete(row.ref);
      await dbAdmin.recursiveDelete(order);
    }
  }
});

test('recuperação pública preserva resposta uniforme para entradas inválidas sem disparo', async () => {
  const route = await import('../../src/app/api/auth/forgot-password/route.ts');
  for (const body of [{}, { email: 1 }, '{']) {
    const result = await route.POST(request('POST', '/api/auth/forgot-password', null, body), { params: Promise.resolve({}) });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { ok: true, message: 'Se o e-mail estiver cadastrado, enviaremos as instruções de redefinição.' });
  }
});

test('A8.5 análise de formulários exige o perfil da ação nos 33 métodos', async () => {
  const routes = [
    ['POST', '/api/forms/analytics/admin/aggregates/recompute'],
    ['POST', '/api/forms/analytics/admin/privacy/anonymize-due'],
    ['POST', '/api/forms/analytics/admin/privacy/backfill'],
    ['POST', '/api/forms/analytics/admin/reprocess/execute'],
    ['POST', '/api/forms/analytics/admin/reprocess/simulate'],
    ['PATCH', '/api/forms/analytics/criteria/[criterionId]'],
    ['DELETE', '/api/forms/analytics/criteria/[criterionId]'],
    ['GET', '/api/forms/analytics/criteria'],
    ['POST', '/api/forms/analytics/criteria'],
    ['PATCH', '/api/forms/analytics/domains/[domainId]'],
    ['DELETE', '/api/forms/analytics/domains/[domainId]'],
    ['GET', '/api/forms/analytics/domains'],
    ['POST', '/api/forms/analytics/domains'],
    ['POST', '/api/forms/analytics/occurrences/[occurrenceId]/cancel'],
    ['POST', '/api/forms/analytics/occurrences/[occurrenceId]/resolve'],
    ['GET', '/api/forms/analytics/occurrences/[occurrenceId]'],
    ['PATCH', '/api/forms/analytics/occurrences/[occurrenceId]'],
    ['POST', '/api/forms/analytics/occurrences/[occurrenceId]/validate-resolution'],
    ['GET', '/api/forms/analytics/occurrences/export.csv'],
    ['GET', '/api/forms/analytics/occurrences'],
    ['PATCH', '/api/forms/analytics/results/[resultId]'],
    ['DELETE', '/api/forms/analytics/results/[resultId]'],
    ['GET', '/api/forms/analytics/results'],
    ['POST', '/api/forms/analytics/results'],
    ['PATCH', '/api/forms/analytics/retention-policies/[policyId]'],
    ['GET', '/api/forms/analytics/retention-policies'],
    ['POST', '/api/forms/analytics/retention-policies'],
    ['POST', '/api/forms/analytics/seed'],
    ['GET', '/api/forms/analytics/summary'],
    ['PATCH', '/api/forms/analytics/targets/[targetId]'],
    ['DELETE', '/api/forms/analytics/targets/[targetId]'],
    ['GET', '/api/forms/analytics/targets'],
    ['POST', '/api/forms/analytics/targets'],
  ];
  for (const [method, path] of routes) {
    const handlers = await import('../../src/app' + path + '/route.ts');
    const params = {};
    const url = path.replace(/\[(\w+)\]/g, (_, key) => (params[key] = 'a85-id'));
    const call = token => handlers[method](request(method, url, token), { params: Promise.resolve(params) });
    assert.equal((await call()).status, 401, method + ' ' + path);
    assert.equal((await call(nobody)).status, 403, method + ' ' + path);
    if (path.endsWith('/criteria') && method === 'GET') assert.equal((await call(admin)).status, 200);
  }
});

test('consulta de orçamento e análise não concede gestão, exportação nem retenção', async () => {
  const token = await actor('a85-view-only', { permissions: {
    financial: { view: true, settings: { view: true, manageBudgets: false } }, forms: { analytics: { view: true } },
  } });
  await dbAdmin.collection('users').doc('a85-view-only').update({ unitAccessScope: 'all' });
  for (const [method, path, status] of [
    ['GET', 'financial/budgets?month=2026-12', 200], ['POST', 'financial/budgets', 403],
    ['GET', 'forms/analytics/criteria', 200], ['POST', 'forms/analytics/criteria', 403],
    ['GET', 'forms/analytics/occurrences/export.csv', 403], ['POST', 'forms/analytics/retention-policies', 403],
  ]) {
    const route = await import('../../src/app/api/' + path.split('?')[0] + '/route.ts');
    assert.equal((await route[method](request(method, '/api/' + path, token), { params: Promise.resolve({}) })).status, status, path);
  }
});

test('reparo distingue outro ambiente, legado e cabeçalho incompleto, preservando o resultado parcial', async () => {
  const { POST } = await import('../../src/app/api/admin/fix-receipts/route.ts');
  const orders = dbAdmin.collection('purchase_orders'), receipts = dbAdmin.collection('purchase_receipts');
  for (const id of ['a85-ok', 'a85-missing', 'a85-legacy']) {
    const ref = orders.doc(id);
    await ref.set({ status: 'confirmed', supplierId: 's', totalEstimated: 1, ...(id.endsWith('legacy') ? {} : { workspaceId: 'coala' }) });
    await ref.collection('items').doc('item').set({ baseItemId: 'i', unit: 'un', quantityOrdered: 1, unitPriceOrdered: 1 });
    if (!id.endsWith('legacy')) await receipts.doc(id).set({ purchaseOrderId: id, workspaceId: id.endsWith('ok') ? 'other' : 'coala' });
  }
  await Promise.all(Array.from({length: 104}, (_, i) => receipts.doc('external-'+i).set({ purchaseOrderId: 'a85-ok', workspaceId: 'other' })));
  const result = await (await POST(request('POST', '/api/admin/fix-receipts', admin), { params: Promise.resolve({}) })).json();
  assert.deepEqual(result.pending, ['a85-missing']);
  assert.deepEqual(result.recovered.map(row => row.orderId), ['a85-ok']);
  const row = await receipts.doc(result.recovered[0].receiptId).get();
  assert.equal(row.get('repairedBy'), 'budget-routes-admin');
  assert.equal(row.get('repairReason'), 'missing_receipt');
  const [line] = (await row.ref.collection('items').get()).docs;
  assert.equal(line.get('totalConfirmed'), 0);
  await line.ref.update({ workspaceId: 'other' });
  const retry = async () => (await POST(request('POST', '/api/admin/fix-receipts', admin), { params: Promise.resolve({}) })).json();
  const conflict = await retry();
  assert.equal(conflict.ok, false);
  assert.ok(conflict.pending.includes('a85-ok'));
  assert.equal(conflict.recovered.length, 0);
  await line.ref.update({ workspaceId: 'coala' });
  await row.ref.update({ status: 'invalid' });
  assert.ok((await retry()).pending.includes('a85-ok'));
  await row.ref.update({ status: 'awaiting_delivery' });
  for (const key of ['receiptMode', 'expectedDate', 'createdAt', 'updatedAt']) {
    await row.ref.update({ [key]: null });
    assert.ok((await retry()).pending.includes('a85-ok'));
    await row.ref.update({ [key]: row.get(key) });
  }
  for (const key of ['unit', 'unitPriceOrdered', 'quantityOrdered', 'totalConfirmed', 'quantityReceived', 'unitPriceConfirmed', 'status']) {
    await line.ref.update({ [key]: null });
    assert.ok((await retry()).pending.includes('a85-ok'));
    await line.ref.update({ [key]: line.get(key) });
  }
  assert.equal((await retry()).pending.includes('a85-ok'), false);
  await orders.doc('a85-ok').update({ supplierId: null });
  await row.ref.update({ supplierId: null });
  assert.ok((await retry()).pending.includes('a85-ok'));
  assert.equal((await receipts.where('purchaseOrderId', '==', 'a85-ok').get()).size, 106);
  assert.equal((await receipts.where('purchaseOrderId', '==', 'a85-legacy').get()).size, 0);
});

test('recuperação elegível e repetição imediata têm resposta igual e um envio simulado', async t => {
  const { POST } = await import('../../src/app/api/auth/forgot-password/route.ts');
  const email = 'budget-routes-nobody@example.test';
  const original = globalThis.fetch, key = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'synthetic';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, ...args) => {
    if (String(url) !== 'https://api.resend.com/emails') {
      if (!['localhost','127.0.0.1'].includes(new URL(String(url)).hostname)) throw new Error('offline');
      return original(url, ...args);
    }
    calls++;
    return Response.json({ id: 'synthetic' });
  });
  try {
    const call = async () => (await POST(request('POST','/api/auth/forgot-password', null, { email }), { params: Promise.resolve({}) })).json();
    assert.deepEqual(await call(), await call());
    assert.equal(calls, 1);
  } finally {
    if (key === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = key;
  }
});

test('DRE consulta vendas do PDV, despesas e fechamentos sem misturar ambientes', async () => {
  const { getDreSourceData } = await import('../../src/features/financial/dre/source-data.server.ts');
  const { financialDbAdmin } = await import('../../src/lib/firebase-financial-admin.ts');
  const reports = dbAdmin.collection('salesReports');
  const base = { kioskId: 'dre-a85', year: 2096, month: 2, items: [] };
  const closure = financialDbAdmin.collection('cashClosureMonthlySummaries').doc('coala_dre-a85_2096_02');
  const expense = financialDbAdmin.collection('expenses').doc('a85-dre');
  const refs = ['sales_sync_dre-a85_2096_02_01','sales_sync_dre-a85_2096_02_02','unknown','local'].map(id => reports.doc(id));
  try {
    await refs[0].set(base);
    await refs[1].set({ ...base, workspaceId: 'other' });
    await refs[2].set(base);
    await refs[3].set({ ...base, workspaceId: 'coala' });
    await closure.set({workspaceId:'other'});
    await expense.set({competenceMonth:'2096-02',workspaceId:'other'});
    const input = { workspaceId:'coala', kioskIds:['dre-a85'], periods:['2096-02'], canViewExpenseDetails:false, includeCompositionCmv:false, includeBudgetPlanning:false };
    const result = await getDreSourceData(input);
    assert.equal(result.stats.salesReportDocuments, 2);
    assert.equal(result.stats.expenseDocuments, 0);
    assert.deepEqual(result.closureSummaries, []);
    await assert.rejects(getDreSourceData({...input, workspaceId:'other'}));
  } finally { await Promise.all([...refs,closure,expense].map(ref => ref.delete())); }
});

test('prazo vencido na última página impede resultado de orçamento e criação de recebimento', async t => {
  const { localBudgetDocuments } = await import('../../src/features/financial/budgets/workspace.server.ts');
  const { POST } = await import('../../src/app/api/admin/fix-receipts/route.ts');
  const clock = Date.now.bind(Date);
  let offset = 0;
  const timer = t.mock.method(Date, 'now', () => clock() + offset);
  const query = { limit() { return {get: async () => {offset = 11000; return {size:0,docs:[]};}}; } };
  await assert.rejects(localBudgetDocuments(query, 5),/Prazo de leitura/);
  offset = 0;
  const local = dbAdmin.collection('purchase_orders').doc('late-receipt');
  const item = local.collection('items').doc('one');
  const data = { status:'confirmed', supplierId:'s', workspaceId:'coala', totalEstimated:0 };
  await local.set(data);
  await item.set({baseItemId:'i',unit:'un',quantityOrdered:1,unitPriceOrdered:2,totalOrdered:2});
  const original = dbAdmin.runTransaction.bind(dbAdmin);
  let delayed = false;
  const mock = t.mock.method(dbAdmin,'runTransaction',(fn,...args) => original(async tx => {
    const read = tx.get.bind(tx);
    let count = 0;
    let target = false;
    tx.get = async (...params) => {
      const result = await read(...params);
      if (++count === 1) target = result.id === local.id;
      if (target && count === 2) { offset += 11000; delayed = true; }
      return result;
    };
    return fn(tx);
  }, ...args));
  try {
    const result = await (await POST(request('POST','/api/admin/fix-receipts',admin), {params:Promise.resolve({})})).json();
    assert.ok(delayed);
    assert.ok(result.pending.includes(local.id));
    assert.deepEqual((await local.get()).data(),data);
    assert.equal((await dbAdmin.collection('purchase_receipts').where('purchaseOrderId','==',local.id).get()).size,0);
  } finally { timer.mock.restore(); mock.mock.restore(); await item.delete(); await local.delete(); }
});

test('orçamento e reparo recusam ambiente divergente no perfil do operador ou na sessão', async () => {
  const budget = await import('../../src/app/api/financial/budgets/route.ts');
  const repair = await import('../../src/app/api/admin/fix-receipts/route.ts');
  const uid = 'budget-scope-synthetic';
  const initial = await actor(uid,{isDefaultAdmin:true});
  const user = dbAdmin.collection('users').doc(uid);
  const check = async token => {
    for (const [method,path,api] of [['GET','/api/financial/budgets?month=2097-03',budget],['POST','/api/admin/fix-receipts',repair]]) {
      const res = await api[method](request(method,path,token),{params:Promise.resolve({})});
      assert.equal(res.status,403);
    }
  };
  await user.update({workspaceId:'other'});
  await check(initial);
  await user.update({workspaceId:'coala'});
  await authAdmin.setCustomUserClaims(uid,{workspaceId:'other',sessionVersion:0,profileId:uid});
  await check(await signIn(uid+'@example.test'));
});
