import assert from "node:assert/strict";
import test from "node:test";
import { serverModuleLoader } from "../helpers/load-server-module";

test("visual and account responses distinguish missing, invalid and genuine zero token usage", async (context) => {
  const originalKey = process.env.OPENAI_API_KEY;
  const originalTextModel = process.env.OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL;
  const originalVisionModel = process.env.OPENAI_MOBILE_RECEIPT_VISION_MODEL;
  process.env.OPENAI_API_KEY = "synthetic-key";
  let payload: Record<string, unknown> = {};
  let calls = 0;
  const requests: Array<Record<string, any>> = [];
  context.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    calls++;
    requests.push(JSON.parse(String(init?.body)));
    return Response.json(payload);
  });
  const load = serverModuleLoader({
    "@/lib/observability/reporter": { reportSystemError: () => undefined },
    "@/ai/prompts/registry": { renderSystemPrompt: () => "Synthetic prompt" },
    "./mobile-upload": { normalizeMobileFiscalDocument: () => ({ purchaseDocumentKind: "unknown", purchaseDocumentKindConfidence: "low",
      fiscalAuthorizationStatus: "unknown", fiscalAuthorizationEvidence: null }), mobileFiscalAuthorizationWarnings: (warnings: string[]) => warnings },
  });
  const { extractMobilePurchaseDocuments, classifyMobileOcrAccount } = load("src/features/financial/inbox/mobile-purchase-extraction.server.ts") as typeof import("../../src/features/financial/inbox/mobile-purchase-extraction.server");
  const params = { metadata: { submissionId: "b8d3655c-9f7f-4bfb-b609-aa3185f098e2", fundingSource: "cash_withdrawal" as const },
    receipts: [{ buffer: Buffer.from("synthetic-image"), filename: "synthetic.png", detected: { contentType: "image/png" as const, extension: "png" as const } }],
    paymentProofs: [], accounts: [{ id: "a1", name: "Conta permitida" }], products: [] };
  const analysis = { items: [{ description: "Arroz", totalCents: 1305 }] } as Parameters<typeof classifyMobileOcrAccount>[0];
  try {
    for (const [usage, known] of [[undefined, false], [{ input_tokens: 0, output_tokens: 0 }, true], [{ input_tokens: -1, output_tokens: 5 }, false], [{ input_tokens: "5", output_tokens: 2 }, false]] as const) {
      const visualUsage: Array<{ inputTokens: number; outputTokens: number; usageKnown: boolean }> = [];
      payload = { model: "synthetic-model", output_text: JSON.stringify({ supplierName: "Sintético", supplierTaxId: null, purchaseDate: null,
        amountCents: null, items: [], confidence: "low", suggestedAccountId: null, payment: null, warnings: [] }), ...(usage ? { usage } : {}) };
      await extractMobilePurchaseDocuments({ ...params, onUsage: (entry) => visualUsage.push(entry) });
      assert.equal(visualUsage.length, 1);
      assert.equal(visualUsage[0]?.usageKnown, known);
      assert.equal(visualUsage[0]?.inputTokens, 0);
      const accountUsage: typeof visualUsage = [];
      payload = { model: "synthetic-model", output_text: JSON.stringify({ suggestedAccountId: "a1" }), ...(usage ? { usage } : {}) };
      assert.equal(await classifyMobileOcrAccount(analysis, params.accounts, (entry) => accountUsage.push(entry)), "a1");
      assert.equal(accountUsage.length, 1);
      assert.equal(accountUsage[0]?.usageKnown, known);
      assert.equal(accountUsage[0]?.inputTokens, 0);
    }
    assert.equal(calls, 8);
    for (let index = 0; index < requests.length; index++) {
      const request = requests[index];
      assert.equal(request.model, index % 2 === 0 ? "gpt-6.1-terra" : "gpt-6-luna");
      assert.equal(request.reasoning.effort, "low");
      assert.equal(request.text.format.strict, true);
      assert.equal(request.max_output_tokens, index % 2 === 0 ? 4000 : 180);
      const types = request.input[0].content.map((part: { type: string }) => part.type);
      assert.equal(types.includes("input_image"), index % 2 === 0);
    }
    process.env.OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL = "custom-text";
    process.env.OPENAI_MOBILE_RECEIPT_VISION_MODEL = "custom-vision";
    payload = { output_text: JSON.stringify({ supplierName: null, supplierTaxId: null, purchaseDate: null,
      amountCents: null, items: [], confidence: "low", suggestedAccountId: null, payment: null, warnings: [] }) };
    await extractMobilePurchaseDocuments(params);
    assert.equal(requests.at(-1)?.model, "custom-vision");
    payload = { output_text: JSON.stringify({ suggestedAccountId: "a1" }) };
    await classifyMobileOcrAccount(analysis, params.accounts);
    assert.equal(requests.at(-1)?.model, "custom-text");
  } finally {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey;
    if (originalTextModel === undefined) delete process.env.OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL; else process.env.OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL = originalTextModel;
    if (originalVisionModel === undefined) delete process.env.OPENAI_MOBILE_RECEIPT_VISION_MODEL; else process.env.OPENAI_MOBILE_RECEIPT_VISION_MODEL = originalVisionModel;
  }
});
