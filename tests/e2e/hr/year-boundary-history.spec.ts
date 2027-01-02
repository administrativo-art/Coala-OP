import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { signInToDashboard } from '../support/dashboard-login';
import { E2E_STOCK_MIN } from '../support/global-setup';

const history = [
  { competence: '2026-11' },
  { competence: '2026-12' },
];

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

    await signInToDashboard(page, { email, password });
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
