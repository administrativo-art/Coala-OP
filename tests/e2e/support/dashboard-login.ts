import { expect, type Page } from '@playwright/test';

export async function signInToDashboard(page: Page, { email, password }: { email: string; password: string }) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 120_000 });
  await expect(page.getByRole('button', { name: 'Notificações' })).toBeVisible({ timeout: 90_000 });
}
