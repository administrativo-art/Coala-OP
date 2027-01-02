import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { E2E_STOCK_MIN, E2E_USER } from '../support/global-setup';

const history = [
  { competence: '2026-11', title: 'Novembro de 2026' },
  { competence: '2026-12', title: 'Dezembro de 2026' },
];

async function signIn(page: Page, { email, password }: { email: string; password: string }) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 90_000 });
  await expect(page.getByRole('button', { name: 'Notificações' })).toBeVisible({ timeout: 90_000 });
}

test('P17 histórico · PDV × Stone confere novembro e dezembro e reflete fechamento e reabertura', async ({ page }) => {
  test.setTimeout(240_000);
  const mapping = {
    id: 'pdv-p17-history',
    kioskId: 'pdv-p17-kiosk',
    kioskName: 'Unidade sintética P17',
    accountId: 'pdv-p17-account',
    stoneCodes: ['9876543210999'],
    terminalIds: [],
    status: 'active',
    validFrom: '2026-11-01',
    validTo: '2026-12-31',
  };
  type DayState = 'open' | 'closed' | 'reopened';
  const states = new Map<string, DayState>(history.map(({ competence }) => [`${competence}-28`, 'open']));

  await page.route('**/api/financial/stone-mappings?**', (route) =>
    route.fulfill({ json: { items: [mapping], nextCursor: null } }));
  await page.route('**/api/financial/pdv-stone-review?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const from = params.get('from') ?? '';
    const through = params.get('through') ?? '';
    const records = [...states].filter(([date]) => date >= from && date <= through).map(([referenceDate, state]) => {
      const closed = state === 'closed';
      const reopened = state === 'reopened';
      return {
        referenceDate,
        status: closed ? 'closed' : 'attention_required',
        revision: reopened ? 3 : closed ? 2 : 1,
        closedAt: closed ? `${referenceDate}T12:00:00.000Z` : null,
        reopenedAt: reopened ? `${referenceDate}T15:00:00.000Z` : null,
        reopenedReason: reopened ? 'source_changed' : null,
        summary: {
          pdvAmountCents: 1000,
          stoneAmountCents: closed ? 1000 : 800,
          autoCheckedCount: closed ? 1 : 0,
          attentionCount: closed ? 0 : 1,
          sourceIssueCount: 0,
          uncomparedPdvCount: 0,
        },
      };
    });
    return route.fulfill({ json: { from, through, records } });
  });

  await signIn(page, E2E_USER);
  for (const { competence, title } of history) {
    const query = new URLSearchParams({ mapping: mapping.id, stoneCode: mapping.stoneCodes[0], year: '2026' });
    await page.goto(`/dashboard/financial/sales-reconciliation?${query}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Visão anual' })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('article').filter({ hasText: title }).getByRole('link', { name: 'Abrir calendário do mês' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    const date = `${competence}-28`;
    const day = page.getByLabel(new RegExp(`^${date}: .+`));
    await expect(day).toBeVisible();
    await expect(day).not.toHaveAccessibleName(/Fechado|Reaberto por informação tardia/);
    states.set(date, 'closed');
    await page.getByRole('button', { name: 'Atualizar calendário' }).click();
    await expect(page.getByLabel(`${date}: Fechado`)).toBeVisible();
    states.set(date, 'reopened');
    await page.getByRole('button', { name: 'Atualizar calendário' }).click();
    await expect(page.getByLabel(`${date}: Reaberto por informação tardia`)).toBeVisible();
  }
});

test('P17 histórico · Folha de novembro e dezembro reflete o fechamento e a reabertura do Ponto', async ({ page }) => {
  test.setTimeout(240_000);
  const projectId = 'demo-coala-e2e';
  assertFirestoreEmulatorSafety({ projectId });
  const app = getApps().find((entry) => entry.name === 'payroll-history-e2e')
    ?? initializeApp({ projectId }, 'payroll-history-e2e');
  const auth = getAuth(app);
  const db = getFirestore(app, 'coala');
  const uid = `p17-payroll-${randomUUID()}`;
  const email = `${uid}@coala.test`;
  const password = randomUUID();
  const profile = db.collection('profiles').doc(uid);
  const user = db.collection('users').doc(uid);
  const states = new Map(history.map(({ competence }) => [competence, 'closed']));
  const requested = new Set<string>();

  try {
    await auth.createUser({ uid, email, password });
    await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await Promise.all([
      profile.set({ isDefaultAdmin: false, permissions: { dashboard: { view: true }, dp: { view: true, payroll: { view: true } } } }),
      user.set({
        username: 'Operador folha P17',
        email,
        profileId: uid,
        isActive: true,
        sessionVersion: 0,
        unitAccessScope: 'selected',
        unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId],
        profileCompliance: { status: 'complete', policyVersion: 1 },
      }),
    ]);

    await page.route(/\/api\/dp\/payroll-(?:cycles|contacts)(?:\/|\?|$)/, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/context')) {
        const competence = url.searchParams.get('competence') ?? '';
        requested.add(competence);
        const status = states.get(competence);
        const regions = status ? [{
          organizationKey: 'unit:p17',
          name: 'Regional sintética P17',
          status,
          closureVersion: status === 'closed' ? 2 : null,
          personCount: 1,
          cycleId: null,
        }] : [];
        return route.fulfill({ json: { regions, nextCursor: null } });
      }
      if (url.pathname.endsWith('/payroll-contacts')) return route.fulfill({ json: { contact: null } });
      return route.fulfill({ json: { cycle: null, stale: false } });
    });

    await signIn(page, { email, password });
    await page.goto('/dashboard/dp/fechamento', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Folha regional' })).toBeVisible({ timeout: 60_000 });
    for (const { competence } of history) {
      const month = page.getByLabel('Competência');
      await month.fill(competence);
      await expect(month).toHaveValue(competence);
      const regional = page.getByRole('button', { name: /Regional sintética P17/ });
      await expect(regional).toContainText('Ponto fechado · versão 2');
      expect(requested.has(competence)).toBe(true);
      await regional.click();
      await expect(page.getByText(/Regional sintética P17/).first()).toBeVisible();
      states.set(competence, 'open');
      await page.getByRole('button', { name: 'Atualizar regionais' }).click();
      await expect(regional).toContainText('Ponto aberto');
    }
  } finally {
    await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete()]);
  }
});
