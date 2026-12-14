import assert from "node:assert/strict";
import test from "node:test";
import { serverModuleLoader } from "../helpers/load-server-module";

test("visual PDF uploads one synthetic file and sends its reference to Terra", async (context) => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  const calls: string[] = [];
  context.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method}:${url}`);
    if (url === "https://api.openai.com/v1/files" && init?.method === "POST") return Response.json({ id: "file_synthetic" });
    if (url === "https://api.openai.com/v1/files/file_synthetic" && init?.method === "DELETE") return Response.json({ deleted: true });
    assert.equal(url, "https://api.openai.com/v1/responses");
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, "gpt-6.1-terra");
    assert.equal(request.input[0].content.at(-1).type, "input_file");
    assert.equal(request.input[0].content.at(-1).file_id, "file_synthetic");
    return Response.json({ model: "gpt-6.1-terra", output_text: JSON.stringify({ supplierName: null, supplierTaxId: null,
      purchaseDate: null, amountCents: null, items: [], confidence: "low", suggestedAccountId: null, payment: null,
      warnings: [] }) });
  });
  try {
    const module = serverModuleLoader({
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
      "@/ai/prompts/registry": { renderSystemPrompt: () => "synthetic prompt" },
      "./mobile-upload": { normalizeMobileFiscalDocument: () => ({ purchaseDocumentKind: "unknown", purchaseDocumentKindConfidence: "low",
        fiscalAuthorizationStatus: "unknown", fiscalAuthorizationEvidence: null }), mobileFiscalAuthorizationWarnings: (warnings: string[]) => warnings },
    })("src/features/financial/inbox/mobile-purchase-extraction.server.ts") as typeof import("../../src/features/financial/inbox/mobile-purchase-extraction.server");
    await module.extractMobilePurchaseDocuments({ metadata: { submissionId: "b8d3655c-9f7f-4bfb-b609-aa3185f098e2",
      fundingSource: "cash_withdrawal" }, receipts: [{ buffer: Buffer.from("synthetic-pdf"), filename: "synthetic.pdf",
      detected: { contentType: "application/pdf", extension: "pdf" } }], paymentProofs: [], accounts: [], products: [] });
    assert.deepEqual(calls, ["POST:https://api.openai.com/v1/files", "POST:https://api.openai.com/v1/responses",
      "DELETE:https://api.openai.com/v1/files/file_synthetic"]);
  } finally {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey;
  }
});

test("visual PDF checks the lease before Files POST and between document transfers", async (context) => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  const calls: string[] = [];
  context.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method}:${url}`);
    if (url === "https://api.openai.com/v1/files" && init?.method === "POST") return Response.json({ id: "file_synthetic" });
    if (url.endsWith("/file_synthetic") && init?.method === "DELETE") return Response.json({ deleted: true });
    throw new Error("unexpected provider transfer");
  });
  try {
    const module = serverModuleLoader({
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
      "@/ai/prompts/registry": { renderSystemPrompt: () => "synthetic prompt" },
      "./mobile-upload": { normalizeMobileFiscalDocument: () => ({}), mobileFiscalAuthorizationWarnings: (warnings: string[]) => warnings },
    })("src/features/financial/inbox/mobile-purchase-extraction.server.ts") as typeof import("../../src/features/financial/inbox/mobile-purchase-extraction.server");
    const receipt = { buffer: Buffer.from("synthetic-pdf"), filename: "synthetic.pdf",
      detected: { contentType: "application/pdf", extension: "pdf" } } as Parameters<typeof module.extractMobilePurchaseDocuments>[0]["receipts"][number];
    let checks = 0;
    const input = { metadata: { submissionId: "b8d3655c-9f7f-4bfb-b609-aa3185f098e2", fundingSource: "cash_withdrawal" as const },
      receipts: [receipt], paymentProofs: [], accounts: [], products: [], beforeExternalTransfer: async () => {
        checks++;
        if (checks === 2) throw new Error("cancelled before next PDF");
      } };
    await assert.rejects(module.extractMobilePurchaseDocuments({ ...input, beforeExternalTransfer: async () => { throw new Error("cancelled before Files POST"); } }), /cancelled before Files POST/);
    assert.deepEqual(calls, []);
    await assert.rejects(module.extractMobilePurchaseDocuments({ ...input, receipts: [receipt, receipt] }), /cancelled before next PDF/);
    assert.deepEqual(calls, ["POST:https://api.openai.com/v1/files", "DELETE:https://api.openai.com/v1/files/file_synthetic"]);
  } finally { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; }
});
