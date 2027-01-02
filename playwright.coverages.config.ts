import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e/hr',
  testMatch: 'dp-responsibility-coverage-race.spec.ts',
  outputDir: join(tmpdir(), 'coala-coverage-race', `run-${process.pid}`),
  retries: 0,
  workers: 1,
  use: devices['Desktop Chrome'],
});
