import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { downloadPurchaseDocument } from "../../../scripts/financial/payment-cli-purchase-document";

const pdf = Buffer.from("%PDF-1.4\nSYNTHETIC_ONLY\n%%EOF\n");
const sha256 = createHash("sha256").update(pdf).digest("hex");
const storageToken = "00000000-1111-2222-3333-444444444444";
const storagePath = `operations/purchase-receipts/receipt_1/1730000000000-${storageToken}.pdf`;
const document = { role: "danfe", path: storagePath, sha256,
  url: `https://firebasestorage.googleapis.com/v0/b/demo-cli.firebasestorage.app/o/${encodeURIComponent(storagePath)}?alt=media&token=${storageToken}` };
const params = { orderId: "order_1", documentIndex: 0, expectedSha256: sha256, projectId: "demo-cli", storageBucket: "demo-cli.firebasestorage.app", workspaceId: "coala", token: "COALA_TOKEN_FICTITIOUS" };

function fakeReader(options: { ref?: unknown; receiptOrder?: string; receiptWorkspace?: unknown; storage?: () => Response; throwStorage?: boolean } = {}) {
  let downloads = 0;
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(input));
    assert.equal(init?.method, "GET");
    assert.equal(init?.redirect, "error");
    if (target.origin === "https://op.coalashakes.com") {
      assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${params.token}`);
      if (target.pathname === "/api/purchasing/orders/order_1") return Response.json({ id: "order_1", workspaceId: "coala", fiscalDocuments: [options.ref ?? document] });
      assert.equal(target.pathname, "/api/purchasing/receipts/receipt_1");
      return Response.json({ id: "receipt_1", workspaceId: Object.hasOwn(options, "receiptWorkspace") ? options.receiptWorkspace : "coala", purchaseOrderId: options.receiptOrder ?? "order_1" });
    }
    assert.equal(target.origin, "https://firebasestorage.googleapis.com");
    assert.equal(init?.headers, undefined); // Never forward the Coala bearer token.
    downloads++;
    if (options.throwStorage) throw new Error(`SECRET_URL ${document.url}`);
    return options.storage?.() ?? new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Length": String(pdf.length) } });
  }) as typeof fetch;
  return { fetcher, downloads: () => downloads };
}

test("download relê referência exata, confirma recebimento, salva PDF privado e reutiliza por hash", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "coala-purchase-document-"));
  const fake = fakeReader();
  try {
    const result = await downloadPurchaseDocument({ ...params, outputDir }, fake.fetcher);
    assert.deepEqual(await readFile(result.path), pdf);
    assert.equal(result.sha256, sha256);
    assert.equal(result.reused, false);
    assert.equal((await stat(outputDir)).mode & 0o777, 0o700);
    assert.equal((await stat(result.path)).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(result).includes(storageToken));
    assert.ok(!JSON.stringify(result).includes("COALA_TOKEN"));
    assert.ok(!JSON.stringify(result).includes("firebasestorage"));
    assert.equal((await downloadPurchaseDocument({ ...params, outputDir }, fake.fetcher)).reused, true);
    assert.equal(fake.downloads(), 1);
  } finally { await rm(outputDir, { recursive: true, force: true }); }
});

test("download recusa referência externa, outro bucket, caminho, hash ou recebimento", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "coala-purchase-document-"));
  try {
    for (const ref of [
      { ...document, url: document.url.replace("firebasestorage.googleapis.com", "example.invalid") },
      { ...document, url: document.url.replace("demo-cli.firebasestorage.app", "other.firebasestorage.app") },
      { ...document, path: "other/path.pdf" }, { ...document, role: "boletos" }, { ...document, sha256: "f".repeat(64) },
    ]) {
      const fake = fakeReader({ ref });
      await assert.rejects(downloadPurchaseDocument({ ...params, outputDir }, fake.fetcher));
      assert.equal(fake.downloads(), 0);
    }
    const wrongOrder = fakeReader({ receiptOrder: "another_order" });
    await assert.rejects(downloadPurchaseDocument({ ...params, outputDir }, wrongOrder.fetcher), /não pertence/);
    assert.equal(wrongOrder.downloads(), 0);
    assert.deepEqual(await readdir(outputDir), []);
  } finally { await rm(outputDir, { recursive: true, force: true }); }
});

test("download rejeita redirect, tamanho, MIME, magic e hash sem deixar arquivo parcial", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "coala-purchase-document-"));
  try {
    const responses = [
      () => new Response(null, { status: 302, headers: { Location: document.url } }),
      () => new Response(pdf, { headers: { "Content-Type": "application/pdf", "Content-Length": String(21 * 1024 * 1024) } }),
      () => new Response(new Uint8Array(20 * 1024 * 1024 + 1), { headers: { "Content-Type": "application/pdf" } }),
      () => new Response(pdf, { headers: { "Content-Type": "text/html" } }),
      () => new Response("NOT_A_PDF", { headers: { "Content-Type": "application/pdf" } }),
      () => new Response("%PDF-DIFFERENT", { headers: { "Content-Type": "application/pdf" } }),
    ];
    for (const storage of responses) {
      await assert.rejects(downloadPurchaseDocument({ ...params, outputDir }, fakeReader({ storage }).fetcher));
      assert.deepEqual(await readdir(outputDir), []);
    }
    await assert.rejects(downloadPurchaseDocument({ ...params, outputDir }, fakeReader({ throwStorage: true }).fetcher), error =>
      error instanceof Error && !error.message.includes(storageToken) && !error.message.includes("SECRET_URL") && !error.message.includes("token="));
  } finally { await rm(outputDir, { recursive: true, force: true }); }
});

test("download valida entrada antes da rede e recusa sobrescrita ou diretório público", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "coala-purchase-document-"));
  const fake = fakeReader();
  try {
    for (const bad of [{ orderId: "../order" }, { documentIndex: -1 }, { documentIndex: 20 }, { expectedSha256: "bad" }]) {
      await assert.rejects(downloadPurchaseDocument({ ...params, outputDir, ...bad }, fake.fetcher));
    }
    assert.equal(fake.downloads(), 0);
    const result = await downloadPurchaseDocument({ ...params, outputDir }, fake.fetcher);
    await writeFile(result.path, "TAMPERED");
    await assert.rejects(downloadPurchaseDocument({ ...params, outputDir }, fake.fetcher), /diverge do hash/);
    assert.equal(await readFile(result.path, "utf8"), "TAMPERED");
    await chmod(outputDir, 0o755);
    await assert.rejects(downloadPurchaseDocument({ ...params, outputDir }, fake.fetcher), /0700/);
  } finally { await rm(outputDir, { recursive: true, force: true }); }
});


test("vínculo ao pedido e bucket não substituem workspace explícito do recebimento", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), 'coala-purchase-document-'));
  try {
    for (const receiptWorkspace of [undefined, null, '', false, 'foreign']) {
      const fake = fakeReader({ receiptWorkspace });
      await assert.rejects(downloadPurchaseDocument({ ...params, outputDir }, fake.fetcher), /workspace/);
      assert.equal(fake.downloads(), 0);
      assert.deepEqual(await readdir(outputDir), []);
    }
  } finally { await rm(outputDir, { recursive: true, force: true }); }
});
