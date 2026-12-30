import { expect, test, type Page } from '@playwright/test';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { E2E_ABSENCE_BENEFICIARY, E2E_USER } from '../support/global-setup';

const projectId = 'demo-coala-e2e';
const unitId = 'dp-diarists-unit-e2e';
const scheduleId = 'dp-diarists-schedule-e2e';
const shiftId = 'dp-diarists-shift-e2e';
const cpf = '52998224725';
const nextCpf = '11144477735';
const name = 'Ângela Alves Teste';
const replacement = 'Beatriz Bastos Teste';

async function signIn(page: Page) {
  await page.goto('/login?next=%2Fdashboard%2Fdp%2Fdiarists');
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard\/dp\/diarists$/, { timeout: 180_000 });
}

test('DP cadastra, lança em duas datas, substitui, cancela e preserva o histórico das coberturas', async ({ page }) => {
  test.setTimeout(420_000);
  assertFirestoreEmulatorSafety({ projectId });
  const app = getApps().find(entry => entry.name === 'dp-diarists-e2e') ?? initializeApp({ projectId }, 'dp-diarists-e2e');
  const db = getFirestore(app, 'coala');
  const date = new Date();
  const monthStart = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  const year = monthStart.getFullYear(), month = monthStart.getMonth() + 1;
  const period = `${year}-${String(month).padStart(2, '0')}`;
  const firstDay = `${period}-02`, secondDay = `${period}-04`;
  const monthDays = new Date(year, month, 0).getDate();
  const now = new Date().toISOString();
  const batch = db.batch();
  batch.set(db.collection('dp_units').doc(unitId), { name: 'Unidade Diaristas E2E', timeZone: 'America/Fortaleza', createdAt: now });
  batch.set(db.collection('dp_schedules').doc(scheduleId), { name: 'Escala Diaristas E2E', unitId, year, month, shiftIds: [], createdAt: now });
  batch.set(db.collection('dp_shiftDefinitions').doc(shiftId), {
    name: 'Virada E2E', code: 'VIR-E2E', unitId, startTime: '08:00', endTime: '08:00', overnight: true,
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6], createdAt: now, updatedAt: now,
  });
  batch.update(db.collection('users').doc(E2E_ABSENCE_BENEFICIARY.uid), { unitIds: [unitId] });
  await batch.commit();

  await page.setViewportSize({ width: 390, height: 844 });
  const [directoryResponse] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/dp/diarists'
      && response.request().method() === 'GET', { timeout: 180_000 }),
    signIn(page),
  ]);
  expect(directoryResponse.ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Diaristas' })).toBeVisible();
  await expect(page.getByText('Nenhuma diarista encontrada.')).toBeVisible();
  await page.getByRole('button', { name: 'Nova diarista' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nome completo').fill(name);
  await dialog.getByLabel('CPF', { exact: true }).fill(cpf);
  await dialog.getByLabel('Telefone (opcional)').fill('85900000000');
  await dialog.getByLabel('Chave Pix (opcional)').fill('pix-e2e@coala.test');
  const amount = dialog.getByLabel('Valor padrão (opcional)');
  await amount.pressSequentially('1000', { delay: 45 });
  await expect(amount).toHaveValue(/R\$\s*1\.000,00/);
  for (const pasted of ['1.000', '1.234,56']) {
    await amount.evaluate((element, pasteText) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text', pasteText);
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    }, pasted);
    await expect(amount).toHaveValue(new RegExp(pasted.replace('.', '\\.').replace(/$/, pasted.includes(',') ? '' : ',00')));
  }
  await amount.fill('');
  await expect(amount).toHaveValue('');
  await amount.pressSequentially('100', { delay: 45 });
  await expect(amount).toHaveValue(/R\$\s*100,00/);
  await dialog.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Diarista cadastrada.' })).toBeVisible();
  const stored = await db.collection('dp_diarists').where('fullName', '==', name).get();
  expect(stored.docs[0].get('defaultAmount')).toBe(100);
  const paginationFixtures = db.batch();
  for (let index = 1; index <= 51; index += 1) {
    const fillerId = `page-fixture-${String(index).padStart(2, '0')}`;
    paginationFixtures.set(db.collection('dp_diarists').doc(fillerId), {
      workspaceId: 'coala', namespace: 'main.diarists', active: true,
      fullName: index === 51 ? 'Bbb Diarista da segunda página' : `Aaa Diarista ${index}`, availability: null,
    });
    paginationFixtures.set(db.collection('dp_diarist_coverages').doc(fillerId), {
      workspaceId: 'coala', diaristNamespace: 'main.diarists', date: `${period}-28`, period, scheduleId, unitId,
      unitName: 'Unidade Diaristas E2E', diaristId: fillerId, diaristName: `Diarista da paginação ${index}`,
      shiftDefinitionId: shiftId, shiftName: 'Virada E2E', startTime: '08:00', endTime: '08:00', overnight: true,
      status: 'cancelled', version: 2, reason: 'Registro sintético', replacedUserId: null, replacedUserName: null,
      createdAt: now, updatedAt: now,
    });
  }
  await paginationFixtures.commit();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/dashboard/dp/schedules/${scheduleId}`);
  const alert = page.getByRole('button', { name: /Escala vazia/ });
  await expect(page.getByRole('heading', { name: 'Escala Diaristas E2E' })).toBeVisible({ timeout: 150_000 });
  const continueCoverages = page.getByRole('button', { name: 'Carregar mais coberturas' });
  await expect(continueCoverages).toBeVisible({ timeout: 60_000 });
  await expect(alert).toContainText('Contagem pendente');
  await expect(page.getByText('Ainda há coberturas por carregar.', { exact: false })).toBeVisible();
  await continueCoverages.click();
  await expect(alert).toContainText(new RegExp(`${monthDays}\\s*dias sem escala`), { timeout: 60_000 });
  const row = (day: string) => page.locator(`tr[data-schedule-date="${day}"]`);
  const openWeek = async (day: number) => {
    const week = Math.ceil((monthStart.getDay() + day) / 7);
    const toggle = page.getByRole('button', { name: new RegExp(`Semana ${week},`) });
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  };
  await openWeek(2);
  await openWeek(4);
  await row(firstDay).getByRole('button', { name: 'Lançar no dia' }).click();
  await page.getByRole('button', { name: 'Cobertura por diarista', exact: true }).click();
  const nameSearch = dialog.getByLabel('Buscar diarista por nome');
  const candidate = dialog.getByRole('radio', { name, exact: true });
  await nameSearch.fill('aaa');
  await expect(dialog.getByRole('radio', { name: 'Aaa Diarista 1', exact: true })).toBeVisible();
  await nameSearch.fill('angela');
  await expect(dialog.getByText('Nenhuma correspondência nas páginas carregadas.')).toBeVisible();
  await expect(candidate).toHaveCount(0);
  await dialog.getByText('Buscar por CPF', { exact: true }).click();
  await dialog.getByLabel('CPF da diarista').fill('529.982.247-25');
  const cpfLookup = page.waitForResponse(response => {
    const request = response.request();
    return new URL(response.url()).pathname === '/api/dp/diarists'
      && request.method() === 'POST' && request.postDataJSON()?.action === 'lookup_cpf';
  });
  await dialog.getByRole('button', { name: 'Buscar CPF' }).click();
  const lookupResponse = await cpfLookup;
  expect(lookupResponse.ok()).toBe(true);
  expect(new URL(lookupResponse.url()).search).toBe('');
  expect(lookupResponse.request().postDataJSON()).toEqual({ action: 'lookup_cpf', cpf });
  expect(await lookupResponse.json()).toEqual({ id: stored.docs[0].id });
  await candidate.check();
  await nameSearch.fill('bbb');
  await dialog.getByRole('button', { name: 'Carregar mais diaristas' }).click();
  await expect(dialog.getByRole('radio', { name: 'Bbb Diarista da segunda página' })).toBeVisible();
  await nameSearch.fill('aaa');
  await expect(dialog.getByRole('radio', { name: 'Aaa Diarista 1', exact: true })).toBeVisible();
  await nameSearch.fill('angela');
  await expect(candidate).toBeChecked();

  await dialog.getByLabel('Turno do catálogo').click();
  await page.getByRole('option', { name: /Virada E2E.*08:00–08:00 do dia seguinte/ }).click();
  await dialog.getByRole('checkbox', { name: `04/${String(month).padStart(2, '0')}/${year}` }).check();
  await dialog.getByLabel('Pessoa substituída (opcional)').click();
  await page.getByRole('option', { name: E2E_ABSENCE_BENEFICIARY.name }).click();
  await dialog.getByLabel('Motivo da cobertura').fill('Feira de sábado local');
  await dialog.getByRole('button', { name: 'Revisar cobertura' }).click();
  await expect(dialog.getByRole('heading', { name: 'Prévia da cobertura' })).toBeVisible();
  await expect(dialog.getByText('Virada E2E · 08:00–08:00 do dia seguinte')).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Datas da prévia' }).getByRole('listitem')).toHaveCount(2);
  await expect(dialog.getByText('Indicar a pessoa substituída não altera o turno, o ponto ou o registro de falta dela.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirmar cobertura' }).click();
  await expect(alert).toContainText(new RegExp(`${monthDays - 2}\\s*dias sem escala`));
  await expect(row(firstDay).getByRole('button', { name: `Cobertura de ${name}` })).toContainText('08:00–08:00 do dia seguinte');
  await expect(row(secondDay).getByRole('button', { name: `Cobertura de ${name}` })).toBeVisible();
  await expect(page.getByText('pix-e2e@coala.test', { exact: false })).toHaveCount(0);
  await expect(page.getByText(cpf, { exact: false })).toHaveCount(0);

  await row(secondDay).getByRole('button', { name: `Cobertura de ${name}` }).click();
  await dialog.getByRole('button', { name: 'Editar ou substituir' }).click();
  await dialog.getByRole('button', { name: 'Cadastrar diarista' }).click();
  await dialog.getByLabel('Nome completo').fill(replacement);
  await dialog.getByLabel('CPF', { exact: true }).fill(nextCpf);
  await dialog.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(dialog.getByText(`Selecionada · ${replacement}`)).toBeVisible();
  await dialog.getByRole('button', { name: 'Revisar cobertura' }).click();
  await dialog.getByRole('button', { name: 'Confirmar cobertura' }).click();
  await expect(row(secondDay).getByRole('button', { name: `Cobertura de ${replacement}` })).toBeVisible();

  await row(secondDay).getByRole('button', { name: `Cobertura de ${replacement}` }).click();
  await expect(dialog.getByText(/Antes · Ângela Alves Teste/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancelar cobertura' }).click();
  await dialog.getByLabel('Motivo do cancelamento').fill('A cobertura foi dispensada');
  await dialog.getByRole('button', { name: 'Confirmar cancelamento' }).click();
  await expect(alert).toContainText(new RegExp(`${monthDays - 1}\\s*dias sem escala`));
  await expect(row(secondDay).getByRole('button', { name: `Cobertura de ${replacement}, cancelada` })).toBeVisible();

  await page.goto('/dashboard/dp/diarists');
  async function openDirectoryDiarist() {
    await page.getByRole('button', { name: 'Carregar mais diaristas' }).click();
    await page.getByRole('button', { name: new RegExp(name) }).click();
  }
  await openDirectoryDiarist();
  await dialog.getByRole('button', { name: 'Inativar diarista' }).click();
  await expect(dialog.getByRole('list', { name: 'Prévia das coberturas futuras' }).getByRole('listitem')).toHaveCount(1);
  await dialog.getByRole('radio', { name: 'Cancelar selecionadas' }).check();
  await dialog.getByRole('checkbox', { name: /Unidade Diaristas E2E/ }).check();
  await dialog.getByLabel('Motivo', { exact: true }).fill('Encerramento de disponibilidade');
  await dialog.getByRole('button', { name: 'Confirmar inativação' }).click();
  await expect(page.getByText('Diarista inativada. Uma cobertura foi cancelada.')).toBeVisible();
  await openDirectoryDiarist();
  await expect(dialog.getByText('Cadastro inativado')).toBeVisible();
  await dialog.getByRole('button', { name: 'Reativar diarista' }).click();
  await dialog.getByLabel('Motivo', { exact: true }).fill('Disponibilidade retomada');
  await dialog.getByRole('button', { name: 'Confirmar reativação' }).click();
  await expect(page.getByText('Diarista reativada.')).toBeVisible();
  await openDirectoryDiarist();
  await expect(dialog.getByText('Cadastro reativado')).toBeVisible();

  const coverages = await db.collection('dp_diarist_coverages').where('scheduleId', '==', scheduleId).get();
  const launched = coverages.docs.filter(item => [firstDay, secondDay].includes(item.get('date')));
  expect(launched.map(item => item.get('status'))).toEqual(['cancelled', 'cancelled']);
  expect(launched.every(item => item.get('overnight') === true)).toBe(true);
  const schedule = db.collection('dp_schedules').doc(scheduleId);
  const [ordinaryShifts, revisions] = await Promise.all([schedule.collection('shifts').get(), schedule.collection('revisions').get()]);
  expect(ordinaryShifts.empty).toBe(true);
  expect(revisions.empty).toBe(true);
});
