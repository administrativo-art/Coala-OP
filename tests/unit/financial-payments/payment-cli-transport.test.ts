import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PaymentCliError, paymentCliErrorMessage, paymentCliFetch, paymentCliJson } from "../../../scripts/financial/payment-cli-transport";

test("transporte fixa origens, rejeita redirect e limita tempo sem rede real", async () => {
  const endpoints = [
    "https://op.coalashakes.com/api/financial/payment-requests/order_123/submit",
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword",
    "https://securetoken.googleapis.com/v1/token",
    "https://firestore.googleapis.com/v1/projects/demo-cli/databases/coala-financeiro/documents:runQuery",
  ];
  for (const url of endpoints) {
    let calls = 0;
    const fetcher: typeof fetch = async (_url, init) => {
      calls++;
      assert.equal(init?.redirect, "error");
      assert.equal(init?.cache, "no-store");
      assert.ok(init?.signal instanceof AbortSignal);
      return Response.json({ ok: true });
    };
    assert.equal((await paymentCliFetch(url, { redirect: "follow" }, fetcher)).status, 200);
    assert.equal(calls, 1);
  }
  for (const url of ["https://example.invalid", "http://op.coalashakes.com", "https://user:pass@op.coalashakes.com", "invalid"]) {
    await assert.rejects(paymentCliFetch(url, {}, async () => { assert.fail("não deve chamar fetch"); }), PaymentCliError);
  }
});

test("falha de envio nunca é repetida e nunca expõe erro/token bruto", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; throw new Error("Bearer TOKEN_FICTICIO password=SEGREDO_FICTICIO"); };
  await assert.rejects(paymentCliFetch("https://op.coalashakes.com/api/financial/payment-requests/order_123/submit", { method: "POST" }, fetcher), error => {
    const message = paymentCliErrorMessage(error);
    assert.match(message, /incerto.*consulte o status/);
    assert.doesNotMatch(message, /TOKEN_FICTICIO|SEGREDO_FICTICIO/);
    return true;
  });
  assert.equal(calls, 1);
  assert.doesNotMatch(paymentCliErrorMessage(new Error("SEGREDO_FICTICIO")), /SEGREDO_FICTICIO/);
  assert.equal(paymentCliErrorMessage(new PaymentCliError("Informe --id.")), "Informe --id.");
});

test("resposta inválida e redirect não viram sucesso nem imprimem payload", async () => {
  await assert.rejects(paymentCliFetch("https://op.coalashakes.com", {}, async () => new Response(null, { status: 307 })), PaymentCliError);
  await assert.rejects(paymentCliJson(new Response("TOKEN_FICTICIO não é JSON")), error => {
    assert.match(paymentCliErrorMessage(error), /Resposta inválida/);
    assert.doesNotMatch(paymentCliErrorMessage(error), /TOKEN_FICTICIO/);
    return true;
  });
});

test("CLI usa somente transporte protegido e mantém segredo fora de argv", () => {
  // Include the .mts entry in tsc via its ESM declaration path, without executing it.
  const sessionExport: keyof typeof import("../../../scripts/financial/coala-authenticated-payment.mjs") = "withCoalaSession";
  const source = readFileSync(new URL("../../../scripts/financial/coala-authenticated-payment.mts", import.meta.url), "utf8");
  assert.match(source, new RegExp(`export async function ${sessionExport}`));
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.match(source, /paymentCliErrorMessage\(error\)/);
  assert.match(source, /function keychain\(command: "read" \| "write" \| "replace"/);
  assert.match(source, /input: command === "read" \? undefined : token/);
  assert.match(source, /request\?\.id !== id/);
});

test("prefixo aposentado CCG é recusado antes do fetch, inclusive variantes de operação", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return Response.json({ ok: true }); };
  for (const path of ['/api/integrations/ccg', '/api/integrations/ccg/', '/api/integrations/ccg/wsdl-discovery',
    '/api/integrations/ccg/gtin-lookup?gtin=12345678', '/api/integrations/ccg/unknown#fragment']) {
    for (const method of ['GET', 'POST']) await assert.rejects(paymentCliFetch(`https://op.coalashakes.com${path}`, { method }, fetcher), error => {
      assert.ok(error instanceof PaymentCliError); assert.match(error.message, /Integração CCG removida/); return true;
    });
  }
  assert.equal(calls, 0);
});

test("CLI recusa comandos aposentados antes de autenticar e preserva ajuda dos comandos compartilhados", async () => {
  const directory = await mkdtemp(join(tmpdir(), 'coala-cli-dispatch-offline-'));
  const marker = join(directory, 'unexpected-effect'), preload = join(directory, 'guard.mjs');
  try {
    await writeFile(preload, `
      import childProcess from 'node:child_process';
      import { writeFileSync } from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const blocked = () => { writeFileSync(${JSON.stringify(marker)}, 'blocked'); throw new Error('Offline test: external effect blocked'); };
      for (const method of ['spawn','spawnSync','exec','execFile','execSync','execFileSync']) childProcess[method] = blocked;
      globalThis.fetch = blocked;
      syncBuiltinESMExports();
    `, { mode: 0o600 });
    const run = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', '--import', preload,
      'scripts/financial/coala-authenticated-payment.mts', ...args], {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)), encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024,
      env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: directory, TMPDIR: directory, USER: 'offline-test', NODE_ENV: 'test' },
    });
    for (const command of ['ccg-gtin-lookup', 'ccg-wsdl-discovery']) {
      const result = run([command, '--email', 'operator@example.invalid']);
      assert.equal(result.status, 1); assert.equal(result.stdout, ''); assert.match(result.stderr, /^Comando desconhecido\. Use --help\./);
    }
    const help = run(['--help']); assert.equal(help.status, 0); assert.equal(help.stderr, '');
    for (const command of ['rep-p-signer-status', 'catalog-product-create', 'catalog-product-rename', 'main-lookup', 'supplier-pix-profile']) assert.ok(help.stdout.includes(command));
    assert.doesNotMatch(help.stdout, /ccg-wsdl-discovery|ccg-gtin-lookup/);
    await assert.rejects(stat(marker), { code: 'ENOENT' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
