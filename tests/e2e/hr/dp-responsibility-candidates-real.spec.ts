import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { E2E_STOCK_MIN, E2E_USER } from '../support/global-setup';

test('perfil de Coberturas sem diretório carrega candidatos reais e salva Contracheques', async ({ page }) => {
  test.setTimeout(300_000);
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((entry) => entry.name === 'coverage-candidates-e2e')
    ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'coverage-candidates-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala');
  const uid = 'coverage-manager-e2e', email = `${uid}@coala.test`, password = 'coverage-manager-e2e-2026';
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid);
  const coverageId = createHash('sha256').update(`coala:payslips:unit_group:${E2E_STOCK_MIN.cdGroupId}`).digest('hex');
  const coverage = db.collection('dp_responsibilityCoverages').doc(coverageId);
  const audit = db.collection('dp_responsibilityCoverageAudit').doc(`${coverageId}_1`);
  const scheduleId = createHash('sha256').update(`coala:schedules:unit_group:${E2E_STOCK_MIN.cdGroupId}`).digest('hex');
  const schedule = db.collection('dp_responsibilityCoverages').doc(scheduleId);
  const scheduleAudit = db.collection('dp_responsibilityCoverageAudit').doc(`${scheduleId}_1`);
  await auth.createUser({ uid, email, password });
  await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'Gestor de Coberturas E2E', isDefaultAdmin: false,
      permissions: { dashboard: { view: true }, settings: { view: true },
        dp: { view: true, responsibilities: { manage: true } } } }),
    user.set({ username: 'Gestor de Coberturas E2E', email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: 'selected', unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId],
      profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  let releaseSchedules!: () => void;
  const schedulesGate = new Promise<void>((resolve) => { releaseSchedules = resolve; });
  let markSchedulesRequested!: () => void;
  const schedulesRequested = new Promise<void>((resolve) => { markSchedulesRequested = resolve; });
  const schedulesList = '**/api/dp/responsibility-coverages?activity=schedules';
  try {
    await page.route(schedulesList, async (route) => {
      markSchedulesRequested();
      await schedulesGate;
      await route.continue();
    });
    const destination = '/dashboard/settings?department=pessoal&tab=responsibility-coverage';
    await page.goto(`/login?next=${encodeURIComponent(destination)}`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/tab=responsibility-coverage/, { timeout: 180_000 });
    await schedulesRequested;
    await page.getByRole('button', { name: 'Contracheques' }).click();
    await expect(page.getByText('Grupo CD E2E', { exact: true })).toBeVisible();
    // A lista antiga responde antes de o usuário abrir o grupo de Contracheques.
    const schedulesResponse = page.waitForResponse(schedulesList);
    releaseSchedules();
    const response = await schedulesResponse;
    expect(response.ok()).toBe(true);
    expect(await response.finished()).toBeNull();
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await page.getByText('Grupo CD E2E', { exact: true }).click();
    const panel = page.locator('[data-ui="side-panel"]');
    await panel.getByRole('button', { name: 'Adicionar nível' }).click();
    await page.getByPlaceholder('Selecione até 20 pessoas').click();
    await expect(page.locator(`[data-value="${E2E_USER.uid}"]`)).toContainText('Administrador E2E');
    await page.locator(`[data-value="${E2E_USER.uid}"]`).click();
    const saveRequest = page.waitForRequest((request) =>
      request.method() === 'PUT' && new URL(request.url()).pathname === '/api/dp/responsibility-coverages');
    await panel.getByRole('button', { name: 'Ativar cobertura' }).click();
    expect((await saveRequest).postDataJSON()).toMatchObject({
      activity: 'payslips', scope: { kind: 'unit_group', id: E2E_STOCK_MIN.cdGroupId }, expectedVersion: 0,
    });
    await expect.poll(async () => (await coverage.get()).get('state')).toBe('active');
    expect((await coverage.get()).get('levels')).toEqual([{ kind: 'people', personIds: [E2E_USER.uid] }]);
    expect((await schedule.get()).exists).toBe(false);
    await expect(panel.getByRole('button', { name: 'Salvar cobertura ativa' })).toBeVisible();
  } finally {
    releaseSchedules();
    await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete(), coverage.delete(), audit.delete(), schedule.delete(), scheduleAudit.delete()]);
  }
});
