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
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const receiptPayment = await import('../../src/app/api/documents/generated/[id]/payment/route.ts');
const payments = await import('../../src/app/api/financial/payment-requests/route.ts');
const submit = await import('../../src/app/api/financial/payment-requests/[id]/submit/route.ts');
const roles = await import('../../src/app/api/hr/roles/route.ts');
const role = await import('../../src/app/api/hr/roles/[roleId]/route.ts');
const bootstrap = await import('../../src/app/api/client/bootstrap/route.ts');
const publicOnboarding = await import('../../src/app/api/hr/onboarding/public/[token]/route.ts');
const accountant = await import('../../src/app/api/hr/onboarding/[id]/accountant-workflow/route.ts');
const signatures = await import('../../src/app/api/hr/onboarding/[id]/signature-documents/route.ts');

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
const none = { params: Promise.resolve({}) };
const payload = async (response) => response.json();

let admin; let nobody;
test.before(async () => {
  admin = await actor('routes-admin', { isDefaultAdmin: true });
  nobody = await actor('routes-nobody', {});
});
test.after(async () => { await Promise.all(['routes-admin', 'routes-nobody'].map((uid) => authAdmin.deleteUser(uid).catch(() => {}))); });

test('solicitações de pagamento: 401, 403, validação, origem protegida e leitura sem cache', { timeout: 120_000 }, async () => {
  const path = '/api/financial/payment-requests';
  const body = { sourceType: 'salary', sourceId: 'origem-sintetica', beneficiaryReference: { sourceType: 'employee', sourceId: 'pessoa-sintetica' }, amount: 10, description: 'Pagamento sintético' };
  assert.equal((await payments.GET(request('GET', path), none)).status, 401);
  assert.equal((await payments.POST(request('POST', path, null, body), none)).status, 401);
  const forbidden = await payments.GET(request('GET', path, nobody), none);
  assert.equal(forbidden.status, 403);
  assert.equal((await payload(forbidden)).error.message, 'Sem permissão para visualizar solicitações de pagamento.');
  // Quem não tem permissão não recebe retorno da validação.
  assert.equal((await payments.POST(request('POST', path, nobody, {}), none)).status, 403);
  const invalid = await payments.POST(request('POST', path, admin, { ...body, amount: -1 }), none);
  assert.equal(invalid.status, 400);
  assert.match((await payload(invalid)).error.message, /amount/);
  assert.equal((await payments.POST(request('POST', path, admin, 'isto não é json'), none)).status, 400);
  const protectedSource = await payments.POST(request('POST', path, admin, { ...body, sourceType: 'vacation' }), none);
  assert.equal(protectedSource.status, 403);
  assert.equal((await payload(protectedSource)).error.message, 'Este pagamento só pode ser criado pelo fluxo protegido.');
  const list = await payments.GET(request('GET', path, admin), none);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  const listed = await payload(list);
  assert.ok(Array.isArray(listed.requests));
  assert.equal(listed.submissionAvailable, false);
});

test('envio ao banco: 401, 403 e bloqueio fora do ambiente publicado, sem chamar o banco', { timeout: 120_000 }, async () => {
  const path = '/api/financial/payment-requests/inexistente/submit';
  const context = { params: Promise.resolve({ id: 'inexistente' }) };
  assert.equal((await submit.POST(request('POST', path), context)).status, 401);
  assert.equal((await submit.POST(request('POST', path, nobody), context)).status, 403);
  assert.equal((await submit.POST(request('POST', path, admin), context)).status, 404);
  const { paymentRequestRef } = await import('../../src/features/financial/payment-requests/repository.server.ts');
  const ref = paymentRequestRef('routes-synthetic-submit');
  await ref.set({ workspaceId: 'coala', status: 'pending' });
  try {
    const unavailable = await submit.POST(request('POST', path.replace('inexistente', ref.id), admin),
      { params: Promise.resolve({ id: ref.id }) });
    assert.equal(unavailable.status, 409);
    assert.equal((await payload(unavailable)).error.code, 'PAYMENT_SUBMISSION_ENVIRONMENT_UNAVAILABLE');
  } finally {
    await ref.delete();
  }
});

test('cargos: permissão, regras de negócio, gravação e alteração', { timeout: 120_000 }, async () => {
  const profileId = 'routes-job-role-profile';
  await dbAdmin.collection('profiles').doc(profileId).set({ permissions: {} });
  assert.equal((await roles.GET(request('GET', '/api/hr/roles'), none)).status, 401);
  const forbidden = await roles.GET(request('GET', '/api/hr/roles', nobody), none);
  assert.equal(forbidden.status, 403);
  assert.match((await payload(forbidden)).error.message, /^Sem permissão/);
  assert.equal((await roles.POST(request('POST', '/api/hr/roles', nobody, {}), none)).status, 403);
  assert.equal((await roles.POST(request('POST', '/api/hr/roles', admin, {}), none)).status, 400);

  const noProfile = await roles.POST(request('POST', '/api/hr/roles', admin, { name: 'Cargo sintético' }), none);
  assert.equal(noProfile.status, 400);
  assert.equal((await payload(noProfile)).error.message, 'Todo cargo ativo deve possuir um perfil de acesso padrão.');

  const created = await roles.POST(request('POST', '/api/hr/roles', admin, { name: 'Cargo sintético', defaultProfileId: profileId }), none);
  const createdBody = await payload(created);
  assert.equal(created.status, 201, JSON.stringify(createdBody));
  const roleId = createdBody.role.id;
  assert.equal((await hrDbAdmin.collection('jobRoles').doc(roleId).get()).get('name'), 'Cargo sintético');
  assert.ok((await payload(await roles.GET(request('GET', '/api/hr/roles', admin), none))).roles.some((item) => item.id === roleId));

  const patch = (id, token, body) => role.PATCH(request('PATCH', `/api/hr/roles/${id}`, token, body), { params: Promise.resolve({ roleId: id }) });
  assert.equal((await patch(roleId, null, { name: 'Outro' })).status, 401);
  assert.equal((await patch(roleId, nobody, { name: 'Outro' })).status, 403);
  assert.equal((await patch('nao-existe', admin, { name: 'Outro nome' })).status, 404);
  const selfParent = await patch(roleId, admin, { parentId: roleId });
  assert.equal((await payload(selfParent)).error.message, 'Um cargo não pode ser pai dele mesmo.');
  const updated = await patch(roleId, admin, { name: 'Cargo sintético revisado', defaultProfileId: profileId });
  assert.equal(updated.status, 200, JSON.stringify(await updated.clone().json()));
  assert.equal((await hrDbAdmin.collection('jobRoles').doc(roleId).get()).get('name'), 'Cargo sintético revisado');
  await hrDbAdmin.collection('jobRoles').doc(roleId).delete();
});

test('carregamento inicial: 401, entrada, filtro por permissão e cadastro incompleto só com currentUser', { timeout: 120_000 }, async () => {
  const call = (query, token) => bootstrap.GET(request('GET', `/api/client/bootstrap${query}`, token), none);
  const anonymous = await call('?collections=currentUser');
  assert.equal(anonymous.status, 401);
  assert.equal((await payload(anonymous)).error.message, 'Não autorizado.');
  const empty = await call('', nobody);
  assert.equal(empty.status, 400);
  assert.equal((await payload(empty)).error.message, 'Informe ao menos uma coleção.');
  assert.equal((await call('?collections=segredos', nobody)).status, 404);

  const restricted = await payload(await call('?collections=currentUser,users,lots,goals', nobody));
  assert.equal(restricted.currentUser.id, 'routes-nobody');
  assert.deepEqual(restricted.users.map((item) => item.id), ['routes-nobody']);
  assert.deepEqual(restricted.lots, []);
  assert.deepEqual(restricted.goalPeriods, []);
  const full = await payload(await call('?collections=users', admin));
  assert.ok(full.users.length >= 2);

  await dbAdmin.collection('users').doc('routes-nobody').update({ profileCompliance: { status: 'pending', policyVersion: 1 } });
  try {
    assert.equal((await call('?collections=currentUser', nobody)).status, 200);
    assert.equal((await call('?collections=currentUser,users', nobody)).status, 403);
  } finally {
    await dbAdmin.collection('users').doc('routes-nobody').update({ profileCompliance: { status: 'complete', policyVersion: 1 } });
  }
});

test('documentos de admissão: permissão por tipo de ação, validações, não encontrado e regra de negócio', { timeout: 180_000 }, async () => {
  const id = 'routes-onboarding-signatures';
  const parent = hrDbAdmin.collection('onboardingProcesses').doc(id);
  const context = { params: Promise.resolve({ id }) };
  const base = `/api/hr/onboarding/${id}/signature-documents`;
  const get = (query, token) => signatures.GET(request('GET', `${base}${query}`, token), context);
  const act = (token, body) => signatures.POST(request('POST', base, token, body), context);
  const message = async (response) => (await payload(response)).error.message;
  // Cada ator tem só uma das permissões de formalização.
  const only = {};
  for (const [key, path] of Object.entries({ view: ['signatures', 'view'], send: ['signatures', 'send'], generate: ['documents', 'generate'], review: ['documents', 'review'] })) {
    only[key] = await actor(`routes-form-${key}`, { permissions: { hr: { formalization: { [path[0]]: { [path[1]]: true } } } } });
  }
  const required = { select: 'generate', generate: 'generate', preview_bundle: 'generate', set_family_salary_decision: 'generate', approve: 'review', request_changes: 'review',
    reconcile: 'view', prepare_positions: 'send', save_positions: 'send', send: 'send', add_company_signer: 'send', resend_participant: 'send', create_signature_link: 'send', replace_participant_email: 'send' };
  try {
    assert.equal((await get('', null)).status, 401);
    assert.equal((await act(null, { action: 'send' })).status, 401);
    assert.equal((await get('', nobody)).status, 403);
    for (const [action, needed] of Object.entries(required)) {
      for (const [key, token] of Object.entries(only)) {
        const { status } = await act(token, { action });
        // Quem pode enviar assinatura também pode consultá-la (regra do catálogo de permissões).
        if (key === needed || (needed === 'view' && key === 'send')) assert.notEqual(status, 403, `${action} com ${key}`);
        else assert.equal(status, 403, `${action} com ${key}`);
      }
    }
    assert.equal((await get('', admin)).status, 404);
    assert.equal((await act(admin, { action: 'preview_bundle' })).status, 404);
    await parent.set({ workspaceId: 'coala', unitId: 'a', status: 'pending' });
    const invalidPackage = await get('?package=zip', admin);
    assert.equal(invalidPackage.status, 400);
    assert.equal(await message(invalidPackage), 'Formato de pacote inválido.');
    const missingPackage = await get('?package=draft', admin);
    assert.equal(missingPackage.status, 404);
    assert.equal(await message(missingPackage), 'Pacote de assinatura não encontrado.');
    assert.equal((await get('?documentId=x&download=exe', admin)).status, 400);
    assert.equal((await get('?documentId=x&download=signed', admin)).status, 404);
    assert.equal(await message(await act(admin, { action: 'desconhecida' })), 'Ação inválida.');
    assert.equal(await message(await act(admin, { action: 'set_family_salary_decision' })), 'Informe a decisão sobre a concessão do salário-família.');
    assert.equal(await message(await act(admin, { action: 'send' })), 'A versão do pacote não foi informada corretamente.');
    assert.equal(await message(await act(admin, { action: 'resend_participant' })), 'Os dados da ação sobre o signatário são inválidos.');
    const badLayout = await act(admin, { action: 'save_positions' });
    assert.notEqual(badLayout.status, 403);
    await parent.update({ status: 'cancelled' });
    assert.equal((await get('', admin)).status, 409);
  } finally {
    await parent.delete();
    await Promise.all(Object.keys(only).map((key) => authAdmin.deleteUser(`routes-form-${key}`).catch(() => {})));
  }
});

test('página pública de admissão: link inválido, encerrado e vencido; armadilha, limite de tentativas e leitura válida', { timeout: 180_000 }, async () => {
  const processes = hrDbAdmin.collection('onboardingProcesses');
  const day = 86_400_000;
  const make = async (key, data) => { const ref = processes.doc(`routes-public-${key}`); await ref.set({ publicToken: `token-${key}`, candidateName: 'Pessoa Sintética', documents: [], createdAt: new Date().toISOString(), ...data }); return ref; };
  const future = new Date(Date.now() + 30 * day).toISOString();
  const past = new Date(Date.now() - day).toISOString();
  const refs = await Promise.all([
    make('open', { status: 'pending', publicTokenExpiresAt: future }),
    make('cancelled', { status: 'cancelled', publicTokenExpiresAt: future }),
    make('expired', { status: 'pending', publicTokenExpiresAt: past }),
  ]);
  const path = (token) => `/api/hr/onboarding/public/${token}`;
  const context = (token) => ({ params: Promise.resolve({ token }) });
  const get = (token) => publicOnboarding.GET(request('GET', path(token)), context(token));
  const post = (token, body, ip = '203.0.113.1') => {
    const req = request('POST', path(token), null, body);
    req.headers.set('x-forwarded-for', ip);
    return publicOnboarding.POST(req, context(token));
  };
  const message = async (response) => (await payload(response)).error.message;
  try {
    const unknown = await get('token-desconhecido');
    assert.equal(unknown.status, 404);
    assert.equal(await message(unknown), 'Onboarding não encontrado.');
    assert.match(unknown.headers.get('cache-control'), /no-store/);
    assert.equal((await get('token-cancelled')).status, 404);
    assert.equal((await post('token-cancelled', { answers: {} })).status, 403);
    const expired = await get('token-expired');
    assert.equal(expired.status, 410);
    assert.equal((await post('token-expired', { answers: {} })).status, 410);

    const open = await get('token-open');
    const opened = await payload(open);
    assert.equal(open.status, 200, JSON.stringify(opened));
    assert.match(open.headers.get('cache-control'), /no-store/);
    assert.equal(opened.candidateName, 'Pessoa Sintética');
    assert.ok(opened.privacyNotice);
    assert.equal((await refs[0].collection('audit').where('action', '==', 'PUBLIC_LINK_ACCESSED').get()).size, 1);

    assert.equal(await message(await post('token-open', 'isto não é json', '203.0.113.2')), 'Payload inválido.');
    assert.equal(await message(await post('token-open', { website: 'robô' }, '203.0.113.3')), 'Envio não aceito.');
    const incomplete = await post('token-open', { answers: {}, documents: {} }, '203.0.113.4');
    assert.equal(incomplete.status, 400);
    assert.ok(await message(incomplete));
    assert.equal((await refs[0].get()).get('publicFormSubmittedAt'), undefined);

    for (let attempt = 0; attempt < 8; attempt += 1) assert.notEqual((await post('token-open', { website: 'x' }, '203.0.113.9')).status, 429);
    const limited = await post('token-open', { website: 'x' }, '203.0.113.9');
    assert.equal(limited.status, 429);
    assert.equal(await message(limited), 'Muitas tentativas. Tente novamente em alguns minutos.');
  } finally {
    await Promise.all(refs.map((ref) => ref.delete()));
  }
});

function publicSubmission() {
  const processes = hrDbAdmin.collection('onboardingProcesses');
  const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const path = (token) => `/api/hr/onboarding/public/${token}`;
  const context = (token) => ({ params: Promise.resolve({ token }) });
  const read = async (token) => payload(await publicOnboarding.GET(request('GET', path(token)), context(token)));
  const submitForm = (token, body, ip) => {
    const req = request('POST', path(token), null, body);
    req.headers.set('x-forwarded-for', ip);
    return publicOnboarding.POST(req, context(token));
  };
  const upload = (documents, token) => Object.fromEntries(documents.map((item) => {
    const filePath = `hr/onboarding/${token}/${item.id}.pdf`;
    return [item.id, { fileUrl: `https://firebasestorage.googleapis.com/v0/b/${process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET}/o/${encodeURIComponent(filePath)}`, filePath, sha256: 'a'.repeat(64) }];
  }));
  const consents = (view) => ({
    privacyAcceptance: { noticeVersion: view.privacyNotice.version, noticeHash: view.privacyNotice.hash, acknowledged: true,
      allergyAcknowledged: true, allergyNoticeVersion: view.privacyNotice.allergyNoticeVersion, allergyNoticeHash: view.privacyNotice.allergyNoticeHash },
    imageVoiceConsent: { authorized: false, termVersion: view.imageVoiceConsentTerm.version, termHash: view.imageVoiceConsentTerm.hash, decisionChanged: true },
  });
  return { processes, future, read, submitForm, upload, consents };
}

test('página pública de admissão: envio PJ completo grava o aceite e avança a etapa', { timeout: 180_000 }, async () => {
  const { processes, future, read, submitForm, upload, consents } = publicSubmission();
  const pj = processes.doc('routes-public-submit-pj');
  await pj.set({ publicToken: 'token-submit-pj', candidateName: 'Representante Sintético', employmentRelationshipType: 'pj', status: 'pending', publicTokenExpiresAt: future, documents: [{ id: 'cnpj_card', label: 'CNPJ sintetico', required: true, status: 'pending' }],
    pjWorkflow: { currentStep: 'provider_registration', steps: { provider_registration: { status: 'active' }, registration_review: { status: 'pending' } } } });
  try {
    const pjView = await read('token-submit-pj');
    const pjAnswers = { companyAddress: 'Rua Sintética, 1', companyPhone: '(98) 3000-0000', representativeName: 'Representante Sintético',
      representativeCpf: '12345678909', representativeQualification: 'Sócio administrador', authoritySource: 'social_contract', bankMethod: 'pix',
      bankHolderName: 'Empresa Sintética', bankHolderDocument: '12345678000195', pixKey: 'chave-sintetica', pixKeyType: 'random', bankName: 'Banco', bankAgency: '1', bankAccount: '2', bankAccountType: 'checking',
      email: 'pj@example.test', dataAccuracyConfirmed: true, representationAuthorityConfirmed: true, invoiceAcknowledged: true };
    const tampered = upload(pjView.documents.filter(item => item.required), 'token-submit-pj');
    Object.values(tampered)[0].filePath = 'financial/private-proof.pdf';
    const denied = await submitForm('token-submit-pj', { answers: pjAnswers, documents: tampered, ...consents(pjView) }, '198.51.100.5');
    assert.equal(denied.status, 400);
    assert.equal((await payload(denied)).error.code, 'ONBOARDING_DOCUMENT_REFERENCE_INVALID');
    assert.equal((await pj.get()).get('publicFormSubmittedAt'), undefined);
    const pjSent = await submitForm('token-submit-pj', { answers: pjAnswers, documents: upload(pjView.documents.filter((item) => item.required), 'token-submit-pj'), ...consents(pjView) }, '198.51.100.2');
    const pjBody = await payload(pjSent);
    assert.equal(pjSent.status, 200, JSON.stringify(pjBody));
    const storedPj = (await pj.get()).data();
    assert.ok(storedPj.publicPrivacyAcceptance.lastProtocol);
    assert.equal(storedPj.pjWorkflow.currentStep, 'registration_review');
  } finally {
    await pj.delete();
  }
});

// Campos opcionais de análise ausentes não podem impedir a submissão.
test('página pública de admissão: envio CLT completo', { timeout: 180_000 }, async () => {
  const { processes, future, read, submitForm, upload, consents } = publicSubmission();
  const clt = processes.doc('routes-public-submit-clt');
  await clt.set({ publicToken: 'token-submit-clt', candidateName: 'Pessoa Sintética', status: 'pending', publicTokenExpiresAt: future, documents: [] });
  try {
    const cltView = await read('token-submit-clt');
    const answers = { fullName: 'Pessoa Sintética', cpf: '12345678909', maritalStatus: 'Solteiro(a)', hasChildren: 'no', ctpsNumber: '1234567', ctpsSeries: '8909',
      emergencyName: 'Contato Sintético', emergencyPhone: '(98) 99999-0000', emergencyRelation: 'Mãe/Pai', hasFoodRestriction: 'no' };
    const sent = await submitForm('token-submit-clt', { answers, documents: upload(cltView.documents, 'token-submit-clt'), ...consents(cltView) }, '198.51.100.1');
    const sentBody = await payload(sent);
    assert.equal(sent.status, 200, JSON.stringify(sentBody));
    assert.match(sent.headers.get('cache-control'), /no-store/);
    const stored = (await clt.get()).data();
    assert.ok(stored.publicFormSubmittedAt);
    assert.equal(stored.publicFormAnswers.cpf, '12345678909');
    assert.equal(stored.publicPrivacyAcceptance.acknowledged, true);
    assert.ok((await clt.collection('audit').get()).size >= 1);
  } finally {
    await clt.delete();
  }
});


test('pagamento do recibo: rota inicializa, rejeita campos extras e bloqueia envio sem Inter', async () => {
  const path = '/api/documents/generated/recibo-sintetico/payment';
  const context = { params: Promise.resolve({ id: 'recibo-sintetico' }) };
  assert.equal((await receiptPayment.POST(request('POST', path), context)).status, 401);
  assert.equal((await receiptPayment.POST(request('POST', path, nobody), context)).status, 403);
  assert.equal((await receiptPayment.POST(request('POST', path, admin, { amount: 10 }), context)).status, 400);
  assert.equal((await receiptPayment.POST(request('POST', path + '?amount=10', admin), context)).status, 400);
  const unavailable = await receiptPayment.POST(request('POST', path, admin), context);
  assert.equal(unavailable.status, 409);
  assert.equal((await payload(unavailable)).error.code, 'DOCUMENT_RECEIPT_PAYMENT_INTER_UNAVAILABLE');
});


test('payment creation preserves missing Pix and salary rule messages without a bank call', async () => {
  const employee = hrDbAdmin.collection('employees').doc('routes-no-pix-beneficiary');
  const { financialDbAdmin } = await import('../../src/lib/firebase-financial-admin.ts');
  const expense = financialDbAdmin.collection('expenses').doc('routes-salary-expense');
  await employee.set({ status: 'active' });
  await employee.collection('field_values').doc('employee.cpf').set({ value_text: '12345678909' });
  await expense.set({ workspaceId: 'coala', status: 'pending', provisionType: 'actual', payrollEarningType: 'salary', employeeId: employee.id, totalValue: 10, description: 'Synthetic salary' });
  const input = { sourceType: 'salary', sourceId: expense.id, expenseId: expense.id, beneficiaryReference: { sourceType: 'employee', sourceId: employee.id }, amount: 10, description: 'Synthetic salary', scheduledFor: '2099-01-01' };
  try {
    const noPix = await payments.POST(request('POST', '/api/financial/payment-requests', admin, input), none);
    assert.equal(noPix.status, 400);
    assert.match((await payload(noPix)).error.message, /Pix/);
    const wrongValue = await payments.POST(request('POST', '/api/financial/payment-requests', admin, { ...input, amount: 12 }), none);
    assert.equal(wrongValue.status, 400);
    assert.match((await payload(wrongValue)).error.message, /valor/i);
  } finally { await hrDbAdmin.recursiveDelete(employee); await expense.delete(); }
});


test('accountant methods enforce identity and permission before privileged files or effects', async () => {
  const path = '/api/hr/onboarding/synthetic/accountant-workflow';
  const context = { params: Promise.resolve({ id: 'synthetic' }) };
  for (const method of ['GET', 'POST', 'PATCH']) {
    assert.equal((await accountant[method](request(method, path), context)).status, 401);
    assert.equal((await accountant[method](request(method, path, nobody), context)).status, 403);
  }
});


test('P5: não entrega PDF anterior após troca ou retirada do documento protegido', async () => {
  const { getStorage } = await import('firebase-admin/storage');
  const { adminApp } = await import('../../src/lib/firebase-admin.ts');
  const { firebaseClientConfig } = await import('../../src/lib/firebase-client-config.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-p5-previous-protected-form');
  const context = { params: Promise.resolve({ id: ref.id }) };
  const path = '/api/hr/onboarding/' + ref.id + '/accountant-workflow?asset=form';
  const uid = 'routes-p5-previous-form-accountant';
  const token = await actor(uid, { permissions: { hr: { formalization: { accountant: { view: true }, sensitiveData: { view: true } } } } });
  await dbAdmin.collection('users').doc(uid).update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a'] });
  const storagePath = `hr/onboarding/${ref.id}/generated/accountant-forms/synthetic.pdf`;
  const file = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(storagePath);
  const originalDocument = { id: 'identity', status: 'approved', extractedFields: { maritalStatus: 'Solteiro(a)' } };
  try {
    await ref.set({
      workspaceId: 'coala', unitId: 'a',
      publicFormAnswers: { maritalStatus: 'Casado(a)' },
      accountantWorkflow: { latestFormId: 'synthetic', formData: { maritalStatus: 'Solteiro(a)' } },
      documents: [originalDocument],
    });
    await ref.collection('generatedDocuments').doc('synthetic').set({ storagePath, fileName: 'synthetic.pdf' });
    await file.save(Buffer.from('%PDF-1.4\nDADO-SINTETICO'));
    const current = await accountant.GET(request('GET', path, token), context);
    assert.equal(current.status, 200);
    assert.equal(current.headers.get('content-type'), 'application/pdf');
    assert.match(await current.text(), /DADO-SINTETICO/);

    for (const documents of [
      [{ id: 'replacement', status: 'approved', extractedFields: { maritalStatus: 'Divorciado(a)' } }],
      [],
    ]) {
      await ref.update({ documents });
      const stale = await accountant.GET(request('GET', path, token), context);
      assert.equal(stale.status, 409);
      assert.doesNotMatch(await stale.text(), /DADO-SINTETICO|Solteiro|Casado|Divorciado/);
    }
    await ref.update({ documents: [originalDocument], 'accountantWorkflow.latestFormRequiresRegeneration': true });
    const obsolete = await accountant.GET(request('GET', path, token), context);
    assert.equal(obsolete.status, 409);
    assert.doesNotMatch(await obsolete.text(), /DADO-SINTETICO/);
  } finally {
    await Promise.all([
      hrDbAdmin.recursiveDelete(ref),
      file.delete({ ignoreNotFound: true }),
      authAdmin.deleteUser(uid),
      dbAdmin.collection('users').doc(uid).delete(),
      dbAdmin.collection('profiles').doc(uid).delete(),
    ]);
  }
});

test('P5: geração recusa CNPJ e escolaridade ausentes mesmo com os demais campos preenchidos', async () => {
  const form = await import('../../src/app/api/hr/onboarding/[id]/accountant-form/route.tsx');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-p5-required-fields');
  const path = '/api/hr/onboarding/' + ref.id + '/accountant-form';
  const context = { params: Promise.resolve({ id: ref.id }) };
  await ref.set({
    workspaceId: 'coala', unitId: 'a', currentStage: 'accountant', status: 'accountant_pending',
    expectedAdmissionDate: '2027-01-04', monthlySalary: 1800,
    asoWorkflow: { asoDocument: { status: 'approved' } },
    publicFormAnswers: { ctpsNumber: '12345', ctpsSeries: '0001' },
    accountantWorkflow: { formData: {
      companyName: 'Empresa sintética', employeeName: 'Pessoa sintética', employeeCpf: '12345678909',
      maritalStatus: 'Solteiro(a)', jobFunction: 'Atendimento', probationContract: '30 dias',
      weeklyRest: 'Conforme escala', workSchedule: 'Escala sintética',
    } },
  });
  try {
    assert.equal((await form.POST(request('POST', path, nobody), context)).status, 403);
    const result = await form.POST(request('POST', path, admin), context);
    assert.equal(result.status, 409);
    const responseText = await result.text();
    assert.match(responseText, /CNPJ da empresa/);
    assert.match(responseText, /Escolaridade/);
    assert.doesNotMatch(responseText, /12345678909|Pessoa sintética/);
    assert.equal((await ref.collection('generatedDocuments').get()).size, 0);

    const save = (formData) => accountant.PATCH(request('PATCH', '/api/hr/onboarding/' + ref.id + '/accountant-workflow', admin, {
      action: 'set_form_data', formData,
    }), context);
    assert.equal((await save({ employerCnpj: '11.222.333/0001-81' })).status, 200);
    const stillMissing = await form.POST(request('POST', path, admin), context);
    assert.equal(stillMissing.status, 409);
    const stillMissingText = await stillMissing.text();
    assert.match(stillMissingText, /Escolaridade/);
    assert.doesNotMatch(stillMissingText, /CNPJ da empresa/);
    assert.equal((await ref.collection('generatedDocuments').get()).size, 0);

    assert.equal((await save({ educationLevel: 'Ensino médio' })).status, 200);
    await ref.update({
      'accountantWorkflow.formData.maritalStatus': null,
      documents: [{ id: 'identity', status: 'approved', required: false, extractedFields: { maritalStatus: 'Solteiro(a)' } }],
    });
    const generated = await form.POST(request('POST', path, admin), context);
    assert.equal(generated.status, 200);
    assert.equal(generated.headers.get('content-type'), 'application/pdf');
    assert.equal((await ref.collection('generatedDocuments').get()).size, 1);
    assert.equal((await ref.get()).data().accountantWorkflow.formData.maritalStatus, null);

    await ref.update({
      'publicFormAnswers.maritalStatus': 'Casado(a)',
      'accountantWorkflow.formData.maritalStatus': 'Solteiro(a)',
    });
    for (let generation = 0; generation < 2; generation++) {
      const regenerated = await form.POST(request('POST', path, admin), context);
      assert.equal(regenerated.status, 200);
      assert.equal((await ref.get()).data().accountantWorkflow.formData.maritalStatus, 'Solteiro(a)');
    }
    const accountantWithoutDocuments = await actor('routes-p5-accountant-without-docs', {
      permissions: { hr: { formalization: { accountant: { manage: true }, sensitiveData: { view: true } } } },
    });
    await dbAdmin.collection('users').doc('routes-p5-accountant-without-docs').update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a'] });
    for (const documents of [
      [{ id: 'new-identity', status: 'approved', required: false, extractedFields: { maritalStatus: 'Divorciado(a)' } }],
      [],
    ]) {
      await ref.update({ documents });
      const protectedForm = await form.POST(request('POST', path, accountantWithoutDocuments), context);
      assert.equal(protectedForm.status, 409);
      const reason = await protectedForm.text();
      assert.match(reason, /conferência do estado civil/);
      assert.doesNotMatch(reason, /Solteiro|Casado|Divorciado/);
    }
    assert.equal((await ref.collection('generatedDocuments').get()).size, 3);
  } finally {
    await hrDbAdmin.recursiveDelete(ref);
  }
});

test('admissão interna limita lista, cursor, detalhes, documentos e alterações à unidade e ao workspace', async () => {
  const routes = {
    '': await import('../../src/app/api/hr/onboarding/[id]/route.ts'),
    'aso-workflow': await import('../../src/app/api/hr/onboarding/[id]/aso-workflow/route.ts'),
    'integration': await import('../../src/app/api/hr/onboarding/[id]/integration/route.ts'),
    'probation': await import('../../src/app/api/hr/onboarding/[id]/probation/route.ts'),
    'training': await import('../../src/app/api/hr/onboarding/[id]/training/route.ts'),
    'pj-workflow': await import('../../src/app/api/hr/onboarding/[id]/pj-workflow/route.ts'),
    'aso-guide': await import('../../src/app/api/hr/onboarding/[id]/aso-guide/route.tsx'),
    'accountant-form': await import('../../src/app/api/hr/onboarding/[id]/accountant-form/route.tsx'),
    'accountant-workflow': accountant,
    'signature-documents': signatures,
  };
  const list = await import('../../src/app/api/hr/onboarding/route.ts');
  const uid = 'routes-scoped-hr';
  const token = await actor(uid, { permissions: { hr: { formalization: { view: true } } } });
  await dbAdmin.collection('users').doc(uid).update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a', 'c', 'd', 'e'] });
  const processes = hrDbAdmin.collection('onboardingProcesses');
  const data = { status: 'completed', createdAt: '2026-01-01', unitId: 'a', workspaceId: 'coala', candidateName: 'Sintético' };
  const refs = ['allowed', 'foreign', 'other', 'legacy'].map(key => processes.doc('a82-' + key));
  const [allowed, foreign, other, legacy] = refs;
  const base = '/api/hr/onboarding';
  const call = (ref, path, method, body) => routes[path][method](
    request(method, base + '/' + ref.id + '/' + path + (path === 'aso-workflow' ? '?view=workflow' : ''), token, body), { params: Promise.resolve({ id: ref.id }) });
  try {
    await allowed.set(data);
    await legacy.set({ unitId: 'a', status: 'completed', createdAt: '2026-01-02' });
    await foreign.set({ ...data, workspaceId: 'other', candidateName: 'PROTEGIDO' });
    await other.set({ ...data, unitId: 'b', candidateName: 'PROTEGIDO' });
    for (const ref of [foreign, other, legacy]) {
      const original = (await ref.get()).data();
      for (const [path, route] of Object.entries(routes)) {
        for (const method of ['GET', 'PATCH', 'POST']) {
          if (!route[method]) continue;
          const body = method === 'GET' ? undefined : path === 'pj-workflow' ? { action: 'approve_registration' }
            : !path ? { action: 'cancel' } : { action: path === 'signature-documents' ? 'send' : 'add', label: 'Treino' };
          const response = await call(ref, path, method, body);
          assert.equal(response.status, !path && method === 'PATCH' ? 403 : 404, method + ' ' + path);
          assert.doesNotMatch(await response.text(), /PROTEGIDO/);
        }
      }
      assert.deepEqual((await ref.get()).data(), original);
      const cursor = await list.GET(request('GET', base + '?scope=completed&cursorId=' + ref.id, token), none);
      assert.equal(cursor.status, 409);
    }
    for (const suffix of ['', '?scope=completed']) {
      const result = await list.GET(request('GET', base + suffix, token), none);
      assert.equal(result.status, 200);
      const page = await result.json();
      assert.deepEqual(page.processes.filter(p => p.id.startsWith('a82-')).map(p => p.id), [allowed.id]);
      assert.doesNotMatch(JSON.stringify(page), /PROTEGIDO|a82-foreign|a82-other/);
    }
    const activeA = processes.doc('a82-active-a');
    const activeE = processes.doc('a82-active-e');
    refs.push(activeA, activeE);
    await activeA.set({ ...data, status: 'active', currentStage: 'accountant' });
    const patch = await call(activeA, '', 'PATCH', { action: 'update_expected_admission_date', expectedAdmissionDate: '2027-02-01' });
    assert.equal(patch.status, 200);
    assert.equal((await activeA.get()).get('expectedAdmissionDate'), '2027-02-01');
    await activeE.set({ ...data, status: 'active', unitId: 'e' });
    const active = await (await list.GET(request('GET', base + '?scope=active', token), none)).json();
    assert.deepEqual(active.processes.filter(p => p.id.startsWith('a82-')).map(p => p.id), [activeE.id, activeA.id]);
    const after = await (await list.GET(request('GET', base + '?scope=active&cursorId=' + activeE.id, token), none)).json();
    assert.deepEqual(after.processes.filter(p => p.id.startsWith('a82-')).map(p => p.id), [activeA.id]);
    const batch = hrDbAdmin.batch();
    for (let i = 0; i < 43; i++) {
      const hidden = processes.doc('a82-hidden-' + i);
      refs.push(hidden);
      batch.set(hidden, { ...data, workspaceId: 'other', createdAt: '2026-02-01' });
    }
    await batch.commit();
    const paged = await (await list.GET(request('GET', base + '?scope=completed', token), none)).json();
    assert.deepEqual(paged.processes.filter(p => p.id.startsWith('a82-')).map(p => p.id), [allowed.id]);
    assert.equal(paged.pageInfo.completed.cursorId, allowed.id);
    assert.equal(paged.pageInfo.completed.hasMore, false);
    assert.equal((await call(allowed, '', 'GET')).status, 200);
    assert.equal((await call(allowed, 'aso-workflow', 'GET')).status, 200);
    assert.equal((await call(allowed, 'training', 'PATCH', { action: 'add', label: 'Treino' })).status, 200);
    assert.equal((await allowed.get()).get('trainingItems').length, 1);
  } finally {
    await Promise.all(refs.map(ref => ref.delete()));
    await authAdmin.deleteUser(uid);
  }
});

test('cadastro limita projeção, escrita comercial e inativação por perfil e workspace', async () => {
  const registry = await import('../../src/app/api/registry/[...path]/route.ts');
  const token = await actor('routes-buy', { permissions: { purchasing: { view: true }, pricing: { view: true, simulate: true } } });
  const editor = await actor('routes-editor', { permissions: { registration: { view: true, entities: { edit: true } } } });
  const call = (method, path, who, body) => registry[method](request(method, '/api/registry/' + path, who, body),
    { params: Promise.resolve({ path: path.split('/') }) });
  const refs = ['local', 'foreign', 'legacy', 'missing'].map(key => dbAdmin.collection('entities').doc('a82-' + key));
  const [local, foreign, legacy, missing] = refs;
  try {
    await local.set({ id: 'wrong', name: 'Local', workspaceId: 'coala', document: 'PROTEGIDO', secret: 'privado' });
    await foreign.set({ name: 'Fora', workspaceId: 'outro' });
    await legacy.set({ name: 'Legado' });
    const read = await call('GET', 'entities/' + local.id, token);
    assert.deepEqual(await read.json(), { id: local.id, name: 'Local' });
    const all = await (await call('GET', 'entities', admin)).json();
    assert.deepEqual(all.filter(row => row.id.startsWith('a82-')), [{ id: local.id, name: 'Local', document: 'PROTEGIDO' }]);
    for (const ref of [foreign, legacy, missing]) {
      const before = (await ref.get()).data();
      for (const method of ['GET', 'DELETE']) assert.equal((await call(method, 'entities/' + ref.id, admin)).status, 404);
      assert.deepEqual((await ref.get()).data(), before);
    }
    assert.equal((await call('GET', 'competitors', token)).status, 200);
    for (const resource of ['competitors', 'products', 'base-products', 'entities']) {
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        assert.equal((await call(method, resource + '/' + local.id, token, {})).status, 403, method + ' ' + resource);
      }
    }
    assert.equal((await call('POST', 'entities', admin, { name: 'X', workspaceId: 'other' })).status, 400);
    assert.equal((await call('PATCH', 'entities/' + local.id, admin, { workspaceId: 'other' })).status, 400);
    assert.equal((await call('PATCH', 'entities/' + local.id, editor, { status: 'inactive' })).status, 403);
    assert.equal((await local.get()).get('status'), undefined);
    for (const fields of [{ status: 'inactive' }, { inactivatedBy: 'fake' }, { inactivatedAt: 'fake' }]) {
      assert.equal((await call('POST', 'entities', admin, { name: 'X', ...fields })).status, 400);
    }
    const forged = { status: 'inactive', inactivatedAt: 'fake', inactivatedBy: 'fake' };
    assert.equal((await call('PATCH', 'entities/' + local.id, admin, forged)).status, 200);
    const inactive = (await local.get()).data();
    assert.equal(inactive.inactivatedBy, 'routes-admin');
    assert.ok(Number.isFinite(Date.parse(inactive.inactivatedAt)));
    assert.equal((await call('PATCH', 'entities/' + local.id, editor, { ...forged, name: 'Editada' })).status, 200);
    assert.equal((await local.get()).get('name'), 'Editada');
    assert.equal((await local.get()).get('inactivatedBy'), inactive.inactivatedBy);
    assert.equal((await call('DELETE', 'entities/' + local.id, admin)).status, 200);
    assert.equal((await local.get()).get('inactivatedAt'), inactive.inactivatedAt);
    await local.update({ status: 'active' });
    assert.equal((await call('DELETE', 'entities/' + local.id, admin)).status, 200);
    assert.equal((await local.get()).get('status'), 'inactive');
  } finally {
    await Promise.all(refs.map(ref => ref.delete()));
    await authAdmin.deleteUser('routes-buy');
    await authAdmin.deleteUser('routes-editor');
  }
});

test('PJ sem unidade exige acesso total e só bloqueia duplicidade no workspace autenticado', async () => {
  assert.ok(!process.env.RESEND_API_KEY);
  const processes = hrDbAdmin.collection('onboardingProcesses');
  const company = dbAdmin.collection('dp_units').doc('a82-company');
  const providerCnpj = '11222333000181';
  const data = { employmentRelationshipType: 'pj', providerCnpj, providerLegalName: 'Empresa sintética',
    candidateEmail: 'pj@example.test', employerUnitId: company.id, contractStartDate: '2027-02-01',
    termType: 'indefinite', monthlyValue: 100, paymentDay: 1, serviceItems: [{ front: 'Teste', deliverable: 'Simulação' }] };
  const list = await import('../../src/app/api/hr/onboarding/route.ts');
  const pj = await import('../../src/app/api/hr/onboarding/[id]/pj-workflow/route.ts');
  const base = '/api/hr/onboarding';
  const create = who => list.POST(request('POST', base, who, data), none);
  const limited = await actor('a82-unit-only', { permissions: { hr: { formalization: { view: true } } } });
  const user = dbAdmin.collection('users').doc('a82-unit-only');
  await user.update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a'] });
  const refs = [company, user, dbAdmin.collection('profiles').doc(user.id), processes.doc('a82-pj-other'), processes.doc('a82-pj-legacy')];
  try {
    await company.set({ name: 'Sintética', cnpj: '12345678000195' });
    await refs[3].set({ providerCnpj, workspaceId: 'other', status: 'active' });
    await refs[4].set({ providerCnpj, status: 'active' });
    assert.equal((await create(limited)).status, 403);
    const response = await create(admin);
    assert.equal(response.status, 201);
    const { process: created } = await response.json();
    refs.push(processes.doc(created.id));
    assert.equal(created.workspaceId, 'coala');
    assert.equal(created.unitId, undefined);
    const read = who => pj.GET(request('GET', base + '/' + created.id + '/pj-workflow', who), { params: Promise.resolve({ id: created.id }) });
    assert.equal((await read(limited)).status, 404);
    assert.equal((await read(admin)).status, 200);
    assert.equal((await create(admin)).status, 409);
  } finally {
    await Promise.all(refs.map(ref => ref.delete()));
    await authAdmin.deleteUser(user.id);
  }
});

test('visibilidade documental é consultável pelo RH editor e alterável apenas pela administração padrão', async () => {
  const visibility = await import('../../src/app/api/hr/employee-documents/visibility/route.ts');
  const path = '/api/hr/employee-documents/visibility';
  const call = (method, who, body) => visibility[method](request(method, path, who, body), none);
  const config = hrDbAdmin.collection('schema').doc('field_map');
  const audit = config.collection('audit');
  const users = ['a83-hr', 'a83-recruiter', 'a83-fields', 'a83-users'];
  const profiles = [{ dp: { collaborators: { edit: true } } }, { recruitment: { manage: true } },
    { dp: { settings: { manageFieldVisibility: true } } }, { settings: { manageUsers: true } }];
  const original = (await config.get()).data();
  const logs = await audit.get();
  const known = new Set(logs.docs.map(doc => doc.id));
  try {
    assert.equal((await call('GET', null)).status, 401);
    const allowed = await call('GET', admin);
    assert.equal(allowed.status, 200);
    const { documentVisibility } = await allowed.json();
    const input = { ...documentVisibility, categories: { ...documentVisibility.categories, admission: 'confidential' } };
    for (const [i, uid] of users.entries()) {
      const who = await actor(uid, { permissions: profiles[i] });
      const result = await call('GET', who);
      assert.equal(result.status, i === 0 ? 200 : 403, uid);
      if (i !== 0) assert.doesNotMatch(await result.text(), /documentVisibility|confidential/);
      assert.equal((await call('PUT', who, input)).status, 403, uid);
    }
    assert.equal((await call('PUT', admin, { categories: {} })).status, 400);
    assert.deepEqual((await config.get()).data(), original);
    assert.equal((await audit.get()).size, logs.size);
    assert.equal((await call('PUT', admin, input)).status, 200);
    const saved = await config.get();
    assert.equal(saved.get('document_visibility.categories.admission'), 'confidential');
    assert.equal(saved.get('updated_by'), 'routes-admin');
    const added = (await audit.get()).docs.filter(doc => !known.has(doc.id));
    assert.equal(added.length, 1);
    assert.equal(added[0].get('actorId'), 'routes-admin');
  } finally {
    if (original) await config.set(original); else await config.delete();
    for (const doc of (await audit.get()).docs) if (!known.has(doc.id)) await doc.ref.delete();
    for (const uid of users) {
      await authAdmin.deleteUser(uid).catch(() => {});
      await Promise.all(['users', 'profiles'].map(name => dbAdmin.collection(name).doc(uid).delete()));
    }
  }
});

test('Registry restringe detalhe, conclusão, cancelamento e níveis de estoque por unidade e ambiente', async () => {
  const registry = await import('../../src/app/api/registry/[...path]/route.ts');
  const who = 'a83-stock';
  const operator = await actor(who, { permissions: { stock: { view: true, stockCount: { view: true, perform: true } },
    registration: { baseProducts: { edit: true, add: true } } } });
  const user = dbAdmin.collection('users').doc(who);
  await user.update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a'] });
  const call = (method, path, token, body) => registry[method](request(method, '/api/registry/' + path, token, body),
    { params: Promise.resolve({ path: path.split('/') }) });
  const count = dbAdmin.collection('stockAuditSessions').doc('a83-session');
  const base = dbAdmin.collection('baseProducts').doc('a83-base');
  const countPath = 'stock-audit/' + count.id;
  const basePath = 'base-products/' + base.id;
  const session = { workspaceId: 'coala', kioskId: 'a', kioskName: 'Unidade A', status: 'pending_review', auditedBy: { userId: who, username: 'Teste' },
    startedAt: '2026-12-19', quantityContractVersion: 2, items: [], secret: 'PROTEGIDO' };
  const kioskA = dbAdmin.collection('kiosks').doc('a');
  const kioskB = dbAdmin.collection('kiosks').doc('b');
  const starter = await actor('a83-start', { permissions: { stock: { audit: { start: true } } } });
  try {
    await dbAdmin.collection('users').doc('a83-start').update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a'] });
    await kioskA.set({ workspaceId: 'coala' });
    await kioskB.set({ workspaceId: 'other' });
    for (const extra of [{ workspaceId: 'other' }, { kioskId: 'b' }, { workspaceId: null }]) {
      await count.set({ ...session, ...extra });
      const denied = await call('GET', countPath, operator);
      assert.equal(denied.status, 404);
      assert.doesNotMatch(await denied.text(), /PROTEGIDO/);
    }
    await count.set(session);
    const read = await call('GET', countPath, operator);
    assert.equal(read.status, 200);
    assert.doesNotMatch(await read.text(), /PROTEGIDO/);
    assert.equal((await call('PATCH', countPath, operator, { status: 'completed', quantityContractVersion: 2, measuredItems: [] })).status, 403);
    assert.equal((await call('DELETE', countPath, operator)).status, 403);
    assert.deepEqual((await count.get()).data(), session);
    const mobile = await import('../../src/features/stock-count/mobile-count.server.ts');
    const mobileActor = { decoded: { uid: who }, userDoc: { id: who, username: 'Teste', unitAccessScope: 'all' },
      workspace_id: 'coala', isDefaultAdmin: false, permissions: { app: { stockCount: { perform: true } } } };
    const previous = Array.from({ length: 201 }, (_, i) => dbAdmin.collection('kiosks').doc('0-a83-' + i));
    try {
      const batch = dbAdmin.batch();
      for (const ref of previous) batch.set(ref, { workspaceId: 'other' });
      await batch.commit();
      const context = await mobile.loadMobileCountContext(mobileActor);
      assert.ok(context.openSessions.some(s => s.id === count.id));
      assert.ok(context.units.some(u => u.id === 'a'));
      assert.ok(context.units.every(u => !u.id.startsWith('0-a83-')));
    } finally {
      const cleanup = dbAdmin.batch();
      for (const ref of previous) cleanup.delete(ref);
      await cleanup.commit();
    }
    await kioskA.update({ workspaceId: 'other' });
    await assert.rejects(mobile.startMobileCount({ kioskId: 'a' }, mobileActor), /indisponível/);
    assert.equal((await mobile.loadMobileCountContext(mobileActor)).openSessions.some(s => s.id === count.id), false);
    assert.deepEqual((await count.get()).data(), session);
    await kioskA.update({ workspaceId: 'coala' });
    const { buildCountItemsFromSources } = await import('../../src/features/stock-count/session-builder.server.ts');
    const items = buildCountItemsFromSources([{ id: 'lot', kioskId: 'a', productId: 'p', lotNumber: 'BATCH',
      expiryDate: '', quantity: 3, cost: 10 }], new Map([['p', { id: 'p', baseName: 'Produto', brand: 'TEST',
      packageType: 'Bag', packageSize: 5, unit: 'L', category: 'Volume', defaultCountingUnit: 'package' }]]), new Map());
    await count.set({ ...session, items, auditedBy: { userId: 'a83-start', username: 'Teste' } });
    const beforeInvalid = (await count.get()).data();
    const missingCount = await call('PATCH', countPath, starter, { quantityContractVersion: 2,
      measuredItems: [{ lotId: items[0].lotId }] });
    assert.equal(missingCount.status, 409);
    assert.match((await missingCount.json()).error, /measuredItems/);
    assert.deepEqual((await count.get()).data(), beforeInvalid);
    const invalidCount = await call('PATCH', countPath, starter, { quantityContractVersion: 2, status: 'pending_review',
      measuredItems: [{ lotId: items[0].lotId, counted: { finalValueInCountUnit: -1, exits: [], entries: [] } }] });
    assert.equal(invalidCount.status, 409);
    assert.match((await invalidCount.json()).error, /item 1.*Revise/);
    assert.deepEqual((await count.get()).data(), beforeInvalid);
    const unknownField = await call('PATCH', countPath, starter, { quantityContractVersion: 2, status: 'pending_review',
      measuredItems: [{ lotId: items[0].lotId, counted: { finalValueInCountUnit: 1, exits: [], entries: [
        { id:'one', reason:'ok', valueInCountUnit:1, syntheticUnknownKey:true },
      ] } }] });
    assert.equal(unknownField.status, 409);
    const message = (await unknownField.json()).error;
    assert.match(message, /item 1.*entradas.*Revise/);
    assert.doesNotMatch(message, /syntheticUnknownKey/);
    assert.deepEqual((await count.get()).data(), beforeInvalid);
    await count.update({ quantityContractVersion: 1 });
    const beforeLegacy = (await count.get()).data();
    const legacyCount = await call('PATCH', countPath, starter, { quantityContractVersion: 2, status: 'pending_review',
      measuredItems: [{ lotId: items[0].lotId, counted: { finalValueInCountUnit: 3, exits: [], entries: [] } }] });
    assert.equal(legacyCount.status, 409);
    assert.match((await legacyCount.json()).error, /reinicie explicitamente/);
    assert.deepEqual((await count.get()).data(), beforeLegacy);
    await count.set({ ...session, items, auditedBy: { userId: 'a83-start', username: 'Teste' } });
    const draft = await call('PATCH', countPath, starter, { quantityContractVersion: 2, status: 'pending_review',
      measuredItems: [{ lotId: items[0].lotId, counted: { finalValueInCountUnit: 3, exits: [], entries: [] } }] });
    assert.equal(draft.status, 200, await draft.text());
    assert.equal((await count.get()).get('status'), 'pending_review');
    const levels = { a: { min: 1 }, b: { min: 99 } };
    const product = { name: 'Teste', workspaceId: 'coala', stockLevels: levels, replenishmentPreview: levels };
    await base.set(product);
    const detail = await (await call('GET', basePath, operator)).json();
    assert.deepEqual(detail.stockLevels, { a: levels.a });
    assert.deepEqual((await (await call('GET', basePath, admin)).json()).stockLevels, detail.stockLevels);
    assert.equal((await call('PATCH', basePath, admin, { stockLevels: { b: { min: 2 } } })).status, 400);
    assert.deepEqual(detail.replenishmentPreview, { a: levels.a });
    const list = await (await call('GET', 'base-products', operator)).json();
    assert.deepEqual(list.find(doc => doc.id === base.id).stockLevels, detail.stockLevels);
    assert.equal((await call('POST', 'base-products', operator, { name: 'X' })).status, 403);
    const created = await call('POST', 'base-products', admin, { name: 'Teste A83', stockLevels: { a: levels.a } });
    assert.equal(created.status, 201);
    const receipt = await created.json();
    const createdRef = dbAdmin.collection('baseProducts').doc(receipt.id);
    try {
      assert.equal(receipt.recalculation, undefined);
      assert.equal((await createdRef.get()).get('workspaceId'), 'coala');
      assert.equal((await createdRef.get()).get('stockLevels.b'), undefined);
    } finally {
      await createdRef.delete();
    }
    assert.equal((await call('PATCH', basePath, operator, { stockLevels: { a: { min: 2 } } })).status, 403);
    assert.equal((await call('PATCH', basePath, operator, { 'stockLevels.b.min': 2 })).status, 400);
    assert.deepEqual((await base.get()).data(), product);
    await base.update({ stockLevels: { a: levels.a } });
    const accepted = await call('PATCH', basePath, admin, { stockLevels: { a: { min: 3 } } });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).recalculation, undefined);
    assert.deepEqual((await base.get()).get('replenishmentPreview.b'), levels.b);
    await base.update({ workspaceId: 'other' });
    for (const method of ['GET', 'PATCH', 'DELETE']) assert.equal((await call(method, basePath, admin,
      method === 'PATCH' ? { name: 'Teste 2' } : undefined)).status, 404);
    assert.equal((await base.get()).get('name'), 'Teste');
  } finally {
    await Promise.all([count.delete(), base.delete(), kioskA.delete(), kioskB.delete(),
      dbAdmin.collection('users').doc('a83-start').delete(), dbAdmin.collection('profiles').doc('a83-start').delete(),
      authAdmin.deleteUser('a83-start'), user.delete(), dbAdmin.collection('profiles').doc(who).delete(), authAdmin.deleteUser(who)]);
  }
});

test('recálculo por insumo preserva nível externo e revalida a unidade ao gravar', async () => {
  const { runMinimumStockRecalculation } = await import('../../src/lib/replenishment-recalculate.ts');
  const ref = dbAdmin.collection('baseProducts').doc('synthetic83');
  const kiosk = dbAdmin.collection('kiosks').doc('a');
  const product = dbAdmin.collection('products').doc('synthetic83');
  const scope = { workspaceId: 'coala', units: new Set(['a']) };
  const calculate = (enabled = true) => runMinimumStockRecalculation(dbAdmin, new Date(), ref.id, enabled, scope);
  try {
    await kiosk.set({ workspaceId: 'coala' });
    await ref.set({ workspaceId: 'coala', stockLevels: { a: { min: 1 }, b: { min: 99 } } });
    for (const enabled of [true, false]) {
      assert.equal((await calculate(enabled)).updated, 1);
      const saved = await ref.get();
      assert.deepEqual(saved.get('stockLevels.b'), { min: 99 });
      assert.equal(saved.get('replenishmentPreview.b'), undefined);
      assert.ok(saved.get((enabled ? 'stockLevels' : 'replenishmentPreview') + '.a.lastAutoCalculatedAt'));
    }
    const before = await ref.get();
    await product.set({ workspaceId: 'other', baseProductId: ref.id });
    await assert.rejects(calculate(), /Produto fora do ambiente/);
    await product.delete();
    await kiosk.update({ workspaceId: 'other' });
    await assert.rejects(calculate(), /Unidade fora do ambiente/);
    assert.deepEqual((await ref.get()).data(), before.data());
    await ref.update({ workspaceId: 'other' });
    await assert.rejects(calculate(), /Insumo fora do ambiente/);
  } finally {
    await Promise.all([ref.delete(), kiosk.delete(), product.delete()]);
  }
});

test('abastecedor mantém 14 dias válidos se a primeira linha cronológica pertencer a outro ambiente', async () => {
  const { runMinimumStockRecalculation } = await import('../../src/lib/replenishment-recalculate.ts');
  const batch = dbAdmin.batch();
  const refs = [];
  function seed(collection, id, data) {
    const ref = dbAdmin.collection(collection).doc(id);
    refs.push(ref);
    batch.set(ref, { workspaceId: 'coala', ...data });
    return ref;
  }
  const base = seed('baseProducts', 'a83-history', { unit: 'un', stockLevels: { hub83: { min: 0 } } });
  seed('dp_unitGroups', 'supply83', { suppliedGroupIds: ['stores83'] });
  const units = new Set(['hub83', 'older83', 'newer83']);
  for (const id of units) {
    seed('kiosks', id, {});
    seed('dp_units', id, { externalSource: 'kiosk', externalId: id, groupId: id === 'hub83' ? 'supply83' : 'stores83',
      stockRole: id === 'hub83' ? 'supply' : 'commercial' });
  }
  for (const kioskId of ['older83', 'newer83']) {
    for (let day = kioskId === 'older83' ? 1 : 2; day <= 14; day++) {
      const key = kioskId + '_2026-12-' + String(day).padStart(2, '0');
      seed('consumptionReports', 'cons_' + key, { kioskId, year: 2026, month: 12, day, status: 'completed',
        results: [{ baseProductId: base.id, consumedQuantity: 2 }], consumptionQuality: { version: 1, issues: 0 } });
      seed('salesReports', 'sales_' + key, { reconciliationStatus: 'verified', sourceCouponCount: 1, sourceRevenueCents: 100,
        syncDiagnostics: { couponsReceived: 1, couponsCancelled: 0, couponsWithoutItems: 0, itemsUnmapped: 0, unmappedSkus: [] } });
      seed('pdvSyncReconciliationStates', key, { status: 'verified', appliedMetrics: { couponCount: 1, revenueCents: 100 } });
    }
  }
  async function calculate() {
    await runMinimumStockRecalculation(dbAdmin, new Date('2026-12-15T12:00:00Z'), base.id, true, { workspaceId: 'coala', units });
    return (await base.get()).get('stockLevels.hub83');
  }
  const foreign = dbAdmin.collection('consumptionReports').doc('cons_external83');
  try {
    await batch.commit();
    const baseline = await calculate();
    assert.equal(baseline.validDays, 14);
    assert.ok(baseline.min > 0);
    await foreign.set({ workspaceId: 'other', kioskId: 'newer83', year: 2026, month: 11, day: 30 });
    const mixed = await calculate();
    assert.equal(mixed.validDays, 14);
    assert.deepEqual(mixed, baseline);
  } finally {
    const cleanup = dbAdmin.batch();
    for (const ref of [...refs, foreign]) cleanup.delete(ref);
    await cleanup.commit();
  }
});

test('A8.4 restringe as 15 operações por ação, ambiente e unidade sem gravar nas recusas', async () => {
  const { financialDbAdmin: db } = await import('../../src/lib/firebase-financial-admin.ts');
  const closure = db.collection('cashClosures').doc('a84-day');
  const invoice = db.collection('financialInboxMessages').doc('a84-inbox');
  const expense = db.collection('expenses').doc('a84-expense');
  const uid = 'a84-operator';
  const token = await actor(uid, { permissions: { financial: { view: true, cashClosures: { view: true, adjustExpected: true },
    cashDeposits: { adjust: true }, inbox: { view: true, discard: true, analyze: true },
    expenses: { edit: true }, paymentRequests: { view: true, create: true } } } });
  const user = dbAdmin.collection('users').doc(uid);
  await user.update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a84-local'] });
  const calls = [
    ['cash-closures', 'GET'], ['cash-closures/overview', 'GET'], ['cash-closures/months', 'GET'],
    ['cash-closures/[closureId]/audit', 'GET'], ['cash-closures/[closureId]/expected-adjustment', 'POST'],
    ['cash-closures/[closureId]/expected-adjustment', 'DELETE'], ['cash-closures/[closureId]/split-deposit', 'POST'],
    ['inbox', 'GET'], ['inbox/settings', 'GET'], ['inbox/settings', 'PUT'], ['inbox/[id]', 'GET'],
    ['inbox/[id]', 'PATCH'], ['inbox/[id]/restore', 'POST'], ['inbox/[id]/payment', 'POST'], ['inbox/[id]/analyze', 'POST'],
  ];
  async function call([path, method], credential, body) {
    const route = await import('../../src/app/api/financial/' + path + '/route.ts');
    const params = { closureId: closure.id, id: invoice.id };
    const url = '/api/financial/' + path.replace('[closureId]', closure.id).replace('[id]', invoice.id);
    return route[method](request(method, url, credential, body), { params: Promise.resolve(params) });
  }
  try {
    const protectedData = { workspaceId: 'elsewhere', secret: 'A84-PRIVATE' };
    await closure.set({ ...protectedData, kioskId: 'a84-local' });
    await invoice.set({ ...protectedData, status: 'linked', linkedExpenseId: expense.id });
    const initial = await Promise.all([closure.get(), invoice.get()]);
    for (const pair of calls) {
      for (const [credential, expected] of [[undefined, 401], [nobody, 403], ...(pair[0].includes('[') ? [[admin, 404]] : [])]) {
        const response = await call(pair, credential);
        assert.equal(response.status, expected, pair.join(' ') + ' ' + expected);
        assert.doesNotMatch(await response.text(), /A84-PRIVATE/);
      }
    }
    assert.equal((await call(calls[9], token, {})).status, 403);
    for (const doc of initial) assert.ok(doc.updateTime.isEqual((await doc.ref.get()).updateTime));
    await closure.update({ workspaceId: 'coala', kioskId: 'outside' });
    for (const pair of calls.slice(3, 7)) assert.equal((await call(pair, token)).status, 404);
    await closure.update({ kioskId: 'a84-local' });
    assert.equal((await call(calls[3], token)).status, 200);
    assert.equal((await call(calls[8], token)).status, 200);
    await invoice.update({ workspaceId: 'coala' });
    await expense.set({ workspaceId: 'coala', unitId: 'outside', status: 'pending', secret: 'A84-PRIVATE' });
    const before = await Promise.all([invoice.get(), expense.get()]);
    const refused = await call(calls[13], token, { scheduledFor: '2030-12-01' });
    assert.equal(refused.status, 404);
    assert.doesNotMatch(await refused.text(), /A84-PRIVATE/);
    for (const doc of before) assert.ok(doc.updateTime.isEqual((await doc.ref.get()).updateTime));
    assert.equal((await db.collection('bankPaymentRequests').doc('inbox_' + invoice.id).get()).exists, false);
    const { boletoFixture } = await import('../helpers/boleto-fixture.ts');
    const { validatePaymentCliAction } = await import('../../scripts/financial/payment-cli-contract.ts');
    const scheduledFor = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const barcode = boletoFixture(scheduledFor, 1500);
    const body = { scheduledFor, beneficiaryDocument: '11222333000181', barcode };
    await expense.update({ unitId: 'a84-local', paymentState: 'pending', paymentMethod: 'single', totalValue: 15, dueDate: scheduledFor });
    await invoice.update({ classification: { barcode, dueDate: scheduledFor, amountCents: 1500 } });
    const unchanged = await invoice.get();
    const invalidReview = await call(calls[11], token, { status: 'ignored' });
    assert.equal(invalidReview.status, 409);
    assert.doesNotMatch(await invalidReview.text(), /A84-PRIVATE|Error:|stack/);
    const incomplete = await call(calls[13], token, { scheduledFor });
    assert.equal(incomplete.status, 400);
    assert.doesNotMatch(await incomplete.text(), /A84-PRIVATE|Error:|stack/);
    assert.ok(unchanged.updateTime.isEqual((await invoice.get()).updateTime));
    const ok = await call(calls[13], token, body);
    assert.equal(ok.status, 200, await ok.clone().text());
    const { request: order } = await ok.json();
    assert.equal(order.sourceId, invoice.id);
    assert.equal(order.idempotencyKey, undefined);
    validatePaymentCliAction({ request: order, action: 'authorize', amountCents: 1500, expenseId: expense.id, ...body });
    const ref = db.collection('bankPaymentRequests').doc(order.id);
    const saved = await ref.get();
    assert.equal(saved.get('status'), 'awaiting_financial_authorization');
    const repeated = await call(calls[13], token, body);
    assert.equal(repeated.status, 200, await repeated.clone().text());
    assert.equal((await repeated.json()).request.id, order.id);
    await expense.update({ unitId: 'outside' });
    const deniedRepeat = await call(calls[13], token, body);
    assert.equal(deniedRepeat.status, 404);
    assert.ok(saved.updateTime.isEqual((await ref.get()).updateTime));
    await ref.delete();
  } finally {
    await Promise.all([closure.delete(), invoice.delete(), expense.delete(), user.delete(), dbAdmin.collection('profiles').doc(uid).delete(), authAdmin.deleteUser(uid)]);
  }
});

test('Cadastro exige ambiente explícito em produtos, concorrentes e categorias nos quatro métodos', async () => {
  const registry = await import('../../src/app/api/registry/[...path]/route.ts');
  const call = (method, path, who, body) => registry[method](request(method, '/api/registry/' + path, who, body),
    { params: Promise.resolve({ path: path.split('/') }) });
  for (const [resource, collection] of [['products','products'], ['competitors','concorrentes'], ['operational-categories','operationalItemCategories']]) {
    const ref = dbAdmin.collection(collection).doc('cad-outside');
    const path = resource + '/' + ref.id;
    try {
      await ref.set({ workspaceId: 'other', name: 'segregado' });
      assert.equal((await call('GET', path, admin)).status, 404);
      assert.equal((await call('PATCH', path, admin, { name: 'changed' })).status, 404);
      assert.equal((await call('DELETE', path, admin)).status, 404);
      assert.equal((await ref.get()).get('name'), 'segregado');
      assert.equal((await call('POST', resource, admin, { workspaceId: 'other' })).status, 400);
      assert.equal((await call('PATCH', path, admin, { 'workspaceId.value': 'coala' })).status, 400);
      assert.equal((await call('GET', path + '/extra', admin)).status, 404);
      const list = await call('GET', resource, admin);
      assert.equal(list.status, 200);
      assert.doesNotMatch(await list.text(), /segregado/);
      const created = await call('POST', resource, admin, { name: 'Autorizado' });
      assert.ok([200,201].includes(created.status), resource + ' ' + created.status);
      const { id } = await created.json();
      assert.ok(id);
      const createdPath = resource + '/' + id;
      assert.equal((await call('PATCH', createdPath, admin, { name: 'Local' })).status, 200);
      assert.equal((await call('GET', createdPath, admin)).status, 200);
      assert.equal((await call('DELETE', createdPath, admin)).status, 200);
      assert.equal((await dbAdmin.collection(collection).doc(id).get()).exists, false);
    } finally { await ref.delete(); }
  }
});

test('Cadastro verifica sessão, perfil limitado, ID canônico e autoria de categoria', async () => {
  const registry = await import('../../src/app/api/registry/[...path]/route.ts');
  const call = (method, path, token, body) => registry[method](request(method, '/api/registry/' + path, token, body),
    { params: Promise.resolve({ path: path.split('/') }) });
  const viewer = await actor('cad-pricing-view', { permissions: { pricing: { view: true } } });
  const ref = dbAdmin.collection('concorrentes').doc('cad-id-source');
  const cat = dbAdmin.collection('operationalItemCategories').doc('a8-new-category');
  try {
    await ref.set({ name: 'cad-legacy-name' });
    for (const method of ['GET','POST','PATCH','DELETE']) {
      const path = method === 'POST' ? 'competitors' : 'competitors/' + ref.id;
      const body = method === 'GET' ? undefined : { name: 'test' };
      assert.equal((await call(method, path, undefined, body)).status, 401);
      const rejected = await call(method, path, nobody, body);
      assert.equal(rejected.status, 403);
      assert.equal(typeof (await rejected.json()).error.message, 'string');
      if (method !== 'GET') assert.equal((await call(method, path, viewer, body)).status, 403);
      if (method !== 'POST') assert.equal((await call(method, path, admin, body)).status, 404);
    }
    assert.deepEqual((await ref.get()).data(), { name: 'cad-legacy-name' });
    await ref.set({ workspaceId: 'coala', name: 'cad-source', id: 'wrong-id' });
    const list = await (await call('GET', 'competitors', viewer)).json();
    assert.equal(list.find(row => row.name === 'cad-source').id, ref.id);
    assert.equal((await (await call('GET', 'competitors/' + ref.id, viewer)).json()).id, ref.id);
    const change = await call('PATCH', 'operational-categories/' + cat.id, admin, { name: 'category', createdBy: 'fake', createdAt: 'fake' });
    assert.equal(change.status, 200);
    const saved = await cat.get();
    assert.equal(saved.get('workspaceId'), 'coala');
    assert.equal(saved.get('createdBy'), 'routes-admin');
    assert.notEqual(saved.get('createdAt'), 'fake');
  } finally { await ref.delete(); await cat.delete(); }
});

test('P7: integração oculta CPF do cadastro e do formulário a quem só vê a etapa do contador', async () => {
  const uid = 'routes-accountant-no-sensitive';
  const token = await actor(uid, { permissions: { hr: { formalization: {
    view: true, accountant: { view: true, manage: true }, aso: { view: true }, documents: { view: true }, onboarding: { manage: true },
    sensitiveData: { view: false },
  } } } });
  await dbAdmin.collection('users').doc(uid).update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a'] });
  const list = await import('../../src/app/api/hr/onboarding/route.ts');
  const detail = await import('../../src/app/api/hr/onboarding/[id]/route.ts');
  const form = await import('../../src/app/api/hr/onboarding/[id]/accountant-form/route.tsx');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-legacy-cpf');
  const path = '/api/hr/onboarding/' + ref.id;
  const context = { params: Promise.resolve({ id: ref.id }) };
  const saved = {
    workspaceId: 'coala', unitId: 'a', currentStage: 'accountant', status: 'accountant_pending', createdAt: '2026-12-01',
    candidateName: 'Pessoa Sintética', publicFormAnswers: { fullName: 'Pessoa Sintética', cpf: '11144477735' },
    accountantWorkflow: { formData: { employeeName: 'Nome no formulário', employeeCpf: '52998224725' } },
    asoWorkflow: { requestValidation: { candidateCpf: '11144477735' } },
  };
  try {
    await ref.set(saved);
    const detailResponse = await detail.GET(request('GET', path, token), context);
    assert.equal(detailResponse.status, 200);
    const fromDetail = (await detailResponse.json()).process;
    const listResponse = await list.GET(request('GET', '/api/hr/onboarding', token), none);
    assert.equal(listResponse.status, 200);
    const fromList = (await listResponse.json()).processes.find((process) => process.id === ref.id);
    for (const item of [fromDetail, fromList]) {
      assert.ok(item);
      assert.equal(item.publicFormAnswers.fullName, saved.publicFormAnswers.fullName);
      assert.equal(item.accountantWorkflow.formData.employeeName, 'Nome no formulário');
      assert.equal(Object.hasOwn(item.publicFormAnswers, 'cpf'), false);
      assert.equal(Object.hasOwn(item.accountantWorkflow.formData, 'employeeCpf'), false);
      assert.equal(Object.hasOwn(item.asoWorkflow.requestValidation, 'candidateCpf'), false);
    }
    const unrestricted = (await (await detail.GET(request('GET', path, admin), context)).json()).process;
    assert.equal(unrestricted.publicFormAnswers.cpf, saved.publicFormAnswers.cpf);
    assert.equal(unrestricted.accountantWorkflow.formData.employeeCpf, saved.accountantWorkflow.formData.employeeCpf);

    for (const asset of ['form', 'package', 'registry']) {
      assert.equal((await accountant.GET(request('GET', path + '/accountant-workflow?asset=' + asset, token), context)).status, 403, asset);
    }
    assert.equal((await form.POST(request('POST', path + '/accountant-form', token), context)).status, 403);
    assert.equal((await accountant.PATCH(request('PATCH', path + '/accountant-workflow', token,
      { action: 'set_form_data', formData: { employeeCpf: '52998224725' } }), context)).status, 403);
    assert.deepEqual((await ref.get()).data(), saved);
  } finally {
    await Promise.all([hrDbAdmin.recursiveDelete(ref), authAdmin.deleteUser(uid),
      dbAdmin.collection('users').doc(uid).delete(), dbAdmin.collection('profiles').doc(uid).delete()]);
  }
});

for (const status of ['cancelled', 'completed']) {
  test(`P6: correções da etapa não gravam em integração ${status}`, async () => {
    const form = await import('../../src/app/api/hr/onboarding/[id]/accountant-form/route.tsx');
    const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-terminal-' + status);
    const path = '/api/hr/onboarding/' + ref.id;
    const context = { params: Promise.resolve({ id: ref.id }) };
    const original = {
      workspaceId: 'coala', unitId: 'a', currentStage: 'accountant', status, monthlySalary: 2000,
      publicFormAnswers: { fullName: 'Pessoa Sintética' },
      accountantWorkflow: { latestFormId: 'fixture-form', formData: {}, formValidation: { documentId: 'fixture-form' },
        registryDocument: { storagePath: 'synthetic-registry.pdf', status: 'received' } },
    };
    const generated = ref.collection('generatedDocuments').doc('fixture-form');
    await ref.set(original);
    await generated.set({ validationStatus: 'pending' });
    try {
      for (const body of [
        { action: 'set_monthly_salary', monthlySalary: 2100 },
        { action: 'set_form_data', formData: { employeeName: 'Outro Nome Sintético' } },
        { action: 'validate_form' },
        { action: 'confirm_documents', selectedDocumentIds: [] },
        { action: 'review_registry', decision: 'rejected', reason: 'Revisão sintética' },
      ]) {
        const response = await accountant.PATCH(request('PATCH', path + '/accountant-workflow', admin, body), context);
        assert.equal(response.status, 409, body.action);
        assert.deepEqual((await ref.get()).data(), original, body.action);
        assert.equal((await ref.collection('accountantEvents').get()).empty, true, body.action);
      }
      assert.equal((await form.POST(request('POST', path + '/accountant-form', admin), context)).status, 409);
      assert.equal((await accountant.POST(request('POST', path + '/accountant-workflow', admin, {}), context)).status, 409);
      const detail = await import('../../src/app/api/hr/onboarding/[id]/route.ts');
      assert.equal((await detail.PATCH(request('PATCH', path, admin, {
        action: 'update_expected_admission_date', expectedAdmissionDate: '2099-01-01',
      }), context)).status, 409);
      assert.equal((await detail.PATCH(request('PATCH', path, admin, {
        action: 'return_accountant_document', documentId: 'sintetico', reason: 'Sintético',
      }), context)).status, 409);
      assert.deepEqual((await ref.get()).data(), original);
      assert.equal((await generated.get()).get('validationStatus'), 'pending');
    } finally {
      await hrDbAdmin.recursiveDelete(ref);
    }
  });
}

test('P6: corridas ao salvar a mesma remuneração geram um único evento', async () => {
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-salary-concurrency');
  const path = '/api/hr/onboarding/' + ref.id + '/accountant-workflow';
  const context = { params: Promise.resolve({ id: ref.id }) };
  await ref.set({ workspaceId: 'coala', unitId: 'a', currentStage: 'accountant', status: 'accountant_pending',
    monthlySalary: 2000, accountantWorkflow: { formData: { monthlySalary: 2000 } } });
  try {
    const edit = () => accountant.PATCH(request('PATCH', path, admin,
      { action: 'set_monthly_salary', monthlySalary: 2100 }), context);
    const responses = await Promise.all([edit(), edit()]);
    assert.ok(responses.some((result) => result.status === 200));
    assert.ok(responses.every((result) => result.status === 200 || result.status === 409));
    const saved = (await ref.get()).data();
    assert.equal(saved.monthlySalary, 2100);
    assert.equal(saved.accountantWorkflow.formData.monthlySalary, 2100);
    assert.equal((await ref.collection('accountantEvents').get()).size, 1);
  } finally {
    await hrDbAdmin.recursiveDelete(ref);
  }
});

test('P6: o encerramento entre a leitura e a gravação prevalece sobre a correção', async () => {
  const { saveAccountantCorrection } = await import('../../src/features/hr/accountant/correction-guard.server.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-closed-during-correction');
  await ref.set({ workspaceId: 'coala', status: 'accountant_pending', monthlySalary: 2000 });
  try {
    const initial = await ref.get();
    await ref.update({ status: 'completed' });
    await assert.rejects(saveAccountantCorrection(initial, (tx) => {
      tx.update(ref, { monthlySalary: 2100 });
      tx.set(ref.collection('accountantEvents').doc('unexpected'), { type: 'ACCOUNTANT_REMUNERATION_UPDATED' });
    }), { code: 'ACCOUNTANT_PROCESS_CLOSED' });
    assert.equal((await ref.get()).get('status'), 'completed');
    assert.equal((await ref.get()).get('monthlySalary'), 2000);
    assert.equal((await ref.collection('accountantEvents').get()).empty, true);
  } finally {
    await hrDbAdmin.recursiveDelete(ref);
  }
});

test('P7: o resumo do ASO omite a cópia do CPF sem permissão explícita', async () => {
  const uid = 'routes-aso-no-cpf';
  const token = await actor(uid, { permissions: { hr: { formalization: { view: true, sensitiveData: { view: false } } } } });
  await dbAdmin.collection('users').doc(uid).update({ unitAccessScope: 'selected', unitAccessUnitIds: ['a'] });
  const route = await import('../../src/app/api/hr/onboarding/[id]/aso-workflow/route.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-aso-no-cpf');
  await ref.set({ workspaceId: 'coala', unitId: 'a', asoWorkflow: {
    requestValidation: { candidateName: 'Pessoa Sintética', candidateCpf: '11144477735' },
  } });
  try {
    for (const query of ['', '?view=workflow']) {
      const response = await route.GET(request('GET', '/api/hr/onboarding/' + ref.id + '/aso-workflow' + query, token),
        { params: Promise.resolve({ id: ref.id }) });
      assert.equal(response.status, 200);
      const { requestValidation } = (await response.json()).workflow;
      assert.equal(requestValidation.candidateName, 'Pessoa Sintética');
      assert.equal(Object.hasOwn(requestValidation, 'candidateCpf'), false);
    }
  } finally {
    await Promise.all([hrDbAdmin.recursiveDelete(ref), authAdmin.deleteUser(uid),
      dbAdmin.collection('users').doc(uid).delete(), dbAdmin.collection('profiles').doc(uid).delete()]);
  }
});

test('P6: o link da contabilidade ainda válido não recebe ficha em integração encerrada', async () => {
  const { hashAccountantToken } = await import('../../src/features/hr/accountant/workflow.ts');
  const route = await import('../../src/app/api/hr/accountant/[token]/route.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-legacy-link');
  const token = 'test-only-accountant-link-terminated';
  const saved = { workspaceId: 'coala', status: 'completed', accountantTokenHash: hashAccountantToken(token),
    accountantTokenExpiresAt: '2099-01-01T00:00:00.000Z' };
  await ref.set(saved);
  try {
    const response = await route.POST(new NextRequest('http://localhost/api/hr/accountant/' + token,
      { method: 'POST', body: new FormData() }), { params: Promise.resolve({ token }) });
    assert.equal(response.status, 409);
    assert.deepEqual((await ref.get()).data(), saved);
    for (const nested of ['accountantRegistryVersions', 'accountantEvents']) {
      assert.equal((await ref.collection(nested).get()).empty, true);
    }
  } finally {
    await hrDbAdmin.recursiveDelete(ref);
  }
});

test('P6: um envio reservado impede encerrar a integração antes de terminar', async () => {
  const detail = await import('../../src/app/api/hr/onboarding/[id]/route.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-cancel-during-send');
  const saved = { workspaceId: 'coala', unitId: 'a', status: 'accountant_pending', currentStage: 'accountant',
    accountantWorkflow: { emailSending: { formId: 'synthetic-form', at: new Date().toISOString() } } };
  await ref.set(saved);
  try {
    const response = await detail.PATCH(request('PATCH', '/api/hr/onboarding/' + ref.id, admin,
      { action: 'cancel', reason: 'Motivo de encerramento sintético' }), { params: Promise.resolve({ id: ref.id }) });
    assert.equal(response.status, 409);
    assert.deepEqual((await ref.get()).data(), saved);
    assert.equal((await ref.collection('audit').get()).empty, true);
  } finally {
    await hrDbAdmin.recursiveDelete(ref);
  }
});

test('P6: o resultado do envio não reabre uma integração encerrada', async () => {
  const { saveAccountantSendResult } = await import('../../src/features/hr/accountant/correction-guard.server.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-terminal-email-result');
  const event = ref.collection('accountantEvents').doc('synthetic-send');
  await ref.set({ status: 'cancelled', accountantWorkflow: { emailSending: { id: 'synthetic-lease' } } });
  try {
    await assert.rejects(saveAccountantSendResult(ref, 'synthetic-lease', (tx) => {
      tx.update(ref, { accountantTokenHash: 'do-not-reopen' });
      tx.set(event, { type: 'ACCOUNTANT_EMAIL_SENT' });
    }), { code: 'ACCOUNTANT_PROCESS_CLOSED' });
    assert.equal((await ref.get()).get('accountantTokenHash'), undefined);
    assert.equal((await event.get()).exists, false);
  } finally {
    await hrDbAdmin.recursiveDelete(ref);
  }
});

test('P6: uma falha transitória na remoção do arquivo de correção recusada é recuperada', async () => {
  const { assertAccountantProcessOpen, discardRejectedAccountantFile } = await import('../../src/features/hr/accountant/correction-guard.server.ts');
  let error;
  try {
    assertAccountantProcessOpen('completed');
  } catch (conflict) {
    error = conflict;
  }
  let attempts = 0;
  let stored = true;
  await discardRejectedAccountantFile({ delete: async ({ ignoreNotFound }) => {
    assert.equal(ignoreNotFound, true);
    attempts++;
    if (attempts === 1) throw new Error('synthetic transient failure');
    stored = false;
  } }, error);
  assert.equal(attempts, 2);
  assert.equal(stored, false);
});

test('P6: falha persistente de remoção deixa o PDF recusado no manifesto de limpeza', async () => {
  const { saveAccountantFileCorrection } = await import('../../src/features/hr/accountant/correction-guard.server.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-pdf-cleanup');
  await ref.set({ status: 'accountant_pending' });
  let attempts = 0;
  const path = 'hr/onboarding/' + ref.id + '/generated/accountant-forms/synthetic.pdf';
  const artifact = { name: path, getMetadata: async () => [{ generation: '42' }],
    bucket: { file: (name, { generation }) => {
      assert.equal(name, path);
      assert.equal(generation, 42);
      return { delete: async () => { attempts++; throw new Error('synthetic persistent failure'); } };
    } } };
  try {
    const initial = await ref.get();
    await assert.rejects(saveAccountantFileCorrection(initial, artifact, 'accountant_form', async () => {
      const files = await ref.collection('documentFiles').get();
      assert.equal(files.size, 1);
      assert.equal(files.docs[0].get('status'), 'uploading');
      await ref.update({ status: 'completed' });
    }, (tx) => {
      tx.update(ref, { 'accountantWorkflow.latestFormId': 'must-not-persist' });
    }), { code: 'ACCOUNTANT_PROCESS_CLOSED' });
    assert.equal(attempts, 2);
    assert.equal((await ref.get()).get('accountantWorkflow.latestFormId'), undefined);
    const files = await ref.collection('documentFiles').get();
    assert.equal(files.size, 1);
    assert.equal(files.docs[0].get('path'), path);
    assert.equal(files.docs[0].get('status'), 'uploading');
    assert.equal(files.docs[0].get('cleanupPending'), true);
  } finally {
    await hrDbAdmin.recursiveDelete(ref);
  }
});

test('P6: a reserva não inicia chamada ao provedor perto do vencimento', async () => {
  const { accountantSendHasTime } = await import('../../src/features/hr/accountant/send-reservation.ts');
  const start = '2027-01-01T15:00:00.000Z';
  assert.equal(accountantSendHasTime(start, Date.parse(start)), true);
  assert.equal(accountantSendHasTime(start, Date.parse(start) + 9 * 60_000), true);
  assert.equal(accountantSendHasTime(start, Date.parse(start) + 9 * 60_000 + 40_000), false);
  assert.equal(accountantSendHasTime(start, Date.parse(start) + 10 * 60_000), false);
});

test('P6: concluir aguarda upload ativo e só recupera o PDF interno já recusado', async () => {
  assert.ok(process.env.FIREBASE_STORAGE_EMULATOR_HOST?.startsWith('127.0.0.1:'));
  const { adminApp } = await import('../../src/lib/firebase-admin.ts');
  const { firebaseClientConfig } = await import('../../src/lib/firebase-client-config.ts');
  const { getStorage } = await import('firebase-admin/storage');
  const { onboardingObjectKey } = await import('../../src/lib/hr/onboarding-upload-scope.server.ts');
  const detail = await import('../../src/app/api/hr/onboarding/[id]/route.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-finalize-pending-file');
  const call = () => detail.PATCH(request('PATCH', '/api/hr/onboarding/' + ref.id, admin, { action: 'complete' }),
    { params: Promise.resolve({ id: ref.id }) });
  const prefix = 'hr/onboarding/' + ref.id + '/generated/accountant-forms/';
  const file = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(prefix + '11111111-1111-4111-8111-111111111111.pdf');
  const kept = file.bucket.file(prefix + '22222222-2222-4222-8222-222222222222.pdf');
  const manifest = ref.collection('documentFiles').doc(onboardingObjectKey(file.name));
  await ref.set({ workspaceId: 'coala', unitId: 'a', currentStage: 'integration', status: 'integration_pending',
    collaboratorUserId: 'synthetic-collaborator', accessProvisioning: { status: 'completed', email: { status: 'delivered' } },
    firstAccess: { status: 'used' }, integrationAlerts: [{ id: 'bizneo_id', status: 'resolved' }, { id: 'pdv_id', status: 'resolved' }] });
  try {
    await file.save(Buffer.from('synthetic rejected PDF'), { resumable: false });
    await kept.save(Buffer.from('synthetic approved PDF'), { resumable: false });
    const [metadata] = await file.getMetadata();
    await manifest.set({ path: file.name, onboardingId: ref.id, slotId: 'accountant_form', status: 'uploading', generation: String(metadata.generation) });
    assert.equal((await call()).status, 409);
    assert.equal((await ref.get()).get('status'), 'integration_pending');
    assert.equal((await file.exists())[0], true);

    await manifest.update({ cleanupPending: true });
    assert.equal((await call()).status, 200);
    assert.equal((await manifest.get()).get('status'), 'purged');
    assert.equal((await file.exists())[0], false);
    assert.equal((await kept.exists())[0], true);
    assert.equal((await ref.get()).get('status'), 'completed');
  } finally {
    await Promise.all([file.delete({ ignoreNotFound: true }), kept.delete({ ignoreNotFound: true }), hrDbAdmin.recursiveDelete(ref)]);
  }
});

for (const late of [false, true]) {
test(`P15: prazo libera conclusão e mantém privado o upload ${late ? 'concluído com atraso' : 'interrompido antes da geração'}`, async () => {
  assert.ok(process.env.FIREBASE_STORAGE_EMULATOR_HOST?.startsWith('127.0.0.1:'));
  const { Timestamp } = await import('firebase-admin/firestore');
  const { adminApp } = await import('../../src/lib/firebase-admin.ts');
  const { firebaseClientConfig } = await import('../../src/lib/firebase-client-config.ts');
  const { getStorage } = await import('firebase-admin/storage');
  const { onboardingObjectKey } = await import('../../src/lib/hr/onboarding-upload-scope.server.ts');
  const { saveAccountantFileCorrection } = await import('../../src/features/hr/accountant/correction-guard.server.ts');
  const detail = await import('../../src/app/api/hr/onboarding/[id]/route.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-interrupted-upload');
  const call = () => detail.PATCH(request('PATCH', '/api/hr/onboarding/' + ref.id, admin, { action: 'complete' }),
    { params: Promise.resolve({ id: ref.id }) });
  const path = `hr/onboarding/${ref.id}/generated/accountant-forms/33333333-3333-4333-8333-333333333333.pdf`;
  const file = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path);
  const manifest = ref.collection('documentFiles').doc(onboardingObjectKey(path));
  const bytes = Buffer.from('arquivo de controle sem geração conferida');
  let finishMetadataRead;
  let reachMetadataRead;
  const metadataStarted = new Promise(resolve => { reachMetadataRead = resolve; });
  const finishMetadata = new Promise(resolve => { finishMetadataRead = resolve; });
  const interruptedFile = { name: path, bucket: file.bucket, getMetadata: async () => {
    reachMetadataRead();
    if (!late) throw new Error('synthetic transport interruption');
    await finishMetadata;
    return file.getMetadata();
  } };
  await ref.set({ workspaceId: 'coala', unitId: 'a', currentStage: 'integration', status: 'integration_pending',
    collaboratorUserId: 'synthetic-collaborator', accessProvisioning: { status: 'completed', email: { status: 'delivered' } },
    firstAccess: { status: 'used' }, integrationAlerts: [{ id: 'bizneo_id', status: 'resolved' }, { id: 'pdv_id', status: 'resolved' }] });
  try {
    const attempted = assert.rejects(saveAccountantFileCorrection(await ref.get(), interruptedFile, 'accountant_form',
      () => file.save(bytes, { resumable: false }), tx => tx.update(ref, { 'accountantWorkflow.latestFormId': 'never-linked' })),
    late ? { code: 'ACCOUNTANT_PROCESS_CLOSED' } : /synthetic transport interruption/);
    if (late) await Promise.race([metadataStarted, attempted]);
    else await attempted;
    assert.equal((await call()).status, 409);
    assert.equal((await manifest.get()).get('generation'), undefined);
    await manifest.update({ createdAt: Timestamp.fromMillis(Date.now() - 11 * 60_000) });

    const completed = await call();
    assert.equal(completed.status, 200, JSON.stringify(await payload(completed)));
    finishMetadataRead();
    await attempted;
    assert.equal((await ref.get()).get('status'), 'completed');
    assert.equal((await ref.get()).get('accountantWorkflow.latestFormId'), undefined);
    const expired = await manifest.get();
    assert.equal(expired.get('status'), 'quarantined');
    assert.equal(expired.get('generation'), undefined);
    assert.deepEqual((await file.download())[0], bytes);
  } finally {
    finishMetadataRead();
    await Promise.all([file.delete({ ignoreNotFound: true }), hrDbAdmin.recursiveDelete(ref)]);
  }
});
}

test('P15: Acervo só lista e entrega ficha do contador cuja versão foi gravada', async () => {
  assert.ok(process.env.FIREBASE_STORAGE_EMULATOR_HOST?.startsWith('127.0.0.1:'));
  const { createHash } = await import('node:crypto');
  const { getStorage } = await import('firebase-admin/storage');
  const { adminApp } = await import('../../src/lib/firebase-admin.ts');
  const { firebaseClientConfig } = await import('../../src/lib/firebase-client-config.ts');
  const { onboardingObjectKey } = await import('../../src/lib/hr/onboarding-upload-scope.server.ts');
  const { defaultAdminPermissions } = await import('../../src/types/index.ts');
  const { admissionArchivePage, readAdmissionArchiveFile } = await import('../../src/features/documents/central/admission-archive.server.ts');
  const ref = hrDbAdmin.collection('onboardingProcesses').doc('routes-accountant-quarantined-registry');
  const signature = hrDbAdmin.collection('hrSignatureRequests').doc('signature_bundle_' + ref.id);
  const packageRef = hrDbAdmin.collection('employeeDocuments').doc('routes-accountant-quarantined-package');
  const bucket = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket);
  const bytes = Buffer.from('%PDF-ficha sintética');
  const hashSha256 = createHash('sha256').update(bytes).digest('hex');
  const prefix = `hr/onboarding/${ref.id}/accountant/registry/`;
  const [quarantined, stored, legacy] = ['1', '2', '3'].map(id => id.repeat(8) + '-1111-4111-8111-111111111111');
  const access = { workspace_id: 'coala', isDefaultAdmin: true, permissions: defaultAdminPermissions,
    userDoc: { id: 'routes-admin' }, decoded: { uid: 'routes-admin' } };
  const cursor = Buffer.from(JSON.stringify({ v: 1, parent: ref.id, family: 'registry', id: '' })).toString('base64url');
  try {
    await ref.set({ workspaceId: 'coala', unitId: 'a', currentStage: 'done', status: 'completed', completedAt: '2027-01-01T00:00:00Z' });
    const signedStoragePath = 'synthetic/signed-package.pdf';
    await signature.set({ onboardingId: ref.id, status: 'signed', archivedDocumentId: packageRef.id, signedStoragePath, signedHash: hashSha256 });
    await packageRef.set({ documentTypeCode: 'ADMISSION_PACKAGE', sourceOnboardingId: ref.id, signatureRequestId: signature.id,
      signatureStatus: 'signed', storagePath: signedStoragePath, contentHash: hashSha256 });
    for (const versionId of [quarantined, stored, legacy]) {
      const file = bucket.file(prefix + versionId + '.pdf');
      await file.save(bytes, { resumable: false, metadata: {
        contentType: 'application/pdf', metadata: { onboardingId: ref.id, versionId, hashSha256 },
      } });
      const [metadata] = await file.getMetadata();
      if (versionId !== legacy) await ref.collection('documentFiles').doc(onboardingObjectKey(file.name)).set({
        onboardingId: ref.id, path: file.name, status: versionId === quarantined ? 'quarantined' : 'stored',
        ...(versionId === stored ? { generation: String(metadata.generation) } : {}),
      });
      if (versionId !== quarantined) await ref.collection('accountantRegistryVersions').doc(versionId).set({
        versionId, storagePath: file.name, hashSha256,
      });
    }

    const page = await admissionArchivePage(access, 10, cursor, ref.id);
    assert.deepEqual(page.items.map(item => item.id), [`registry:${stored}.pdf`, `registry:${legacy}.pdf`]);
    await assert.rejects(readAdmissionArchiveFile(access, `registry:${quarantined}.pdf`, ref.id), { code: 'ADMISSION_ARCHIVE_NOT_FOUND' });
    assert.deepEqual((await readAdmissionArchiveFile(access, `registry:${stored}.pdf`, ref.id)).bytes, bytes);
    assert.deepEqual((await readAdmissionArchiveFile(access, `registry:${legacy}.pdf`, ref.id)).bytes, bytes);
    const permissions = structuredClone(defaultAdminPermissions);
    permissions.hr.formalization.sensitiveData.view = false;
    const withoutCpf = { ...access, permissions, isDefaultAdmin: false, userDoc: { ...access.userDoc, unitAccessScope: 'all' } };
    assert.deepEqual((await admissionArchivePage(withoutCpf, 10, cursor, ref.id)).items, []);
    await assert.rejects(readAdmissionArchiveFile(withoutCpf, `registry:${stored}.pdf`, ref.id), { code: 'ADMISSION_ARCHIVE_NOT_FOUND' });
    assert.equal((await bucket.file(prefix + quarantined + '.pdf').exists())[0], true);
  } finally {
    await Promise.all([hrDbAdmin.recursiveDelete(ref), signature.delete(), packageRef.delete(),
      ...[quarantined, stored, legacy].map(id => bucket.file(prefix + id + '.pdf').delete({ ignoreNotFound: true }))]);
  }
});
