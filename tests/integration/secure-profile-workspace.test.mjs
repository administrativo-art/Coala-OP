import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';
assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
process.env.NEXT_PUBLIC_WORKSPACE_ID = process.env.WORKSPACE_ID = "secondary";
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
  await authAdmin.setCustomUserClaims(uid, { workspaceId:'secondary', profileId: uid, sessionVersion: 0 });
  await Promise.all([
    dbAdmin.collection('profiles').doc(uid).set({ workspaceId:'secondary', isDefaultAdmin, permissions }),
    dbAdmin.collection('users').doc(uid).set({ workspaceId:'secondary', username: `Ator ${uid}`, email, profileId: uid, isActive: true, sessionVersion: 0,
      profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  return signIn(email);
}
const request = (method, path, token, body) => new NextRequest(`http://localhost${path}`, {
  method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
});

test('segundo ambiente permite nova sessão na rota protegida após sincronizar perfil',async () => {
  const {hrDbAdmin} = await import('../../src/lib/firebase-rh-admin.ts');
  const {POST} = await import('../../src/app/api/hr/roles/[roleId]/sync-profile/route.ts');
  const {GET} = await import('../../src/app/api/companies/document-signatories/route.ts');
  const admin = await actor('secondary-admin',{isDefaultAdmin:true});
  const old = await actor('secondary-target');
  const call = token => GET(request('GET','/api/companies/document-signatories',token),{params:Promise.resolve({})});
  assert.equal((await call(old)).status,403);
  const role = hrDbAdmin.collection('jobRoles').doc('secondary-role');
  await role.set({workspaceId:'secondary',defaultProfileId:'secondary-profile'});
  await dbAdmin.collection('profiles').doc('secondary-profile').set({workspaceId:'secondary',permissions:{registration:{entities:{edit:true}}}});
  await dbAdmin.collection('users').doc('secondary-target').update({jobRoleId:role.id});
  const response = await POST(request('POST','/api/hr/roles/'+role.id+'/sync-profile',admin),{params:Promise.resolve({roleId:role.id})});
  assert.equal(response.status,200);
  const token = await signIn('secondary-target@example.test');
  const claims = await authAdmin.verifyIdToken(token);
  assert.equal(claims.workspaceId,'secondary');
  assert.equal(claims.profileId,'secondary-profile');
  assert.equal((await call(token)).status,200);
});

test('fatura importada em ambiente secundário, sem unidade no cabeçalho, usa conta, centro e despesas', async () => {
  const { financialDbAdmin: db } = await import('../../src/lib/firebase-financial-admin.ts');
  const {prepareVersionedCardStatementPreview: prepare,cardStatementDocumentId} = await import('../../src/features/financial/card-statement-import-versioning.server.ts');
  const {buildCardStatementImportFingerprint: fingerprint} = await import('../../src/features/financial/lib/card-statement-import.ts');
  const {POST:apply} = await import('../../src/app/api/financial/card-statements/import/route.ts');
  const {POST} = await import('../../src/app/api/financial/card-statements/[statementId]/reconcile/route.ts');
  const admin = await actor('secondary-card-admin',{isDefaultAdmin:true});
  const operator = await actor('secondary-card-operator',{permissions:{financial:{cardStatements:{reconcile:true}}}});
  await dbAdmin.collection('users').doc('secondary-card-operator').update({assignedKioskIds:['unit-a']});
  const local = {workspaceId:'secondary'};
  const account = db.collection('bankAccounts').doc('secondary-card-account');
  const center = db.collection('resultCenters').doc('secondary-card-center');
  const debit = db.collection('transactions').doc('secondary-card-debit');
  await account.set({...local,resultCenterId:center.id});
  await center.set({...local,unitIds:['unit-a']});
  await debit.set({...local,accountId:account.id,direction:'out',amount:-50});
  const params = {accountId:account.id,accountName:'Sintética',paymentMethodId:'card',paymentMethodLabel:'Cartão',monthKey:'2026-10',
    statementKey:account.id+':card:2026-10',fileName:'synthetic.csv'};
  const bill = db.collection('cardStatements').doc(cardStatementDocumentId(params.statementKey));
  const line = {id:'synthetic-line',sourceReference:'item',date:'2026-10-02',description:'teste',supplier:'teste',amount:50,
    installmentNumber:null,installmentTotal:null,confidence:'high',reviewNotes:[]};
  line.fingerprint = fingerprint(line,params);
  const details = {closingDate:'2026-10-25',dueDate:'2026-10-30',officialTotal:50,
    analysis:{status:'ready',summary:'',detectedFormat:'csv',excludedCount:0,promptVersion:'1',schemaVersion:'1'}};
  const input = {...params,contentType:'text/csv',buffer:Buffer.from('synthetic,50'),actorId:'secondary-card-admin',
    preview:{...details,transactions:[line],excludedEntries:[]}};
  await bill.set({workspaceId:'other'});
  await assert.rejects(prepare(input),/IMPORT_PREVIEW_NOT_FOUND/);
  assert.deepEqual((await bill.get()).data(),{workspaceId:'other'});
  await bill.delete();
  const {revision:{importId,fileSha256}} = await prepare(input);
  assert.equal((await bill.get()).get('workspaceId'),'secondary');
  assert.equal((await bill.collection('imports').doc(importId).get()).get('workspaceId'),'secondary');
  const response = await apply(request('POST','/api/financial/card-statements/import',admin,
    {...params,...details,importId,fileSha256,revisionAction:'none',lines:[{...line,resolution:{mode:'create'}}]}));
  assert.ok(response.ok,await response.text());
  const statement = (await bill.get()).data();
  assert.equal(statement.unitId,undefined);
  const expense = db.collection('expenses').doc(statement.allocations[0].expenseId);
  assert.equal((await expense.get()).get('workspaceId'),'secondary');
  await bill.update({status:'closed'});
  const call = token => POST(request('POST','/api/financial/card-statements/'+bill.id+'/reconcile',token,{transactionId:debit.id}),{params:Promise.resolve({statementId:bill.id})});
  const state = () => Promise.all([bill,expense,debit].map(async ref=>(await ref.get()).data()));
  const before = await state();
  for (const patch of [{unitIds:[]},{unitIds:['unit-a','other']},{unitIds:['unit-a'],workspaceId:'other'}]) {
    await center.update(patch);
    assert.equal((await call(operator)).status,404);
    assert.deepEqual(await state(),before);
  }
  await center.set({...local,unitIds:['unit-a']});
  assert.equal((await call(operator)).status,201);
  assert.ok((await call(admin)).ok);
});

test('administrador secundário não herda fatura legada sem ambiente por prévia, cache ou conciliação', async () => {
  const {verifyLegacyCardWorkspace} = await import('../helpers/legacy-card-workspace.mjs');
  const token = await actor('legacy-other-admin',{isDefaultAdmin:true});
  await verifyLegacyCardWorkspace({request,token,original:false});
});
