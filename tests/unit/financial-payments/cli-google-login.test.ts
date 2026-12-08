import assert from "node:assert/strict";
import test from "node:test";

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
