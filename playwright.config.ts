import { defineConfig, devices } from "@playwright/test";

const e2ePort = Number(process.env.E2E_PORT ?? "3100");

function readShard(value: string | undefined) {
  if (value === undefined) return undefined;
  const match = /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(value);
  if (match) {
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (Number.isSafeInteger(total) && current <= total) return { current, total };
  }
  throw new Error("E2E_SHARD deve ter o formato parte/total, por exemplo 1/4.");
}

const shard = readShard(process.env.E2E_SHARD);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  shard,
  retries: process.env.CI && !shard ? 1 : 0,
  workers: 1,
  globalTimeout: shard ? 50 * 60_000 : undefined,
  timeout: 120_000,
  expect: {
    timeout: 20_000,
  },
  reporter: process.env.CI
    ? [["line"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : "line",
  outputDir: "test-results",
  use: {
    baseURL: `http://127.0.0.1:${e2ePort}`,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "off",
  },
  webServer: {
    command: "node scripts/start-e2e-app.mjs",
    url: `http://127.0.0.1:${e2ePort}/login`,
    reuseExistingServer: false,
    timeout: 240_000,
  },
  globalSetup: "./tests/e2e/support/global-setup.ts",
  projects: [
    {
      name: "chromium",
      use: devices["Desktop Chrome"],
    },
  ],
});
