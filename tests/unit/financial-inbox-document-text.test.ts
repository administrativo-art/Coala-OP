import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, StandardFonts } from "pdf-lib";

import { extractDeterministicFinancialDocumentText } from "../../src/features/financial/inbox/document-text";

test("extrai a camada textual de um boleto PDF", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText("VIVO FATURA MOVEL", { x: 40, y: 790, size: 12, font });
  page.drawText("Linha: (98) 99999-1234", { x: 40, y: 765, size: 12, font });
  page.drawText("Vencimento: 15/09/2026", { x: 40, y: 740, size: 12, font });
  page.drawText("Valor total: R$ 249,90", { x: 40, y: 715, size: 12, font });
  const bytes = await pdf.save();

  const extracted = await extractDeterministicFinancialDocumentText({
    buffer: Buffer.from(bytes),
    filename: "fatura-vivo.pdf",
    contentType: "application/pdf",
  });

  assert.equal(extracted.method, "pdf_text");
  assert.equal(extracted.pageCount, 1);
  assert.match(extracted.text, /VIVO FATURA MOVEL/);
  assert.match(extracted.text, /99999-1234/);
});

test("converte XML financeiro em texto rotulado", async () => {
  const extracted = await extractDeterministicFinancialDocumentText({
    buffer: Buffer.from("<?xml version=\"1.0\"?><cobranca><vencimento>15/09/2026</vencimento><valor>249.90</valor></cobranca>"),
    filename: "cobranca.xml",
    contentType: "application/xml",
  });
  assert.equal(extracted.method, "xml_text");
  assert.match(extracted.text, /vencimento: 15\/09\/2026/);
});

test("decodifica somente uma camada de entidades XML", async () => {
  const extracted = await extractDeterministicFinancialDocumentText({
    buffer: Buffer.from("<cobranca><descricao>&lt;fatura&gt; &amp; &amp;lt;segura&amp;gt;</descricao></cobranca>"),
    filename: "cobranca.xml",
    contentType: "application/xml",
  });

  assert.match(extracted.text, /descricao: <fatura> & &lt;segura&gt;/);
  assert.doesNotMatch(extracted.text, /<segura>/);
});

test("não fornece prova de completude quando o limite de páginas omite parte do PDF", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Primeira página");
  for (let page = 2; page <= 40; page += 1) pdf.addPage();
  pdf.addPage().drawText("Última página");
  const result = await extractDeterministicFinancialDocumentText({
    buffer: Buffer.from(await pdf.save()), filename: "extenso.pdf", contentType: "application/pdf",
  });
  assert.equal(result.pageCount, 41);
  assert.equal(result.complete, false);
  assert.doesNotMatch(result.text, /Última/);
});

test("não fornece prova de completude ao atingir o limite de caracteres", async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Courier);
  for (let pageIndex = 0; pageIndex < 12; pageIndex += 1) {
    const page = pdf.addPage();
    for (let line = 0; line < 80; line += 1) {
      page.drawText("A".repeat(90), { x: 10, y: 800 - line * 8, size: 4, font });
    }
  }
  const result = await extractDeterministicFinancialDocumentText({
    buffer: Buffer.from(await pdf.save()), filename: "extenso.pdf", contentType: "application/pdf",
  });
  assert.equal(result.pageCount, 12);
  assert.equal(result.complete, false);
  assert.equal(result.text.length, 80_000);
});

test("a extração continua disponível em PDFs que contêm texto e imagens", async () => {
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1cAAAAASUVORK5CYII=", "base64");
  for (const includeRaster of ["none", "other-page", "same-page"]) {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage();
    page.drawText("Linha digitavel: 34191790010104351004791020150008895190000003999");
    if (includeRaster !== "none") {
      const rasterPage = includeRaster === "other-page" ? pdf.addPage() : page;
      rasterPage.drawText("Documento de teste", { x: 20, y: 600 });
      rasterPage.drawImage(await pdf.embedPng(image), { x: 20, y: 540, width: 60, height: 35 });
    }
    const input = { buffer: Buffer.from(await pdf.save()), filename: "arquivo.pdf", contentType: "application/pdf" };
    const ordinaryExtraction = await extractDeterministicFinancialDocumentText(input);
    assert.match(ordinaryExtraction.text, /Linha digitavel/);
  }
});
