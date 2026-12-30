import { expect, test } from '@playwright/test';

import { E2E_USER } from '../support/global-setup';

const PROCESS_ID = 'onboarding-e2e-corrections';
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
