import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, PDFHexString } from "pdf-lib";
import { extractFinancialDocument } from "../../src/features/financial/inbox/document-extraction.server";

test("distingue um PDF que pede senha de falha de leitura ou OCR", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const { context } = pdf;
  // Cabeçalho de criptografia sintético que rejeita senha vazia.
  const syntheticDigest = () => PDFHexString.of("a1".repeat(32));
  context.trailerInfo.Encrypt = context.register(context.obj({
    Filter: "Standard", V: 1, R: 2, O: syntheticDigest(), U: syntheticDigest(), P: -4,
  }));
  context.trailerInfo.ID = context.obj([syntheticDigest(), syntheticDigest()]);
  const result = await extractFinancialDocument({
    buffer: Buffer.from(await pdf.save({ useObjectStreams: false })),
    filename: "protegido.pdf", contentType: "application/pdf", subject: "Teste", senderDomain: null,
  });
  assert.deepEqual(result, { status: "password_required", method: null, text: "", pageCount: null, hints: null });
});
