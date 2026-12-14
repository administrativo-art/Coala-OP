import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const functionsDirectory = fileURLToPath(new URL('../../functions/', import.meta.url));

function loadScheduler(setup: string, expectedNames: string[]) {
  const source = `
    import assert from 'node:assert/strict';
    import { getApps, initializeApp } from 'firebase-admin/app';
    ${setup}
    await import('./src/stock-min-recalc-schedule.ts');
    assert.deepEqual(getApps().map(app => app.name).sort(), ${JSON.stringify([...expectedNames].sort())});
  `;
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', source], {
    cwd: functionsDirectory,
    env: {
      ...process.env,
      GCLOUD_PROJECT: 'demo-coala-scheduler-init',
      FIREBASE_CONFIG: JSON.stringify({ projectId: 'demo-coala-scheduler-init' }),
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
}

test('minimum-stock scheduler cold load initializes its own default Admin app', () => {
  loadScheduler('', ['[DEFAULT]']);
});

test('minimum-stock scheduler preserves an existing default app', () => {
  loadScheduler("initializeApp({ projectId: 'demo-coala-scheduler-init' });", ['[DEFAULT]']);
});

test('minimum-stock scheduler creates default app without removing a named app', () => {
  loadScheduler("initializeApp({ projectId: 'demo-coala-scheduler-init' }, 'named-test');", ['[DEFAULT]', 'named-test']);
});

test('Bizneo consistency scheduler declares its required secret in the deployment endpoint', () => {
  const source = `
    import assert from 'node:assert/strict';
    await import('./src/app-init.ts');
    const { checkFieldMapConsistency } = await import('./src/rh/propagation.ts');
    assert.ok(checkFieldMapConsistency.__endpoint.secretEnvironmentVariables
      .some(binding => binding.key === 'BIZNEO_TOKEN'));
  `;
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', source], {
    cwd: functionsDirectory,
    env: {
      ...process.env,
      GCLOUD_PROJECT: 'demo-coala-scheduler-init',
      FIREBASE_CONFIG: JSON.stringify({ projectId: 'demo-coala-scheduler-init' }),
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
});
