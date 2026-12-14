import assert from "node:assert/strict";
import test from "node:test";
import { serverModuleLoader } from "../helpers/load-server-module";

test("independent fiscal read records its own model usage; inconclusive OCR does not call it", async (context) => {
  const originalKey = process.env.OPENAI_API_KEY;
  const originalFiscalModel = process.env.OPENAI_MOBILE_RECEIPT_FISCAL_MODEL;
  process.env.OPENAI_API_KEY = "synthetic-test-key";
  let calls = 0;
  let fail = false;
  const requests: Array<Record<string, any>> = [];
  context.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    calls++;
    requests.push(JSON.parse(String(init?.body)));
    if (fail) return Response.json({ error: { type: "synthetic_failure" } }, { status: 503 });
    return Response.json({ output_text: JSON.stringify({ purchaseDocumentKind: "nfce", purchaseDocumentKindConfidence: "high",
      fiscalAuthorizationStatus: "authorized", fiscalAuthorizationEvidence: "Protocolo de Autorização 123456789012345", authorizationProtocol: "123456789012345" }),
    usage: { input_tokens: 800, output_tokens: 80 } });
  });
  try {
    const module = serverModuleLoader({
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
      "./document-text": { extractDeterministicFinancialDocumentText: () => { throw new Error("Image does not need PDF text"); } },
      "./mobile-upload": { fiscalAuthorizationFromPdfText: () => null, fiscalAuthorizationProtocol: () => "123456789012345",
        normalizeMobileFiscalDocument: (parsed: object) => parsed, verifyMobileFiscalReadings: (_analysis: unknown, independent: unknown) => independent },
    })("src/features/financial/inbox/mobile-fiscal-verification.server.ts") as typeof import("../../src/features/financial/inbox/mobile-fiscal-verification.server");
    const analysis = { purchaseDocumentKind: "nfce", purchaseDocumentKindConfidence: "low", fiscalAuthorizationStatus: "unknown",
      fiscalAuthorizationEvidence: null } as Parameters<typeof module.verifyMobileFiscalDocuments>[0]["analysis"];
    const receipts = [{ buffer: Buffer.from("synthetic-image"), detected: { contentType: "image/png", extension: "png" } }] as Parameters<typeof module.verifyMobileFiscalDocuments>[0]["receipts"];
    const usage: Array<{ model: string; inputTokens: number; outputTokens: number; usageKnown: boolean }> = [];
    assert.equal(await module.verifyMobileFiscalDocuments({ analysis, receipts, receiptSha256s: ["synthetic"], onUsage: (entry) => usage.push(entry) }), null);
    assert.equal(calls, 0);
    await module.verifyMobileFiscalDocuments({ analysis: { ...analysis!, purchaseDocumentKindConfidence: "high", fiscalAuthorizationStatus: "authorized",
      fiscalAuthorizationEvidence: "Protocolo de Autorização 123456789012345" }, receipts, receiptSha256s: ["synthetic"], onUsage: (entry) => usage.push(entry) });
    assert.equal(calls, 1);
    assert.equal(requests[0]?.model, "gpt-6.1-terra");
    assert.equal(requests[0]?.reasoning.effort, "low");
    assert.equal(requests[0]?.max_output_tokens, 400);
    assert.equal(requests[0]?.text.format.strict, true);
    assert.equal(requests[0]?.input[0].content[1].type, "input_image");
    assert.deepEqual(usage.map(({ model, inputTokens, outputTokens, usageKnown }) => ({ model, inputTokens, outputTokens, usageKnown })),
      [{ model: "gpt-6.1-terra", inputTokens: 800, outputTokens: 80, usageKnown: true }]);
    fail = true;
    await module.verifyMobileFiscalDocuments({ analysis: { ...analysis!, purchaseDocumentKindConfidence: "high", fiscalAuthorizationStatus: "authorized",
      fiscalAuthorizationEvidence: "Protocolo de Autorização 123456789012345" }, receipts, receiptSha256s: ["synthetic"], onUsage: (entry) => usage.push(entry) });
    assert.equal(calls, 2);
    assert.equal(usage[1]?.usageKnown, false);
    fail = false;
    process.env.OPENAI_MOBILE_RECEIPT_FISCAL_MODEL = "custom-fiscal";
    await module.verifyMobileFiscalDocuments({ analysis: { ...analysis!, purchaseDocumentKindConfidence: "high", fiscalAuthorizationStatus: "authorized",
      fiscalAuthorizationEvidence: "Protocolo de Autorização 123456789012345" }, receipts, receiptSha256s: ["synthetic"] });
    assert.equal(requests.at(-1)?.model, "custom-fiscal");
  } finally {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey;
    if (originalFiscalModel === undefined) delete process.env.OPENAI_MOBILE_RECEIPT_FISCAL_MODEL; else process.env.OPENAI_MOBILE_RECEIPT_FISCAL_MODEL = originalFiscalModel;
  }
});

test("independent fiscal PDF marks attempt before any Files transfer", async (context) => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  let providerCalls = 0;
  let attempted = false;
  context.mock.method(globalThis, "fetch", async () => { providerCalls++; throw new Error("unexpected provider call"); });
  try {
    const module = serverModuleLoader({
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
      "./document-text": { extractDeterministicFinancialDocumentText: async () => ({ pageCount: 1, text: "Protocolo de Autorização 123456789012345" }) },
      "./mobile-upload": { fiscalAuthorizationFromPdfText: () => ({ authorizationProtocol: "123456789012345" }),
        fiscalAuthorizationProtocol: () => "123456789012345", normalizeMobileFiscalDocument: (value: unknown) => value,
        verifyMobileFiscalReadings: (_analysis: unknown, independent: unknown) => independent },
    })("src/features/financial/inbox/mobile-fiscal-verification.server.ts") as typeof import("../../src/features/financial/inbox/mobile-fiscal-verification.server");
    const receipt = { buffer: Buffer.from("synthetic-pdf"), detected: { extension: "pdf", contentType: "application/pdf" } } as Parameters<typeof module.verifyMobileFiscalDocuments>[0]["receipts"][number];
    const result = await module.verifyMobileFiscalDocuments({ analysis: { purchaseDocumentKind: "nfce",
      purchaseDocumentKindConfidence: "high", fiscalAuthorizationStatus: "authorized",
      fiscalAuthorizationEvidence: "Protocolo de Autorização 123456789012345" } as Parameters<typeof module.verifyMobileFiscalDocuments>[0]["analysis"],
      receipts: [receipt], receiptSha256s: ["synthetic"], onAttempt: async () => { attempted = true; },
      beforeExternalTransfer: async () => { assert.equal(attempted, true); throw new Error("cancelled"); } });
    assert.equal(result, null);
    assert.equal(providerCalls, 0);
  } finally { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; }
});
