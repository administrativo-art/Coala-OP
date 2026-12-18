import { expect, test } from '@playwright/test';
import { E2E_USER } from './support/global-setup';

test('sessão do quiz preserva o turno, o som e as cinco rodadas', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when = 0) {
      const count = Number(document.documentElement.dataset.quizTones || 0);
      document.documentElement.dataset.quizTones = String(count + 1);
      start.call(this, when);
    };
  });
  const toneCount = () => page.evaluate(() => Number(document.documentElement.dataset.quizTones || 0));
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(E2E_USER.email);
  await page.getByLabel('Senha').fill(E2E_USER.password);
  await page.getByRole('button', { name: 'Entrar no sistema' }).click();
  await expect(page.getByRole('button', { name: 'Entrar no sistema' })).toBeHidden();
  await page.goto('/treinamento/quiz');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Guia do jogo').click();
  await expect(page.getByRole('dialog', { name: 'Guia do Quiz do Shake' })).toBeVisible();
  await page.keyboard.press('Escape');
  await button('Criar sessão').click();
  await expect(page.getByRole('heading', { name: 'Escolha os participantes' })).toBeVisible();
  const organizer = button('Administrador E2E');
  await organizer.click();
  await expect(organizer).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('region', { name: 'Jogadores 1' }).getByText('Administrador E2E')).toBeVisible();
  await page.screenshot({ path: 'test-results/quiz-participants.png', fullPage: true });
  await button('Remover Administrador E2E').click();
  await page.getByLabel('Buscar colaborador ou incluir convidado').fill('Jogador teste');
  await page.getByText('+ Convidado · Jogador teste').click();
  await button('Iniciar partida').click();
  await expect(page.getByRole('heading', { name: 'Vez de Jogador teste' })).toBeVisible();
  await expect(button('Girar roleta')).toBeVisible();
  let posts = 0;
  let releaseSpin: (() => void) | undefined;
  let responseBlocked = false;
  const gate = new Promise<void>(resolve => { releaseSpin = resolve; });
  await page.route('**/api/treinamento/quiz/sessions', async route => {
    posts++;
    const data = route.request().postDataJSON();
    if (posts === 1 && data.move?.type === 'spin') {
      responseBlocked = true;
      const response = await route.fetch();
      await gate;
      responseBlocked = false;
      await route.fulfill({ response });
    } else await route.continue();
  });
  let drew = false;
  let sawInstructions = false;
  const offers = page.locator(".arena-columns > .arena-card");
  for (let round = 1; round <= 5; round++) {
    const labels = page.locator('.arena-wheel-label');
    for (const type of ['Pergunta rápida', 'Encontre o erro', 'Monte o copo']) {
      await expect(labels.filter({ hasText: type }).first()).toBeVisible();
    }
    if (round === 5) {
      await page.locator('.arena').evaluate(arena => {
        let revealedAt: number | undefined;
        const observer = new MutationObserver(() => {
          if (revealedAt === undefined && arena.querySelector('.arena-wheel.landed')) {
            revealedAt = performance.now();
          }
          if (revealedAt !== undefined && arena.querySelector('.arena-tag')) {
            arena.setAttribute('data-reveal-ms', String(performance.now() - revealedAt));
            observer.disconnect();
          }
        });
        observer.observe(arena, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
      });
    }
    await button('Girar roleta').click();
    await expect(page.locator('.arena-wheel')).toBeVisible();
    await expect(page.locator('.arena-wheel-disk')).toBeVisible();
    await expect(page.locator('.arena-wheel-pointer')).toBeVisible();
    if (round === 1) {
      await expect.poll(() => page.locator('.arena-wheel-disk').evaluate(element =>
        Number.parseFloat(element.style.transform.replace('rotate(', '')))).toBeGreaterThan(100);
      expect(responseBlocked).toBeTruthy();
      releaseSpin!();
    }
    if (round === 5) {
      await expect.poll(() => page.locator('.arena-wheel-disk').evaluate(element =>
        Number.parseFloat(element.style.transform.replace('rotate(', '')))).toBeGreaterThan(1400);
      await expect(page.locator('.arena-wheel.landed .arena-wheel-caption')).toHaveText(/^(Pergunta rápida|Encontre o erro|Monte o copo)$/);
      await expect(page.locator('.arena-wheel-label[data-selected=true]')).toHaveCount(1);
      await expect(page.locator('.arena-tag')).toHaveCount(0);
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: 'test-results/quiz-wheel-reveal.png', fullPage: true });
    }
    if (round === 1) {
      await expect.poll(toneCount).toBeGreaterThanOrEqual(25);
      await page.screenshot({ path: 'test-results/quiz-wheel.png', fullPage: true });
      await button('Desligar som').click();
      await expect(button('Ligar som')).toBeVisible();
      const atMute = await toneCount();
      await expect(page.locator('.arena-tag')).toBeVisible();
      expect(await toneCount()).toBe(atMute);
    }
    await expect(offers.or(page.locator('.arena-tag')).first()).toBeVisible();
    if (await offers.count()) {
      expect(drew).toBeFalsy();
      drew = true;
      await offers.first().click();
      await button('Girar roleta').click();
    }
    const tag = page.locator('.arena-tag');
    await expect(tag).toBeVisible();
    if (drew && !sawInstructions) {
      const held = page.locator('.arena-held-card button[aria-expanded]');
      await expect(page.locator('#arena-card-instructions')).toBeHidden();
      await held.click();
      await expect(page.locator('#arena-card-instructions')).toBeVisible();
      await page.screenshot({ path: 'test-results/quiz-card-instructions.png', fullPage: true });
      await held.click();
      sawInstructions = true;
    }
    if (round === 1) {
      const previous = await tag.innerText();
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Partida em andamento' })).toBeVisible();
      await button('Retomar jogo').click();
      await expect(button('Ligar som')).toBeVisible();
      await expect(tag).toHaveText(previous);
      await button('Ligar som').click();
    }
    if (round === 4) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    if (round === 5) {
      await expect(tag).toHaveText(/ · (2|4|6) pts$/);
      await expect.poll(async () => Number(await page.locator('.arena').getAttribute('data-reveal-ms')))
        .toBeGreaterThanOrEqual(2000);
    }
    if ((await tag.innerText()).includes('Encontre o erro')) {
      await expect(page.getByRole('heading', { name: /No Milkshake .+, qual destas (etapas está incorreta|sequências troca a ordem das etapas)\?/i })).toBeVisible();
    }
    if (round === 2) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: 'test-results/quiz-challenge.png', fullPage: true });
    }
    const options = page.locator('.arena-options button');
    await options.first().click();
    if ((await tag.innerText()).includes('Monte o copo')) {
      for (let i = 1; i < 4; i++) await options.nth(i).click();
    }
    const beforeAnswer = await toneCount();
    await button('Confirmar resposta').click();
    await expect(page.locator('.arena-result')).toBeVisible();
    expect(await toneCount()).toBeGreaterThan(beforeAnswer);
    const beforeContinue = posts;
    await button('Continuar').click();
    await expect(page.locator('.arena-result')).toBeHidden();
    expect(posts).toBe(beforeContinue);
    if (round < 5) {
      await button(round === 4 ? 'Rodada de Ouro' : 'Próxima rodada').click();
      await expect(button('Girar roleta')).toBeVisible();
      expect(posts).toBe(beforeContinue);
    }
  }
  expect(drew).toBeTruthy();
  expect(sawInstructions).toBeTruthy();
  await expect(page.getByText('Treino concluído')).toBeVisible();
  await page.getByText('Desempenho por milkshake').click();
  await expect(page.getByText(/\d+\/\d+ \(\d+%\)/).first()).toBeVisible();
  await button('← Quiz do Shake').click();
  await button('Placar').click();
  await expect(page.getByRole('heading', { name: 'Partidas que você organizou' })).toBeVisible();
  await expect(page.getByText(/Jogador teste · \d+ pts · Vitória/)).toBeVisible();
  await expect(page.getByText('Nenhum quiz individual concluído.')).toBeVisible();

  await button('Jogar').click();
  await button('Criar sessão').click();
  await button('Administrador E2E').click();
  await button('Iniciar partida').click();
  await button('Cancelar partida').click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await button('Manter partida').click();
  await expect(button('Girar roleta')).toBeVisible();
  await button('← Quiz do Shake').click();
  await expect(button('Retomar jogo')).toBeVisible();
  await button('Cancelar partida').click();
  await button('Confirmar cancelamento').click();
  await expect(button('Retomar jogo')).toBeHidden();
  await page.reload();
  await expect(button('Criar sessão')).toBeVisible();
  await expect(button('Retomar jogo')).toBeHidden();
});
