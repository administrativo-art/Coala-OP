import { expect, test, type Page } from '@playwright/test';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { E2E_USER } from '../support/global-setup';

function db() {
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((item) => item.name === 'data-demand-e2e') ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'data-demand-e2e');
  return getFirestore(app, 'coala');
}
async function login(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
}

test.beforeAll(async () => {
  const batch = db().batch();
  for (let index = 0; index < 55; index++) {
    const suffix = String(index).padStart(3, '0');
    batch.set(db().collection('returnRequests').doc(`data-demand-${suffix}`), {
      numero: `RET-E2E-${suffix}`, tipo: 'devolucao', status: 'em_andamento', insumoId: 'data-demand-product',
      insumoNome: 'Produto de avaria E2E', lote: 'L-E2E', quantidade: 1, motivo: 'Produto avariado no recebimento',
      dataPrevisaoRetorno: '2030-02-01', historico: [], checklist: {},
      createdAt: `2030-01-01T00:00:${String(index).padStart(2, '0')}.000Z`, updatedAt: '2030-01-01T00:00:00.000Z',
      createdBy: { userId: E2E_USER.uid, username: 'Admin E2E' }, ...(index === 0 ? { isArchived: true } : {}),
    });
  }
  batch.set(db().collection('products').doc('data-demand-product'), {
    name: 'Produto de avaria E2E', baseName: 'Produto de avaria E2E', baseProductId: 'data-demand-base',
    packageSize: 1, unit: 'un', category: 'Unidade', isArchived: false,
  });
  batch.set(db().collection('lots').doc('data-demand-lot'), {
    productId: 'data-demand-product', productName: 'Produto de avaria E2E', kioskId: 'kiosk-e2e',
    lotNumber: 'NOVO-E2E', quantity: 200, quantityReserved: 0, expiryDate: '2030-01-01', entryDate: '2026-12-10',
  });
  await batch.commit();
});

test('avarias paginam sem polling, mantêm legado e criação, e notificam fora da rota', async ({ page }) => {
  test.setTimeout(300_000);
  const restLists: string[] = [];
  page.on('request', (request) => { if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/stock/return-requests') restLists.push(request.url()); });
  await login(page);
  await page.goto('/dashboard/stock/returns', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('RET-E2E-054')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText('RET-E2E-001')).toHaveCount(0);
  await page.getByRole('button', { name: 'Carregar mais chamados' }).click();
  await expect(page.getByText('RET-E2E-001')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Carregar mais chamados' })).toBeHidden();
  await page.getByRole('button', { name: /Chamados Arquivados/ }).click();
  await expect(page.getByText('RET-E2E-000')).toBeVisible();

  await page.getByRole('button', { name: 'Abrir chamado', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Abrir chamado de avaria' });
  await dialog.getByRole('combobox').first().click();
  await page.getByRole('option', { name: /Produto de avaria E2E/ }).click();
  await dialog.getByLabel('Lote', { exact: true }).click();
  await page.getByRole('option', { name: /NOVO-E2E/ }).click();
  await dialog.getByLabel('Quantidade', { exact: true }).fill('100');
  await dialog.getByLabel('Motivo', { exact: true }).fill('Avaria identificada no recebimento do produto E2E');
  const createdResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/stock/return-requests' && response.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Abrir chamado', exact: true }).click();
  const response = await createdResponse; expect(response.status()).toBe(201);
  const created = (await response.json()).request;
  expect(created.createdBy.userId).toBe(E2E_USER.uid); expect(created.quantidade).toBe(100);
  expect((await db().collection('lots').doc('data-demand-lot').get()).get('quantity')).toBe(200);
  await expect(page.getByText(created.numero)).toBeVisible();

  await page.goto('/dashboard/goals/guide', { waitUntil: 'domcontentloaded' });
  const pending = page.getByLabel('Pendências', { exact: true });
  const taskCounter = pending.locator('strong').filter({ hasText: /tarefas?/ });
  await expect(taskCounter).toContainText('+');
  const before = Number.parseInt(await taskCounter.innerText(), 10);
  expect(before).toBeGreaterThanOrEqual(51);
  const batch = db().batch();
  for (let index = 0; index < 55; index++) batch.update(db().collection('returnRequests').doc(`data-demand-${String(index).padStart(3, '0')}`), { status: 'finalizado_erro' });
  await batch.commit();
  await expect.poll(async () => taskCounter.evaluateAll((nodes) => Number.parseInt(nodes[0]?.textContent ?? '0', 10))).toBeLessThanOrEqual(before - 50);
  await page.clock.install();
  await page.clock.fastForward(61_000);
  expect(restLists).toEqual([]);
});

const firstPerson = { id: 'directory-first-e2e', username: 'Primeira Pessoa Diretório E2E', email: 'first@example.test', isActive: true, assignedKioskIds: ['kiosk-e2e'] };
const lastPerson = { id: 'directory-last-e2e', username: 'Última Pessoa Diretório E2E', email: 'last@example.test', isActive: true, assignedKioskIds: ['kiosk-e2e'] };

test('seletores esperam a segunda página do diretório sem mostrar população parcial', async ({ page }) => {
  test.setTimeout(300_000);
  let finish!: () => void; let secondRequested = false;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  await page.route('**/api/client/bootstrap?*', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('collections') !== 'users' || new URL(page.url()).pathname !== '/dashboard/dp/collaborators') return route.continue();
    if (!url.searchParams.has('cursor')) return route.fulfill({ json: { users: [firstPerson], usersNextCursor: 'second-page-e2e' } });
    secondRequested = true; await gate;
    return route.fulfill({ json: { users: [lastPerson], usersNextCursor: null } });
  });
  await login(page);
  await page.goto('/dashboard/dp/collaborators', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => secondRequested).toBe(true);
  await expect(page.getByText('Carregando diretório de pessoas…', { exact: true })).toBeVisible();
  await expect(page.getByText(/Primeira Pessoa Diretório E2e/i)).toHaveCount(0);
  finish();
  await expect(page.getByText(/Última Pessoa Diretório E2e/i)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/Primeira Pessoa Diretório E2e/i)).toBeVisible();
});

test('falha intermediária bloqueia o diretório e permite repetir sem cache parcial', async ({ page }) => {
  test.setTimeout(300_000);
  let failing = true;
  await page.route('**/api/client/bootstrap?*', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('collections') !== 'users' || new URL(page.url()).pathname !== '/dashboard/dp/collaborators') return route.continue();
    return route.fulfill(!url.searchParams.has('cursor')
      ? { json: { users: [firstPerson], usersNextCursor: 'second-page-e2e' } }
      : failing ? { status: 503, json: { error: { message: 'Indisponível no teste' } } }
        : { json: { users: [lastPerson], usersNextCursor: null } });
  });
  await login(page);
  await page.goto('/dashboard/dp/collaborators', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('alert').filter({ hasText: 'Não foi possível carregar o diretório completo' })).toBeVisible();
  await expect(page.getByPlaceholder('Buscar por nome, e-mail, cargo, matrícula…')).toHaveCount(0);
  failing = false;
  await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await expect(page.getByText(/Última Pessoa Diretório E2e/i)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText(/Primeira Pessoa Diretório E2e/i)).toBeVisible();
});
