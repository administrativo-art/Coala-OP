import { boletoFixture } from "../helpers/boleto-fixture";
import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyFinancialEmail,
  extractEmailAddress,
  extractExternalLinks,
  extractFinancialDocumentReferences,
  extractFinancialInstallmentReference,
  extractPaymentBarcode,
  extractTelecomServiceNumbers,
  htmlToPlainText,
  normalizeBrazilianServiceNumber,
} from "../../src/features/financial/inbox/parser";

test("separa o remetente Maximus do beneficiário de uma guia de FGTS", () => {
  const parsed = classifyFinancialEmail({
    subject: "GUIA DE FGTS - VENCIMENTO: 20/08/2026",
    html: "<p>Maximus Contabilidade</p><p>Competência de <strong>07/2026</strong></p><a href='https://documentos.grupomse.com/guia/123'>Acessar</a>",
    senderDomain: "grupomse.com",
  });

  assert.equal(parsed.classification.documentType, "fgts");
  assert.equal(parsed.classification.competence, "2026-07");
  assert.equal(parsed.classification.dueDate, "2026-08-20");
  assert.equal(parsed.classification.supplierName, "FGTS");
  assert.equal(parsed.classification.fiscalIdentity?.documentKind, "fgts");
  assert.deepEqual(parsed.classification.links, ["https://documentos.grupomse.com/guia/123"]);
});

test("extrai e mascara linha digitável sem confundir outros números", () => {
  const code = "34191.79001 01043.510047 91020.150008 8 95190000003999";
  const parsed = classifyFinancialEmail({
    subject: "Boleto disponível",
    text: `Valor: R$ 39,99. Linha digitável: ${code}`,
  });
  assert.equal(extractPaymentBarcode(`Telefone 98999999999. Linha digitável: ${code}`), "34191790010104351004791020150008895190000003999");
  assert.equal(parsed.classification.barcode, "34191790010104351004791020150008895190000003999");
  assert.match(parsed.classification.barcodeMasked || "", /^34191.*03999$/);
});

test("extrai linha digitável quando o PDF inclui o código do banco antes do boleto", () => {
  const text = "237-2   23793.49307 90010.049923 96000.130003 9 15620000113884";
  assert.equal(
    extractPaymentBarcode(text),
    "23793493079001004992396000130003915620000113884",
  );
});

test("extrai linha arrecadadora isolada entre outras linhas numéricas do PDF", () => {
  const code = "836600000015667800481009180975657313001211080064";
  const grouped = code.match(/.{12}/g)?.join("   ");
  const text = [
    "Cód. Débito Automático 0461855379 - 1 Nº da Conta 0461855379 Mês Referência 10/2026",
    grouped,
    "Período: 01/10/2026 a 31/10/2026",
  ].join("\n");

  assert.equal(extractPaymentBarcode(text), code);
});

test("dados estruturados concordantes do boleto prevalecem sobre encargos citados no e-mail", () => {
  const parsed = classifyFinancialEmail({
    subject: "Seu boleto vencerá em breve",
    text: "Após o vencimento haverá mora diária de R$ 5,71.",
    documentText: "Valor do documento: R$ 285,60. Vencimento: 25/09/2026.",
    documentHints: [{
      documentText: null,
      supplierName: "Bizneo Solutions do Brasil Ltda",
      supplierTaxId: "46164085000144",
      competence: null,
      dueDate: "2026-09-25",
      amountCents: 28560,
      barcode: "48190000030000515057880058150147115800000028560",
      customerAccount: null,
      contractNumber: null,
      serviceType: "other",
      serviceNumbers: [],
      confidence: "high",
    }],
  });

  assert.equal(parsed.classification.amountCents, 28560);
  assert.equal(parsed.classification.dueDate, "2026-09-25");
  assert.equal(parsed.classification.barcode, "48190000030000515057880058150147115800000028560");
});

test("usa o principal codificado na linha digitável quando o documento mostra valor atualizado", () => {
  const parsed = classifyFinancialEmail({
    subject: "Boleto de condomínio e energia",
    documentText: "Valor do documento: R$ 1.467,98. Valor atualizado: R$ 1.512,00.",
    documentHints: [{
      documentText: null,
      supplierName: "Oceanos Investimentos Imobiliários Ltda",
      supplierTaxId: "05695860000100",
      competence: "2026-09",
      dueDate: "2026-10-05",
      amountCents: 151200,
      barcode: "10491158171700010004400014406375415900000146798",
      customerAccount: null,
      contractNumber: null,
      serviceType: "other",
      serviceNumbers: [],
      confidence: "high",
    }],
  });

  assert.equal(parsed.classification.amountCents, 146798);
});

test("não substitui o valor documental quando a linha digitável falha nos verificadores", () => {
  const parsed = classifyFinancialEmail({
    subject: "Boleto de condomínio e energia",
    documentHints: [{
      documentText: null,
      supplierName: "Oceanos Investimentos Imobiliários Ltda",
      supplierTaxId: "05695860000100",
      competence: "2026-09",
      dueDate: "2026-10-05",
      amountCents: 151200,
      barcode: "10492158171700010004400014406375415900000146798",
      customerAccount: null,
      contractNumber: null,
      serviceType: "other",
      serviceNumbers: [],
      confidence: "high",
    }],
  });

  assert.equal(parsed.classification.amountCents, 151200);
});

test("classifica INSS-DARF e extrai valor brasileiro somente como sugestão", () => {
  const parsed = classifyFinancialEmail({
    subject: "INSS-DARF - VENCIMENTO: 20/08/2026",
    text: "Competência 07/2026. Valor total: R$ 1.234,56.",
  });

  assert.equal(parsed.classification.documentType, "inss_darf");
  assert.equal(parsed.classification.amountCents, 123456);
  assert.equal(parsed.classification.financeLikely, true);
});

test("identifica DAS e usa a Receita Federal, não a assessoria remetente, como arrecadador", () => {
  const parsed = classifyFinancialEmail({
    subject: "Documentos do dpto Fiscal",
    text: "Maximus Contabilidade / Grupo MSE encaminhou o documento.",
    senderDomain: "acessorias.com",
    documentText: [
      "Documento de Arrecadação do Simples Nacional",
      "CNPJ: 14.276.603/0001-25",
      "Razão Social: CT SORVETES LTDA",
      "Período de Apuração: agosto/2026",
      "Data de Vencimento: 21/09/2026",
      "Número do Documento: 07.20.26250.8492649-0",
      "1001 IRPJ - SIMPLES NACIONAL 236,92 236,92",
      "1002 CSLL - SIMPLES NACIONAL 150,77 150,77",
      "1004 COFINS - SIMPLES NACIONAL 548,80 548,80",
      "1005 PIS - SIMPLES NACIONAL 118,89 118,89",
      "1006 INSS - SIMPLES NACIONAL 1.809,25 1.809,25",
      "1007 ICMS - SIMPLES NACIONAL 1.443,10 1.443,10",
      "Valor Total do Documento: R$ 4.307,73",
    ].join("\n"),
  });

  assert.equal(parsed.classification.documentType, "tax");
  assert.equal(parsed.classification.supplierName, "Receita Federal do Brasil");
  assert.equal(parsed.classification.fiscalIdentity?.documentKind, "das");
  assert.equal(parsed.classification.fiscalIdentity?.taxpayerName, "CT SORVETES LTDA");
  assert.equal(parsed.classification.fiscalIdentity?.taxpayerTaxId, "14276603000125");
  assert.equal(parsed.classification.fiscalIdentity?.documentNumber, "07.20.26250.8492649-0");
  assert.deepEqual(parsed.classification.fiscalIdentity?.revenueDescriptions, ["Simples Nacional", "ICMS", "Contribuição previdenciária", "IRPJ", "COFINS", "PIS/Pasep", "CSLL"]);
  assert.deepEqual(parsed.classification.fiscalIdentity?.revenueCodes, ["1001", "1002", "1004", "1005", "1006", "1007"]);
  assert.deepEqual(parsed.classification.fiscalIdentity?.revenueItems.map((item) => item.amountCents), [23692, 15077, 54880, 11889, 180925, 144310]);
  assert.ok(parsed.classification.documentReferences?.includes("07202625084926490"));
});

test("classifica DARE ICMS pelo documento sem confundir telefone do e-mail com conta de consumo", () => {
  const parsed = classifyFinancialEmail({
    subject: "Documentos do dpto Fiscal",
    text: "Em caso de dúvidas, ligue para (99) 8822-5437.",
    senderDomain: "acessorias.com",
    documentText: [
      "ESTADO DO MARANHÃO — SECRETARIA DE ESTADO DA FAZENDA DO MARANHÃO",
      "DOCUMENTO DE ARRECADAÇÃO DE RECEITAS ESTADUAIS - DARE",
      "Nome/Razão Social: CT SORVETES LTDA",
      "CPF/CNPJ: 14.276.603/0003-97",
      "Nosso Número: 180069207",
      "Referência: 08/2026",
      "Vencimento: 21/09/2026",
      "DARE ICMS ANTECIPADO",
      "Código da Receita: 101",
      "Total a Recolher: R$ 88,16",
    ].join("\n"),
  });

  assert.equal(parsed.classification.documentType, "tax");
  assert.match(parsed.classification.supplierName || "", /SECRETARIA DE ESTADO DA FAZENDA DO MARANHÃO/i);
  assert.equal(parsed.classification.fiscalIdentity?.documentKind, "dare");
  assert.equal(parsed.classification.fiscalIdentity?.taxpayerTaxId, "14276603000397");
  assert.equal(parsed.classification.fiscalIdentity?.documentNumber, "180069207");
  assert.deepEqual(parsed.classification.fiscalIdentity?.revenueDescriptions, ["ICMS antecipado"]);
  assert.deepEqual(parsed.classification.fiscalIdentity?.revenueItems, [{ code: "101", description: "ICMS antecipado", amountCents: null }]);
  assert.deepEqual(parsed.classification.billingIdentity?.serviceNumbers, []);
});

test("identifica honorário contábil mesmo quando o assunto é genérico", () => {
  const parsed = classifyFinancialEmail({
    subject: "Documento [BOLETO-25]",
    text: "BOLETO - HONORÁRIO CONTÁBIL. Competência de 07/2026.",
  });

  assert.equal(parsed.classification.documentType, "accounting_fee");
  assert.equal(parsed.classification.dueDate, null);
});

test("não preserva scripts nem links com protocolos inseguros", () => {
  const html = "<script>alert(1)</script><p>Documento</p><a href='javascript:alert(2)'>ruim</a><a href='https://seguro.example/doc'>bom</a>";
  assert.equal(htmlToPlainText(html), "Documento\nruim bom");
  assert.deepEqual(extractExternalLinks("", html), ["https://seguro.example/doc"]);
});

test("remove CSS cru de Outlook quando o provedor o envia no texto do e-mail", () => {
  const parsed = classifyFinancialEmail({
    subject: "Boleto Bizneo",
    text: "#outlook a { padding: 0; }\nbody { margin: 0; padding: 0; }\nOlá, segue o boleto.",
  });
  assert.equal(parsed.textContent, "Olá, segue o boleto.");
  assert.doesNotMatch(parsed.textContent, /padding|margin|#outlook/);
});

test("extrai o endereço real de remetentes com nome de exibição", () => {
  assert.equal(extractEmailAddress("Urania | Maximus <urania.silva@grupomse.com>"), "urania.silva@grupomse.com");
});

test("identifica fornecedor e vencimento no assunto do boleto da Marvi", () => {
  const parsed = classifyFinancialEmail({
    subject: "Aviso de vencimento de boleto Marvi 07/09/2026",
    text: "Valor da cobrança: R$ 1.138,84",
    senderDomain: "marvi.com.br",
  });

  assert.equal(parsed.classification.supplierName, "Marvi");
  assert.equal(parsed.classification.dueDate, "2026-09-07");
  assert.equal(parsed.classification.amountCents, 113884);
});

test("extrai referências de NF do texto e do nome do anexo", () => {
  assert.deepEqual(extractFinancialDocumentReferences("Compra referente à NF-e 872460"), ["872460"]);
  const parsed = classifyFinancialEmail({
    subject: "Aviso de vencimento de boleto",
    text: "Valor: R$ 1.138,84. Vencimento: 07/09/2026.",
    senderDomain: "marvi.com.br",
    documentReferences: ["BOLETO_COALA_SHAKES_CD_872460.PDF"],
  });
  assert.deepEqual(parsed.classification.documentReferences, ["872460"]);
});

test("extrai a parcela documental sem inferir números soltos", () => {
  assert.deepEqual(extractFinancialInstallmentReference("Parcela 01 de 08"), {
    installmentNumber: 1,
    installmentTotal: 8,
  });
  assert.deepEqual(extractFinancialInstallmentReference("parcela: 3/3"), {
    installmentNumber: 3,
    installmentTotal: 3,
  });
  assert.deepEqual(extractFinancialInstallmentReference("NF 872460 vencimento 07/09/2026"), {
    installmentNumber: null,
    installmentTotal: null,
  });
});

test("obtém o CNPJ do fornecedor na chave de acesso da NF-e", () => {
  const parsed = classifyFinancialEmail({
    subject: "NF-e 872460",
    text: "Chave de acesso 35260853408654000115550010008724601319021139",
    senderDomain: "marvi.com.br",
  });
  assert.equal(parsed.classification.billingIdentity?.supplierTaxId, "53408654000115");
});

test("extrai identidade da linha móvel do documento anexado", () => {
  const parsed = classifyFinancialEmail({
    subject: "A fatura Vivo Móvel da sua empresa chegou",
    text: "Consulte a sua fatura.",
    documentText: [
      "VIVO / TELEFÔNICA BRASIL S.A.",
      "Competência: 08/2026",
      "Vencimento: 15/09/2026",
      "Valor total: R$ 249,90",
      "Conta: 00192837",
      "Número da linha: (98) 99999-1234",
    ].join("\n"),
    senderDomain: "vivo.com.br",
  });

  assert.equal(parsed.classification.documentType, "utility_bill");
  assert.equal(parsed.classification.amountCents, 24990);
  assert.equal(parsed.classification.dueDate, "2026-09-15");
  assert.equal(parsed.classification.competence, "2026-08");
  assert.equal(parsed.classification.billingIdentity?.serviceType, "mobile");
  assert.equal(parsed.classification.billingIdentity?.customerAccount, "00192837");
  assert.deepEqual(parsed.classification.billingIdentity?.serviceNumbers, ["+5598999991234"]);
});

test("mantém fatura Vivo como utilidade mesmo quando discrimina tributos", () => {
  const parsed = classifyFinancialEmail({
    subject: "A fatura Vivo Móvel da sua empresa chegou",
    senderDomain: "vivo.com.br",
    documentText: [
      "VIVO / TELEFÔNICA BRASIL S.A.",
      "Vencimento: 25/10/2026",
      "Valor total: R$ 40,81",
      "Tributos incidentes sobre serviços de comunicação",
    ].join("\n"),
  });

  assert.equal(parsed.classification.documentType, "utility_bill");
  assert.equal(parsed.classification.fiscalIdentity, null);
});

test("não confunde telefone de atendimento nem linha digitável com linha cobrada", () => {
  const text = "Telefone de atendimento: (11) 4002-8922. Linha digitável: 34191.79001 01043.510047 91020.150008 8 95190000003999";
  assert.deepEqual(extractTelecomServiceNumbers(text), []);
  assert.equal(normalizeBrazilianServiceNumber("(98) 99999-1234"), "+5598999991234");
});

test("extrai telefone principal sem confundir a chave de acesso fiscal", () => {
  const parsed = classifyFinancialEmail({
    subject: "A fatura Vivo Móvel da sua empresa chegou",
    senderDomain: "vivo.com.br",
    documentText: [
      "Acesse aqui a Nota Fiscal",
      "Chave de acesso: 21260902558157000405620040003464881003350381",
      "Nº da Conta: 0461855379",
      "Mês de referência: 09/2026",
      "TELEFONE PRINCIPAL: 98-99907-2739",
      "Vencimento: 25/09/2026",
      "Total a Pagar - R$ 39,99",
    ].join("\n"),
  });

  assert.equal(parsed.classification.billingIdentity?.customerAccount, "0461855379");
  assert.deepEqual(parsed.classification.billingIdentity?.serviceNumbers, ["+5598999072739"]);
  assert.equal(parsed.classification.barcode, null);
});

test("ignora ocorrência textual de conta e continua até o identificador numérico", () => {
  const parsed = classifyFinancialEmail({
    subject: "Sua Conta Digital chegou",
    senderDomain: "vivo.com.br",
    documentText: "Conta Digital\nNúmero da conta: 0461855379\nFatura Vivo",
  });
  assert.equal(parsed.classification.billingIdentity?.customerAccount, "0461855379");
});

test("separa campanha comercial da Vivo de uma cobrança", () => {
  const promotion = classifyFinancialEmail({
    subject: "Internet Fibra de 700 MEGA + WIFI 6 por apenas R$ 99,99/mês",
    text: "Contrate agora e tenha a melhor internet do Brasil.",
    senderDomain: "vivo.com.br",
  });
  const billing = classifyFinancialEmail({
    subject: "A fatura Vivo Móvel da sua empresa chegou",
    text: "Vencimento: 25/09/2026. Total a pagar: R$ 39,99.",
    senderDomain: "vivo.com.br",
  });

  assert.equal(promotion.classification.marketingLikely, true);
  assert.equal(promotion.classification.financeLikely, false);
  assert.equal(billing.classification.marketingLikely, false);
  assert.equal(billing.classification.financeLikely, true);
});

test("identifica campanhas sobre boletos ou internet sem extrair ofertas como obrigações", () => {
  for (const subject of [
    "💜 Purple Friday - 400 Mega de Internet",
    "Oferta: pague no boleto e economize",
    "Promoção: pague no boleto e ganhe 10% de desconto",
    "Promoção: pague no boleto até 15/12/2026",
    "Ganhe 15% de desconto ao pagar no boleto",
    "Pague no boleto e economize",
    "Pague seus boletos com a conta Stone",
    "Pague boletos sem comprometer o seu fluxo de caixa",
  ]) {
    const { classification } = classifyFinancialEmail({ subject, text: "Aproveite por R$ 79,90." });
    assert.equal(classification.marketingLikely, true);
    assert.equal(classification.financeLikely, false);
    assert.equal(classification.amountCents, null);
    assert.equal(classification.dueDate, null);
  }
  const { classification } = classifyFinancialEmail({
    subject: "Sua fatura Vivo chegou", text: "No rodapé: promoção, pague no boleto até 20/12/2026",
    documentText: "Valor total a pagar R$ 249,90\nVencimento: 15/12/2026",
  });
  assert.equal(classification.marketingLikely, false);
  assert.equal(classification.financeLikely, true);
  assert.equal(classification.dueDate, "2026-12-15");
  const documentBarcode = boletoFixture("2026-12-15", 24990);
  const billed = classifyFinancialEmail({
    subject: "Oferta para pagar no boleto",
    documentText: `Linha digitável: ${documentBarcode}\nVencimento: 15/12/2026`,
  }).classification;
  assert.equal(billed.marketingLikely, false);
  assert.equal(billed.barcode, documentBarcode);
  const linked = classifyFinancialEmail({
    subject: "Promoção no boleto",
    text: "Consulte o documento em https://portal.totalbank.com.br/boleto/download?fixture=1",
  }).classification;
  assert.equal(linked.marketingLikely, false);
  assert.equal(linked.financeLikely, true);
  const overdue = classifyFinancialEmail({ subject: "Pague seus boletos em atraso" }).classification;
  assert.equal(overdue.marketingLikely, false);
});
