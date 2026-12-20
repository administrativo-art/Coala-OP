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
  admin = await actor('scope-routes-admin', { isDefaultAdmin: true });
  nobody = await actor('scope-routes-nobody', {});
});
test.after(async () => { await Promise.all(['scope-routes-admin', 'scope-routes-nobody'].map((uid) => authAdmin.deleteUser(uid).catch(() => {}))); });



const operations = [
  ['GET', '/api/integrations/instagram/feed'],
  ['GET', '/api/integrations/instagram/insights'],
  ['GET', '/api/integrations/instagram/media'],
  ['POST', '/api/integrations/instagram/media'],
  ['GET', '/api/integrations/instagram/media/[id]'],
  ['GET', '/api/integrations/instagram/media/folders'],
  ['POST', '/api/integrations/instagram/media/folders'],
  ['PATCH', '/api/integrations/instagram/media/folders/[id]'],
  ['DELETE', '/api/integrations/instagram/media/folders/[id]'],
  ['POST', '/api/integrations/instagram/media/move'],
  ['GET', '/api/integrations/instagram/posts'],
  ['POST', '/api/integrations/instagram/posts'],
  ['GET', '/api/integrations/instagram/posts/[id]'],
  ['PATCH', '/api/integrations/instagram/posts/[id]'],
  ['POST', '/api/integrations/instagram/posts/[id]/actions'],
  ['POST', '/api/integrations/instagram/posts/[id]/media'],
  ['GET', '/api/integrations/instagram/posts/[id]/media/[mediaId]'],
  ['GET', '/api/integrations/instagram/schedule'],
  ['POST', '/api/integrations/instagram/schedule'],
  ['PATCH', '/api/integrations/instagram/schedule/[id]'],
  ['DELETE', '/api/integrations/instagram/schedule/[id]'],
  ['GET', '/api/integrations/instagram/schedule/[id]/media/[index]'],
  ['GET', '/api/integrations/marketing/products'],
  ['POST', '/api/companies'],
  ['PUT', '/api/companies/[id]'],
  ['GET', '/api/companies/[id]/consultation-history'],
  ['GET', '/api/companies/cnpj/[cnpj]'],
  ['POST', '/api/companies/cnpj/[cnpj]/refresh'],
  ['GET', '/api/companies/document-signatories'],
  ['GET', '/api/documents/collective-agreements'],
  ['POST', '/api/documents/collective-agreements'],
  ['PATCH', '/api/documents/collective-agreements/[id]'],
  ['GET', '/api/documents/company'],
  ['POST', '/api/documents/company'],
  ['DELETE', '/api/documents/company'],
  ['POST', '/api/documents/company/access'],
  ['POST', '/api/documents/company/analyze'],
  ['POST', '/api/documents/generated/[id]'],
  ['PATCH', '/api/documents/generated/[id]'],
  ['DELETE', '/api/documents/generated/[id]'],
  ['GET', '/api/documents/generated/[id]/audit'],
  ['GET', '/api/documents/generator/templates'],
  ['GET', '/api/documents/templates'],
  ['POST', '/api/documents/templates'],
  ['GET', '/api/documents/templates/[id]/ai-plan'],
  ['POST', '/api/documents/templates/[id]/ai-plan'],
  ['PATCH', '/api/documents/templates/[id]/ai-plan'],
  ['POST', '/api/documents/templates/[id]/editable-version'],
  ['GET', '/api/documents/templates/[id]/editor'],
  ['POST', '/api/documents/templates/[id]/editor'],
  ['POST', '/api/documents/templates/[id]/file'],
  ['POST', '/api/documents/templates/[id]/integrity'],
  ['GET', '/api/documents/templates/[id]/preview'],
  ['GET', '/api/documents/templates/[id]/source'],
  ['GET', '/api/documents/templates/[id]/text'],
  ['POST', '/api/dp/unit-groups'],
  ['PATCH', '/api/dp/unit-groups/[groupId]'],
  ['DELETE', '/api/dp/unit-groups/[groupId]'],
  ['POST', '/api/dp/unit-organizations'],
  ['PATCH', '/api/dp/unit-organizations/[organizationId]'],
  ['DELETE', '/api/dp/unit-organizations/[organizationId]'],
  ['POST', '/api/dp/units'],
  ['PATCH', '/api/dp/units/[unitId]'],
  ['DELETE', '/api/dp/units/[unitId]'],
  ['GET', '/api/hr/aso-clinics'],
  ['POST', '/api/hr/aso-clinics'],
  ['GET', '/api/hr/bootstrap'],
  ['GET', '/api/hr/candidates/[id]/profile'],
  ['PATCH', '/api/hr/collaborators/[userId]/pdv-access'],
  ['DELETE', '/api/hr/collaborators/[userId]/pdv-access'],
  ['GET', '/api/hr/consents/image-voice/[employeeId]'],
  ['POST', '/api/hr/consents/image-voice/[employeeId]'],
  ['GET', '/api/hr/departments'],
  ['POST', '/api/hr/departments'],
  ['PATCH', '/api/hr/departments/[departmentId]'],
  ['POST', '/api/hr/employee-documents/analyze-upload'],
  ['GET', '/api/hr/employee-documents/batches'],
  ['POST', '/api/hr/employee-documents/cleanup'],
  ['PATCH', '/api/hr/employee-documents/item'],
  ['POST', '/api/hr/employee-documents/reanalyze'],
  ['GET', '/api/hr/functions'],
  ['POST', '/api/hr/functions'],
  ['GET', '/api/hr/integration-templates'],
  ['POST', '/api/hr/integration-templates'],
  ['GET', '/api/hr/integration-templates/[templateId]'],
  ['PATCH', '/api/hr/integration-templates/[templateId]'],
  ['DELETE', '/api/hr/integration-templates/[templateId]'],
  ['POST', '/api/hr/integration-templates/[templateId]/publish'],
  ['GET', '/api/hr/integration-templates/[templateId]/versions/[version]'],
  ['GET', '/api/hr/integrations/pdvlegal/catalog'],
  ['GET', '/api/hr/login-access/audit'],
  ['GET', '/api/hr/navigation'],
  ['GET', '/api/hr/onboarding/access-catalog'],
  ['GET', '/api/hr/openings'],
  ['POST', '/api/hr/openings'],
  ['PATCH', '/api/hr/openings/[id]'],
  ['DELETE', '/api/hr/openings/[id]'],
  ['GET', '/api/hr/recruitment/forms/talent-pool'],
  ['PATCH', '/api/hr/recruitment/forms/talent-pool'],
  ['POST', '/api/hr/roles/[roleId]/sync-profile'],
];
for (const [method, path] of operations) {
  test('autorização de equipe ' + method + ' ' + path, async () => {
    const handler = await import('../../src/app' + path + '/route.ts');
    const params = {};
    const url = path.replace(/\[(\w+)\]/g, (_, key) => (params[key] = 'a85-id'));
    const call = token => handler[method](request(method, url, token), { params: Promise.resolve(params) });
    assert.equal((await call()).status, 401);
    assert.equal((await call(nobody)).status, 403);
    if (path.includes('[')) {
      params[Object.keys(params)[0]] = 'invalid/reference';
      assert.equal((await call(admin)).status, 400);
    }
  });
}

test('RH com consulta lê funções sem alterar o catálogo', async () => {
  const token = await actor('a85-hr-view', { permissions: { dp: { view: true } } });
  const route = await import('../../src/app/api/hr/functions/route.ts');
  const ctx = { params: Promise.resolve({}) };
  assert.equal((await route.GET(request('GET', '/api/hr/functions', token), ctx)).status, 200);
  assert.equal((await route.POST(request('POST', '/api/hr/functions', token), ctx)).status, 403);
});

test('lista explícita do Instagram prevalece sobre administração e permite apenas conta selecionada', async () => {
  const env = process.env.INSTAGRAM_SCHEDULER_ALLOWED_EMAILS;
  process.env.INSTAGRAM_SCHEDULER_ALLOWED_EMAILS = 'scope-routes-nobody@example.test';
  try {
    const route = await import('../../src/app/api/integrations/instagram/posts/[id]/route.ts');
    const call = token => route.GET(request('GET', '/api/integrations/instagram/posts/absent', token), { params: Promise.resolve({ id: 'absent' }) });
    assert.equal((await call(admin)).status, 403);
    assert.equal((await call(nobody)).status, 404);
  } finally {
    if (env === undefined) delete process.env.INSTAGRAM_SCHEDULER_ALLOWED_EMAILS;
    else process.env.INSTAGRAM_SCHEDULER_ALLOWED_EMAILS = env;
  }
});

test('perfil administrativo não atravessa ambiente e gestão de RH não sincroniza privilégios', async () => {
  const other = await actor('scope-other', { isDefaultAdmin: true });
  await dbAdmin.collection('users').doc('scope-other').update({ workspaceId: 'other' });
  const hr = await actor('scope-hr-edit', { permissions: { dp: { collaborators: { edit: true } } } });
  const route = await import('../../src/app/api/hr/roles/[roleId]/sync-profile/route.ts');
  for (const token of [other, hr]) {
    const response = await route.POST(request('POST', '/api/hr/roles/test/sync-profile', token), { params: Promise.resolve({ roleId: 'test' }) });
    assert.equal(response.status, 403);
  }
});

test('referências de documentos de outro ambiente não devolvem dados nem disparam alteração', async () => {
  const generated = await import('../../src/app/api/documents/generated/[id]/route.ts');
  const access = await import('../../src/app/api/documents/company/access/route.ts');
  const record = dbAdmin.collection('generatedDocuments').doc('a85-other');
  const company = dbAdmin.collection('companyDocuments').doc('a85-other');
  const data = { workspaceId: 'other', title: 'privado', pdfStoragePath: 'synthetic' };
  try {
    await record.set(data);
    await company.set(data);
    for (const method of ['POST','PATCH','DELETE']) {
      const response = await generated[method](request(method, '/api/documents/generated/a85-other', admin, {}), { params: Promise.resolve({ id: record.id }) });
      assert.equal(response.status, 404, method);
      assert.doesNotMatch(await response.text(), /privado/);
    }
    const call = id => access.POST(request('POST', '/api/documents/company/access', admin, { id }), { params: Promise.resolve({}) });
    assert.equal((await call(company.id)).status, 404);
    assert.equal((await call('invalid/ref')).status, 400);
    assert.deepEqual((await company.get()).data(), data);
    assert.deepEqual((await record.get()).data(), data);
  } finally { await record.delete(); await company.delete(); }
});

test('assinaturas respeitam ambiente, sessão e formato da recusa', async (t) => {
  const route = await import('../../src/app/api/companies/document-signatories/route.ts');
  const call = token => route.GET(request('GET', '/api/companies/document-signatories', token), { params: Promise.resolve({}) });
  const outside = dbAdmin.collection('users').doc('signer-other');
  await outside.set({ workspaceId: 'other', isActive: true, email: 'outside@example.test' });
  try {
    const response = await call(admin);
    assert.equal(response.status, 200);
    const { options } = await response.json();
    assert.ok(options.some(item => item.id === 'scope-routes-admin'));
    assert.ok(!options.some(item => item.id === outside.id));
    const denied = await call(nobody);
    assert.equal(denied.status, 403);
    assert.equal(typeof (await denied.json()).error.message, 'string');
    const inactive = await actor('inactive-signer', { permissions:{registration:{entities:{edit:true}}} });
    assert.equal((await call(inactive)).status, 200);
    await dbAdmin.collection('users').doc('inactive-signer').update({ isActive: false });
    assert.equal((await call(inactive)).status, 403);
    assert.equal((await call()).status, 401);
    const {signatoryFailure} = await import('../../src/lib/signatory-response.ts');
    const mock = t.mock.method(authAdmin,'verifyIdToken',async () => {throw new Error('synthetic-internal-detail');});
    const failed = await call(admin);
    mock.mock.restore();
    assert.equal(failed.status,500);
    const payload = await failed.json();
    assert.doesNotMatch(JSON.stringify(payload), /synthetic-internal-detail/);
    assert.ok(payload.error.message);
    assert.equal(signatoryFailure(payload),payload.error.message);
    assert.equal(signatoryFailure({error:'Controle'}),'Controle');
    assert.equal(signatoryFailure({}),'Falha ao listar responsáveis.');
  } finally { await outside.delete(); }
});

test('sincronização autorizada preserva ambiente e versão da sessão e ignora usuário externo', async () => {
  const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
  const { POST } = await import('../../src/app/api/hr/roles/[roleId]/sync-profile/route.ts');
  const role = hrDbAdmin.collection('jobRoles').doc('profile-sync-role');
  const profile = dbAdmin.collection('profiles').doc('profile-sync-target');
  await role.set({ workspaceId: 'coala', defaultProfileId: profile.id });
  await profile.set({ workspaceId: 'coala', isDefaultAdmin: false });
  for (const [uid, workspaceId] of [['sync-local','coala'],['sync-other','other']]) {
    await actor(uid);
    await authAdmin.setCustomUserClaims(uid, { workspaceId, profileId: uid, sessionVersion: 4 });
    await dbAdmin.collection('users').doc(uid).update({ workspaceId, jobRoleId: role.id });
  }
  const response = await POST(request('POST', '/api/hr/roles/' + role.id + '/sync-profile', admin), { params: Promise.resolve({ roleId: role.id }) });
  assert.equal(response.status, 200);
  assert.deepEqual((await authAdmin.getUser('sync-local')).customClaims, { workspaceId: 'coala', sessionVersion: 4, profileId: profile.id, isDefaultAdmin: false });
  assert.equal((await authAdmin.getUser('sync-other')).customClaims.profileId, 'sync-other');
  assert.equal((await dbAdmin.collection('users').doc('sync-other').get()).get('profileId'), 'sync-other');
});
