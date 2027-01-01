import { expect, test } from '@playwright/test';

import { E2E_USER } from '../support/global-setup';

const PROCESS_ID = 'onboarding-e2e-corrections';
const ACCOUNTANT_PROCESS_ID = 'onboarding-e2e-accountant-return';
const shots = process.env.E2E_SHOTS_DIR;

test('RH marca um campo, devolve, a pessoa corrige e o RH confirma', async ({ page, browser }) => {
  test.setTimeout(900_000);
  const { assertFirestoreEmulatorSafety } = await import('../../helpers/firestore-emulator-safety.mjs');
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const { getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = getApps().find(entry => entry.name === 'onboarding-corrections-e2e')
    ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'onboarding-corrections-e2e');
  const reference = getFirestore(app, 'coala-rh').collection('onboardingProcesses').doc(PROCESS_ID);
  const now = new Date().toISOString();
  const file = (id: string, label: string, status: string) => ({
    id, label, status, required: true, order: 1, fileUrl: '/favicon.ico', filePath: `synthetic/${id}.png`, receivedAt: now,
  });
  await reference.set({
    workspaceId: 'coala', candidateName: 'Pessoa Sintética', candidateEmail: 'pessoa@example.test',
    employmentRelationshipType: 'clt', status: 'reviewing_documents', currentStage: 'document_review',
    createdAt: now, updatedAt: now, publicFormSubmittedAt: now, publicFormRevision: 1,
    publicTokenClosedAt: now, publicToken: 'token-sintetico-inicial-1234567890',
    publicFormAnswers: {
      fullName: 'Pessoa Sintética', cpf: '000.000.000-00', pixKey: 'errada@example.test',
      maritalStatus: 'Solteiro(a)', identityDocumentType: 'identity', hasCnh: 'no', wantsTransportVoucher: 'yes',
      ctpsNumber: '1234567', ctpsSeries: '0001', hasFoodRestriction: 'no',
      children: [{ name: 'Criança Sintética', birthDate: '2022-03-04', cpf: '', incomeTaxDependent: false }],
    },
    documents: [file('identity_document', 'Documento de identidade', 'approved'), file('pis', 'PIS / NIS', 'approved')],
  });

  // Com a máquina carregada o clique pode chegar antes da hidratação: repete o login inteiro.
  await expect(async () => {
    await page.goto('/login', { waitUntil: 'load' });
    await page.getByLabel('E-mail').fill(E2E_USER.email);
    await page.getByLabel('Senha').fill(E2E_USER.password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 90_000 });
  }).toPass({ timeout: 300_000 });
  await page.goto(`/dashboard/hr/recruitment/integration?process=${PROCESS_ID}`, { waitUntil: 'domcontentloaded' });

  const instruction = page.getByText('Clique no que estiver errado e justifique.');
  // Em modo de desenvolvimento a primeira compilação pode estourar o prazo da lista.
  const openProcess = async () => {
    const retry = page.getByRole('button', { name: 'Tentar novamente' });
    if (await retry.isVisible()) await retry.click();
    await expect(instruction).toBeVisible({ timeout: 30_000 });
  };
  await expect(openProcess).toPass({ timeout: 300_000 });
  await page.getByRole('button', { name: /Chave PIX/ }).click();
  await page.getByRole('button', { name: 'Informação incorreta' }).click();
  await page.getByRole('button', { name: 'Marcar para correção' }).click();
  const devolve = page.getByRole('button', { name: /Devolver tudo de uma vez \(1\)/ });
  await expect(devolve).toBeVisible({ timeout: 60_000 });
  if (shots) await page.screenshot({ path: `${shots}/1-rh-conferencia.png`, fullPage: true });
  await devolve.click();
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.getByText('Aguardando a pessoa').first()).toBeVisible({ timeout: 60_000 });

  const token = String((await reference.get()).get('publicToken'));
  const person = await browser.newPage({ viewport: { width: 420, height: 900 } });
  await person.goto(`/vagas/onboarding/${token}`, { waitUntil: 'domcontentloaded' });
  await expect(person.getByRole('heading', { name: 'Falta corrigir' })).toBeVisible({ timeout: 120_000 });
  const pix = person.getByRole('textbox', { name: 'Chave PIX' });
  await expect(pix).toHaveValue('errada@example.test');
  if (shots) await person.screenshot({ path: `${shots}/2-pessoa-falta-corrigir.png`, fullPage: true });
  await pix.fill('certa@example.test');
  const notice = person.getByRole('checkbox', { name: /Aviso de Privacidade/ });
  if (await notice.count()) await notice.check();
  await person.getByRole('button', { name: 'Enviar correções' }).click();
  await expect(person.getByRole('heading', { name: 'Correções enviadas' })).toBeVisible({ timeout: 60_000 });
  await person.close();

  const saved = (await reference.get()).data()!;
  expect(saved.publicFormAnswers.pixKey).toBe('certa@example.test');
  expect(saved.publicFormAnswers.fullName).toBe('Pessoa Sintética');
  expect(saved.currentStage).toBe('document_review');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(async () => {
    const retry = page.getByRole('button', { name: 'Tentar novamente' });
    if (await retry.isVisible()) await retry.click();
    await expect(page.getByText('Corrigido pela pessoa. Confirme.')).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 300_000 });
  if (shots) await page.screenshot({ path: `${shots}/3-rh-reenviado.png`, fullPage: true });
  await page.getByRole('button', { name: /Chave PIX/ }).click();
  await page.getByRole('button', { name: 'Confirmar correção' }).click();
  await expect(page.getByText('Corrigido pela pessoa. Confirme.')).toBeHidden({ timeout: 60_000 });

  await page.getByRole('button', { name: /Histórico/ }).click();
  await expect(page.getByText('Pessoa reenviou: Chave PIX')).toHaveCount(0);
  await expect(page.getByText('Formulário e documentos enviados pela pessoa')).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/4-rh-historico.png`, fullPage: true });
});

test('RH devolve um documento na etapa do contador e o processo volta depois de aprovado', async ({ page }) => {
  test.setTimeout(900_000);
  const { assertFirestoreEmulatorSafety } = await import('../../helpers/firestore-emulator-safety.mjs');
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const { getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = getApps().find(entry => entry.name === 'onboarding-corrections-e2e')
    ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'onboarding-corrections-e2e');
  const reference = getFirestore(app, 'coala-rh').collection('onboardingProcesses').doc(ACCOUNTANT_PROCESS_ID);
  const now = new Date().toISOString();
  const file = (id: string, label: string, order: number) => ({
    id, label, status: 'approved', required: true, order, fileUrl: '/favicon.ico', filePath: `synthetic/${id}.png`, receivedAt: now,
  });
  await reference.set({
    workspaceId: 'coala', candidateName: 'Outra Pessoa Sintética', candidateEmail: 'outra@example.test',
    employmentRelationshipType: 'clt', status: 'accountant_pending', currentStage: 'accountant',
    createdAt: now, updatedAt: now, publicFormSubmittedAt: now, publicFormRevision: 1,
    publicTokenClosedAt: now, publicToken: 'token-sintetico-contador-1234567890',
    expectedAdmissionDate: '2030-01-15', monthlySalary: 1800,
    asoWorkflow: { asoDocument: { status: 'approved', storagePath: 'synthetic/aso.pdf', mimeType: 'application/pdf' } },
    accountantWorkflow: { status: 'form_generated', formData: { jobFunction: 'Atendente sintético' } },
    publicFormAnswers: {
      fullName: 'Outra Pessoa Sintética', cpf: '000.000.000-00', maritalStatus: 'Solteiro(a)',
      identityDocumentType: 'identity', hasCnh: 'no', ctpsNumber: '1234567', ctpsSeries: '0001', children: [],
    },
    documents: [file('identity_document', 'Documento de identidade', 1), file('pis', 'PIS / NIS', 2)],
  });

  // Máquina carregada: não recarrega o login se a entrada anterior já tiver chegado ao painel.
  await expect(async () => {
    if (!page.url().includes('/dashboard')) {
      await page.goto('/login', { waitUntil: 'load' });
      await page.getByLabel('E-mail').fill(E2E_USER.email, { timeout: 30_000 });
      await page.getByLabel('Senha').fill(E2E_USER.password);
      await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    }
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 150_000 });
  }).toPass({ timeout: 420_000 });
  await page.goto(`/dashboard/hr/recruitment/integration?process=${ACCOUNTANT_PROCESS_ID}`, { waitUntil: 'domcontentloaded' });

  const tabs = page.getByRole('navigation', { name: 'Etapas do envio para a contabilidade' });
  await expect(async () => {
    const retry = page.getByRole('button', { name: 'Tentar novamente' });
    if (await retry.isVisible()) await retry.click();
    await expect(tabs).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 300_000 });
  const timeline = page.getByRole('navigation', { name: 'Etapas da integração' });
  await expect(timeline.getByRole('button', { name: 'Contador' })).toHaveAttribute('aria-current', 'step');

  await page.getByRole('button', { name: 'Ver dados' }).click();
  await expect(page.getByText('Clique no dado que estiver errado para corrigir.')).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/5-contador-dados.png`, fullPage: true });

  // Nome corrigido aqui vale no cadastro da pessoa, não só no formulário.
  await page.getByRole('button', { name: /Nome da candidata/ }).click();
  await expect(page.getByText('Salvar também corrige o cadastro da pessoa.', { exact: false })).toBeVisible();
  await page.getByRole('textbox', { name: /Nome da candidata/ }).fill('Pessoa Corrigida no Contador');
  if (shots) await page.screenshot({ path: `${shots}/5b-contador-nome.png`, fullPage: true });
  await page.getByRole('button', { name: 'Salvar correção' }).click();
  await expect.poll(async () => (await reference.get()).get('publicFormAnswers.fullName'), { timeout: 300_000 }).toBe('Pessoa Corrigida no Contador');
  const corrected = (await reference.get()).data()!;
  expect(corrected.candidateName).toBe('Pessoa Corrigida no Contador');
  expect(corrected.publicFormRevision).toBe(2);
  expect(corrected.publicFormAnswers.cpf).toBe('000.000.000-00');
  expect((await reference.collection('audit').where('action', '==', 'PERSON_DATA_CORRECTED').get()).docs[0]?.get('fieldIds')).toEqual(['fullName']);
  await page.getByRole('button', { name: 'PIS / NIS', exact: true }).click();
  await page.getByRole('button', { name: 'Este documento está errado' }).click();
  await page.getByRole('button', { name: 'Documento ilegível ou cortado' }).click();
  if (shots) await page.screenshot({ path: `${shots}/6-contador-devolver.png`, fullPage: true });
  await page.getByRole('button', { name: 'Devolver e avisar a pessoa' }).click();

  await expect.poll(async () => (await reference.get()).get('currentStage'), { timeout: 60_000 }).toBe('document_review');
  const returned = (await reference.get()).data()!;
  const returnedPis = returned.documents.find((entry: { id: string }) => entry.id === 'pis');
  expect(returnedPis.status).toBe('rejected');
  expect(returned.documentResubmissionIds).toEqual(['pis']);
  expect(returned.accountantWorkflow.formData.jobFunction).toBe('Atendente sintético');

  // Reenvio da pessoa simulado: o envio real de arquivo depende do Storage, fora deste emulador.
  await reference.update({
    documents: returned.documents.map((entry: { id: string }) => entry.id === 'pis' ? { ...entry, status: 'received' } : entry),
    publicTokenClosedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const pis = page.getByRole('button', { name: /PIS \/ NIS \* Enviado/ });
  await expect(async () => {
    const retry = page.getByRole('button', { name: 'Tentar novamente' });
    if (await retry.isVisible()) await retry.click();
    await expect(pis).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 300_000 });
  await pis.click();
  await page.getByRole('button', { name: 'Aprovar documento' }).click();

  await expect.poll(async () => (await reference.get()).get('currentStage'), { timeout: 60_000 }).toBe('accountant');
  await expect(tabs).toBeVisible({ timeout: 60_000 });
  expect((await reference.get()).get('accountantWorkflow.formData.jobFunction')).toBe('Atendente sintético');
});

test('P5: contador salva campos separadamente e só gera com CNPJ válido e escolaridade', async ({ page }) => {
  test.setTimeout(240_000);
  const { assertFirestoreEmulatorSafety } = await import('../../helpers/firestore-emulator-safety.mjs');
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const { getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = getApps().find(item => item.name === 'onboarding-corrections-e2e')
    ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'onboarding-corrections-e2e');
  const ref = getFirestore(app, 'coala-rh').collection('onboardingProcesses').doc('e2e-p5-accountant-fields');
  const now = new Date().toISOString();
  await ref.set({
    workspaceId: 'coala', candidateName: 'Pessoa Teste P5', employmentRelationshipType: 'clt',
    status: 'accountant_pending', currentStage: 'accountant', createdAt: now, updatedAt: now,
    publicFormSubmittedAt: now, expectedAdmissionDate: '2030-01-15', monthlySalary: 1800,
    asoWorkflow: { asoDocument: { status: 'approved' } },
    publicFormAnswers: { fullName: 'Pessoa Teste P5', cpf: '12345678909', maritalStatus: 'Solteiro(a)', ctpsNumber: '12345', ctpsSeries: '0001' },
    documents: [],
    accountantWorkflow: { formData: {
      companyName: 'Empresa sintética', jobFunction: 'Atendimento', probationContract: '30 dias',
      weeklyRest: 'Conforme escala', workSchedule: 'Escala sintética',
    } },
  });
  let generationCalls = 0;
  await page.route('**/api/hr/onboarding/e2e-p5-accountant-fields/accountant-form', async route => {
    expect(route.request().method()).toBe('POST');
    generationCalls++;
    await route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4\n' });
  });
  try {
    await page.goto('/login');
    await page.getByLabel('E-mail').fill(E2E_USER.email);
    await page.getByLabel('Senha').fill(E2E_USER.password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 120_000 });
    await page.goto('/dashboard/hr/recruitment/integration?process=e2e-p5-accountant-fields');
    const generate = page.getByRole('button', { name: 'Gerar formulário', exact: true });
    await expect(generate).toBeDisabled({ timeout: 60_000 });
    const missing = page.getByText(/Confira os campos obrigatórios em Ver dados/);
    await expect(missing).toContainText('CNPJ da empresa');
    await expect(missing).toContainText('Escolaridade');

    await page.getByRole('button', { name: 'Ver dados' }).click();
    await page.getByRole('button', { name: /^CNPJ da empresa/ }).click();
    const cnpj = page.getByRole('textbox', { name: 'CNPJ da empresa' });
    await cnpj.fill('11.222.333/0001-80');
    await expect(page.getByRole('button', { name: 'Salvar correção' })).toBeDisabled();
    await cnpj.fill('11.222.333/0001-81');
    await page.getByRole('button', { name: 'Salvar correção' }).click();
    await expect.poll(async () => (await ref.get()).get('accountantWorkflow.formData.employerCnpj')).toBe('11222333000181');
    await expect(missing).not.toContainText('CNPJ da empresa');
    await expect(missing).toContainText('Escolaridade');
    await expect(generate).toBeDisabled();
    expect(generationCalls).toBe(0);

    await page.getByRole('button', { name: /^Escolaridade/ }).click();
    await page.getByRole('textbox', { name: 'Escolaridade' }).fill('Ensino médio');
    await page.getByRole('button', { name: 'Salvar correção' }).click();
    await expect.poll(async () => (await ref.get()).get('accountantWorkflow.formData.educationLevel')).toBe('Ensino médio');
    await expect.poll(() => generationCalls).toBe(1);
    await expect(generate).toBeEnabled();
    await expect(missing).toHaveCount(0);
  } finally {
    await ref.delete();
  }
});
