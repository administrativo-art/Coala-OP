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
  admin = await actor('finop-routes-admin', { isDefaultAdmin: true });
  nobody = await actor('finop-routes-nobody', {});
});
test.after(async () => { await Promise.all(['finop-routes-admin', 'finop-routes-nobody'].map((uid) => authAdmin.deleteUser(uid).catch(() => {}))); });



const operations = [
  ['POST', '/api/financial/accounts'],
  ['PATCH', '/api/financial/accounts'],
  ['DELETE', '/api/financial/accounts'],
  ['POST', '/api/financial/agent'],
  ['GET', '/api/financial/analysis-routines'],
  ['POST', '/api/financial/analysis-routines'],
  ['POST', '/api/financial/bootstrap'],
  ['POST', '/api/financial/card-statements/[statementId]/reconcile'],
  ['POST', '/api/financial/card-statements/import'],
  ['POST', '/api/financial/card-statements/import-preview'],
  ['GET', '/api/financial/cash-deposits'],
  ['GET', '/api/financial/cash-deposits/[batchId]'],
  ['POST', '/api/financial/cash-deposits/[batchId]/cancel'],
  ['POST', '/api/financial/cash-deposits/[batchId]/coins'],
  ['GET', '/api/financial/cash-deposits/[batchId]/pdf'],
  ['POST', '/api/financial/cash-deposits/adjustments/allocate'],
  ['POST', '/api/financial/cash-deposits/coins/exchange'],
  ['GET', '/api/financial/cash-deposits/reports'],
  ['GET', '/api/financial/cash-deposits/reports/export'],
  ['GET', '/api/financial/data'],
  ['POST', '/api/financial/dre/cmv-closure'],
  ['GET', '/api/financial/dre/source-data'],
  ['GET', '/api/financial/dre/stock-cmv'],
  ['PATCH', '/api/financial/expenses/[expenseId]/adjustments/[adjustmentId]'],
  ['POST', '/api/financial/expenses/[expenseId]/reconcile-provision'],
  ['PATCH', '/api/financial/import-sessions/[sessionId]'],
  ['POST', '/api/financial/management-analysis'],
  ['GET', '/api/financial/pdv-stone-review'],
  ['POST', '/api/financial/pdv-stone-review'],
  ['GET', '/api/financial/stone-agenda'],
  ['GET', '/api/financial/stone-anticipations'],
  ['POST', '/api/financial/stone-future-receivables'],
  ['GET', '/api/financial/stone-mappings'],
  ['POST', '/api/financial/stone-mappings'],
  ['GET', '/api/financial/stone-portfolio'],
  ['POST', '/api/financial/stone-portfolio'],
  ['POST', '/api/financial/stone-receipts/reconcile'],
  ['GET', '/api/financial/stone-wallet-position'],
];
for (const [method, path] of operations) {
  test('operação financeira ' + method + ' ' + path, async () => {
    const handler = await import('../../src/app' + path + '/route.ts');
    const params = {};
    const url = path.replace(/\[(\w+)\]/g, (_, key) => (params[key] = 'a85-id'));
    const call = token => handler[method](request(method, url, token), { params: Promise.resolve(params) });
    assert.equal((await call()).status, 401);
    if (!path.endsWith('/bootstrap')) assert.equal((await call(nobody)).status, 403);
    if (path.includes('[')) {
      params[Object.keys(params)[0]] = 'invalid/reference';
      assert.equal((await call(admin)).status, 400);
    }
  });
}

test('consulta de depósitos não concede cancelamento', async () => {
  const viewer = await actor('finop-view', { permissions: { financial: { view: true, cashDeposits: { view: true } } } });
  for (const method of ['GET', 'POST']) {
    const path = '/api/financial/cash-deposits/[batchId]' + (method === 'GET' ? '' : '/cancel');
    const route = await import('../../src/app' + path + '/route.ts');
    const result = await route[method](request(method, path.replace('[batchId]', 'absent'), viewer), { params: Promise.resolve({ batchId: 'absent' }) });
    assert.equal(result.status, method === 'GET' ? 404 : 403);
  }
});

for (const path of ['/api/financial/analysis-routines/scheduler', '/api/financial/stone-portfolio-cron', '/api/jobs/cash-deposits/reconcile', '/api/jobs/documents/retention-reconcile', '/api/jobs/financial-inbox/maintenance', '/api/jobs/stone-pix/request', '/api/jobs/stone-sales-review/reconcile']) {
  test('rotina interna recusa sessão pessoal e ausência de credencial ' + path, async () => {
    const { POST } = await import('../../src/app' + path + '/route.ts');
    for (const token of [null, admin]) {
      assert.equal((await POST(request('POST', path, token), { params: Promise.resolve({}) })).status, 401);
    }
  });
}

test('preparações concorrentes recuperam só a mesma ordem, preservando vínculo, valor e liquidação', async t => {
  const { financialDbAdmin: db } = await import('../../src/lib/firebase-financial-admin.ts');
  const { createInboxBarcodePaymentRequest: prepare } = await import('../../src/features/financial/payment-requests/service.server.ts');
  const actor = {uid:'race-admin'};
  const scope = {workspace_id:'coala', userDoc:{id:actor.uid},isDefaultAdmin:true};
  const date = new Date(Date.now()+10*86400000).toISOString().slice(0,10);
  const params = {inboxMessageId:'race-synthetic',workspaceId:'coala',scheduledFor:date,beneficiaryDocument:'11222333000181'};
  const expense = db.collection('expenses').doc('race-expense');
  const message = db.collection('financialInboxMessages').doc(params.inboxMessageId);
  await expense.set({workspaceId:'coala',status:'pending',totalValue:39.99,financialInboxMessageId:message.id});
  await message.set({workspaceId:'coala',status:'linked',linkedExpenseId:expense.id,classification:{barcode:'1'.repeat(47),dueDate:date,amountCents:3999}});
  const original = await message.get();
  const first = await prepare(params,actor,scope);
  const persisted = await message.get();
  const prototype = Object.getPrototypeOf(message);
  const read = prototype.get;
  const replay = async () => {
    // A segunda operação leu a mensagem antes de a primeira concluir a transação.
    let firstRead = true;
    const hook = t.mock.method(prototype,'get',async function(...args) {
      if (firstRead && this.path === message.path) { firstRead = false; return original; }
      return read.apply(this,args);
    });
    try { return await prepare(params,actor,scope); } finally {hook.mock.restore();}
  };
  assert.equal((await replay()).id, first.id);
  await message.update({linkedExpenseInstallmentNumber:2});
  await assert.rejects(prepare(params,actor,scope),/diverge/);
  await message.set(persisted.data());
  for (const patch of [{linkedExpenseInstallmentNumber:2},{linkedExpenseId:'different'}, {'classification.amountCents':4000}, {paymentRequestId:'different'},
    {existingSettlement:{transactionId:'synthetic'}},{existingBankPayment:{transactionId:'synthetic'}}]) {
    await message.update(patch);
    const before = await message.get();
    await assert.rejects(replay(), /Vínculo da cobrança alterado/);
    assert.deepEqual((await message.get()).data(),before.data());
    await message.set(persisted.data());
  }
  assert.equal((await db.collection('bankPaymentRequests').where('sourceId','==',message.id).get()).size,1);
  assert.equal((await message.collection('events').get()).size,1);
});

test('conciliação verifica ambiente, unidade e apenas uma fatura por saída, inclusive em paralelo', async () => {
  const { financialDbAdmin: db } = await import('../../src/lib/firebase-financial-admin.ts');
  const {POST} = await import('../../src/app/api/financial/card-statements/[statementId]/reconcile/route.ts');
  const expense = db.collection('expenses').doc('synthetic-card');
  const debit = db.collection('transactions').doc('synthetic-card');
  const bills = ['a','b'].map(id => db.collection('cardStatements').doc('synthetic-card-'+id));
  const local = { workspaceId:'coala',unitId:'unit-a' };
  const operator = await actor('card-restricted',{permissions:{financial:{cardStatements:{reconcile:true}}}});
  await dbAdmin.collection('users').doc('card-restricted').update({assignedKioskIds:['unit-a']});
  const call = (bill,token=admin) => POST(request('POST','/api/financial/card-statements/'+bill.id+'/reconcile',token,{transactionId:debit.id}),{params:Promise.resolve({statementId:bill.id})});
  assert.equal((await call(bills[0])).status,404);
  await bills[0].set(local);
  assert.equal((await call(bills[0])).status,404);
  await expense.set({...local,status:'pending',totalValue:50});
  await debit.set({...local,amount:-50,direction:'out'});
  for (const bill of bills) await bill.set({...local,status:'closed',officialTotal:50,projectedTotal:50,allocations:[{expenseId:expense.id,lineId:'line',amount:50}]});
  const refs = [bills[0],debit,expense];
  const state = async () => Promise.all(refs.map(async ref => (await ref.get()).data()));
  for (const ref of refs) {
    for(const [key,value] of [['workspaceId','other'],['unitId','other-unit']]) {
      await ref.update({[key]:value});
      const before = await state();
      const result = await call(bills[0],key==='unitId'?operator:admin);
      assert.equal(result.status,404,ref.path+' '+key);
      assert.deepEqual(await state(),before);
      await ref.update({[key]:local[key]});
    }
  }
  const responses = await Promise.all(bills.map(bill=>call(bill)));
  assert.deepEqual(responses.map(res=>res.status).sort(),[201,404]);
  const winner = bills[responses.findIndex(res=>res.status===201)];
  const loser = bills.find(row=>row!==winner);
  assert.equal((await debit.get()).get('cardStatementId'),winner.id);
  assert.equal((await loser.get()).get('status'),'closed');
  assert.equal((await call(winner)).status,200);
  assert.equal((await db.collection('payments').where('bankTransactionId','==',debit.id).get()).size,1);
  await expense.update({workspaceId:'other'});
  assert.equal((await call(winner)).status,404);
});

test('Coala consulta e concilia fatura legada sem ambiente com operador da unidade da conta', async () => {
  const {verifyLegacyCardWorkspace} = await import('../helpers/legacy-card-workspace.mjs');
  const token = await actor('legacy-card-operator',{permissions:{financial:{cardStatements:{reconcile:true}}}});
  await dbAdmin.collection('users').doc('legacy-card-operator').update({assignedKioskIds:['unit-a']});
  await verifyLegacyCardWorkspace({request, token, original:true});
});
