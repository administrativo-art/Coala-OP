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

test('evidências da Pepper exigem administrador, par exato e consulta sem cache', async t => {
  const { GET } = await import('../../src/app/api/financial/data/route.ts');
  const uid = 'pepper-evidence-admin';
  const viewerUid = 'pepper-evidence-viewer';
  const token = await actor(uid, { isDefaultAdmin: true, permissions: { financial: { view: true } } });
  const viewer = await actor(viewerUid, { permissions: { financial: { view: true } } });
  t.after(async () => {
    for (const id of [uid, viewerUid]) {
      await Promise.all([dbAdmin.collection('profiles').doc(id).delete(),
        dbAdmin.collection('users').doc(id).delete(), authAdmin.deleteUser(id)]);
    }
  });
  const headers = { 'x-coala-pepper-previous': 'boleto-a', 'x-coala-pepper-current': 'boleto-b' };
  const call = (bearer, filter = '', override = {}) => GET(new NextRequest(
    'http://localhost/api/financial/data?view=pepper-recurring-evidence' + filter,
    { headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...headers, ...override } },
  ), { params: Promise.resolve({}) });
  assert.equal((await call()).status, 401);
  assert.equal((await call(viewer)).status, 403);
  assert.equal((await call(token, '&path=transactions')).status, 400);
  assert.equal((await call(token, '&view=pepper-recurring-evidence')).status, 400);
  assert.equal((await call(token, '', { 'x-coala-pepper-current': 'boleto-a' })).status, 400);
  assert.equal((await call(token, '', { 'x-coala-pepper-current': '../outro' })).status, 400);
  assert.equal((await call(token, '', { 'x-coala-pepper-current': 'boleto-b, boleto-c' })).status, 400);
  const allowed = await call(token);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await allowed.json(), { status: 'evidence_unavailable' });
  assert.equal((await GET(request('GET',
    '/api/financial/data?path=integrationState%2Fpepper-rule-versions_coala%2Fversions', token),
    { params: Promise.resolve({}) })).status, 403);

  const { financialDbAdmin: db } = await import('../../src/lib/firebase-financial-admin.ts');
  const { pepperRuleFingerprint, pepperRulesSchema } = await import('../../src/features/financial/inbox/pepper-policy.ts');
  const { pepperApprovalEventRef, pepperRuleVersionRef } = await import('../../src/features/financial/inbox/pepper-recurring-evidence.server.ts');
  const workspaceId = 'coala';
  const settings = db.collection('financialInboxSettings').doc(workspaceId);
  const baseline = await settings.get();
  const written = [];
  t.after(async () => {
    await Promise.all(written.map(ref => ref.delete()));
    await (baseline.exists ? settings.set(baseline.data()) : settings.delete());
  });
  const expected = { status: 'available' };
  for (const [key, id, competence, variableCents] of [
    ['previous', 'boleto-a', '2026-11', 10000], ['current', 'boleto-b', '2026-12', 12000],
  ]) {
    const documentSha256 = (key === 'previous' ? 'a' : 'b').repeat(64);
    const provisionId = 'previsao-' + id;
    const [rule] = pepperRulesSchema.parse([{
      id: 'regra-' + id, inboxApproval: { messageId: id, provisionId, documentSha256 },
      unitId: 'unit-a', supplierEntityId: 'supplier-demo', senderDomain: 'example.test',
      supplierCnpj: '11222333000181', customerAccount: '123456',
      payer: { entityId: 'payer-demo', cnpj: '00000000000191', legalName: 'Pagador de teste' },
      accountPlanId: 'account-demo', description: 'Série de teste', schedulePayment: 'due_date', referenceResultCenterId: 'center-demo',
      apportionments: [], operations: ['reconcile_forecast'], maxAmountCents: 75000,
      validFrom: competence + '-01', validUntil: competence + '-20', approvedBy: uid,
      amountReview: { seriesKey: 'series-demo', fixedAccountPlanId: 'fixed-account',
        variableAccountPlanId: 'variable-account', maxDifferenceCents: 20000 },
    }]);
    const ruleFingerprint = pepperRuleFingerprint(rule);
    const review = settings.collection('pepperReviews').doc(id);
    const approval = settings.collection('events').doc('aprovar-' + id);
    const answer = settings.collection('events').doc(`pepper-review_${id}_1`);
    const archive = pepperRuleVersionRef(workspaceId, ruleFingerprint);
    const fixedCents = 50000;
    const billedCents = fixedCents + variableCents;
    written.push(review, approval, answer, archive);
    await Promise.all([
      review.create({ workspaceId, unitId: rule.unitId, ruleId: rule.id,
        status: 'answered', pendingField: 'amount', competence, ruleFingerprint, version: 1, documentSha256,
        amount: { billedCents, current: { id: provisionId, competence, fixedCents, variableCents: 10000 },
          printedAmounts: { documentShas: [documentSha256], fixedCents, variableCents } },
        amountAnswer: { version: 1, fixedCents, variableCents } }),
      approval.create({ type: 'PEPPER_INBOX_AMOUNT_RULE_APPROVED', workspaceId, actorId: uid,
        messageId: id, provisionId, documentSha256, ruleFingerprint }),
      answer.create({ type: 'PEPPER_AMOUNT_ANSWERED', workspaceId, actorId: uid, unitId: rule.unitId, reviewId: id, version: 1,
        amountDecision: { targetExpenseId: provisionId, documentSha256, fixedCents, variableCents, billedCents } }),
      archive.create({ workspaceId, rule }),
    ]);
    expected[key] = { competence, state: 'answered', reviewVersion: 1, ruleFingerprint,
      ruleSource: 'approval_event', decision: { fixedCents, variableCents, billedCents } };
  }
  const available = await call(token);
  assert.equal(available.status, 200);
  assert.deepEqual(await available.json(), expected);

  await settings.set({ pepperPreparationRules: ['regra inválida'] }, { merge: true });
  assert.deepEqual(await (await call(token)).json(), expected);

  const canonical = pepperApprovalEventRef(settings, expected.previous.ruleFingerprint);
  written.push(canonical);
  await canonical.create((await settings.collection('events').doc('aprovar-boleto-a').get()).data());
  assert.deepEqual(await (await call(token)).json(), expected);
  await canonical.update({ actorId: viewerUid });
  assert.deepEqual(await (await call(token)).json(), { status: 'evidence_unavailable' });
});

test('diagnóstico do extrato exige administrador atual, token e conta vinculada e devolve somente projeção', async t => {
  const { GET } = await import('../../src/app/api/financial/data/route.ts');
  const { financialDbAdmin: db } = await import('../../src/lib/firebase-financial-admin.ts');
  const { interStatementStateRef } = await import('../../src/features/financial/inter-statement-run.server.ts');
  const { interLedgerCoverageRef } = await import('../../src/features/financial/inter-statement-ledger-index.server.ts');
  const { readyInterLedgerIndex } = await import('../helpers/inter-statement-ledger-index.mjs');
  const { Timestamp } = await import('firebase-admin/firestore');
  const id = 'demo-review-actor';
  const accountId = 'demo-review-account';
  const account = db.collection('bankAccounts').doc(accountId);
  const state = interStatementStateRef(accountId);
  const profile = dbAdmin.collection('profiles').doc(id);
  process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = accountId;
  t.after(async () => {
    delete process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
    await Promise.all([state.delete(), account.delete(), interLedgerCoverageRef(accountId).delete(),
      profile.delete(), dbAdmin.collection('users').doc(id).delete(), authAdmin.deleteUser(id)]);
  });
  await actor(id, { isDefaultAdmin: true, permissions: { financial: { view: true } } });
  await authAdmin.setCustomUserClaims(id, { profileId: id, sessionVersion: 0, isDefaultAdmin: true });
  const token = await signIn(id + '@example.test');
  const call = (bearer, extra = '') => GET(request('GET', '/api/financial/data?view=inter-statement-review' + extra, bearer),
    { params: Promise.resolve({}) });
  assert.equal((await call()).status, 401);
  assert.equal((await call(nobody)).status, 403);
  assert.equal((await call(admin)).status, 403);
  assert.equal((await call(token, '&path=transactions')).status, 400);
  await account.create({ workspaceId: 'coala' });
  assert.equal((await call(token)).status, 403);
  await readyInterLedgerIndex(accountId);
  const counts = { received: 2, inserted: 0, updated: 0, alreadyRegistered: 0, pendingReview: 2, failed: 0 };
  const at = Timestamp.now();
  const item = { token: 'a'.repeat(32), detail: 'account_missing', reason: 'invalid_ledger_pointer', seenInPreviousSample: true };
  await state.set({ accountId, provider: 'inter', activeAttempt: null, status: 'partial', lastAttemptAt: at,
    lastCounts: counts, reviewSample: { items: [item,item], unsampled: 0, salt: 'private' } });
  for (const path of ['integrationState', state.path]) {
    const generic = await GET(request('GET', '/api/financial/data?path=' + encodeURIComponent(path), token),
      { params: Promise.resolve({}) });
    assert.equal(generic.status, 403);
    assert.doesNotMatch(JSON.stringify(await generic.json()), /private|reviewSample|aaaaaaaa/);
  }
  const before = (await state.get()).data();
  const response = await call(token);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const exposed = { reference: 1, detail: 'account_missing', repeated: true };
  assert.deepEqual(await response.json(), { available: true, status: 'partial', startedAt: at.toDate().toISOString(),
    pending: 2, items: [exposed,exposed], unsampled: 0 });
  assert.deepEqual((await state.get()).data(), before);
  const conflict = { ...item, detail: "events_distinct_pointers", reason: "multiple_bank_events" };
  await state.update({ "reviewSample.items": [conflict, item] });
  const oldItem = { ...exposed, detail: conflict.detail };
  assert.deepEqual((await (await call(token)).json()).items, [oldItem, exposed]);
  assert.deepEqual((await (await call(token, '&conflicts=counts')).json()).items, [{ ...oldItem, conflict: null }, exposed]);
  assert.equal((await call(token, '&conflicts=counts&path=transactions')).status, 400);
  assert.equal((await call(token, '&conflicts=counts&conflicts=counts')).status, 400);
  assert.equal((await call(token, '&conflicts=unknown')).status, 400);
  assert.equal((await call(nobody, '&conflicts=counts')).status, 403);
  await state.update({ lastCounts: { ...counts, pendingReview: 0 }, reviewSample: null,
    lastDiagnostic: { reason: 'count_mismatch' } });
  assert.deepEqual(await (await call(token)).json(), { available: false });
  await state.update({ lastDiagnostic: null });
  assert.deepEqual(await (await call(token)).json(), { available: false });
  await state.update({ 'lastCounts.alreadyRegistered': 2, status: 'updated' });
  assert.deepEqual(await (await call(token)).json(), { available: true, status: 'updated', startedAt: at.toDate().toISOString(),
    pending: 0, items: [], unsampled: 0 });
  await state.set(before);
  await state.update({ lastAttemptAt: Timestamp.fromMillis(1) });
  assert.deepEqual(await (await call(token)).json(), { available: false });
  await state.update({ lastAttemptAt: at, 'reviewSample.items': [{...item, detail: 'not-allowed'},item] });
  assert.deepEqual(await (await call(token)).json(), { available: false });
  await state.update({ activeAttempt: { id: 'active' }, 'reviewSample.items': [item,item] });
  assert.deepEqual(await (await call(token)).json(), { available: false });
  await account.update({ workspaceId: 'other' });
  assert.equal((await call(token)).status, 403);
  await account.update({ workspaceId: 'coala' });
  await profile.update({ isDefaultAdmin: false });
  assert.equal((await call(token)).status, 403);
  await dbAdmin.collection('users').doc(id).update({ profileId: null });
  await authAdmin.setCustomUserClaims(id, { sessionVersion: 0, isDefaultAdmin: true });
  const legacy = await signIn(id + '@example.test');
  assert.equal((await call(legacy)).status, 403);
});
