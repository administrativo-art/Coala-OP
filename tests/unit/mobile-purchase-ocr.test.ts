import assert from "node:assert/strict";
import test from "node:test";
import { chooseMobileOcrFallback, parseMobilePurchaseOcr } from "../../src/features/financial/inbox/mobile-ocr";

const receipt = `MERCADO EXEMPLO
CNPJ 11.222.333/0001-81
12/12/2026
ARROZ 2 UN 2,00 4,00
SUCO 1 UN 3,05 3,05
LEITE 2 UN 3,00 6,00
TOTAL 13,05
DINHEIRO 50,00
TROCO 36,95`;

test("OCR de três linhas conserva CNPJ completo e total distinto de dinheiro/troco", () => {
  const analysis = parseMobilePurchaseOcr(receipt);
  assert.equal(analysis?.supplierTaxId, "11222333000181");
  assert.equal(analysis?.purchaseDate, "2026-12-12");
  assert.equal(analysis?.amountCents, 1305);
  assert.deepEqual(analysis?.items.map((item) => item.quantity), [2, 1, 2]);
  assert.equal(analysis?.items.reduce((sum, item) => sum + (item.totalCents ?? 0), 0), 1305);
  assert.equal(analysis?.fiscalAuthorizationStatus, "unknown");
});

test("OCR completo sem regra contábil ativa aciona classificação textual; sem catálogo permanece pendente sem API", () => {
  const analysis = parseMobilePurchaseOcr(receipt)!;
  assert.equal(chooseMobileOcrFallback(analysis, 1), "account");
  assert.equal(chooseMobileOcrFallback(analysis, 0), "none");
  assert.equal(chooseMobileOcrFallback(analysis, 1, true), "visual");
  assert.equal(chooseMobileOcrFallback(analysis, 0, true), "visual");
});

test("OCR parcial ou ausente usa uma leitura visual; totais incompatíveis não viram sucesso", () => {
  assert.equal(chooseMobileOcrFallback(null, 1), "visual");
  assert.equal(chooseMobileOcrFallback(parseMobilePurchaseOcr(receipt.replace("ARROZ 2 UN 2,00 4,00", "ARROZ ilegível")), 1), "visual");
  const mismatch = parseMobilePurchaseOcr(receipt.replace("TOTAL 13,05", "TOTAL 50,00"));
  assert.equal(mismatch?.amountCents, null);
  assert.equal(chooseMobileOcrFallback(mismatch, 1), "visual");
});

test("NFS-e sintética separa prestador de tomador e emissão de competência/vencimento", () => {
  const service = `NFS-e - NOTA FISCAL DE SERVIÇOS ELETRÔNICA
DPS 456
TOMADOR DOS SERVIÇOS
Coala Exemplo Filial
CNPJ 11.222.333/0002-62
PRESTADOR DE SERVIÇOS
Serviços Exemplo LTDA
CNPJ 22.111.333/0001-20
DATA DE EMISSÃO 10/12/2026
COMPETÊNCIA 11/2026
VENCIMENTO 20/12/2026
DESCRIÇÃO DO SERVIÇO: implantação
VALOR DOS SERVIÇOS 120,00
VALOR LÍQUIDO 110,00`;
  const analysis = parseMobilePurchaseOcr(service);
  assert.equal(analysis?.supplierTaxId, "22111333000120");
  assert.equal(analysis?.supplierName, "Serviços Exemplo LTDA");
  assert.equal(analysis?.purchaseDate, "2026-12-10");
  assert.equal(analysis?.amountCents, 11000);
  assert.deepEqual(analysis?.items, []);
  assert.equal(analysis?.purchaseDocumentKind, "unknown");
  assert.equal(chooseMobileOcrFallback(analysis, 1), "visual");
  assert.equal(parseMobilePurchaseOcr(service.replace(/PRESTADOR DE SERVIÇOS[\s\S]*DATA DE EMISSÃO/, "DATA DE EMISSÃO"))?.supplierTaxId, null);
});

test("OCR identifies the issuer by fiscal role, even when the recipient comes first", () => {
  const rest = receipt.split("\n").slice(2).join("\n");
  const issuer = "IDENTIFICAÇÃO DO EMITENTE\nMERCADO EXEMPLO\nCNPJ 11.222.333/0001-81";
  const recipient = "DESTINATÁRIO / REMETENTE\nCOMPRADOR TESTE\nCNPJ 11.222.333/0002-62";
  for (const header of [`${issuer}\n${recipient}`, `${recipient}\n${issuer}`]) {
    const analysis = parseMobilePurchaseOcr(`${header}\n${rest}`);
    assert.equal(analysis?.supplierTaxId, "11222333000181");
    assert.equal(analysis?.supplierName, "MERCADO EXEMPLO");
    assert.equal(chooseMobileOcrFallback(analysis, 1, true), "visual", "company_payment still needs independent fiscal evidence");
  }
  assert.equal(parseMobilePurchaseOcr(`${recipient}\n${rest}`)?.supplierTaxId, null);
  assert.equal(parseMobilePurchaseOcr(`CNPJ 11.222.333/0002-62\n${receipt}`)?.supplierTaxId, null);
  assert.equal(parseMobilePurchaseOcr(`${issuer} 11.111.111/0001-91\n${recipient}\n${rest}`)?.supplierTaxId, null);
});
