import { expect, test } from '@playwright/test';
import { E2E_USER } from '../support/global-setup';

test('aceite do colega aguarda DP e aprovação aplica a troca pela fila paginada', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });

  const stamp = '2026-12-08T12:00:00.000Z';
  const shift = (shiftId: string, occupantUid: string, occupantName: string) => ({ scheduleId: 'schedule-e2e', shiftId,
    unitId: 'unit-e2e', unitName: 'Unidade E2E', date: '2026-12-10', startTime: '08:00', endTime: '16:00',
    shiftDefinitionId: null, shiftName: null, occupantUid, occupantName, fingerprint: 'f'.repeat(64) });
  let status: 'pending' | 'awaiting_dp' | 'accepted' = 'pending';
  let version = 1;
  const actions: string[] = [];
  const request = () => ({ id: 'a'.repeat(64), workspaceId: 'coala', status, version,
    requesterUid: 'requester-e2e', requesterName: 'Ana E2E', targetUid: E2E_USER.uid, targetName: 'Administrador E2E',
    participantUids: ['requester-e2e', E2E_USER.uid], offeredShift: shift('offered', 'requester-e2e', 'Ana E2E'),
    requestedShift: shift('requested', E2E_USER.uid, 'Administrador E2E'), reason: null,
    events: [{ action: 'submitted', at: stamp, actorUid: 'requester-e2e', actorName: 'Ana E2E', declaration: 'Proposta enviada.',
      evidence: { authenticatedUid: 'requester-e2e', authenticatedEmail: null, actorName: 'Ana E2E', authTime: null,
        signInProvider: null, ipAddress: null, userAgent: null, operationId: crypto.randomUUID() } }],
    createdAt: stamp, updatedAt: stamp, decidedAt: null,
    viewerActions: status === 'pending' ? { accept: true, reject: true, cancel: false }
      : status === 'awaiting_dp' ? { accept: false, reject: false, cancel: false, approveDp: true, rejectDp: true }
        : { accept: false, reject: false, cancel: false },
  });
  await page.route('**/api/collaborator/requests/shift-swaps/options', (route) => route.fulfill({ json: { ownShifts: [], candidateShifts: [], through: '2026-12-31' } }));
  await page.route(/\/api\/collaborator\/requests\/shift-swaps(?:\?.*)?$/, (route) => route.fulfill({ json: { requests: [request()] } }));
  await page.route(/\/api\/collaborator\/requests\/shift-swaps\/[a-f0-9]{64}$/, (route) => {
    const input = route.request().postDataJSON();
    expect(input.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(input.expectedVersion).toBe(version);
    actions.push(input.action);
    if (input.action === 'accept') { status = 'awaiting_dp'; version = 2; }
    if (input.action === 'approve_dp') { status = 'accepted'; version = 3; }
    return route.fulfill({ json: { request: request() } });
  });
  await page.route(/\/api\/dp\/shift-swaps(?:\?.*)?$/, (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    return route.fulfill({ json: cursor ? { requests: status === 'awaiting_dp' ? [request()] : [], nextCursor: null }
      : { requests: [], nextCursor: status === 'awaiting_dp' ? 'b'.repeat(64) : null } });
  });

  await page.goto('/dashboard/collaborator/requests');
  await page.getByRole('button', { name: /Ana E2E ⇄ Administrador E2E/ }).click();
  const colleaguePanel = page.locator('[data-ui="side-panel"]').filter({ has: page.getByRole('heading', { name: 'Troca de turno' }) });
  await colleaguePanel.getByRole('button', { name: 'Aceitar proposta' }).click();
  await expect(colleaguePanel.getByText('Os turnos continuam intactos até a aprovação do responsável por Ponto.')).toBeVisible();
  expect(actions).toEqual(['accept']);

  await page.goto('/dashboard/dp/requests');
  await expect(page.getByText('Trocas aguardando aprovação do DP')).toBeVisible();
  await page.getByRole('button', { name: 'Carregar próxima página' }).click();
  await page.getByRole('button', { name: /Ana E2E ⇄ Administrador E2E/ }).click();
  const dpPanel = page.locator('[data-ui="side-panel"]').filter({ has: page.getByRole('heading', { name: 'Aprovar troca de turno' }) });
  await expect(dpPanel.getByText('A escala ainda não mudou. Confira as duas pessoas e os turnos antes de decidir.')).toBeVisible();
  await dpPanel.getByRole('button', { name: 'Aprovar troca' }).click();
  await expect(dpPanel.getByText('Confirmar aprovação e aplicar a troca na escala?')).toBeVisible();
  await dpPanel.getByRole('button', { name: 'Confirmar aprovação' }).click();
  await expect(dpPanel).toBeHidden();
  expect(actions).toEqual(['accept', 'approve_dp']);
});

test('Coberturas ficam abaixo de Perfis e Contracheques escolhe pessoas por nome', async ({ page }) => {
  test.setTimeout(300_000);
  const candidateCalls: string[] = [];
  const coverage = (activity: string) => ({ id: `coverage-${activity}`, activity,
    scope: { kind: 'unit_group', id: 'group-e2e' }, scopeName: 'Regional E2E', unitCount: 1, levels: [], state: 'draft', version: 0,
    status: 'draft', effectiveLevel: null, eligibleUserIds: [], diagnostics: [], gapReason: 'not_configured' });
  await page.route(/\/api\/dp\/responsibility-coverages(?:\?.*)?$/, (route) => {
    const activity = new URL(route.request().url()).searchParams.get('activity') ?? 'schedules';
    return route.fulfill({ json: { coverages: [coverage(activity)] } });
  });
  await page.route(/\/api\/dp\/responsibility-coverages\/candidates(?:\?.*)?$/, (route) => {
    candidateCalls.push(route.request().url());
    return route.fulfill({ json: { candidates: [{ id: E2E_USER.uid, username: 'Administrador E2E' }], nextCursor: null } });
  });
  await page.goto('/login?next=%2Fdashboard%2Fsettings%3Fdepartment%3Dpessoal%26tab%3Dresponsibility-coverage');
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page).toHaveURL(/department=pessoal.*tab=responsibility-coverage/, { timeout: 180_000 });
  await expect(page.getByRole('heading', { name: 'Coberturas do DP' })).toBeVisible();
  const profiles = page.getByRole('button', { name: 'Perfis de acesso', exact: true });
  const coverages = page.getByRole('button', { name: 'Coberturas', exact: true });
  await expect(profiles).toBeVisible();
  await expect(coverages).toBeVisible();
  const navigation = await page.getByRole('button').allTextContents();
  expect(navigation.indexOf('Perfis de acesso')).toBeLessThan(navigation.indexOf('Coberturas'));
  await page.getByRole('button', { name: 'Contracheques' }).click();
  await page.getByText('Regional E2E').click();
  await expect(page.getByText('Selecione pessoas pelo nome.')).toBeVisible();
  await expect(page.getByText('Indicar uma pessoa não concede a permissão nem acesso às unidades.', { exact: false })).toBeVisible();
  await expect.poll(() => candidateCalls.length).toBeGreaterThan(0);
  expect(new URL(candidateCalls.at(-1)!).searchParams.get('activity')).toBe('payslips');
  expect(new URL(candidateCalls.at(-1)!).searchParams.get('scopeId')).toBe('group-e2e');
  await page.getByRole('button', { name: 'Adicionar nível' }).click();
  await expect(page.getByLabel(/Origem dos responsáveis.*payslips.*nível 1/).locator('option')).toHaveCount(1);
});
