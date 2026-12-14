import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { startGoogleCliLogin } from "../../../scripts/financial/cli-google-login";

const email = "operator@example.invalid";
const fixtureToken = "TOKEN_FICTICIO_GOOGLE_CLI";

function callbackRequest(url: string, options: { origin?: string; state?: string; token?: string } = {}) {
  const login = new URL(url);
  return fetch(login.origin + "/complete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: options.origin ?? login.origin,
      "x-coala-cli-state": options.state ?? login.hash.slice(1),
    },
    body: JSON.stringify({ token: options.token ?? fixtureToken }),
  });
}

test("conclui o login local apenas após confirmar a conta escolhida", async () => {
  let verified = false;
  const login = await startGoogleCliLogin({ email, accountEmail: async (token) => {
    assert.equal(token, fixtureToken);
    verified = true;
    return email;
  } });
  try {
    const page = await fetch(login.url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    const html = await page.text();
    assert.ok(html.includes("inMemoryPersistence"));
    assert.ok(!html.includes(new URL(login.url).hash.slice(1)));
    assert.equal((await callbackRequest(login.url)).status, 200);
    assert.equal(await login.token, fixtureToken);
    assert.equal(verified, true);
    assert.equal((await callbackRequest(login.url)).status, 409);
  } finally {
    await login.close();
  }
});

test("recusa origem externa, state incorreto, conta divergente e resposta excessiva", async () => {
  let calls = 0;
  const login = await startGoogleCliLogin({ email, accountEmail: async () => {
    calls++;
    return "another@example.invalid";
  } });
  const cancelled = assert.rejects(login.token, /encerrado/);
  try {
    assert.equal((await callbackRequest(login.url, { origin: "https://example.invalid" })).status, 403);
    assert.equal((await callbackRequest(login.url, { state: "wrong" })).status, 403);
    assert.equal((await callbackRequest(login.url, { token: "x".repeat(17_000) })).status, 400);
    assert.equal(calls, 0);
    assert.equal((await callbackRequest(login.url)).status, 400);
    assert.equal(calls, 1);
  } finally {
    await login.close();
    await cancelled;
  }
  await assert.rejects(fetch(new URL(login.url).origin));
});

test("expira a sessão de autorização e permite encerrar o servidor", async () => {
  const login = await startGoogleCliLogin({ email, timeoutMs: 25 });
  try {
    await assert.rejects(login.token, /expirou/);
  } finally {
    await login.close();
  }
});

test("cancela a autorização pendente e encerra o retorno local", async () => {
  const login = await startGoogleCliLogin({ email });
  const cancelled = assert.rejects(login.token, /cancelado/);
  login.cancel();
  await cancelled;
  await login.close();
  await assert.rejects(fetch(new URL(login.url).origin));
});

test("encerra com segurança quando o chamador falha antes de aguardar o login", async () => {
  const login = await startGoogleCliLogin({ email });
  await login.close();
  await assert.rejects(login.token, /encerrado/);
});

test("Ctrl+C na CLI limpa o pareamento pendente antes de encerrar", async () => {
  const directory = await mkdtemp(join(tmpdir(), "coala-cli-google-test-"));
  const preloadPath = join(directory, "preload.mjs");
  await writeFile(preloadPath, `
    import childProcess from "node:child_process";
    import os from "node:os";
    import { syncBuiltinESMExports } from "node:module";
    const originalSpawn = childProcess.spawnSync;
    childProcess.spawnSync = (command, ...args) => {
      if (command === "open" || command === "xdg-open") return { status: 0 };
      return originalSpawn(command, ...args);
    };
    os.homedir = () => process.env.COALA_CLI_FIXTURE_HOME;
    syncBuiltinESMExports();
  `);
  const child = spawn(process.execPath, [
    "--import", "tsx", "--import", preloadPath,
    "scripts/financial/coala-cli-read.mts", "pair", "--email", email, "--google",
  ], {
    cwd: fileURLToPath(new URL("../../../", import.meta.url)),
    env: { ...process.env, COALA_CLI_FIXTURE_HOME: directory },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const completed = new Promise<number | null>((resolve) => child.once("close", resolve));
  const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
  try {
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (chunk: Buffer) => {
        if (chunk.toString().includes("Autorize o acesso")) resolve();
      });
      child.once("error", reject);
      child.once("exit", () => reject(new Error("A CLI terminou antes de aguardar a autorização.")));
    });
    const pendingPath = join(directory, ".coala-cli-read", "authorization.json.pairing");
    assert.equal((await stat(pendingPath)).isFile(), true);
    child.kill("SIGINT");
    assert.equal(await completed, 1);
    await assert.rejects(stat(pendingPath), { code: "ENOENT" });
    await assert.rejects(stat(join(directory, ".coala-cli-read", "authorization.json")), { code: "ENOENT" });
  } finally {
    clearTimeout(timer);
    child.kill("SIGKILL");
    await completed;
    await rm(directory, { recursive: true, force: true });
  }
});
