import { expect, test, type Page } from '@playwright/test';
import { E2E_USER } from '../support/global-setup';

const fn = { id: 'salary-ui-attendant', name: 'Atendente E2E', isActive: true, compatibleRoleIds: [], updatedAt: '2026-12-01T16:47:58.405Z', salaryRange: { min: 1894.54, max: 1894.54, currency: 'BRL' } };
const event = { id: 'event-ui-cct', schemaVersion: 1, functionId: fn.id, functionName: fn.name, before: { amount: 1787.3, currency: 'BRL', calculation: { type: 'fixed' } }, after: { amount: 1894.54, currency: 'BRL', calculation: { type: 'fixed' } }, effectiveFrom: '2026-11-01', occurredAt: '2026-12-01T16:47:58.405Z', recordedAt: '2026-12-01T18:00:00Z', reason: 'Reajuste da CCT', sourceLabel: 'CCT Comércio 2026/2027', actorName: 'Operação assistida autorizada', provenance: { kind: 'recovered' } };
async function login(page: Page, target: string) {
  await page.goto(`/login?next=${encodeURIComponent(target)}`);
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
}
test('função mostra CCT e registra valor canônico com digitação, centavos, colagem e limpeza', async ({ page }) => {
  test.setTimeout(300_000);
  const bodies: Record<string, unknown>[] = [];
  await page.route('**/api/hr/bootstrap*', route => route.fulfill({ json: { departments: [], roles: [], functions: [fn], units: [], shiftDefinitions: [], access: { canView: true, canManageCatalog: true } } }));
  await page.route(`**/api/hr/functions/${fn.id}/salary-history*`, route => {
    if (route.request().method() === 'POST') { bodies.push(route.request().postDataJSON()); return route.fulfill({ json: { event, unchanged: false } }); }
    return route.fulfill({ json: { entries: [event], nextCursor: null } });
  });
  await login(page, '/dashboard/settings?department=pessoal&tab=roles');
  await page.getByRole('tab', { name: /^Funções/ }).click();
  await page.getByText(fn.name, { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Histórico de remuneração da função' })).toBeVisible();
  await expect(page.getByText('Vigência: 01/11/2026', { exact: true })).toBeVisible();
  await expect(page.getByText('R$ 1.787,30 → R$ 1.894,54')).toBeVisible();
  await expect(page.getByText(/Registro recuperado de evidência preservada/)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('function-salary-history-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Registrar reajuste', exact: true }).click();
  const money = page.getByLabel('Novo salário mensal', { exact: true });
  await money.focus(); await money.press('ControlOrMeta+A'); await money.press('Backspace');
  await expect(money).toHaveValue('');
  await money.pressSequentially('100', { delay: 70 });
  await expect(money).toHaveValue(/R\$\s100,00/);
  await money.pressSequentially('0', { delay: 70 });
  await expect(money).toHaveValue(/R\$\s1\.000,00/);
  await money.press('ControlOrMeta+A'); await money.press('Backspace');
  await money.pressSequentially('1234,56', { delay: 70 });
  await expect(money).toHaveValue(/R\$\s1\.234,56/);
  for (const [pasted, expected] of [['1.000', /R\$\s1\.000,00/], ['1.234,56', /R\$\s1\.234,56/]] as const) {
    await money.evaluate((input, value) => { const clipboard = new DataTransfer(); clipboard.setData('text', value); input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true })); }, pasted);
    await expect(money).toHaveValue(expected);
  }
  await money.press('ControlOrMeta+A'); await money.press('Backspace');
  await expect(money).toHaveValue('');
  await money.pressSequentially('1000', { delay: 70 });
  await page.getByLabel('Vigência', { exact: true }).fill('01/11/2020');
  await expect(page.getByLabel('Vigência', { exact: true })).toHaveValue('01/11/2020');
  await page.getByLabel('Motivo', { exact: true }).fill('Ajuste sintético para verificar entrada');
  await page.getByLabel('Origem', { exact: true }).fill('Aprovação sintética');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath('function-salary-adjustment-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Confirmar reajuste', exact: true }).click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ effectiveFrom: '2020-11-01', configuration: { type: 'fixed', amount: 1000 } });
  expect(bodies[0]).not.toHaveProperty('actorUserId');
});

test('perfil RH identifica referência atual, data de vigência e origem sem afirmar salário individual', async ({ page }) => {
  test.setTimeout(300_000);
  const employeeId = 'salary-ui-person-hr';
  await page.route(`**/api/rh/employee-profile/${employeeId}`, route => route.fulfill({ json: { employee: { bizneo_employee_id: employeeId, auth_uid: E2E_USER.uid, name: 'Pessoa E2E' }, fieldValues: {}, fieldMap: { fields: {} }, cache: { rh_role: 'admin', auth_uid: E2E_USER.uid }, periodo_experiencia: null, changeRequests: [], consentimento_imagem_voz: null, ciencia_privacidade_onboarding: null } }));
  await page.route(`**/api/rh/employee-profile/${employeeId}/salary-history*`, route => route.fulfill({ json: { scope: 'current-function-reference', functions: [{ functionId: fn.id, name: fn.name, current: event.after, entries: [event], nextCursor: null }] } }));
  await login(page, `/dashboard/rh/employees/${employeeId}`);
  await page.getByRole('button', { name: 'Remunerações', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Remuneração de referência das funções atuais' })).toBeVisible();
  await expect(page.getByText(/Não comprova o salário contratual individual/)).toBeVisible();
  await expect(page.getByText('Vigência: 01/11/2026', { exact: true })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('employee-salary-reference.png'), fullPage: true });
});
