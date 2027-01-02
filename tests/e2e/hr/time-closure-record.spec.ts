import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';

import { E2E_USER } from '../support/global-setup';

const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const monthsAgo = (count: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - count, 15)).toISOString().slice(0, 7);
};
const cardName = (competence: string) => new RegExp(`^${MONTH_NAMES[Number(competence.slice(5, 7)) - 1]}`);

test('perfil somente Ponto conserva calendário e etapas sem consultar a folha', async ({ page }) => {
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((entry) => entry.name === 'point-only-ui-e2e') ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'point-only-ui-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala');
  const uid = `point-only-${randomUUID().slice(0, 8)}`, email = `${uid}@coala.test`, password = `point-${randomUUID()}`;
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid);
  await auth.createUser({ uid, email, password });
  await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'Operador só Ponto', isDefaultAdmin: false, permissions: { dashboard: { view: true }, dp: { view: true, timeClosure: { close: true } } } }),
    user.set({ username: 'Operador só Ponto', email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: 'selected', unitAccessUnitIds: [], profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  const month = monthsAgo(1);
  let payrollReads = 0;
  await page.route(/\/api\/dp\/payroll-/, async (route) => { payrollReads++; await route.fulfill({ status: 500, json: { error: 'Folha não autorizada neste perfil' } }); });
  await page.route('**/api/dp/time-recording/closures?**', (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.searchParams.get('alerts') ? { expectedVersion: 0, pendingOutsideScope: 0, alerts: [] }
      : { competence: url.searchParams.get('competence'), closure: null, people: [], pending: { adjustments: 0, absences: 0, shiftSwaps: 0 },
        counts: { adjustments: 0, absences: 0, shiftSwaps: 0 }, truncated: false, can: { close: false, reopen: false }, organizationEnabled: false } });
  });
  try {
    await page.goto('/login'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    await page.goto('/dashboard/dp/fechamento');
    await expect(page.getByRole('heading', { name: 'Fechamento mensal' })).toBeVisible();
    await page.getByRole('button', { name: new RegExp(`^${month.slice(0, 4)} ·`) }).click();
    await page.getByRole('button', { name: cardName(month) }).click();
    const macro = page.getByRole('navigation', { name: 'Etapas do fechamento mensal' });
    await expect(macro.getByRole('button')).toHaveCount(4);
    // Equipe vazia não fica presa em "Abrindo…".
    await expect(page.getByText('Nenhuma pessoa na equipe desta competência.')).toBeVisible();
    await expect(page.getByText(/Abrindo a primeira pessoa/)).toHaveCount(0);
    await macro.getByRole('button', { name: /^Fechamento da folha/ }).click();
    await expect(page.getByText('Esta etapa exige acesso à folha regional.')).toBeVisible();
    await macro.getByRole('button').first().click();
    await page.getByRole('button', { name: 'Todos os meses' }).first().click();
    await expect(macro).toHaveCount(0);
    expect(payrollReads).toBe(0);
  } finally { await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete()]); }
});

test('Fechamento do ponto: mês aberto e fechado abrem no registro da pessoa; a visão da regional continua acessível', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  // Dois meses já terminados: um aberto (com alertas do servidor) e um fechado.
  const openMonth = monthsAgo(2);
  const closedMonth = monthsAgo(3);
  const date = (day: number) => `${openMonth}-${String(day).padStart(2, '0')}`;
  const shift = (day: number) => ({ date: date(day), type: 'work', startTime: '10:00', endTime: '16:15', overnight: false, unitId: 'unit-e2e', unitName: 'Unidade E2E',
    shiftName: 'Turno E2E', breakType: 'fixed', breakStart: '13:00', breakEnd: '13:15', breakDurationMinutes: 15, expectedPunches: 4 });
  const marking = (day: number, time: string, nsr: number) => ({ receiptId: `${nsr}`.padStart(64, 'a'), workDate: date(day), nsr, markedAt: `${date(day)}T${time}:00-0300`,
    executionUnitId: 'unit-e2e', receiptStatus: 'available' });
  const person = (uid: string, name: string, absences: unknown[] = []) => ({ uid, name, adjustments: [], absences, shiftSwaps: [] });
  const automatic = { id: 'automatic-e2e', typeName: 'Falta injustificada automática', startDate: date(6), endDate: date(6), startTime: null, endTime: null,
    quantity: 1, unit: 'day', status: 'approved', approval: 'automatic_timeout', decidedBy: null, decidedAt: null, attachmentCount: 0, automatic: true };
  const people = [person('closure-ana-e2e', 'Ana Fechamento E2E'), person('closure-bia-e2e', 'Bia Fechamento E2E', [automatic])];
  const counts = { adjustments: 0, absences: 0, shiftSwaps: 0 };
  const alertCalls: string[] = [];
  const closedGate = { release: null as (() => void) | null };
  let holdClosedMonth = true;
  const overtimeSaved: Array<Record<string, unknown>> = [];
  const released: Array<Record<string, unknown>> = [];
  const marked: Array<Record<string, unknown>> = [];
  const breakDecisions: Array<Record<string, unknown>> = [];
  const marksView = (uid: string) => {
    const stamp = { by: E2E_USER.uid, at: `${date(8)}T12:00:00.000Z` };
    const mine = marked.filter((item) => item.employeeUid === uid);
    const abono = [...mine].reverse().find((item) => item.action === 'markAbono');
    return { competence: openMonth, closed: false, revision: mine.length, canMark: true, canAbonar: true,
      monthChecked: mine.some((item) => item.action === 'markMonth') ? stamp : null, warnings: {},
      abonos: abono?.checked ? { [String(abono.date)]: { ...stamp, reason: abono.reason } } : {} };
  };
  const overtimeOption = { destination: 'payroll', categoryId: 'he1', name: 'HE1', ratePercent: 50 };
  // Respostas simuladas do servidor: o cálculo e as recusas são cobertos no teste de integração do fechamento.
  const overtimeView = (uid: string) => ({ enabled: true, competence: openMonth, closed: false, closureVersion: 0, canDecide: true, revision: overtimeSaved.length,
    days: uid !== 'closure-bia-e2e' ? [] : [{ date: date(5), sourceMinutes: 27, suggestion: overtimeOption, blockedReason: null, outdated: null,
      options: [overtimeOption, { ...overtimeOption, destination: 'time_bank', factor: 1 }],
      decision: overtimeSaved.length ? { date: date(5), sourceMinutes: 27, policy: { id: 'p', version: 1 }, parts: overtimeSaved[0].parts, reason: overtimeSaved[0].reason,
        decidedBy: E2E_USER.uid, decidedAt: `${date(8)}T12:00:00.000Z` } : null }],
    review: { fingerprint: 'a'.repeat(64), confirmation: null, confirmEnabled: false, undecided: [], openMinutes: 0, confirmBlockers: [],
      days: [{ date: date(5), status: 'computed', workedMinutes: 507, plannedMinutes: 480, referenceMinutes: 480, deltaMinutes: 27 }],
      policies: [{ id: 'p', version: 1, name: 'Política E2E', validFrom: `${openMonth}-01`, timeBank: { enabled: true }, dailyLimitMinutes: null, weeklyLimitMinutes: null,
        categories: [{ id: 'he1', name: 'HE1', trigger: 'workday', ratePercent: 50, destination: 'payroll', requiresApproval: true }] }],
      lines: [{ date: date(5), line: overtimeSaved.length ? { nature: 'payroll_overtime', minutes: 27, reason: 'worked_more', categoryId: 'he1', ratePercent: 50, decided: true }
        : { nature: 'review', minutes: 27, reason: 'pending_approval', categoryId: 'he1', ratePercent: 50 } }] } });

  // A lista de meses volta sempre para o ano atual; o mês do ensaio pode estar no ano anterior.
  const openCard = async (competence: string) => {
    if (competence.slice(0, 4) !== String(new Date().getUTCFullYear())) await page.getByRole('button', { name: /encerrado/ }).click();
    await page.getByRole('button', { name: cardName(competence) }).click();
  };

  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });

  await page.route('**/api/collaborator/absence-requests/options?**', (route) => route.fulfill({ json: { capabilities: { canCreate: true, catalogDatabase: 'coala-rh' }, absenceTypes: [
      { id: 'system-abono', name: 'Abono', units: ['day'] }, { id: 'system-abono-parcial', name: 'Abono parcial', units: ['hour'] },
      { id: 'other', name: 'Outro tipo', units: ['day'] }] } }));
  await page.route('**/api/dp/time-recording/**', async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    const competence = url.searchParams.get('competence') ?? '';
    if (url.pathname.endsWith('/closures')) {
      if (route.request().method() === 'POST' && route.request().postDataJSON()?.action === 'decideOvertime') {
        overtimeSaved.push(route.request().postDataJSON());
        return json({ revision: 1, decision: null });
      }
      if (route.request().method() === 'POST' && route.request().postDataJSON()?.action === 'justifyAlert') {
        released.push(route.request().postDataJSON());
        return json({ by: E2E_USER.uid, at: `${date(8)}T12:00:00.000Z`, reason: 'ok' });
      }
      if (route.request().method() === 'POST' && String(route.request().postDataJSON()?.action).startsWith('mark')) {
        marked.push(route.request().postDataJSON());
        return json({ revision: marked.length });
      }
      if (url.searchParams.get('marksOf')) return json(marksView(url.searchParams.get('marksOf')!));
      if (url.searchParams.get('overtimeOf')) return json(overtimeView(url.searchParams.get('overtimeOf')!));
      if (url.searchParams.get('alerts')) {
        alertCalls.push(competence);
        return json({ expectedVersion: 0, pendingOutsideScope: 0, alerts: [{ employeeUid: 'closure-bia-e2e', date: date(7), incidents: ['odd'], fingerprint: 'f', unitIds: [], canJustify: true, decision: null }] });
      }
      if (url.searchParams.get('payroll')) return json({ competence, version: 1, ready: false, total: 0, readyCount: 0, people: [] });
      if (competence === closedMonth && holdClosedMonth) {
        await new Promise<void>((resolve) => { closedGate.release = resolve; });
        holdClosedMonth = false;
      }
      const closure = competence === closedMonth ? { status: 'closed', version: 1, closedAt: `${closedMonth}-28T12:00:00.000Z`, closedBy: E2E_USER.uid, manifestHash: 'c'.repeat(64), changes: null, reopenings: [] } : null;
      return json({ competence, closure, people, pending: counts, counts, truncated: false, can: { close: true, reopen: true } });
    }
    if (url.pathname.includes('/employees/')) {
      const uid = url.pathname.split('/').pop()!;
      const bia = uid === 'closure-bia-e2e';
      return json({ employee: { uid, name: people.find((item) => item.uid === uid)?.name ?? uid },
        schedule: { month: openMonth, shifts: [shift(5), shift(6), shift(7)], truncated: false },
        history: { truncated: false, markings: bia
          ? [marking(5, '09:58', 1), marking(5, '13:00', 2), marking(5, '13:15', 3), marking(5, '16:15', 4), marking(7, '09:57', 5), marking(7, '13:02', 6), marking(7, '13:18', 7)]
          : [5, 6, 7].flatMap((day) => [marking(day, '10:00', day * 10 + 1), marking(day, '13:00', day * 10 + 2), marking(day, '13:15', day * 10 + 3), marking(day, '16:15', day * 10 + 4)]) },
        absences: [], adjustments: [], treatments: [], unitNames: { 'unit-e2e': 'Unidade E2E' } });
    }
    if (url.pathname.endsWith('/closing-progress')) return json({ closure: { status: 'closed', version: 1 }, counts: { total: 2, closed: 1, pending: 1, overdue: 0 }, overdue: [], finalization: null,
      people: [{ uid: 'closure-ana-e2e', name: 'Ana Fechamento E2E', status: 'closed', packageStatus: 'signed', phase: 'signed', sentAt: null, closedAt: null, overdue: false },
        { uid: 'closure-bia-e2e', name: 'Bia Fechamento E2E', status: 'pending', packageStatus: 'not_sent', phase: 'awaiting_payslip', released: false, sentAt: null, closedAt: null, overdue: false }] });
    if (url.pathname.endsWith('/closing-packages')) return json({ closure: { status: 'closed', version: 1 }, payslip: null, email: true, reconciliation: { status: 'missing' }, package: null });
    if (url.pathname.endsWith('/time-bank') && route.request().method() === 'POST' && route.request().postDataJSON()?.action === 'decide_break') {
      breakDecisions.push(route.request().postDataJSON());
      return json({ movement: {} });
    }
    if (url.pathname.endsWith('/time-bank') && url.searchParams.get('breaksOf')) return json({ competence: closedMonth, closureVersion: 1, canDecide: true,
      items: url.searchParams.get('employeeUid') !== 'closure-bia-e2e' ? [] : [{ date: `${closedMonth}-05`, restKind: 'intrajornada', required: true, systemMinutes: null,
        restReview: null, breakInfo: { plannedMinutes: 60, pauses: [20] },
        decision: breakDecisions.length ? { minutes: breakDecisions[0].minutes, reason: breakDecisions[0].reason, at: `${closedMonth}-28T12:00:00.000Z` } : null }] });
    if (url.pathname.endsWith('/time-bank')) return json({ policy: null, statement: null, closures: {}, previewCompetences: [] });
    if (url.pathname.endsWith('/day-corrections')) return json({ items: [] });
    // O botão de ponto do topo consulta as opções em qualquer página.
    if (url.pathname.endsWith('/options')) return json({ workDate: date(1), eligible: false, markingEnabled: false, executionUnits: [],
      officialClock: { available: true, instant: `${date(1)}T12:00:00.000Z`, timeZone: 'America/Belem' } });
    return route.fallback();
  });

  await page.goto('/dashboard/dp/fechamento', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Fechamento mensal' })).toBeVisible({ timeout: 180_000 });
  // As pessoas fictícias não têm cadastro: o fechamento as agrupa em "Sem unidade financeira".
  await page.locator('aside').getByRole('button', { name: /Sem unidade financeira/ }).click();
  await openCard(openMonth);
  const macro = page.getByRole('navigation', { name: 'Etapas do fechamento mensal' });
  await expect(macro.getByRole('button')).toHaveCount(4);
  await macro.getByRole('button', { name: /^Fechamento da folha/ }).click();
  await expect(macro.getByRole('button', { name: /^Fechamento da folha/ })).toHaveAttribute('aria-current', 'step');
  await macro.getByRole('button').first().click();

  // Abre direto na primeira pessoa com algo a tratar (Bia, a segunda da lista).
  await expect(page.getByRole('heading', { name: 'Bia Fechamento E2E', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('1 trava o fechamento')).toBeVisible();
  await expect(page.getByLabel('1 dia com alerta que trava')).toBeVisible();
  await expect(page.getByLabel('1 falta automática')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Falta automática' })).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: 'Dia sem batidas' })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'trava o fechamento' })).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('combobox', { name: 'Pessoa da regional' }).selectOption('closure-ana-e2e');
  await expect(page.getByRole('heading', { name: 'Ana Fechamento E2E', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Pessoa da regional' }).selectOption('closure-bia-e2e');
  await expect(page.getByRole('heading', { name: 'Bia Fechamento E2E', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Pessoa da regional' }).selectOption('');
  await expect(page.getByRole('combobox', { name: 'Pessoa da regional' })).toHaveValue('');
  await expect(page.getByRole('heading', { name: 'Bia Fechamento E2E', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Todos os meses' }).first()).toBeVisible();
  await macro.getByRole('button', { name: /^Fechamento da folha/ }).click();
  await macro.getByRole('button').first().click();
  await expect(page.getByRole('combobox', { name: 'Pessoa da regional' })).toHaveValue('');
  await expect(page.getByRole('heading', { name: 'Bia Fechamento E2E', exact: true })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Pessoa da regional' }).selectOption('closure-bia-e2e');
  await expect(page.getByRole('heading', { name: 'Bia Fechamento E2E', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: testInfo.outputPath('registro-da-pessoa.png'), fullPage: true });
  await page.getByText('Mês em um olhar').click();
  await page.getByText('Horas do mês (prévia)').click();
  await page.screenshot({ path: testInfo.outputPath('cards-abertos.png'), fullPage: true });

  await expect(page.locator('aside').getByText('sem pedido nem alerta que trave').first()).toBeVisible();
  await expect(page.getByText('1 de 2 sem pedido nem alerta que trave')).toBeVisible();
  // A fila do modal traz os dias "A tratar": a falta automática sem abono (06) e o alerta que trava (07).
  await page.getByRole('button', { name: new RegExp(`^Abrir dia 07/${openMonth.slice(5, 7)}`) }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('navigation', { name: 'Dias a tratar' }).getByRole('button')).toHaveCount(2);
  await expect(dialog.getByText('Dia 2 de 2 a tratar')).toBeVisible();
  await expect(dialog.getByText('1 · Evidências do dia')).toBeVisible();
  await expect(dialog.getByText('2 · Decisão do DP')).toBeVisible();
  await expect(dialog.getByText('Trava o fechamento', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'Batidas às 09:57, 13:02, 13:18' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Devolver dia ao colaborador' })).toBeVisible();
  // Liberar fica recolhido, exige motivo e justificativa, e envia a impressão e a versão que o servidor devolveu.
  const releaseCard = dialog.getByRole('region', { name: 'Liberar o dia' });
  await releaseCard.getByRole('button', { name: 'Liberar o dia sem correção' }).click();
  await releaseCard.getByRole('button', { name: 'Liberar este dia' }).click();
  await expect(releaseCard.getByRole('alert')).toContainText('motivo');
  await releaseCard.getByRole('combobox', { name: 'Motivo da liberação' }).click();
  await page.getByRole('option', { name: 'Conferido com a liderança' }).click();
  await releaseCard.getByRole('textbox', { name: 'Justificativa do RH' }).fill('Conferido com a responsável da unidade.');
  await page.screenshot({ path: testInfo.outputPath('liberar-o-dia.png') });
  await releaseCard.getByRole('button', { name: 'Liberar este dia' }).click();
  await expect(releaseCard.getByText('Alerta liberado')).toBeVisible();
  expect(released).toHaveLength(1);
  expect(released[0]).toMatchObject({ competence: openMonth, expectedVersion: 0, employeeUid: 'closure-bia-e2e', fingerprint: 'f',
    reason: 'Conferido com a liderança. Conferido com a responsável da unidade.' });
  await page.screenshot({ path: testInfo.outputPath('modal-do-dia.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();

  // A liberação acima manda reler os alertas uma vez; a contagem só começa depois que essa leitura chega.
  await expect.poll(() => alertCalls.length).toBe(2);

  // Abrir o dia e fechar sem decidir não relê os alertas da equipe.
  const before = alertCalls.length;
  await page.getByRole('button', { name: new RegExp(`^Abrir dia 07/${openMonth.slice(5, 7)}`) }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
  expect(alertCalls.length).toBe(before);

  await page.getByRole('button', { name: new RegExp(`^Ver falta 06/${openMonth.slice(5, 7)}`) }).click();
  await page.getByRole('button', { name: 'Aplicar abono' }).click();
  const form = page.getByRole('dialog').last();
  await form.getByRole('combobox').first().click();
  await expect(page.getByRole('option', { name: 'Abono', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Outro tipo' })).toHaveCount(0);
  await page.getByRole('option', { name: 'Abono parcial' }).click();
  await expect(form.getByLabel('Hora de início')).toBeVisible();
  await expect(form.getByLabel('Data de início')).toHaveValue(date(6));
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
  expect(marked).toHaveLength(0);

  // Hora extra do dia: a escolha é enviada com o tempo e a revisão lidos, sem reler os alertas da equipe.
  // A lista saiu da etapa 1 (a etapa 2 trata a extra); o modal do dia continua definindo o destino.
  await expect(page.getByRole('region', { name: 'Hora extra por dia' })).toHaveCount(0);
  await page.getByRole('button', { name: new RegExp(`^05/${openMonth.slice(5, 7)}/`) }).click();
  const card = page.getByRole('dialog').getByRole('region', { name: 'Hora extra do dia' });
  await card.getByRole('button', { name: 'Conferir dia e definir a extra' }).click();
  await expect(card.getByRole('alert')).toContainText('motivo');
  await card.getByRole('combobox', { name: 'Motivo da conferência' }).click();
  await page.getByRole('option', { name: 'Cobertura de colega' }).click();
  await page.screenshot({ path: testInfo.outputPath('hora-extra-do-dia.png') });
  await card.getByRole('button', { name: 'Conferir dia e definir a extra' }).click();
  await expect(card.getByText('Definida', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Mudar escolha' })).toBeVisible();
  expect(overtimeSaved).toHaveLength(1);
  expect(overtimeSaved[0]).toMatchObject({ employeeUid: 'closure-bia-e2e', date: date(5), sourceMinutes: 27, expectedRevision: 0,
    reason: 'Cobertura de colega', parts: [{ destination: 'payroll', categoryId: 'he1', minutes: 27 }] });
  await page.screenshot({ path: testInfo.outputPath('hora-extra-definida.png') });
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();

  await page.getByRole('button', { name: 'Anterior' }).click();
  await expect(page.getByRole('heading', { name: 'Ana Fechamento E2E', exact: true })).toBeVisible();
  // Etapa 2 (abre para quem não tem pendência): revisão do mês; a confirmação está desligada e não aparece.
  await page.getByRole('list', { name: 'Trilha de fechamento' }).getByRole('button', { name: /Banco de horas e extras/ }).click();
  await expect(page.getByRole('region', { name: 'Resumo do mês' }).getByRole('row').filter({ hasText: 'HE1 · 50%' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Como chegamos ao saldo' })).toBeVisible();
  await expect(page.getByRole('group').filter({ hasText: 'Dias com hora extra' }).getByText('Folha · 50%').first()).toBeVisible();
  await expect(page.getByText(/Política de hora extra aplicada · Política E2E/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirmar banco e extras' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continuar para o resumo' }).click();
  // O fechamento só sai da conferência, que mostra todas as pessoas antes do clique.
  await expect(page.getByRole('button', { name: 'Fechar o mês (todas as organizações)' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Conferir todas as organizações' }).click();
  const check = page.getByRole('region', { name: 'Conferência antes de fechar' });
  await expect(check.getByRole('row').filter({ hasText: 'Fechamento E2E' })).toHaveCount(2);
  await expect(check.getByText('Conferindo', { exact: false })).toHaveCount(0);
  await expect(check.getByRole('button', { name: 'Fechar o mês (todas as organizações)' })).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('conferencia-com-dados.png') });
  await check.getByRole('button', { name: 'Voltar à pessoa' }).click();
  await page.getByRole('list', { name: 'Trilha de fechamento' }).getByRole('button', { name: /Banco de horas e extras/ }).click();
  await page.screenshot({ path: testInfo.outputPath('etapa2-revisao.png'), fullPage: true });
  await page.getByRole('button', { name: 'Todos os meses' }).first().click();
  await openCard(closedMonth);
  await expect.poll(() => Boolean(closedGate.release)).toBe(true);
  await expect(page.getByText('Consultando Ponto')).toBeVisible();
  // Enquanto o mês carrega, nenhuma pessoa do mês anterior reaparece.
  await expect(page.getByRole('heading', { name: /Fechamento E2E/ })).toHaveCount(0);
  closedGate.release?.();
  await expect(page.getByText('Ponto fechado · versão 1')).toBeVisible({ timeout: 60_000 });
  // Mês fechado também abre numa pessoa (a primeira da equipe), sem esperar alertas.
  await expect(page.getByRole('heading', { name: 'Ana Fechamento E2E', exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Trilha de fechamento' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('mes-fechado-pessoa.png'), fullPage: true });
  await page.getByRole('button', { name: 'Visão da regional' }).click();
  await expect(page.getByRole('button', { name: 'Consultar justificativas do fechamento' })).toBeVisible();
  await macro.getByRole('button', { name: /^Pagamento/ }).click();
  await macro.getByRole('button').first().click();
  await expect(page.getByRole('button', { name: 'Consultar justificativas do fechamento' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Fechamento E2E/ })).toHaveCount(0);
  // Mês fechado: a lateral agrupa as pessoas pela etapa de cada uma.
  const sidebar = page.locator('aside').filter({ hasText: 'Concluídas' });
  await expect(sidebar.getByText('Liberar ao contador')).toBeVisible();
  await expect(sidebar.getByRole('button', { name: /Bia Fechamento E2E.*Aguardando contracheque/ })).toBeVisible();
  await expect(sidebar.getByText('1 de 2 assinadas')).toBeVisible();
  await sidebar.getByRole('button', { name: /Bia Fechamento E2E/ }).click();
  await expect(page.getByText('Etapa 4 de 7 · Aguardando contracheque')).toBeVisible();
  // Intervalo apontado no fechamento: o DP decide na etapa 2, com o tempo sugerido pelas pausas e motivo obrigatório.
  await page.getByRole('list', { name: 'Trilha de fechamento' }).getByRole('button', { name: /Banco de horas e extras/ }).click();
  const breaks = page.getByRole('region', { name: 'Intervalo e descanso' });
  await expect(breaks.getByText('Falta decidir (trava a liberação ao contador)')).toBeVisible();
  await breaks.getByRole('button', { name: /^Decidir Intervalo de descanso e refeição de 05/ }).click();
  await expect(breaks.getByRole('textbox', { name: /^Tempo a pagar/ })).toHaveValue('0:40');
  await breaks.getByRole('button', { name: 'Pagar este tempo' }).click();
  await expect(breaks.getByRole('alert')).toContainText('motivo');
  expect(breakDecisions).toHaveLength(0);
  await breaks.getByRole('textbox', { name: /^Motivo de/ }).fill('Intervalo conferido com a pessoa.');
  await breaks.screenshot({ path: testInfo.outputPath('decidir-intervalo.png') });
  await breaks.getByRole('button', { name: 'Pagar este tempo' }).click();
  await expect(breaks.getByText('Decidido: pagar 0h40')).toBeVisible();
  await breaks.screenshot({ path: testInfo.outputPath('intervalo-decidido.png') });
  expect(breakDecisions[0]).toMatchObject({ employeeUid: 'closure-bia-e2e', date: `${closedMonth}-05`, restKind: 'intrajornada', minutes: 40, expectedVersion: 1,
    reason: 'Intervalo conferido com a pessoa.' });
  // O envio regional ao contador está na etapa macro e é coberto por dp-payroll-ui.spec.ts.
  // A trilha pessoal conserva o acesso de consulta aos documentos anteriores.
  await expect(page.getByRole('list', { name: 'Trilha de fechamento' }).getByRole('button', { name: /Documentos do mês/ })).toBeEnabled();
  expect(alertCalls).not.toContain(closedMonth);
});

async function proveOrganizationClosure(page: Page, testInfo: TestInfo, month: string) {
  test.setTimeout(420_000);
  const date = (day: number) => `${month}-${String(day).padStart(2, '0')}`;
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => date(from + index));
  const people = [{ uid: 'org-bia-e2e', name: 'Bia Organização E2E', adjustments: [], absences: [], shiftSwaps: [] }];
  const counts = { adjustments: 0, absences: 0, shiftSwaps: 0 };
  const sent: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
  let firstClosed = false;
  let released = false;
  // Simula um mês fechado ainda sem apuração no banco de horas: abrir a tela não pode gravá-la.
  let bankPending = false;
  let bankPendingReads = 0;
  const bankWrites: unknown[] = [];
  const organization =(key: string, own: string[], closed: boolean, awaiting: boolean) => ({ key, status: closed ? 'closed' : 'open', version: closed ? 1 : null,
    closedAt: closed ? `${month}-28T12:00:00.000Z` : null, finalizedAt: null, pending: counts,
    people: [{ uid: 'org-bia-e2e', name: 'Bia Organização E2E', days: own, pending: 0, awaiting }] });

  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
  await expect(page.getByRole('button', { name: 'Notificações' })).toBeVisible({ timeout: 90_000 });

  // Respostas simuladas do servidor: travas, recortes e permissões são cobertos nos testes de integração.
  await page.route('**/api/dp/time-recording/**', (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.endsWith('/closures')) {
      if (method === 'POST' && route.request().postDataJSON()?.action === 'closeOrganization') {
        sent.push({ method, url: route.request().url(), body: route.request().postDataJSON() });
        firstClosed = true;
        return json({ organization: { status: 'closed', version: 1 }, timeBank: { total: 0, generated: 0, failures: [] } });
      }
      if (url.searchParams.get('organizations')) return json({ competence: month, mode: 'organization', organizationVersion: firstClosed ? 1 : 0, hiddenOrganizations: 0, inconsistent: [],
        can: { close: true, reopen: true }, organizations: [organization('org:norte-e2e', days(1, 15), firstClosed, true), organization('unit:sul-e2e', days(16, lastDay), false, !firstClosed)] });
      if (method === 'POST' && route.request().postDataJSON()?.action === 'justifyAlert') {
        released = true;
        return json({ by: E2E_USER.uid, at: `${date(8)}T12:00:00.000Z`, reason: 'Conferido.' });
      }
      if (url.searchParams.get('alerts')) return json({ expectedVersion: 0, pendingOutsideScope: 0, alerts: [{ employeeUid: 'org-bia-e2e', date: date(7), incidents: ['odd'], fingerprint: 'f', unitIds: [], canJustify: true,
        decision: released ? { by: E2E_USER.uid, at: `${date(8)}T12:00:00.000Z`, reason: 'Conferido.' } : null }] });
      if (url.searchParams.get('payroll')) return json({ competence: month, version: 1, ready: false, total: 0, readyCount: 0, people: [] });
      if (url.searchParams.get('marksOf')) return json({ competence: month, closed: false, revision: 0, canMark: false, canAbonar: false, monthChecked: null, warnings: {}, abonos: {} });
      if (url.searchParams.get('overtimeOf')) return json({ enabled: false, competence: month, closed: false, closureVersion: 0, canDecide: false, revision: 0, days: [] });
      return json({ competence: month, closure: null, people, pending: counts, counts, truncated: false, can: { close: true, reopen: true }, organizationEnabled: true, organizationStatuses: {} });
    }
    if (/\/closures\/\d{4}-\d{2}$/.test(url.pathname) && method === 'PATCH') {
      sent.push({ method, url: route.request().url(), body: route.request().postDataJSON() });
      firstClosed = false;
      return json({ organization: { status: 'open', version: 1 }, cancellations: { requested: 2, cancelled: 1, failed: 1 } });
    }
    if (url.pathname.includes('/employees/')) return json({ employee: { uid: 'org-bia-e2e', name: 'Bia Organização E2E' },
      schedule: { month, shifts: [], truncated: false }, history: { truncated: false, markings: [] }, absences: [], adjustments: [], treatments: [], unitNames: {} });
    if (url.pathname.endsWith('/closing-progress')) return json({ closure: { status: 'closed', version: 1 }, counts: { total: 1, closed: 0, pending: 1, overdue: 0 }, overdue: [], finalization: null,
      people: [{ uid: 'org-bia-e2e', name: 'Bia Organização E2E', status: 'pending', packageStatus: 'not_sent', awaitingOrganization: true, sentAt: null, closedAt: null, overdue: false }] });
    if (url.pathname.endsWith('/time-bank') && method !== 'GET') {
      bankWrites.push(route.request().postDataJSON());
      return json({});
    }
    if (url.pathname.endsWith('/time-bank')) {
      if (bankPending) bankPendingReads++;
      return json({ policy: null, statement: { reviewDays: [], missing: bankPending ? [month] : [], lines: [
        { competence: month, date: date(5), line: { nature: 'payroll_overtime', minutes: 90, ratePercent: 50 } },
        { competence: month, date: date(6), line: { nature: 'bank_debit', minutes: 45 } },
        { competence: month, date: date(20), line: { nature: 'bank_debit', minutes: 600 } }] }, closures: bankPending ? { [month]: 1 } : {}, previewCompetences: [] });
    }
    if (url.pathname.endsWith('/day-corrections')) return json({ items: [] });
    if (url.pathname.endsWith('/options')) return json({ workDate: date(1), eligible: false, markingEnabled: false, executionUnits: [],
      officialClock: { available: true, instant: `${date(1)}T12:00:00.000Z`, timeZone: 'America/Belem' } });
    return route.fallback();
  });

  await page.goto('/dashboard/dp/fechamento', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Fechamento mensal' })).toBeVisible({ timeout: 180_000 });
  await page.getByRole('button', { name: new RegExp(`^${month.slice(0, 4)} ·`) }).click();
  await page.getByRole('button', { name: cardName(month) }).click();

  // Abre numa pessoa da primeira organização; os dias da outra ficam avisados.
  await expect(page.getByRole('heading', { name: 'Bia Organização E2E', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Nesta organização: 01\/\d{2} a 15\/\d{2}\./)).toBeVisible();
  // Sem nada a tratar, a pessoa abre na etapa seguinte: os dias ficam na primeira.
  await page.getByRole('button', { name: /Saneamento da folha/ }).click();
  await expect(page.locator('tr[data-outside-organization]').first()).toBeVisible();
  // Dia de outra organização não tem ação do DP.
  await expect(page.locator('tr[data-outside-organization]').getByRole('button')).toHaveCount(0);
  await expect(page.locator('aside').getByText('Trocar organização')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('organizacao-pessoa.png'), fullPage: true });

  // Fechar: a conferência de alertas termina num botão, sem digitar nada.
  await page.getByRole('button', { name: /Resumo e fechamento/ }).click();
  await page.getByRole('button', { name: /^Conferir a organização · Organização sem nome/ }).click();
  const check = page.getByRole('region', { name: 'Conferência antes de fechar' });
  await expect(check.getByRole('row').filter({ hasText: 'Bia Organização E2E' }).getByText('LIBERAR', { exact: true })).toBeVisible();
  expect(sent).toHaveLength(0);
  // Só os dias desta organização somam: o débito do dia 20 é da outra.
  await expect(check.getByRole('row').filter({ hasText: 'Total' })).toContainText('1h30');
  await expect(check.getByRole('row').filter({ hasText: 'Total' })).toContainText('0h45');
  await expect(check.getByText('1 · ALERTA A LIBERAR')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('conferencia-organizacao.png'), fullPage: true });
  await check.getByRole('button', { name: /^Fechar o mês · Organização sem nome/ }).click();
  const alerts = page.getByRole('region', { name: 'Conferência de alertas' });
  await expect(alerts.getByRole('button', { name: /^Fechar / })).toBeDisabled();
  await alerts.getByRole('textbox', { name: 'Justificativa do RH' }).fill('Conferido com a unidade.');
  await alerts.getByRole('button', { name: /Liberar/ }).click();
  await alerts.getByRole('button', { name: /^Fechar / }).click();
  await expect(page.getByText('Ponto fechado · versão 1')).toBeVisible();
  expect(sent[0]).toMatchObject({ method: 'POST', body: { action: 'closeOrganization', competence: month, organizationKey: 'org:norte-e2e', expectedVersion: 0 } });
  // A organização fechada também abre na pessoa; a reabertura fica na visão da regional.
  await page.getByRole('button', { name: 'Todos os meses' }).first().click();
  bankPending = true;
  await page.getByRole('button', { name: cardName(month) }).click();
  await expect(page.getByRole('heading', { name: 'Bia Organização E2E', exact: true })).toBeVisible();
  // A pessoa aguarda a outra organização, então não está "fechada"; mesmo assim a regional está e nada é gravado.
  await expect.poll(() => bankPendingReads).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  expect(bankWrites).toEqual([]);
  bankPending = false;
  await page.getByRole('button', { name: 'Visão da regional' }).click();
  await expect(page.getByText(/aguarda o fechamento dela\./)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('organizacao-fechada.png'), fullPage: true });

  // A outra organização continua aberta.
  await page.locator('aside').getByRole('combobox').selectOption({ label: 'Unidade sem nome' });
  await expect(page.getByText('Ponto aberto', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bia Organização E2E', exact: true })).toBeVisible();
  await page.locator('aside').getByRole('combobox').selectOption({ label: 'Organização sem nome' });
  await expect(page.getByRole('heading', { name: 'Bia Organização E2E', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Visão da regional' }).click();

  await page.getByRole('textbox', { name: 'Motivo da reabertura' }).fill('Correção conferida com a unidade.');
  await page.getByRole('button', { name: 'Reabrir organização' }).click();
  await expect(page.getByText(/envios ainda sem assinatura são cancelados/)).toBeVisible();
  await page.getByRole('button', { name: 'Reabrir organização' }).last().click();
  await expect(page.getByText(/1 de 2 envio\(s\) sem assinatura cancelado\(s\)/)).toBeVisible();
  expect(sent[1]).toMatchObject({ method: 'PATCH', body: { action: 'reopen', organizationKey: 'org:norte-e2e', expectedVersion: 1 } });
  expect(new URL(sent[1].url).pathname).toBe(`/api/dp/time-recording/closures/${month}`);
  await expect(page.getByText('Ponto aberto', { exact: true })).toBeVisible();
}

const organizationClosureTitle = 'Fechamento por organização: escolher a organização, dias de quem mudou, fechar e reabrir só ela';
const organizationClosureScenarios = [
  { month: monthsAgo(2), title: organizationClosureTitle },
  { month: '2026-11', title: `${organizationClosureTitle} · P17 histórico novembro` },
  { month: '2026-12', title: `${organizationClosureTitle} · P17 histórico dezembro` },
];

for (const { month, title } of organizationClosureScenarios) {
  test(title, async ({ page }, testInfo) => {
    await proveOrganizationClosure(page, testInfo, month);
  });
}
