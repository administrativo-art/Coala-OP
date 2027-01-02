import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';

const origin = 'http://127.0.0.1:3180';
const endpoint = '/api/dp/responsibility-coverages';
const scope = { id: 'p19-group', kind: 'unit_group' };
const person = { id: 'p19-person', username: 'Pessoa sintética P19' };
const json = (body: unknown) => ({ json: body });

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

function row(activity: string) {
  return {
    id: `p19-${activity}`, activity, scope, scopeName: 'Grupo sintético P19',
    unitCount: 1, levels: [], version: 0, state: 'draft', status: 'uncovered',
    eligibleUserIds: [], diagnostics: [], gapReason: 'not_configured',
  };
}

let bundle: string;

test.beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: `import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { DPResponsibilityCoverage } from './src/components/dp/dp-responsibility-coverage';
        createRoot(document.getElementById('root')).render(<DPResponsibilityCoverage />);`,
      loader: 'tsx',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'coverage-test-context',
      setup(plugin) {
        plugin.onResolve({ filter: /^@\/hooks\/use-(auth|hr-bootstrap)$/ }, ({ path }) => ({
          path, namespace: 'coverage-test',
        }));
        plugin.onLoad({ filter: /.*/, namespace: 'coverage-test' }, ({ path }) => ({
          contents: path.endsWith('use-auth')
            ? `const user = { getIdToken: async () => 'synthetic-p19' };
               export const useAuth = () => ({ firebaseUser: user, isDefaultAdmin: false,
                 permissions: { dp: { responsibilities: { manage: true } } } });`
            : `const empty = []; export const useHrBootstrap = () => ({ roles: empty, functions: empty });`,
        }));
      },
    }],
  });
  bundle = result.outputFiles[0].text;
});

async function openEditor(page: Page) {
  await page.getByRole('button', { name: /Grupo sintético P19/ }).click();
  const panel = page.getByRole('dialog');
  await panel.getByRole('button', { name: 'Adicionar nível' }).click();
  await panel.getByPlaceholder('Selecione até 20 pessoas').click();
  await page.locator(`[data-value="${person.id}"]`).click();
  return panel;
}

test('P19 preserva Contracheques após leitura atrasada e confere a resposta do PUT', async ({ page }) => {
  const schedulesRequested = deferred();
  const schedulesRelease = deferred();
  const writes: Array<unknown> = [];

  await page.route(`${origin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/') {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="pt-BR"><title>Coberturas sintéticas</title><div id="root"></div></html>',
      });
    }
    if (url.pathname === `${endpoint}/candidates`) {
      return route.fulfill(json({ candidates: [person], nextCursor: null }));
    }
    if (url.pathname === endpoint && request.method() === 'PUT') {
      writes.push(request.postDataJSON());
      return route.fulfill(json({ id: writes.length === 1 ? 'p19-schedules' : 'p19-payslips', version: 1 }));
    }
    if (url.pathname === endpoint) {
      if (writes.length === 2) {
        return route.fulfill({ status: 503, json: { error: { message: 'Diagnóstico sintético indisponível' } } });
      }
      const activity = url.searchParams.get('activity') ?? '';
      if (activity === 'schedules') {
        schedulesRequested.release();
        await schedulesRelease.promise;
      }
      return route.fulfill(json({ coverages: [row(activity)] }));
    }
    return route.fulfill({ status: 404 });
  });

  try {
    await page.goto(origin);
    await page.addScriptTag({ content: bundle });
    await schedulesRequested.promise;
    await page.getByRole('button', { name: 'Contracheques', exact: true }).click();
    const group = page.getByRole('button', { name: /Grupo sintético P19/ });
    await expect(group).toContainText('Contracheques');

    const stale = page.waitForResponse((response) => response.url().endsWith('?activity=schedules'));
    schedulesRelease.release();
    expect(await (await stale).finished()).toBeNull();
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));

    const panel = await openEditor(page);
    await panel.getByRole('button', { name: 'Ativar cobertura' }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({ activity: 'payslips', scope, expectedVersion: 0 });
    await expect(panel.getByRole('alert')).toHaveText('A resposta não confirmou a gravação desta cobertura.');
    await expect(panel.getByText('Cobertura salva.')).toHaveCount(0);

    // O primeiro PUT foi interceptado sem gravar uma cobertura.
    await panel.getByRole('button', { name: 'Ativar cobertura' }).click();
    await expect(panel.getByRole('status')).toHaveText('Cobertura salva.');
    await expect(panel.getByRole('button', { name: 'Atualizar diagnóstico' })).toBeVisible();
    await expect(panel.getByText('Diagnóstico ainda não atualizado.')).toBeVisible();
    await expect(panel.getByText('Sem responsável', { exact: true })).toHaveCount(0);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({
      activity: 'payslips', scope, expectedVersion: 0,
      levels: [{ kind: 'people', personIds: [person.id] }],
    });
  } finally {
    schedulesRelease.release();
  }
});
