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
  admin = await actor('portal-routes-admin', { isDefaultAdmin: true });
  nobody = await actor('portal-routes-nobody', {});
});
test.after(async () => { await Promise.all(['portal-routes-admin', 'portal-routes-nobody'].map((uid) => authAdmin.deleteUser(uid).catch(() => {}))); });



const operations = [
  ["POST", "/api/integrations/bizneo/push-schedule"],
  ["GET", "/api/integrations/bizneo/shift-templates"],
  ["GET", "/api/integrations/bizneo/sync-taxons"],
  ["GET", "/api/integrations/bizneo/sync-users"],
  ["GET", "/api/integrations/pdvlegal/sync"],
  ["GET", "/api/public/bio"],
  ["POST", "/api/public/bio/analytics"],
  ["GET", "/api/public/bio/media/[id]"],
  ["GET", "/api/documents/generated/[id]/signature"],
  ["POST", "/api/documents/generated/[id]/signature"],
  ["GET", "/api/documents/templates/[id]"],
  ["PATCH", "/api/documents/templates/[id]"],
  ["PATCH", "/api/documents/templates/[id]/workflow"],
  ["GET", "/api/dp/natasha/shift-definitions"],
  ["GET", "/api/dp/natasha/team"],
  ["DELETE", "/api/dp/schedules/[scheduleId]/day-offs"],
  ["POST", "/api/dp/schedules/[scheduleId]/day-offs"],
  ["GET", "/api/dp/schedules/[scheduleId]/vacations"],
  ["GET", "/api/dp/vacations"],
  ["POST", "/api/dp/vacations"],
  ["GET", "/api/dp/vacations/[vacationId]/assets/[kind]"],
  ["GET", "/api/dp/vacations/[vacationId]/events"],
  ["GET", "/api/dp/vacations/[vacationId]/notice"],
  ["GET", "/api/dp/vacations/[vacationId]/receipt-documents/[documentId]"],
  ["GET", "/api/hr/accountant/[token]"],
  ["POST", "/api/hr/accountant/[token]"],
  ["GET", "/api/hr/aso/candidate/[token]"],
  ["POST", "/api/hr/aso/candidate/[token]"],
  ["GET", "/api/hr/aso/clinic/[token]"],
  ["POST", "/api/hr/aso/clinic/[token]"],
  ["GET", "/api/hr/openings/public"],
  ["POST", "/api/hr/probation/alerts"],
  ["GET", "/api/hr/public-stats"],
  ["GET", "/api/hr/termination-accountant/[token]"],
  ["POST", "/api/hr/termination-accountant/[token]"],
  ["GET", "/api/hr/termination-documents/[token]"],
  ["GET", "/api/hr/terminations"],
  ["POST", "/api/hr/terminations"],
  ["GET", "/api/hr/terminations/[id]"],
  ["PATCH", "/api/hr/terminations/[id]"],
  ["GET", "/api/hr/terminations/[id]/asset"],
  ["POST", "/api/hr/terminations/[id]/letter"],
  ["GET", "/api/hr/vacation-accountant/[token]"],
  ["POST", "/api/hr/vacation-accountant/[token]"],
  ["GET", "/api/profile-compliance"],
  ["POST", "/api/profile-compliance"],
  ["GET", "/api/profile-compliance/overview"],
  ["POST", "/api/rh/employee-profile/[employeeId]/image-voice-consent"],
  ["POST", "/api/ai/analyze-consumption"],
  ["POST", "/api/ai/analyze-goals"],
  ["POST", "/api/forms/scheduler"],
  ["GET", "/api/mercadorias"],
  ["GET", "/api/mercadorias/export"],
  ["POST", "/api/observability/client-errors"],
  ["GET", "/api/registry/cnpj/[cnpj]"],
  ["GET", "/api/settings/public-bio"],
  ["PUT", "/api/settings/public-bio"],
  ["POST", "/api/settings/public-bio/media"],
  ["GET", "/api/settings/public-bio/media/[id]"],
  ["GET", "/api/signage/asset/[...assetPath]"],
  ["POST", "/api/signage/upload"],
];
for (const [method, path] of operations) {
  test('contrato ' + method + ' ' + path, async () => {
    const handler = await import('../../src/app' + path + '/route.ts');
    const params = {};
    const url = path.replace(/\[(\w+)\]/g, (_, key) => (params[key] = 'a85-id')).replace('[...assetPath]', 'invalid/asset');
    if (path.includes('assetPath')) params.assetPath = ['invalid','asset'];
    const call = token => handler[method](request(method, url, token), { params: Promise.resolve(params) });
    const response = await call();
    const status = {
      '/api/public/bio':200, '/api/public/bio/analytics':403, '/api/public/bio/media/[id]':404,
      '/api/hr/openings/public':200, '/api/hr/public-stats':200, '/api/signage/asset/[...assetPath]':400,
      '/api/hr/probation/alerts':403, '/api/integrations/bizneo/sync-users':410,
    }[path] ?? (path.includes('[token]') ? 404 : 401);
    assert.equal(response.status, status);
    if (status === 401 && !/^\/api\/(hr\/terminations|profile-compliance$|rh\/|observability|signage)/.test(path)) {
      assert.equal((await call(nobody)).status,403);
    }
  });
}

test('portal da clínica confere finalidade, ambiente, expiração e unicidade',async () => {
  const {hashAsoToken} = await import('../../src/features/hr/aso/workflow.ts');
  const {hrDbAdmin} = await import('../../src/lib/firebase-rh-admin.ts');
  const {GET} = await import('../../src/app/api/hr/aso/clinic/[token]/route.ts');
  const token = 'synthetic-clinic';
  const call = () => GET(request('GET','/api/hr/aso/clinic/'+token), {params:Promise.resolve({token})});
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('synthetic-clinic');
  const second = ref.parent.doc('synthetic-second');
  const data = {workspaceId:'coala',asoClinicTokenHash:hashAsoToken(token),asoClinicTokenExpiresAt:'2098-10-10T00:00:00Z'};
  try {
    await ref.set({...data,workspaceId:'other'});
    assert.equal((await call()).status,404);
    await ref.set({...data,asoClinicTokenExpiresAt:'invalid'});
    assert.equal((await call()).status,410);
    await ref.set(data);
    await second.set(data);
    assert.equal((await call()).status,404);
    await second.delete();
    assert.equal((await call()).status,200);
  } finally { await ref.delete(); await second.delete(); }
});
