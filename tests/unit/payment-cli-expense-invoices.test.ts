import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { downloadExpenseInvoiceCli, listExpenseInvoiceCliRefs } from "../../scripts/financial/payment-cli-expense-invoices";

const pdf = Buffer.from("%PDF-1.4\nsynthetic-only\n%%EOF\n");
const sha256 = createHash("sha256").update(pdf).digest("hex");
const refs = { references: [{ messageId: "message_1", fileId: "file_1", sha256, storageGeneration: "123", docType: "invoice", fiscalCompetence: "2026-12" }] };
const token = "synthetic-token";

test("lista e baixa apenas GET por IDs exatos, PDF com hash e artefatos privados sem sobrescrita", async () => {
  const calls: Array<{ path: string; method: string }> = [];
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(input));
    calls.push({ path: target.pathname, method: String(init?.method) });
    assert.equal(target.origin, "https://op.coalashakes.com");
    assert.equal(init?.headers && (init.headers as Record<string, string>).Authorization, `Bearer ${token}`);
    if (target.pathname.endsWith("/invoice-files")) return Response.json(refs);
    return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Length": String(pdf.length) } });
  }) as typeof fetch;
  const dir = await mkdtemp(join(tmpdir(), "coala-invoice-test-"));
  try {
    assert.deepEqual(await listExpenseInvoiceCliRefs(token, "expense_1", fake), refs.references);
    const saved = await downloadExpenseInvoiceCli({ token, expenseId: "expense_1", messageId: "message_1", fileId: "file_1", outputDir: dir }, fake);
    assert.equal(saved.sha256, sha256);
    assert.equal(saved.storageGeneration, "123");
    assert.deepEqual(await readFile(saved.path), pdf);
    assert.equal((await stat(saved.path)).mode & 0o777, 0o600);
    assert.equal((await stat(saved.metadataPath)).mode & 0o777, 0o600);
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    assert.deepEqual(calls.map((call) => call.method), ["GET", "GET", "GET"]);
    assert.equal(calls[2].path, "/api/financial/expenses/expense_1/invoice-files/message_1/file_1");
    await assert.rejects(downloadExpenseInvoiceCli({ token, expenseId: "expense_1", messageId: "message_1", fileId: "file_1", outputDir: dir }, fake), /sem sobrescrever/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("IDs inválidos, permissão negada e tamanho acima do limite não gravam arquivo", async () => {
  let calls = 0;
  const forbidden = (async () => { calls++; return new Response(null, { status: 403 }); }) as typeof fetch;
  await assert.rejects(listExpenseInvoiceCliRefs(token, "../expense", forbidden), /ID da despesa inválido/);
  assert.equal(calls, 0);
  await assert.rejects(listExpenseInvoiceCliRefs(token, "expense_1", forbidden), /Sem permissão/);
  const oversized = (async (_input: string | URL | Request, _init?: RequestInit) =>
    String(_input).endsWith("/invoice-files") ? Response.json(refs) : new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Length": String(11 * 1024 * 1024) } })) as typeof fetch;
  const dir = await mkdtemp(join(tmpdir(), "coala-invoice-test-"));
  try {
    await assert.rejects(downloadExpenseInvoiceCli({ token, expenseId: "expense_1", messageId: "message_1", fileId: "file_1", outputDir: dir }, oversized), /maior que 10 MiB/);
    assert.deepEqual(await readdir(dir), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
