import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import sharp from 'sharp';
import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { E2E_STOCK_MIN } from '../support/global-setup';
import { composeStatementSchema, confirmRubricSchema, payrollFinanceHandoffSchema, payrollStaffActionSchema, releasePayrollPreviewSchema, reviewReceiptSchema, sendPayrollCycleSchema, sendReceiptCorrectionsSchema, statementPersonReviewSchema } from '../../../src/features/dp/payroll-cycle/model';

const SHOTS = '.ai-work/development-technology/2026-12-09-ponto-abertura-apuracao/capturas';
const macroNav = (page: Page) => page.getByRole('navigation', { name: 'Etapas do fechamento mensal' });
const macroButton = (page: Page, macro: string) => macroNav(page).getByRole('button', { name: new RegExp(`^${macro}`) });
const partButton = (page: Page, macro: string, part: string) => page.getByRole('navigation', { name: `Partes de ${macro}` }).getByRole('button', { name: new RegExp(`^${part}`) });
async function openArea(page: Page, macro: string, part?: string) {
  await macroButton(page, macro).click();
  if (part) await partButton(page, macro, part).click();
}
/** "Arquivos e versões" começa recolhido quando já existe versão vigente. */
async function openSources(page: Page) {
  const summary = page.getByText('Arquivos e versões', { exact: true });
  if (await summary.locator('..').getAttribute('open') === null) await summary.click();
}
const statementPerson = (page: Page) => page.getByRole('button', { name: /Ana Demo.*matrícula contábil MAT-01/ });

test('Ponto fechado abre numa pessoa; Ponto e folha compartilham mês e regional nas quatro etapas, sem escrita ao navegar', async ({ page }) => {
  test.setTimeout(240_000);
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const { month, calendarYear } = await page.evaluate(() => {
    const now = new Date();
    const ended = new Date(now.getFullYear(), now.getMonth() - 1, 15);
    return { month: `${ended.getFullYear()}-${String(ended.getMonth() + 1).padStart(2, '0')}`, calendarYear: now.getFullYear() };
  });
  const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-10T12:00:00Z`));
  const monthLabel = `${monthName[0].toLocaleUpperCase('pt-BR')}${monthName.slice(1)} de ${month.slice(0, 4)}`;
  const closedAt = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0, 18)).toISOString();
  const app = getApps().find((entry) => entry.name === 'payroll-journey-e2e') ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'payroll-journey-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala');
  const uid = `payroll-journey-${randomUUID().slice(0, 8)}`, email = `${uid}@coala.test`, password = `journey-${randomUUID()}`;
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid);
  await auth.createUser({ uid, email, password });
  await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'Operador jornada E2E', isDefaultAdmin: false, permissions: { dashboard: { view: true }, dp: { view: true,
      timeClosure: { close: true }, payroll: { view: true, releaseReceipts: true, handoffFinance: true }, payslips: { respond: true } } } }),
    user.set({ username: 'Operador jornada E2E', email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: 'selected', unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId], profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  const otherKey = 'unit:other-demo', noneKey = 'none';
  const firstCycle = 'a'.repeat(64), secondCycle = 'b'.repeat(64);
  const postCalls: string[] = [], contextCalls: string[] = [], queueCycles: string[] = [];
  // Abrir uma pessoa é leitura auditada: a API é POST para registrar `employee_month_viewed`. Só essa chamada exata é permitida.
  const accessPath = '/api/dp/time-recording/employees/synthetic-person';
  const accessReads: { method: string; path: string; body: unknown }[] = [];
  const delayed = { release: null as (() => void) | null };
  const conversationDelayed = { release: null as (() => void) | null };
  let holdContact = true;
  let holdConversationDetail = false;
  const organization = (key: string) => ({ key, status: 'closed', version: 1, closedAt, finalizedAt: null,
    people: [{ uid: 'synthetic-person', name: 'Pessoa Sintética', days: [`${month}-10`], pending: 0, awaiting: false }],
    pending: { adjustments: 0, absences: 0, shiftSwaps: 0 } });
  // Abrir a pessoa automaticamente não altera o ponto. Registrada antes: a rota de fechamento abaixo tem prioridade.
  await page.route('**/api/dp/time-recording/**', (route) => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (method !== 'GET') {
      if (url.pathname === accessPath) accessReads.push({ method, path: `${url.pathname}${url.search}`, body: route.request().postDataJSON() });
      else postCalls.push(url.pathname);
    }
    const closure = { status: 'closed', version: 1 };
    if (url.pathname.includes('/employees/')) return route.fulfill({ json: { employee: { uid: 'synthetic-person', name: 'Pessoa Sintética' },
      schedule: { month, shifts: [], truncated: false }, history: { truncated: false, markings: [] }, absences: [], adjustments: [], treatments: [], unitNames: {} } });
    if (url.pathname.endsWith('/closing-progress')) return route.fulfill({ json: { closure, counts: { total: 1, closed: 0, pending: 1, overdue: 0 }, overdue: [], finalization: null, people: [] } });
    if (url.pathname.endsWith('/closing-packages/files')) return route.fulfill({ json: { entries: [] } });
    if (url.pathname.endsWith('/closing-packages')) return route.fulfill({ json: { closure, payslip: null, email: true, reconciliation: { status: 'missing' }, package: null } });
    if (url.pathname.endsWith('/mirrors')) return route.fulfill({ json: { closure: null, mirror: null, package: null } });
    if (url.pathname.endsWith('/time-bank')) return route.fulfill({ json: url.searchParams.get('breaksOf')
      ? { competence: month, closureVersion: 1, canDecide: false, items: [] } : { policy: null, statement: null, closures: {}, previewCompetences: [] } });
    if (url.pathname.endsWith('/day-corrections')) return route.fulfill({ json: { items: [] } });
    return route.fallback();
  });
  await page.route('**/api/dp/time-recording/closures?**', (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET') postCalls.push(url.pathname);
    if (url.searchParams.get('marksOf')) return route.fulfill({ json: { competence: month, closed: true, revision: 0, canMark: false, canAbonar: false, monthChecked: null, warnings: {}, abonos: {} } });
    if (url.searchParams.get('overtimeOf')) return route.fulfill({ json: { enabled: false, competence: month, closed: true, closureVersion: 1, canDecide: false, revision: 0, days: [] } });
    const body = url.searchParams.get('organizations') ? { competence: url.searchParams.get('competence'), mode: 'organization', organizationVersion: 1,
      organizations: [organization(otherKey), organization(noneKey)], hiddenOrganizations: 0, inconsistent: [], can: { close: false, reopen: false } }
      : url.searchParams.get('payroll') ? { competence: url.searchParams.get('competence'), version: 1, ready: true, total: 1, readyCount: 1, people: [] }
        : url.searchParams.get('alerts') ? { expectedVersion: 1, pendingOutsideScope: 0, alerts: [] }
          : { competence: url.searchParams.get('competence'), closure: null,
            people: [{ uid: 'synthetic-person', name: 'Pessoa Sintética', adjustments: [], absences: [], shiftSwaps: [] }],
            pending: { adjustments: 0, absences: 0, shiftSwaps: 0 }, counts: { adjustments: 0, absences: 0, shiftSwaps: 0 },
            truncated: false, can: { close: false, reopen: false }, organizationEnabled: true,
            organizationStatuses: { [otherKey]: 'closed', [noneKey]: 'closed' } };
    return route.fulfill({ json: body });
  });
  await page.route(/\/api\/dp\/payroll-(?:cycles|contacts)(?:\/|\?|$)/, async (route) => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (method !== 'GET') postCalls.push(url.pathname);
    if (url.pathname.endsWith('/context')) { contextCalls.push(url.search); return route.fulfill({ json: { regions: [], nextCursor: null } }); }
    if (url.pathname.endsWith('/payroll-cycles')) {
      const key = url.searchParams.get('organizationKey') ?? otherKey;
      return route.fulfill({ json: { cycle: { id: key === otherKey ? firstCycle : secondCycle, status: key === otherKey ? 'awaiting_statement' : 'receipt_review',
        revision: 5, closureVersion: 1, personCount: 1 }, stale: false } });
    }
    if (url.pathname.endsWith('/payroll-contacts')) {
      if (url.searchParams.get('organizationKey') === otherKey && holdContact) {
        await new Promise<void>((resolve) => { delayed.release = resolve; }); holdContact = false;
      }
      return route.fulfill({ json: { contact: { accountantEntityId: 'demo', version: 1, responseReminderHours: null,
        recipient: { companyName: url.searchParams.get('organizationKey') === otherKey ? 'Contato antigo' : 'Contato novo', department: 'Contábil', email: 'demo@example.test' } } } });
    }
    if (url.pathname.endsWith('/receipts')) {
      const view = url.searchParams.get('view');
      return route.fulfill({ json: { items: view === 'people' ? [{ uid: 'synthetic-person', employeeId: 'employee-demo', displayName: 'Pessoa Sintética',
        status: 'approved', current: true, version: 1, netCents: 100000, receiptHash: 'c'.repeat(64), financialStatus: null, previousPaymentExists: false }] : [],
        nextCursor: null, latestVersionId: null } });
    }
    if (url.pathname.endsWith('/finance') && url.searchParams.get('view') === 'summary') return route.fulfill({ json: { cycleId: 'synthetic-cycle', stale: false, complete: true, receipts: 3, documents: 2,
      phases: { signed: 1, refused: 1, signature_in_progress: 0, conversation_open: 0, rectification_pending: 0, document_available: 0 },
      pendingRequests: [{ id: 'a'.repeat(64), uid: 'synthetic-correction', displayName: 'Pessoa Em Correção', code: 'R010', name: 'Horas extras', openedAt: '2026-12-05T12:00:00.000Z' }],
      refused: [{ uid: 'synthetic-refused', displayName: 'Pessoa Recusante', refusedAt: '2026-12-10T12:00:00.000Z', reason: 'Motivo sintético da recusa.' }],
      cases: { total: 1, byOutcome: { inactivity: 1 }, rectifyRubrics: 1, byRuleClass: { overtime: 1 } } } });
    if (url.pathname.endsWith('/finance')) return route.fulfill({ json: { people: [{ uid: 'synthetic-person', displayName: 'Pessoa Sintética', receiptStatus: 'approved', paymentStatus: 'awaiting_financial_authorization',
      tracking: { phase: 'payment_requested', previewId: null, steps: [{ key: 'order', label: 'Pagamento solicitado', at: '2026-12-04T15:30:00Z', reached: true },
        { key: 'schedule', label: 'Agendamento aceito', at: null, reached: false }, { key: 'paid', label: 'Pago', at: null, reached: false }] } }], nextCursor: null } });
    if (url.pathname.endsWith('/conversations')) { queueCycles.push(url.searchParams.get('cycleId') ?? '');
      if (url.searchParams.has('conversationId')) { if (holdConversationDetail) {
        await new Promise<void>((resolve) => { conversationDelayed.release = resolve; }); holdConversationDetail = false;
      } return route.fulfill({ json: { conversation: { id: 'd'.repeat(64), competence: month,
        displayName: 'Pessoa Sintética', status: 'open', waitingFor: 'hr', deadlineAt: null, revision: 1, openedAt: closedAt, rubrics: [], pendingSummaryId: null }, history: [],
        messages: { items: [{ id: 'e'.repeat(64), sequence: 1, kind: 'text', authorRole: 'employee', authorName: 'Pessoa Sintética', authorPhotoUrl: null, text: 'Mensagem sintética para RH.', at: closedAt }], nextCursor: null } } }); }
      return route.fulfill({ json: { items: url.searchParams.get('cycleId') === secondCycle ? [{ id: 'd'.repeat(64), competence: month,
        displayName: 'Pessoa Sintética', waitingFor: 'hr', revision: 1, openedAt: closedAt }] : [], nextUnitCursor: null, nextConversationCursor: null } }); }
    return route.fulfill({ json: { sources: [], versions: [], nextCursor: null, nextVersionCursor: null } });
  });
  try {
    await page.goto('/login'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    await page.goto('/dashboard/dp/fechamento');
    if (Number(month.slice(0, 4)) !== calendarYear) await page.getByRole('button', { name: /encerrado/ }).click();
    await page.getByRole('button', { name: new RegExp(`^${monthName}`, 'i') }).click();
    const stages = macroNav(page);
    await expect(stages.getByRole('button')).toHaveCount(4);
    for (const macro of ['Fechamento do ponto', 'Fechamento da folha', 'Pagamento', 'Documentos e assinatura']) await expect(macroButton(page, macro)).toBeVisible();
    await expect(stages.getByRole('button').first()).toContainText('Fechada');
    await expect(page.getByText('Aberta', { exact: true })).toHaveCount(0);
    // Mês fechado abre direto na pessoa, com a trilha dela, sem clique extra.
    await expect(page.getByRole('heading', { name: 'Pessoa Sintética', exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Trilha de fechamento' })).toBeVisible();
    const readiness = page.getByRole('region', { name: 'Apuração para a folha' });
    await expect(readiness.getByText('Pronta para o contador')).toBeVisible();
    await expect(readiness.getByText('1 de 1 pessoa pronta')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/ponto-desktop-demo.png`, fullPage: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOTS}/ponto-mobile-demo.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
    await openArea(page, 'Fechamento da folha');
    await page.locator('aside').getByRole('button', { name: /Unidade sem nome/ }).click();
    await expect.poll(() => Boolean(delayed.release)).toBe(true);
    await expect(page.getByRole('heading', { name: 'Folha regional' })).toBeVisible();
    await expect(page.locator('input[type="month"]')).toHaveCount(0);
    await page.locator('aside').getByRole('button', { name: /Sem unidade financeira/ }).click();
    delayed.release?.();
    await expect(page.getByText('Contato novo')).toBeVisible();
    await expect(page.getByText('Contato antigo')).toHaveCount(0);
    const areas: Array<[string, string?]> = [['Fechamento da folha', 'Enviar ao contador'], ['Fechamento da folha', 'Extrato'], ['Fechamento da folha', 'Recibos'],
      ['Pagamento'], ['Documentos e assinatura', 'Entrega e assinatura'], ['Documentos e assinatura', 'Acompanhamento'], ['Documentos e assinatura', 'Conversas']];
    for (const [macro, part] of areas) {
      const label = part ?? macro;
      const current = part ? partButton(page, macro, part) : macroButton(page, macro);
      await openArea(page, macro, part);
      await expect(macroButton(page, macro)).toHaveAttribute('aria-current', 'step');
      await expect(current).toHaveAttribute('aria-current', 'step');
      await expect(stages.getByRole('button')).toHaveCount(4);
      await expect(page.getByText(`Sem unidade financeira · ${monthLabel}`).first()).toBeVisible();
      if (label === 'Pagamento') {
        const payment = page.getByRole('region', { name: 'Pagamento da folha' });
        await payment.getByRole('button', { name: 'Consultar situação' }).click();
        await expect(page.getByText('Aguardando autorização financeira')).toBeVisible();
        await expect(payment.getByRole('button', { name: /Pessoa Sintética/ })).toContainText('Recibo conferido');
      }
      if (label === 'Acompanhamento') {
        const tracking = page.getByRole('region', { name: 'Acompanhamento de pagamento e assinatura' });
        await expect(tracking.getByRole('button', { name: /Pessoa Sintética/ })).toContainText('Pagamento solicitado');
        const summary = tracking.getByLabel('Resumo do mês');
        await expect(summary).toContainText('2 de 3 pessoas com documento disponível');
        await expect(summary).toContainText('Assinado e distribuído · 1');
        await summary.getByRole('button', { name: /Pessoa Em Correção/ }).click();
        await expect(page.getByRole('dialog')).toContainText('O motivo será enviado à colaboradora');
        await expect(page.getByRole('dialog').getByRole('button', { name: 'Manter como está' })).toBeDisabled();
        await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
        await summary.getByRole('button', { name: /Pessoa Recusante/ }).click();
        await expect(page.getByRole('dialog')).toContainText('Motivo sintético da recusa.');
        await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
        await tracking.getByRole('button', { name: /Pessoa Sintética/ }).click();
        const timeline = page.getByRole('list', { name: 'Linha do tempo' });
        await expect(timeline).toContainText('04/12/2026, 12:30');
        await expect(timeline.getByText('ainda não').first()).toBeVisible();
        await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
      }
      if (label === 'Conversas') {
        await expect(page.getByRole('region', { name: 'Conversas de contracheques' }).getByRole('button', { name: /Pessoa Sintética/ })).toBeVisible();
      }
      await page.screenshot({ path: `${SHOTS}/${label.toLowerCase().replaceAll(' ', '-')}-desktop-demo.png`, fullPage: false });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(macroButton(page, macro)).toBeInViewport({ ratio: 0.8 });
      await expect(current).toBeInViewport({ ratio: 0.8 });
      await page.screenshot({ path: `${SHOTS}/${label.toLowerCase().replaceAll(' ', '-')}-mobile-demo.png`, fullPage: true });
      await page.setViewportSize({ width: 1280, height: 720 });
      if (label === 'Conversas') {
        await page.getByRole('region', { name: 'Conversas de contracheques' }).getByRole('button', { name: /Pessoa Sintética/ }).click();
        await expect(page.getByText('Mensagem sintética para RH.')).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/conversa-detalhe-desktop-demo.png`, fullPage: false, animations: 'disabled' });
      }
    }
    await expect.poll(() => queueCycles.includes(secondCycle)).toBe(true);
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    holdConversationDetail = true;
    await page.getByRole('region', { name: 'Conversas de contracheques' }).getByRole('button', { name: /Pessoa Sintética/ }).click();
    await expect.poll(() => Boolean(conversationDelayed.release)).toBe(true);
    await page.locator('aside').getByRole('button', { name: /Unidade sem nome/ }).click();
    conversationDelayed.release?.();
    await expect(page.getByText('Mensagem sintética para RH.')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(queueCycles).toContain(firstCycle);
    expect(contextCalls).toEqual([]);
    // De volta ao Ponto, a regional trocada abre na pessoa dela; a volta manual à regional não é desfeita.
    await stages.getByRole('button').first().click();
    await expect(page.getByRole('heading', { name: 'Pessoa Sintética', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Visão da regional' }).click();
    await expect(page.getByRole('heading', { name: 'Histórico de assinaturas anteriores' })).toBeVisible();
    await openArea(page, 'Pagamento');
    await stages.getByRole('button').first().click();
    await expect(page.getByRole('heading', { name: 'Histórico de assinaturas anteriores' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pessoa Sintética', exact: true })).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/visao-da-regional-desktop-demo.png`, fullPage: true });
    // Navegar não altera o ponto (nem banco de horas, fechamento ou envio) e preserva o registro de acesso.
    expect(postCalls).toEqual([]);
    expect(accessReads.length).toBeGreaterThan(0);
    for (const read of accessReads) expect(read).toStrictEqual({ method: 'POST', path: accessPath, body: { month } });
    await expect(page.getByRole('button', { name: 'Todos os meses' }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Todos os meses' }).first().click();
    await expect(stages).toHaveCount(0);
  } finally { delayed.release?.(); conversationDelayed.release?.(); await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete()]); }
});

test('operador só de folha percorre contato, envio, análise, vínculo após reload e ajustes', async ({ page }) => {
  test.setTimeout(180_000);
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((entry) => entry.name === 'payroll-ui-e2e') ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'payroll-ui-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala');
  const uid = `payroll-ui-${randomUUID().slice(0, 8)}`, email = `${uid}@coala.test`, password = `payroll-${randomUUID()}`;
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid);
  const organizationKey = `unit:${E2E_STOCK_MIN.cdUnitId}`, cycleId = 'a'.repeat(64), statementHash = 'b'.repeat(64), textHash = 'c'.repeat(64), entryId = 'd'.repeat(64), sourceId = 'e'.repeat(64);
  await auth.createUser({ uid, email, password });
  await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'Operador folha E2E', isDefaultAdmin: false, permissions: { dashboard: { view: true }, dp: { view: true,
      payroll: { view: true, manageContacts: true, sendToAccountant: true, bindIdentity: true, approveStatement: true, confirmRubrics: true, sendCorrections: true } } } }),
    user.set({ username: 'Operador folha E2E', email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: 'selected', unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId], profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  let contact = false, prepared = false, sent = false, analyzed = false, bound = false, reviewed = false, manualReviewed = false, corrected = false, composed = false, rubricConfirmed = false;
  let delayContact = false; const delayedContact = { release: null as (() => void) | null };
  let delayStatement = false; const delayedStatement = { release: null as (() => void) | null };
  const actions: string[] = [];
  const printed = { employerCnpj: '12345678000190', registration: 'MAT-01', printedName: 'Ana Demo', ambiguous: false,
    continuesOnNextPage: false, lines: [{ code: 'R01', description: 'Salário demo', side: 'earning', reference: '30 dias', amountCents: 123456, unreadable: false }],
    totals: [{ label: 'Total de proventos', amountCents: 123456 }, { label: 'Total de descontos', amountCents: 0 }, { label: 'Líquido', amountCents: 123456 }], bases: [], warnings: [] };
  const cycle = () => ({ id: cycleId, competence: '2026-11', organizationKey, closureVersion: 1, personCount: 1,
    status: sent ? corrected && !composed ? 'awaiting_statement' : 'statement_review' : 'prepared', macro: 'payroll', micro: sent ? 'review_statement' : 'ready_to_send', revision: composed ? 4 : sent ? 3 : 1 });
  await page.route(/\/api\/dp\/payroll-(?:cycles|contacts)(?:\/|\?|$)/, async (route) => {
    const url = new URL(route.request().url()), method = route.request().method();
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    const body = method === 'GET' ? null : route.request().postDataJSON();
    if (url.pathname.endsWith('/context')) return json({ regions: url.searchParams.get('competence') === '2026-10'
      ? [{ organizationKey: 'unit:outra-demo', name: 'Regional Outra', status: 'closed', closureVersion: 1, personCount: 1, cycleId: null }]
      : [{ organizationKey, name: 'Regional Demo', status: 'closed', closureVersion: 1, personCount: 1, cycleId: prepared ? cycleId : null }], nextCursor: null });
    if (url.pathname.endsWith('/payroll-contacts/options')) return json({ options: [{ id: 'conta-demo', companyName: 'Contador Demo', department: 'Contabilidade', email: 'contador@example.test' }], nextCursor: null });
    if (url.pathname.endsWith('/payroll-contacts')) {
      if (method === 'PUT') { expect(body).toMatchObject({ organizationKey, accountantEntityId: 'conta-demo', responseReminderHours: null, expectedVersion: 0 }); contact = true; actions.push('contact'); }
      if (url.searchParams.get('organizationKey') === 'unit:outra-demo') return json({ contact: null });
      if (method === 'GET' && delayContact) { await new Promise<void>((resolve) => { delayedContact.release = resolve; }); delayContact = false; }
      return json({ contact: contact ? { organizationKey, accountantEntityId: 'conta-demo', version: 1, responseReminderHours: null, recipient: { companyName: 'Contador Demo', department: 'Contabilidade', email: 'contador@example.test' } } : null });
    }
    if (url.pathname.endsWith('/payroll-cycles')) {
      if (method === 'POST') { expect(body).toMatchObject({ action: 'prepare', organizationKey, closureVersion: 1 }); prepared = true; actions.push('prepare'); return json({ cycle: cycle() }); }
      if (url.searchParams.get('organizationKey') === 'unit:outra-demo') return json({ cycle: null, stale: false });
      return json({ cycle: prepared ? cycle() : null, stale: false });
    }
    if (url.pathname.endsWith('/send')) {
      const previewHash = '8'.repeat(64);
      if (method === 'GET') return json({ cycleId, expectedRevision: 1, previewHash, deliveryHash: previewHash, rectifications: [] });
      expect(sendPayrollCycleSchema.parse(body)).toMatchObject({ cycleId, expectedRevision: 1, previewHash, confirmations: [] });
      sent = true; actions.push('send'); return json({ status: 'awaiting_statement' });
    }
    if (url.pathname.endsWith('/statement/sources')) {
      if (method === 'POST') { composeStatementSchema.parse(body); expect(body).toMatchObject({ cycleId, sourceIds: [sourceId], expectedRevision: 3 }); composed = true; actions.push('compose'); return json({ version: 2 }); }
      if (url.searchParams.get('view') === 'page') return json({ sourceId, sha256: 'f'.repeat(64), pageCount: 1,
        filename: 'extrato-demo.pdf', emailSubject: 'Folha demonstrativa', page: { pageNumber: 1, text: 'Ana Demo MAT-01' } });
      return json({ sources: [{ sourceId, filename: 'extrato-demo.pdf', emailSubject: 'Folha demonstrativa', receivedAt: '2026-12-09T12:00:00Z',
        status: 'stored', size: 2000, pageCount: 1, sha256: 'f'.repeat(64), versionId: '1'.repeat(64) }], nextCursor: null,
        versions: sent ? [...(composed ? [{ versionId: '2'.repeat(64), version: 2, status: 'awaiting_review', statementHash,
          pageCount: 1, sourceIds: [sourceId], current: true, approved: false }] : []),
          { versionId: '1'.repeat(64), version: 1, status: corrected ? 'superseded' : 'awaiting_review', statementHash,
            pageCount: 1, sourceIds: [sourceId], current: !composed, approved: false }] : [], nextVersionCursor: null, pendingComposition: null });
    }
    if (url.pathname.endsWith('/rubrics')) {
      if (method === 'POST') { confirmRubricSchema.parse(body); expect(body).toMatchObject({ cycleId, version: 1, entryId, lineIndex: 0, expectedVersion: 0 }); rubricConfirmed = true; actions.push('rubric'); return json({ version: 1, status: 'confirmed' }); }
      return json({ status: rubricConfirmed ? 'confirmed' : 'unconfirmed', version: rubricConfirmed ? 1 : 0 });
    }
    if (url.pathname.endsWith('/statement/candidates')) return json({ candidates: [
      { id: 'ana-1', username: 'Ana Demo', employeeId: 'emp-1', jobRoleName: 'Atendente', cpfLastFour: '8909' },
      { id: 'ana-2', username: 'Ana Demo', employeeId: 'emp-2', jobRoleName: 'Gerente', cpfLastFour: '4567' }], nextCursor: null });
    if (url.pathname.endsWith('/statement/analysis')) return route.fulfill({ status: analyzed ? 200 : 404, json: analyzed ? {
      statementHash, version: 1, versionStatus: corrected ? 'superseded' : 'awaiting_review', page: { number: 1, pageCount: 1, pageTextHash: textHash }, entries: [{ id: entryId, printed,
        analysis: { status: 'needs_rule', findings: [{ issue: 'line_requires_source_rule', description: 'Salário demo', code: 'R01' }] },
        comparison: { resolved: [], continued: [], fresh: [] }, findingsWithIds: [{ id: 'f'.repeat(64), issue: 'line_requires_source_rule', description: 'Salário demo', code: 'R01' }],
        review: { status: manualReviewed ? 'confirmed' : reviewed ? 'needs_rule' : 'not_reviewed', version: manualReviewed ? 2 : reviewed ? 1 : 0 },
        binding: { status: bound ? 'current' : 'unbound', expectedVersion: bound ? 1 : 0,
          ...(bound ? { uid: 'ana-1', employeeId: 'emp-1' } : {}) } }] } : { error: 'Não analisado' } });
    if (url.pathname.endsWith('/statement')) {
      if (method === 'GET') {
        if (delayStatement && url.searchParams.get('version') === '2') { await new Promise<void>((resolve) => { delayedStatement.release = resolve; }); delayStatement = false;
          return json({ statementHash, pageCount: 1, page: { pageNumber: 1, text: 'Página da versão anterior em trânsito', textHash } }); }
        return corrected ? route.fulfill({ status: 409, json: { error: 'Versão vigente mudou' } })
          : json({ statementHash, pageCount: 1, page: { pageNumber: 1, text: 'Ana Demo MAT-01', textHash } });
      }
      if (body.action === 'analyze') { expect(Object.keys(body).sort()).toEqual(['action', 'cycleId', 'page', 'version']); analyzed = true; actions.push('analyze'); return json({ entryIds: [entryId] }); }
      if (body.action === 'bind_identity') { expect(body).toMatchObject({ cycleId, uid: 'ana-1', employeeId: 'emp-1', expectedVersion: 0, sourcePageTextHash: textHash }); bound = true; actions.push('bind'); return json({ version: 1 }); }
      if (body.action === 'review_person') { const { action, ...input } = body; statementPersonReviewSchema.parse(input);
        expect(body).toMatchObject({ entryId, identityBindingVersion: 1, acknowledged: true, expectedReviewVersion: reviewed ? 1 : 0 });
        if (reviewed) { expect(body.manualEvidence).toMatchObject({ findingIds: ['f'.repeat(64)], accountantConfirmed: true, sourceId, sourceHash: 'f'.repeat(64) }); manualReviewed = true; actions.push('manual-review'); }
        else { reviewed = true; actions.push('review'); }
        expect(body.printed).toBeUndefined(); return json({ id: 'review-demo' }); }
    }
    if (url.pathname.endsWith('/corrections')) { expect(body).toMatchObject({ entryIds: [entryId], statementHash, expectedRevision: 3 }); corrected = true; actions.push('correction'); return json({ status: 'awaiting_statement' }); }
    return route.fulfill({ status: 500, json: { error: 'Rota não simulada no ensaio de UI' } });
  });
  try {
    await page.goto('/login');
    await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    await page.goto('/dashboard/dp/fechamento');
    await expect(page.getByRole('heading', { name: 'Folha regional' })).toBeVisible();
    await page.getByLabel('Competência').fill('2026-11');
    await expect(page.getByRole('heading', { name: 'Regionais da competência' })).toBeVisible();
    await expect(page.getByText('Regional Demo').first()).toBeVisible();
    await expect(page.getByText('Visão geral do ano')).toHaveCount(0);
    await page.getByRole('button', { name: /Regional Demo/ }).first().click();
    // Sem acesso ao Ponto restam três das quatro etapas.
    await expect(macroNav(page).getByRole('button')).toHaveCount(3);
    await expect(macroButton(page, 'Fechamento do ponto')).toHaveCount(0);
    await expect(page.getByLabel('Competência')).toHaveCount(1);
    await page.screenshot({ path: `${SHOTS}/folha-desktop-demo.png`, fullPage: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOTS}/folha-mobile-demo.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
    const areas: Array<[string, string?]> = [['Fechamento da folha', 'Extrato'], ['Fechamento da folha', 'Recibos'], ['Pagamento'],
      ['Documentos e assinatura', 'Entrega e assinatura'], ['Documentos e assinatura', 'Conversas'], ['Fechamento da folha', 'Enviar ao contador']];
    for (const [macro, part] of areas) {
      await openArea(page, macro, part);
      await expect(macroButton(page, macro)).toHaveAttribute('aria-current', 'step');
      if (part) await expect(partButton(page, macro, part)).toHaveAttribute('aria-current', 'step');
      await expect(page.getByText('Regional Demo · Novembro de 2026').first()).toBeVisible();
    }
    expect(actions).toEqual([]);
    await page.getByRole('button', { name: 'Escolher contato cadastrado' }).click();
    await page.getByRole('combobox', { name: 'Contato' }).selectOption('conta-demo');
    await page.getByRole('button', { name: 'Salvar contato e prazo' }).click();
    await expect(page.getByText('contador@example.test').first()).toBeVisible();
    await page.getByRole('button', { name: 'Preparar folha da regional' }).click();
    await page.getByRole('button', { name: 'Revisar envio ao contador' }).click();
    await expect(page.getByText(/Contador Demo \(contador@example.test\)/)).toBeVisible();
    // A confirmação tem o mesmo nome da parte interna, que aqui carrega a situação no rótulo.
    await page.getByRole('button', { name: 'Enviar ao contador', exact: true }).click();
    await openArea(page, 'Fechamento da folha', 'Extrato');
    await expect(page.getByText('Versão selecionada: 1 (atual)')).toBeVisible();
    await openSources(page);
    await page.getByRole('button', { name: 'Ler origem' }).click();
    await expect(page.getByText('Ana Demo MAT-01').first()).toBeVisible();
    await page.getByRole('button', { name: 'Abrir página' }).click();
    await page.getByRole('button', { name: 'Analisar esta página' }).click();
    await statementPerson(page).click();
    await page.screenshot({ path: `${SHOTS}/extrato-populado-demo.png`, fullPage: false });
    await page.getByRole('button', { name: 'Carregar equipe congelada' }).click();
    await expect(page.getByRole('option', { name: /Ana Demo · Atendente · CPF final 8909/ })).toBeAttached();
    await page.getByRole('combobox', { name: 'Titular' }).selectOption('ana-1');
    await page.getByLabel('Motivo e evidência do vínculo').fill('Matrícula contábil e CPF mascarado conferidos na fonte autorizada.');
    await page.getByRole('button', { name: 'Confirmar vínculo' }).click();
    await page.reload();
    await page.getByRole('button', { name: /Regional Demo/ }).first().click();
    await openArea(page, 'Fechamento da folha', 'Extrato');
    await expect(page.getByText('Versão selecionada: 1 (atual)')).toBeVisible();
    await page.getByRole('button', { name: 'Abrir página' }).click();
    await statementPerson(page).click();
    await expect(page.getByText('Vínculo vigente nesta versão.')).toBeVisible();
    await page.getByLabel('Conclusão e motivo').fill('Revisei todas as linhas; falta regra monetária aprovada para a rubrica.');
    await page.getByRole('button', { name: 'Registrar revisão' }).click();
    await expect(page.getByRole('button', { name: 'Revisar aprovação regional' })).toBeVisible();
    await page.getByRole('button', { name: 'Rubrica', exact: true }).click();
    const rubricPanel = page.locator('[data-ui="side-panel"]').filter({ hasText: 'Catálogo contábil' });
    await rubricPanel.getByRole('textbox', { name: 'Explicação simples da rubrica' }).fill('Salário base confirmado com o contador para esta competência.');
    await rubricPanel.getByRole('textbox', { name: 'Data e hora da confirmação' }).fill('2026-12-09T09:00');
    await rubricPanel.getByRole('textbox', { name: 'Referência da confirmação' }).fill('Mensagem contábil demo 001');
    await rubricPanel.getByRole('button', { name: 'Revisar confirmação' }).click();
    await rubricPanel.getByRole('button', { name: 'Confirmar rubrica' }).click();
    await page.getByRole('checkbox', { name: /Registrar conferência humana/ }).check();
    await page.getByLabel('Justificativa da conferência').fill('Conferi o valor e a referência diretamente com o contador na fonte original.');
    await page.getByLabel('Data e hora da confirmação').fill(new Date().toISOString().slice(0, 16));
    await page.getByLabel('Referência da confirmação').fill('Mensagem contábil demo 002');
    await page.getByRole('combobox', { name: 'Original consultado (opcional)' }).selectOption(sourceId);
    await page.getByLabel('Conclusão e motivo').fill('Conferência humana documentada com a fonte e confirmação do contador.');
    await page.getByRole('button', { name: 'Concluir revisão com evidência' }).click();
    await expect(page.getByText(/Situação: Confirmada/)).toBeVisible();
    await page.getByLabel('Incluir no pedido de ajustes').check();
    await page.getByLabel('Mensagem').fill('Favor confirmar a rubrica R01 e esclarecer a regra monetária aplicável a esta competência.');
    await page.getByRole('button', { name: 'Revisar pedido de ajustes' }).click();
    await page.getByRole('button', { name: 'Enviar pedido' }).click();
    await page.getByRole('button', { name: 'Abrir página' }).click();
    await expect(page.getByText(/Versão histórica: consulte a análise/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revisar pedido de ajustes' })).toHaveCount(0);
    await openSources(page);
    await page.getByRole('checkbox', { name: /extrato-demo.pdf/ }).check();
    await page.getByRole('button', { name: 'Revisar conjunto selecionado' }).click();
    await page.getByRole('button', { name: 'Compor extrato' }).click();
    await expect(page.getByText('Versão selecionada: 2 (atual)')).toBeVisible();
    delayStatement = true;
    await page.getByRole('button', { name: 'Abrir página', exact: true }).click();
    await expect.poll(() => Boolean(delayedStatement.release)).toBe(true);
    await page.getByRole('button', { name: 'Abrir versão' }).last().click();
    if (!delayedStatement.release) throw new Error('Página atrasada não foi interceptada');
    delayedStatement.release();
    await expect(page.getByText('Versão selecionada: 1 (histórica)')).toBeVisible();
    await expect(page.getByText('Página da versão anterior em trânsito')).toHaveCount(0);
    delayContact = true;
    await page.getByRole('button', { name: /Regional Demo/ }).first().click();
    await expect.poll(() => Boolean(delayedContact.release)).toBe(true);
    await page.getByLabel('Competência').fill('2026-10');
    await expect(page.getByText('Regional Outra')).toBeVisible();
    await page.getByText('Regional Outra').click();
    if (!delayedContact.release) throw new Error('Contato atrasado não foi interceptado');
    delayedContact.release();
    await expect(page.getByText('Regional Outra · Outubro de 2026').first()).toBeVisible();
    await expect(page.getByText('contador@example.test')).toHaveCount(0);
    expect(actions).toEqual(['contact', 'prepare', 'send', 'analyze', 'bind', 'review', 'rubric', 'manual-review', 'correction', 'compose']);
  } finally { await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete()]); }
});

test('responsável RH nomeado abre fila de contracheques sem grant de solicitações, diretório ou folha', async ({ page }) => {
  test.setTimeout(180_000);
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((entry) => entry.name === 'payroll-rh-ui-e2e') ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'payroll-rh-ui-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala');
  const uid = `payroll-rh-${randomUUID().slice(0, 8)}`, email = `${uid}@coala.test`, password = `payroll-${randomUUID()}`;
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid), conversationId = '6'.repeat(64);
  await auth.createUser({ uid, email, password }); await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'RH contracheque E2E', isDefaultAdmin: false, permissions: { dashboard: { view: true }, dp: { view: true,
      payslips: { respond: true } } } }),
    user.set({ username: 'RH contracheque E2E', email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: 'selected', unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId], profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  let replied = false, decided = false, summarySent = false;
  await page.route(/\/api\/dp\/payroll-cycles\/conversations(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    if (route.request().method() === 'POST') { const body = route.request().postDataJSON(); payrollStaffActionSchema.parse(body);
      if (body.action === 'decide') { expect(body).toMatchObject({ rubricCode: 'R010', status: 'clarified' }); decided = true; return json({ conversationId, revision: 2 }); }
      if (body.action === 'sendSummary') { summarySent = true; return json({ conversationId, revision: 3 }); }
      expect(body).toMatchObject({ conversationId, expectedRevision: 1, message: 'Conferimos sua dúvida com o contador e estamos retornando pela conversa.' });
      replied = true; return json({ conversationId, revision: 2 }); }
    if (url.searchParams.get('conversationId')) return json({ conversation: { id: conversationId, displayName: 'Ana Sintética', competence: '2026-11',
      status: 'open', waitingFor: replied ? 'employee' : 'hr', deadlineAt: replied ? '2026-12-10T01:00:00Z' : null, revision: replied ? 2 : 1,
      pendingSummaryId: summarySent ? '9'.repeat(64) : null,
      rubrics: [{ key: 'k1', code: 'R010', name: 'Horas extras 50%', side: 'earning', amountCents: 50000,
        review: { status: decided ? 'clarified' : 'analysis', conclusion: decided ? 'Conferido com o espelho.' : null },
        suggestion: { rule: 'overtime', verdict: 'verify', text: 'Conferir as horas extras com o espelho do mês.', facts: ['Espelho: 10h extras'] } }] },
      history: [],
      messages: { items: [{ id: '7'.repeat(64), sequence: 1, kind: 'text', authorRole: 'employee', authorName: null, authorPhotoUrl: null,
        text: 'Preciso entender a rubrica demonstrativa.', at: '2026-12-09T12:00:00Z' },
        ...(replied ? [{ id: '8'.repeat(64), sequence: 2, kind: 'text', authorRole: 'hr', authorName: 'RH Sintético', authorPhotoUrl: null,
          text: 'Conferimos sua dúvida com o contador e estamos retornando pela conversa.', at: '2026-12-09T13:00:00Z' }] : [])], nextCursor: null } });
    if (!url.searchParams.get('unitCursor')) return json({ items: [], nextUnitCursor: 'unidade-demo', nextConversationCursor: null });
    return json({ items: [{ id: conversationId, competence: '2026-11', displayName: 'Ana Sintética', waitingFor: replied ? 'employee' : 'hr',
      revision: replied ? 2 : 1, openedAt: '2026-12-09T12:00:00Z' }], nextUnitCursor: null, nextConversationCursor: null });
  });
  try {
    await page.goto('/login'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    await page.goto('/dashboard/dp/requests');
    await expect(page.getByRole('heading', { name: 'Conversas de contracheques' })).toBeVisible();
    await expect(page.getByText('Nenhuma conversa aberta no momento.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continuar busca' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Para analisar' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continuar busca' }).click();
    await page.getByText('Ana Sintética').first().click();
    const panel = page.locator('[data-ui="side-panel"]').filter({ hasText: 'Atendimento de contracheque' });
    await expect(panel.getByText('Preciso entender a rubrica demonstrativa.')).toBeVisible();
    await expect(panel.getByText(/prazo de 12 horas está pausado/)).toBeVisible();
    await page.screenshot({ path: '.ai-work/development-technology/2026-12-08-conferencia-organizacao/rh-conversation-ui.png', fullPage: false });
    await panel.getByRole('textbox', { name: 'Resposta do RH' }).fill('Conferimos sua dúvida com o contador e estamos retornando pela conversa.');
    await panel.getByRole('button', { name: 'Responder colaborador' }).click();
    await panel.getByRole('button', { name: 'Responder colaborador' }).click();
    await expect(panel.getByText(/Resposta enviada\. A conversa é encerrada se não houver retorno até 09\/12\/2026, 22:00/)).toBeVisible();
    expect(replied).toBe(true);
    // Painel "Rubricas a tratar": resumo bloqueado até decidir; decisão, depois envio com confirmação inline.
    await expect(panel.getByText('0 de 1 decididas')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Enviar resumo à colaboradora' })).toBeDisabled();
    await panel.getByRole('button', { name: 'Marcar como esclarecida' }).click();
    await expect(panel.getByText('1 de 1 decididas')).toBeVisible();
    expect(decided).toBe(true);
    await panel.getByRole('button', { name: 'Enviar resumo à colaboradora' }).click();
    await panel.getByRole('button', { name: 'Enviar resumo', exact: true }).click();
    await expect(panel.getByText(/Resumo enviado · aguardando a colaboradora/)).toBeVisible();
    expect(summarySent).toBe(true);
    await panel.getByRole('button', { name: 'Recolher rubricas a tratar' }).click();
    await expect(panel.getByRole('button', { name: 'Abrir rubricas a tratar' })).toBeVisible();
  } finally { await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete()]); }
});

test('recibos independentes, correção explícita e ordem salarial sem autorização bancária', async ({ page }) => {
  test.setTimeout(210_000);
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((entry) => entry.name === 'payroll-ui-receipts-e2e') ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'payroll-ui-receipts-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala');
  const uid = `payroll-receipts-${randomUUID().slice(0, 8)}`, email = `${uid}@coala.test`, password = `payroll-${randomUUID()}`;
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid);
  const organizationKey = `unit:${E2E_STOCK_MIN.cdUnitId}`, cycleId = 'a'.repeat(64), receiptHash = 'b'.repeat(64), statementHash = 'c'.repeat(64), pageTextHash = 'd'.repeat(64), analysisHash = 'e'.repeat(64), visualHash = '9'.repeat(64);
  const pageId1 = '1'.repeat(64), pageId2 = '2'.repeat(64), receiptVersionId = '3'.repeat(64), provisionId = 'provision-demo';
  const future = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await auth.createUser({ uid, email, password }); await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'DP Folha Recibos E2E', isDefaultAdmin: false, permissions: { dashboard: { view: true }, dp: { view: true,
      payroll: { view: true, reviewReceipts: true, releaseReceipts: true, sendCorrections: true, handoffFinance: true } } } }),
    user.set({ username: 'DP Folha Recibos E2E', email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: 'selected', unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId], profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  let analyzed = false, reviewed = false, released = false, corrected = false, handedOff = false;
  const releaseAttempts: unknown[] = [];
  const actions: string[] = [];
  const printed = { employerCnpj: '12345678000190', registration: 'MAT-01', printedName: 'Ana Sintética', printedCompetence: '2026-11', ambiguous: false, continuesOnNextPage: false,
    lines: [{ code: 'R01', description: 'Salário', side: 'earning', reference: '30 dias', amountCents: 123456, unreadable: false }],
    totals: [{ label: 'Total de proventos', amountCents: 123456 }, { label: 'Total de descontos', amountCents: 0 }, { label: 'Líquido', amountCents: 123456 }], bases: [], warnings: [] };
  const receiptPng = await sharp(Buffer.from(`<svg width="800" height="1080" xmlns="http://www.w3.org/2000/svg">
    <rect width="800" height="1080" fill="#fff"/><rect x="34" y="34" width="732" height="1012" fill="none" stroke="#333" stroke-width="2"/>
    <g fill="#222" font-family="Arial, sans-serif"><text x="68" y="100" font-size="28" font-weight="bold">RECIBO DEMONSTRATIVO</text>
    <text x="68" y="150" font-size="20">Competência impressa: 11/2026</text><text x="68" y="193" font-size="20">Ana Sintética · matrícula MAT-01</text>
    <text x="68" y="236" font-size="18">Empregador sintético · CNPJ 12.345.678/0001-90</text>
    <line x1="68" y1="276" x2="730" y2="276" stroke="#333"/><text x="68" y="318" font-size="20">Código</text>
    <text x="195" y="318" font-size="20">Rubrica</text><text x="608" y="318" font-size="20">Valor</text>
    <text x="68" y="370" font-size="20">R01</text><text x="195" y="370" font-size="20">Salário demonstrativo · 30 dias</text>
    <text x="608" y="370" font-size="20">1.234,56</text><line x1="68" y1="416" x2="730" y2="416" stroke="#333"/>
    <text x="68" y="470" font-size="20">Proventos: R$ 1.234,56</text><text x="68" y="514" font-size="20">Descontos: R$ 0,00</text>
    <text x="68" y="558" font-size="22" font-weight="bold">Líquido: R$ 1.234,56</text>
    <text x="68" y="985" font-size="16">Página 1 de 1 · documento sintético para teste local</text></g></svg>`)).png().toBuffer();
  const receiptPages = () => [
    ...(analyzed ? [{ pageId: pageId1, page: 1, version: 1, current: true, receiptHash, pageTextHash, analysisHash, status: 'matched',
      ownerStatus: reviewed ? 'approved' : 'matched', displayName: 'Ana Sintética', uid: 'ana-demo', employeeId: 'emp-demo', differences: [] }] : []),
    { pageId: pageId2, page: 2, version: 1, current: true, receiptHash, pageTextHash: 'f'.repeat(64), analysisHash: '0'.repeat(64),
      status: 'divergent', ownerStatus: 'divergent', displayName: 'Bia Sintética', uid: 'bia-demo', employeeId: 'emp-bia', differences: ['lines'] },
  ];
  await page.route(/\/api\/dp\/payroll-(?:cycles|contacts)(?:\/|\?|$)/, async (route) => {
    const url = new URL(route.request().url()), method = route.request().method();
    const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    const body = method === 'GET' ? null : route.request().postDataJSON();
    if (url.pathname.endsWith('/context')) return json({ regions: [{ organizationKey, name: 'Regional Demo', status: 'closed', closureVersion: 1, personCount: 2, cycleId }], nextCursor: null });
    if (url.pathname.endsWith('/payroll-contacts')) return json({ contact: { organizationKey, accountantEntityId: 'conta-demo', responseReminderHours: null, version: 1,
      recipient: { companyName: 'Contador Demo', department: 'Contabilidade', email: 'contador@example.test' } } });
    if (url.pathname.endsWith('/payroll-cycles')) return json({ cycle: { id: cycleId, competence: '2026-11', organizationKey, closureVersion: 1, personCount: 2,
      status: 'receipt_review', macro: 'payroll', micro: 'review_receipts', revision: 5 }, stale: false });
    if (url.pathname.endsWith('/statement/sources')) return json({ sources: [], nextCursor: null,
      versions: [{ versionId: '4'.repeat(64), version: 1, status: 'approved', statementHash, pageCount: 2, sourceIds: [], current: true, approved: true }],
      nextVersionCursor: null, pendingComposition: null });
    if (url.pathname.endsWith('/previews')) {
      if (method === 'GET') return json({ cycleId, uid: 'ana-demo', receiptVersionId, receiptHash, visualHash,
        closureVersion: 1, expectedCycleRevision: 5, existingPreviewId: (released ? '8' : '9').repeat(64),
        expectedPreviewRevision: released ? 2 : 1, existingStatus: 'available', replacesPreview: !released });
      releaseAttempts.push(releasePayrollPreviewSchema.parse(body));
      expect(body).toMatchObject({ cycleId, uid: 'ana-demo', receiptVersionId, receiptHash, visualHash,
        closureVersion: 1, expectedCycleRevision: 5, expectedPreviewRevision: 1 });
      if (releaseAttempts.length === 1) return route.fulfill({ status: 503, json: { error: { message: 'Disponibilização ainda sem confirmação.' } } });
      released = true; actions.push('release'); return json({ previewId: '8'.repeat(64), previewHash: '7'.repeat(64), replayed: true });
    }
    if (url.pathname.endsWith('/receipts/corrections')) {
      if (method === 'GET') { expect(url.searchParams.get('pageIds')).toBe(pageId2); actions.push('correction-preview'); return json({
        cycleId, version: 1, receiptHash, accountant: 'contador@example.test', expectedRevision: 5, confirmationRequired: true,
        items: [{ pageId: pageId2, page: 2, status: 'divergent', differences: ['lines'] }] }); }
      sendReceiptCorrectionsSchema.parse(body);
      expect(body).toMatchObject({ cycleId, version: 1, receiptHash, pageIds: [pageId2], expectedRevision: 5, confirmed: true });
      expect(body.message.length).toBeGreaterThanOrEqual(20); corrected = true; actions.push('correction'); return json({ status: 'sent' });
    }
    if (url.pathname.endsWith('/receipts')) {
      if (method === 'GET') {
        const view = url.searchParams.get('view');
        if (view === 'versions') return json({ items: [{ versionId: receiptVersionId, version: 1, current: true, status: 'awaiting_review', receiptHash, pageCount: 2, receivedAt: '2026-12-09T12:00:00Z' }], nextCursor: null, latestVersionId: receiptVersionId });
        if (view === 'people') return json({ items: [{ uid: 'ana-demo', employeeId: 'emp-demo', displayName: 'Ana Sintética', status: reviewed ? 'approved' : 'matched', current: true,
          version: 1, netCents: 123456, receiptHash, financialStatus: handedOff ? 'order_created' : null, previousPaymentExists: false }], nextCursor: null, latestVersionId: receiptVersionId });
        if (view === 'pages') return json({ items: receiptPages(), nextCursor: null, latestVersionId: receiptVersionId });
        if (view === 'page') return json({ version: 1, receiptHash, pageCount: 2, page: { pageNumber: Number(url.searchParams.get('page')), text: 'Ana Sintética MAT-01 R01 Salário 1.234,56', textHash: pageTextHash } });
        if (view === 'visual') return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'X-Receipt-Visual-Hash': visualHash,
          'X-Receipt-Source-Hash': receiptHash, 'Cache-Control': 'private, no-store' },
          body: receiptPng });
        if (view === 'analysis') return json(analyzed ? { page: 1, version: 1, receiptHash, pageTextHash, analysisHash, visualHash,
          suggestion: { people: [printed], warnings: [] }, status: 'matched', uid: 'ana-demo', employeeId: 'emp-demo' } : null);
      }
      if (body.action === 'analyze') { expect(body).toMatchObject({ cycleId, version: 1, page: 1 }); analyzed = true; actions.push('analyze-receipt'); return json({ pageId: pageId1, status: 'matched' }); }
      if (body.action === 'review') { const { action, ...input } = body; reviewReceiptSchema.parse(input);
        expect(body).toMatchObject({ cycleId, version: 1, page: 1, receiptHash, pageTextHash, visualHash, analysisHash,
        uid: 'ana-demo', employeeId: 'emp-demo', attestedSinglePersonPage: true, attestedPrintedValues: true, attestedPrintedCompetence: '2026-11' }); reviewed = true; actions.push('review-receipt'); return json({ status: 'approved' }); }
    }
    if (url.pathname.endsWith('/finance/release')) {
      expect(body).toMatchObject({ cycleId, expectedCycleRevision: 5 });
      handedOff = true; actions.push('release-payments'); return json({ cycleId, results: [{ uid: 'ana-demo', status: 'submitted', paymentRequestId: 'ordem-demo' }] });
    }
    if (url.pathname.endsWith('/finance')) {
      if (method === 'GET' && url.searchParams.get('view') === 'preview') return json({ status: 'eligible', cycleId, uid: 'ana-demo', employeeId: 'emp-demo',
        receiptVersionId, receiptHash, approvedStatementHash: statementHash, netCents: 123456,
        provision: { id: provisionId, description: 'Salário competência demo', dueDate: future, resultCenter: 'Regional demo', accountPlanName: 'Salários', employerCnpj: '12345678000190' },
        suggestedScheduledFor: future, paymentDeadline: future, paymentLate: false, dateSource: 'payment_deadline', expectedCycleRevision: 5, pendingHandoff: null });
      if (method === 'GET') return json({ cycleId, stale: false, people: [{ uid: 'ana-demo', receiptStatus: 'approved', paymentStatus: handedOff ? 'awaiting_financial_authorization' : 'not_ordered',
        ...(handedOff ? { amount: 1234.56, scheduledFor: future } : {}) }], nextCursor: null });
      payrollFinanceHandoffSchema.parse(body);
      expect(body).toMatchObject({ cycleId, uid: 'ana-demo', employeeId: 'emp-demo', receiptVersionId, receiptHash, approvedStatementHash: statementHash,
        provisionId, scheduledFor: future, scheduledForConfirmed: true, expectedCycleRevision: 5 });
      expect(body).not.toHaveProperty('bankAccount'); handedOff = true; actions.push('handoff'); return json({ paymentRequestStatus: 'awaiting_financial_authorization' });
    }
    return route.fulfill({ status: 500, json: { error: 'Rota não simulada no ensaio de UI' } });
  });
  try {
    await page.goto('/login'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    await page.goto('/dashboard/dp/fechamento');
    await page.getByLabel('Competência').fill('2026-11');
    await page.getByRole('button', { name: /Regional Demo/ }).first().click();
    await openArea(page, 'Fechamento da folha', 'Recibos');
    await expect(page.getByRole('heading', { name: 'Recibos', exact: true })).toBeVisible();
    const receiptsRegion = page.getByRole('region', { name: 'Recibos da folha' });
    await receiptsRegion.getByRole('button', { name: 'Abrir página', exact: true }).click();
    const sourcePanel = page.locator('[data-ui="side-panel"]').filter({ hasText: 'Página 1' });
    await expect(sourcePanel.getByText(/Ana Sintética MAT-01 R01/)).toBeAttached();
    await sourcePanel.getByRole('button', { name: 'Analisar página' }).click();
    await receiptsRegion.getByRole('button', { name: 'Abrir origem' }).first().click();
    const reviewPanel = page.locator('[data-ui="side-panel"]').filter({ hasText: 'Página 1' });
    await expect(reviewPanel.getByText(/Total de proventos/)).toBeVisible();
    await expect(reviewPanel.getByRole('img', { name: /Recibo original completo/ })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/receipt-visual-ui.png`, fullPage: false });
    await reviewPanel.getByRole('checkbox', { name: /Conferi a imagem inteira, a competência impressa/ }).check();
    await reviewPanel.getByRole('checkbox', { name: /Comparei na imagem cada lançamento, código, referência, valor, base e total/ }).check();
    await reviewPanel.getByRole('button', { name: 'Revisar recibo' }).click();
    await reviewPanel.getByRole('button', { name: 'Conferir recibo' }).click();
    await reviewPanel.getByRole('button', { name: 'Fechar' }).click();
    await openArea(page, 'Documentos e assinatura');
    await expect(page.getByRole('heading', { name: 'Documentos e assinatura' })).toBeVisible();
    const documentsRegion = page.getByRole('region', { name: 'Documentos e assinatura' });
    await documentsRegion.getByRole('button', { name: 'Conferir disponibilização' }).click();
    const releasePanel = page.locator('[data-ui="side-panel"]').filter({ hasText: 'Prévia pessoal' });
    await expect(releasePanel.getByText(/Fechamento completo da pessoa · versão 1/)).toBeVisible();
    await expect(releasePanel.getByText(/edição anterior 1 permanece no histórico/)).toBeVisible();
    expect(releaseAttempts).toEqual([]);
    await releasePanel.getByRole('button', { name: 'Revisar substituição' }).click();
    await releasePanel.getByRole('button', { name: 'Confirmar substituição' }).click();
    await expect(releasePanel.getByRole('alert')).toContainText('Disponibilização ainda sem confirmação.');
    await releasePanel.getByRole('button', { name: 'Retomar disponibilização' }).click();
    await expect(releasePanel.getByRole('status')).toContainText('edição 2');
    expect(releaseAttempts).toHaveLength(2);
    expect(releaseAttempts[1]).toEqual(releaseAttempts[0]);
    await page.screenshot({ path: test.info().outputPath('release-preview-v2-ui.png'), fullPage: false });
    await releasePanel.getByRole('button', { name: 'Fechar' }).click();
    await openArea(page, 'Fechamento da folha', 'Recibos');
    await receiptsRegion.getByRole('checkbox', { name: /Página 2/ }).check();
    await receiptsRegion.getByRole('button', { name: 'Revisar pedido de correção' }).click();
    const correctionPanel = page.locator('[data-ui="side-panel"]').filter({ hasText: 'Revisar pedido ao contador' });
    await expect(correctionPanel.getByText(/Rubricas, referências ou valores divergentes/)).toBeVisible();
    await correctionPanel.getByRole('textbox', { name: 'Mensagem' }).fill('Favor conferir as rubricas da página 2 e enviar recibo individual corrigido.');
    await correctionPanel.getByRole('button', { name: 'Enviar correção' }).click();
    await openArea(page, 'Fechamento da folha', 'Recibos');
    const receiptsRegion2 = page.getByRole('region', { name: 'Recibos da folha' });
    await receiptsRegion2.getByRole('button', { name: 'Liberar para pagamento' }).click();
    await expect(page.getByText(/5º dia útil da regional/)).toBeVisible();
    await receiptsRegion2.getByRole('button', { name: 'Confirmar e liberar' }).click();
    await expect(receiptsRegion2.getByText(/enviada ao Inter/)).toBeVisible();
    await openArea(page, 'Pagamento');
    await page.getByRole('region', { name: 'Pagamento da folha' }).getByRole('button', { name: 'Consultar situação' }).click();
    await expect(page.getByText(/Aguardando autorização financeira/)).toBeVisible();
    expect(corrected).toBe(true); expect(actions).toEqual(['analyze-receipt', 'review-receipt', 'release', 'correction-preview', 'correction', 'release-payments']);
  } finally { await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete()]); }
});

test('colaboradora confere o recibo, pergunta sobre a rubrica, confirma antes de assinar e recusa com motivo', async ({ page }) => {
  test.setTimeout(180_000);
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((entry) => entry.name === 'payroll-own-ui-e2e') ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'payroll-own-ui-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala');
  const uid = `payroll-own-${randomUUID().slice(0, 8)}`, email = `${uid}@coala.test`, password = `payroll-${randomUUID()}`;
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid);
  const previewId = '4'.repeat(64), hash = '5'.repeat(64), conversationId = '6'.repeat(64);
  await auth.createUser({ uid, email, password }); await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'Colaboradora contracheque E2E', isDefaultAdmin: false, permissions: { dashboard: { view: true, collaborator: true } } }),
    user.set({ username: 'Colaboradora Sintética', email, profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: 'selected', unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId], profileCompliance: { status: 'complete', policyVersion: 1 } }),
  ]);
  let conversation: 'none' | 'open' | 'closed' = 'none', signature: 'not_started' | 'refused' = 'not_started';
  const posted: Array<Record<string, any>> = [], signed: Array<Record<string, any>> = [];
  const json = (route: any, value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
  await page.route(/\/api\/collaborator\/payroll\/previews(?:\?|$)/, (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('view') === 'list') return json(route, { items: [{ competence: '2026-11', previewId, version: 1, status: 'released', previewHash: hash,
      signatureStatus: signature, conversationStatus: conversation === 'open' ? 'awaiting_hr' : 'closed' }] });
    return json(route, { status: 'released', previewId, version: 1, previewHash: hash, competence: '2026-11', employerCnpj: '12345678000190',
      conversationStatus: conversation === 'open' ? 'awaiting_hr' : 'closed', signatureStatus: signature,
      printed: { lines: [
        { code: 'R010', description: 'Horas extras 50%', side: 'earning', reference: '10:00', amountCents: 50000, publicExplanation: 'Horas trabalhadas além da jornada, pagas com acréscimo de 50%.' },
        { code: 'R020', description: 'INSS', side: 'deduction', reference: null, amountCents: 8000, publicExplanation: null }],
      totals: [{ label: 'Líquido a receber', amountCents: 42000 }], bases: [] }, point: { days: [], employer: null, truncated: false } });
  });
  await page.route(/\/api\/collaborator\/payroll\/signature(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') { signed.push(route.request().postDataJSON());
      if (signed.at(-1)!.action === 'refuse') { signature = 'refused'; return json(route, { status: 'refused', replayed: false }); }
      return json(route, { status: 'sent', link: '/dashboard/collaborator?assinatura=iniciada', replayed: false }); }
    return json(route, { status: signature, previewId, version: 1, previewHash: hash, providerState: null, signedAvailable: false, rectificationPending: false });
  });
  await page.route(/\/api\/collaborator\/payroll\/conversations(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'POST') { const body = route.request().postDataJSON(); posted.push(body);
      conversation = body.action === 'close' ? 'closed' : 'open'; return json(route, { conversationId, revision: posted.length + 1 }); }
    if (url.searchParams.get('conversationId')) return json(route, { conversation: { id: conversationId, previewId, status: 'open', waitingFor: 'hr', deadlineAt: null, revision: 2,
      closeKind: null, pendingSummaryId: null, rubrics: [{ key: 'k1', code: 'R010', name: 'Horas extras 50%', side: 'earning', amountCents: 50000 }] },
      messages: { items: [{ id: '7'.repeat(64), sequence: 1, kind: 'text', authorRole: 'employee', authorName: 'Colaboradora Sintética', authorPhotoUrl: null,
        text: posted[0]?.message ?? '', at: new Date().toISOString() }], nextCursor: null } });
    return json(route, { activeConversationId: conversation === 'open' ? conversationId : null, items: [], nextCursor: null });
  });
  try {
    await page.goto('/login'); await page.getByLabel('E-mail').fill(email); await page.getByLabel('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar no sistema' }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    await page.goto('/dashboard/collaborator/payroll');
    await expect(page.getByRole('heading', { name: 'Recibo de salário' })).toBeVisible();
    const month = page.getByRole('button', { name: /Novembro de 2026/ });
    await expect(month).toHaveAttribute('aria-expanded', 'false');
    await month.click();
    const receipt = page.getByRole('article', { name: 'Recibo de Novembro de 2026' });
    await expect(receipt.getByText('Horas extras 50%')).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Conferir o recibo' })).toHaveAttribute('aria-current', 'step');
    // Rubrica explica e leva à conversa; a conversa só nasce com a primeira mensagem (mínimo 10 letras).
    await receipt.getByRole('button', { name: /Horas extras 50%/ }).click();
    await expect(receipt.getByText(/acréscimo de 50%/)).toBeVisible();
    await receipt.getByRole('button', { name: 'Perguntar sobre esta rubrica' }).click();
    const panel = page.locator('[data-ui="side-panel"]').filter({ hasText: 'Conversa com o RH' });
    await expect(panel.getByRole('list', { name: 'Rubricas desta conversa' })).toContainText('Horas extras 50%');
    await panel.getByRole('textbox').fill('curto'); await panel.getByRole('button', { name: 'Enviar mensagem' }).click();
    await expect(panel.getByRole('alert')).toContainText('pelo menos 10 letras'); expect(posted).toHaveLength(0);
    await panel.getByRole('textbox').fill('Não entendi o valor das horas extras deste mês.');
    await panel.getByRole('button', { name: 'Enviar mensagem' }).click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ action: 'open', rubricCodes: ['R010'], expectedPreviewHash: hash, competence: '2026-11' });
    await expect(panel.getByText('Não entendi o valor das horas extras deste mês.')).toBeVisible();
    // Com a conversa aberta, assinar e recusar ficam travados atrás do painel.
    await expect(page.getByRole('button', { name: 'Assinar o recibo', includeHidden: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Recusar assinatura', includeHidden: true })).toBeDisabled();
    // Só a colaboradora encerra, dizendo como ficou.
    await panel.getByRole('button', { name: 'Encerrar conversa' }).click();
    await panel.getByRole('textbox', { name: /Conte em poucas palavras/ }).fill('Resolvido pelo chat com o RH.');
    await panel.getByRole('button', { name: 'Encerrar conversa' }).click();
    await panel.getByRole('button', { name: 'Encerrar conversa' }).click();
    await expect.poll(() => posted.length).toBe(2);
    expect(posted[1]).toMatchObject({ action: 'close', result: 'resolved' });
    await panel.getByRole('button', { name: 'Fechar' }).click();
    // Assinar pede confirmação antes de qualquer envio; cancelar não manda nada.
    await page.getByRole('button', { name: 'Assinar o recibo' }).click();
    await expect(page.getByText('Tem certeza que quer assinar?')).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar' }).click();
    expect(signed).toHaveLength(0);
    // Confirmando, o clique cria o envio uma vez e leva ao link do provedor.
    await page.getByRole('button', { name: 'Assinar o recibo' }).click();
    await page.getByRole('button', { name: 'Sim, quero assinar' }).click();
    await expect.poll(() => signed.length).toBe(1);
    expect(signed[0]).toMatchObject({ action: 'sign', expectedPreviewHash: hash, competence: '2026-11' });
    await page.waitForURL(/assinatura=iniciada/, { timeout: 90_000 });
    await page.goto('/dashboard/collaborator/payroll');
    await page.getByRole('button', { name: /Novembro de 2026/ }).click();
    // Recusa: o motivo é opcional (vazio permite revisar); só o que o documento não reproduz bloqueia; motivo válido pede confirmação e gera a recusa.
    await page.getByRole('button', { name: 'Recusar assinatura' }).click();
    await expect(page.getByRole('button', { name: 'Revisar recusa' })).toBeEnabled();
    await page.getByRole('textbox', { name: /Por que você não quer assinar/ }).fill('Motivo com emoji 😀 que não cabe');
    await expect(page.getByRole('alert').filter({ hasText: 'não reproduz' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revisar recusa' })).toBeDisabled();
    await page.getByRole('textbox', { name: /Por que você não quer assinar/ }).fill('Não concordo com o valor das horas extras.');
    await page.getByRole('button', { name: 'Revisar recusa' }).click();
    expect(signed).toHaveLength(1);
    await page.getByRole('button', { name: 'Registrar recusa' }).click();
    await expect.poll(() => signed.length).toBe(2);
    expect(signed[1]).toMatchObject({ action: 'refuse', reason: 'Não concordo com o valor das horas extras.', expectedPreviewHash: hash });
    await expect(page.getByRole('button', { name: 'Baixar documento da recusa' })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('recibo-colaboradora-ui.png'), fullPage: false });
  } finally { await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete()]); }
});
