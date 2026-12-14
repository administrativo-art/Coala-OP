import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import path from "node:path";
import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
import PizZip from "pizzip";

import { SignedUniformMovementTermDocument } from "../../src/components/pdf/UniformTermDocument";
import { applyCoalaLetterheadToPdf } from "../../src/features/hr/documents/letterhead-pdf.server";
import {
  ADMISSION_SIGNATURE_TEMPLATE_ORDER,
  ADMISSION_TRANSPORT_VOUCHER_REQUEST_TEMPLATE_ID,
  ADMISSION_TRANSPORT_VOUCHER_WAIVER_TEMPLATE_ID,
  admissionSignaturePackageTemplateIds,
  compareAdmissionSignatureOrder,
  isCompleteAdmissionSignaturePackage,
  isAdmissionSignatureTemplateApplicable,
} from "../../src/features/hr/documents/admission-signature-order";
import { admissionBundleSignerPositions } from "../../src/features/hr/documents/admission-signature-positions";
import { admissionDependentConditions } from "../../src/features/hr/documents/admission-dependent-conditions";
import {
  isSelectableAdmissionSignatureTemplate,
  SYSTEM_DOCUMENT_TEMPLATES,
  systemDocumentTemplateById,
} from "../../src/features/hr/documents/system-template-catalog";

test("catálogo reúne base institucional, uniformes, kit admissional e comprovante de ponto", () => {
  assert.equal(SYSTEM_DOCUMENT_TEMPLATES.length, 29);
  assert.deepEqual(
    [...new Set(SYSTEM_DOCUMENT_TEMPLATES.map((template) => template.category))].sort(),
    ["Admissão", "Base institucional", "Benefícios", "Contratos", "Controle de ponto", "Documentos", "Financeiro e recibos", "Patrimônio", "Uniformes"].sort(),
  );
  const closing = systemDocumentTemplateById("system-dp-regional-payroll-closing");
  assert.equal(closing?.generationMode, "contextual");
  assert.equal(closing?.version, 2);
  assert.equal(closing?.signatureScope, "none");
  assert.equal(closing?.sourceModulePath, "src/features/dp/payroll-cycle/send.server.ts");
  const repPReceipt = systemDocumentTemplateById("system-rep-p-marking-receipt");
  assert.equal(repPReceipt?.renderer, "rep_p_receipt");
  assert.equal(repPReceipt?.generationMode, "contextual");
  assert.equal(repPReceipt?.sourceModule, "time_recording");
  const pilotReceipt = systemDocumentTemplateById("system-rep-p-pilot-receipt");
  assert.equal(pilotReceipt?.renderer, "rep_p_pilot_receipt");
  assert.equal(pilotReceipt?.generationMode, "contextual");
  assert.equal(pilotReceipt?.sourceModulePath, "src/features/dp/rep-p/pilot-receipt.ts");
  const mirror = systemDocumentTemplateById("system-ptrp-time-mirror");
  assert.equal(mirror?.renderer, "time_mirror");
  assert.equal(mirror?.generationMode, "contextual");
  assert.equal(mirror?.sourceModulePath, "src/features/dp/time-adjustments/mirror-pdf.ts");
  assert.equal(systemDocumentTemplateById("system-letterhead-blank")?.status, "published");
  assert.equal(
    SYSTEM_DOCUMENT_TEMPLATES.filter((template) => template.renderer === "uniform").length,
    3,
  );
  assert.equal(
    SYSTEM_DOCUMENT_TEMPLATES.filter((template) => template.renderer === "admission_docx").length,
    13,
  );
  const admissionTemplates = SYSTEM_DOCUMENT_TEMPLATES.filter((template) =>
    template.id.startsWith("system-admission-"),
  );
  assert.equal(admissionTemplates.length, 11);
  assert.ok(admissionTemplates.every((template) => template.status === "published"));
});

test("documento livre do editor é contextual, avulso, sem assinatura e com retenção provisória", () => {
  const editor = systemDocumentTemplateById("system-editor-document");
  assert.equal(editor?.renderer, "editor_html");
  assert.equal(editor?.templateKind, "system_pdf");
  assert.equal(editor?.sourceFormat, "pdf");
  assert.equal(editor?.generationMode, "contextual");
  assert.equal(editor?.sourceModule, "documents");
  assert.equal(editor?.signatureScope, "none");
  assert.equal(editor?.letterheadVersion, "coala-letterhead-v2");
  assert.deepEqual(editor?.variables, []);
  assert.equal(editor?.retentionPolicyId, "fiscal_generation_date_pending");
  assert.equal(editor?.status, "published");
});

test("termo de ponto eletrônico não integra o catálogo operacional", () => {
  assert.equal(
    systemDocumentTemplateById("system-admission-electronic-time-tracking-awareness"),
    null,
  );
});

test("seleção admissional oferece dez modelos e mantém o encerramento automático", () => {
  const selectable = SYSTEM_DOCUMENT_TEMPLATES.filter(isSelectableAdmissionSignatureTemplate);
  assert.equal(selectable.length, 10);
  assert.equal(
    selectable.some((template) => template.id === "system-admission-bundle-closing-term"),
    false,
  );
});

test("ordem da seleção admissional é a mesma ordem canônica do pacote PDF", () => {
  const selectable = [...SYSTEM_DOCUMENT_TEMPLATES.filter(isSelectableAdmissionSignatureTemplate)]
    .sort(compareAdmissionSignatureOrder);

  assert.deepEqual(
    selectable.map((template) => template.id),
    ADMISSION_SIGNATURE_TEMPLATE_ORDER.filter((id) =>
      id !== "system-admission-bundle-closing-term"
    ),
  );

  const reversedWorkflow = [...selectable].reverse().map((template, order) => ({
    id: `workflow-${order}`,
    templateId: template.id,
    templateName: template.name,
    order,
  }));
  assert.deepEqual(
    [...reversedWorkflow].sort(compareAdmissionSignatureOrder).map((document) => document.templateId),
    selectable.map((template) => template.id),
  );
});

test("seleção admissional oferece somente a modalidade vigente de vale-transporte", () => {
  const selectable = SYSTEM_DOCUMENT_TEMPLATES.filter(isSelectableAdmissionSignatureTemplate);
  const forRequest = selectable.filter((template) =>
    isAdmissionSignatureTemplateApplicable(template, "yes")
  );
  const forWaiver = selectable.filter((template) =>
    isAdmissionSignatureTemplateApplicable(template, "no")
  );
  const withoutDecision = selectable.filter((template) =>
    isAdmissionSignatureTemplateApplicable(template, null)
  );

  assert.equal(forRequest.length, 7);
  assert.equal(forRequest.some((template) =>
    template.id === ADMISSION_TRANSPORT_VOUCHER_REQUEST_TEMPLATE_ID
  ), true);
  assert.equal(forRequest.some((template) =>
    template.id === ADMISSION_TRANSPORT_VOUCHER_WAIVER_TEMPLATE_ID
  ), false);
  assert.equal(forWaiver.length, 7);
  assert.equal(forWaiver.some((template) =>
    template.id === ADMISSION_TRANSPORT_VOUCHER_REQUEST_TEMPLATE_ID
  ), false);
  assert.equal(forWaiver.some((template) =>
    template.id === ADMISSION_TRANSPORT_VOUCHER_WAIVER_TEMPLATE_ID
  ), true);
  assert.equal(withoutDecision.length, 6);
});

test("kit admissional exige todos os componentes aplicáveis como uma unidade", () => {
  const forRequest = admissionSignaturePackageTemplateIds("yes");
  const forWaiver = admissionSignaturePackageTemplateIds("no");

  assert.equal(forRequest.length, 7);
  assert.equal(forWaiver.length, 7);
  assert.equal(isCompleteAdmissionSignaturePackage(forRequest, "yes"), true);
  assert.equal(isCompleteAdmissionSignaturePackage(forRequest.slice(1), "yes"), false);
  assert.equal(isCompleteAdmissionSignaturePackage(forRequest, "no"), false);
  assert.equal(
    isCompleteAdmissionSignaturePackage([...forRequest, forRequest[0]], "yes"),
    true,
  );
  const withDependents = admissionSignaturePackageTemplateIds("yes", {
    familySalaryGranted: true,
    incomeTaxDeclared: true,
  });
  assert.equal(withDependents.length, 9);
  assert.equal(isCompleteAdmissionSignaturePackage(withDependents, "yes", {
    familySalaryGranted: true,
    incomeTaxDeclared: true,
  }), true);
  assert.equal(isCompleteAdmissionSignaturePackage(forRequest, "yes", {
    familySalaryGranted: true,
    incomeTaxDeclared: true,
  }), false);
});

test("análise legal não decide a concessão do salário-família", () => {
  const base = {
    employmentRelationshipType: "clt",
    expectedAdmissionDate: "2026-08-26",
    monthlySalary: 1500,
    publicFormAnswers: {
      children: [{ name: "Criança A", birthDate: "2015-01-02", cpf: "12345678901", incomeTaxDependent: false }],
    },
    documents: [
      { id: "child_1_birth_certificate", status: "approved", filePath: "birth.pdf" },
      { id: "child_1_school_attendance", status: "approved", filePath: "school.pdf" },
    ],
  };
  assert.deepEqual(admissionDependentConditions(base).conditions, {
    familySalaryGranted: false,
    incomeTaxDeclared: false,
  });
  assert.match(admissionDependentConditions(base).familySalaryAssessment, /ELEGÍVEL/);
  assert.equal(admissionDependentConditions(base).familySalaryDecisionRequired, true);
  assert.deepEqual(admissionDependentConditions({
    ...base,
    familySalaryDecision: { grant: true },
    publicFormAnswers: { children: [{ ...base.publicFormAnswers.children[0], incomeTaxDependent: true }] },
    documents: [],
  }).conditions, {
    familySalaryGranted: true,
    incomeTaxDeclared: true,
  });
  assert.equal(admissionDependentConditions({ ...base, expectedAdmissionDate: "2027-01-10" }).parameterYearSupported, false);
  assert.equal(admissionDependentConditions({ ...base, familySalaryDecision: { grant: false } }).conditions.familySalaryGranted, false);
  assert.equal(admissionDependentConditions({ ...base, employmentRelationshipType: "internship", familySalaryDecision: { grant: true } }).conditions.familySalaryGranted, true);
});

test("posiciona as duas assinaturas no termo final do pacote", () => {
  const manifest = {
    components: [
      { templateId: "system-admission-employment-probation-contract", endPage: 4 },
      { templateId: "system-admission-bundle-closing-term", endPage: 23 },
    ],
  } as Parameters<typeof admissionBundleSignerPositions>[0];
  assert.deepEqual(admissionBundleSignerPositions(manifest, "employee"), [{
    x: "16.0",
    y: "84.0",
    z: 23,
    element: "SIGNATURE",
  }]);
  assert.deepEqual(admissionBundleSignerPositions(manifest, "company"), [{
    x: "62.0",
    y: "84.0",
    z: 23,
    element: "SIGNATURE",
  }]);
});

test("timbrado é aplicado ao PDF sem alterar a quantidade de páginas", async () => {
  const source = await PDFDocument.create();
  source.addPage([595.28, 841.89]);
  source.addPage([595.28, 841.89]);
  const input = Buffer.from(await source.save());
  const output = await applyCoalaLetterheadToPdf(input);
  const rendered = await PDFDocument.load(output);
  assert.equal(rendered.getPageCount(), 2);
  assert.ok(output.length > input.length);
});

test("prévia fictícia de uniforme gera PDF válido sem pós-processamento", async () => {
  const document = React.createElement(SignedUniformMovementTermDocument, {
      type: "return",
      protocol: "DEMO",
      collaboratorName: "Nome do colaborador",
      collaboratorDocument: "***.***.***-**",
      registeredByName: "Responsável/RH",
      occurredAt: "30/07/2026",
      outgoingItems: [],
      incomingItems: [{
        productName: "Camiseta polo",
        quantity: 1,
        condition: "usado",
        stockDisposition: "retorna_estoque",
      }],
      preview: true,
    }) as Parameters<typeof renderToBuffer>[0];
  const output = Buffer.from(await renderToBuffer(document));
  const rendered = await PDFDocument.load(output);
  assert.equal(rendered.getPageCount(), 1);
  assert.equal(output.subarray(0, 4).toString(), "%PDF");
});

test("prévias versionadas dos três modelos de uniforme são PDFs A4 válidos", async () => {
  for (const type of ["delivery", "exchange", "return"]) {
    const output = await readFile(path.join(
      process.cwd(),
      "public/document-previews/uniforms",
      `uniform-${type}-preview.pdf`,
    ));
    const rendered = await PDFDocument.load(output);
    assert.equal(rendered.getPageCount(), 1);
    const { width, height } = rendered.getPage(0).getSize();
    assert.ok(Math.abs(width - 595.28) < 0.1);
    assert.ok(Math.abs(height - 841.89) < 0.1);
  }
});

test("identificadores são únicos e originais ou pacote de folha não recebem timbre adicional", () => {
  const ids = SYSTEM_DOCUMENT_TEMPLATES.map((template) => template.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(
    SYSTEM_DOCUMENT_TEMPLATES.filter((template) => template.letterheadVersion !== "coala-letterhead-v2")
      .map((template) => template.id),
    ["system-rep-p-marking-receipt", "system-rep-p-pilot-receipt", "system-dp-person-payroll-bundle", "system-dp-person-payroll-refusal", "system-dp-isolated-payroll-receipt", "system-dp-combined-payroll-statement", "system-dp-regional-payroll-closing"],
  );
  const bundle = systemDocumentTemplateById("system-dp-person-payroll-bundle");
  assert.equal(bundle?.renderer, "payroll_person_bundle");
  assert.equal(bundle?.signatureScope, "bundle");
  assert.equal(bundle?.sourceModule, "dp");
  const refusal = systemDocumentTemplateById("system-dp-person-payroll-refusal");
  assert.equal(refusal?.renderer, "payroll_person_refusal");
  assert.equal(refusal?.signatureScope, "none");
  assert.equal(refusal?.sourceModulePath, bundle?.sourceModulePath);
});

test("gerador avulso não oferece modelos que dependem de outro módulo", () => {
  const uniformTemplates = SYSTEM_DOCUMENT_TEMPLATES.filter(
    (template) => template.renderer === "uniform",
  );
  assert.ok(uniformTemplates.length > 0);
  assert.ok(
    uniformTemplates.every(
      (template) =>
        template.generationMode === "contextual"
        && template.sourceModule === "uniforms"
        && template.sourceModulePath === "/dashboard/stock/uniforms",
    ),
  );
  assert.equal(
    systemDocumentTemplateById("system-receipt-standard")?.generationMode,
    "direct",
  );
  assert.equal(
    systemDocumentTemplateById("system-letterhead-blank")?.generationMode,
    "reference",
  );
});

test("vale-transporte fica no pacote inicial e vira avulso em alteração posterior", () => {
  const voucherTemplates = SYSTEM_DOCUMENT_TEMPLATES.filter((template) =>
    template.id.includes("transportation-voucher"),
  );
  assert.equal(voucherTemplates.length, 3);
  voucherTemplates.filter((template) => template.id.startsWith("system-admission-")).forEach((template) => {
    assert.equal(template.signatureScope, "bundle");
    assert.equal(template.postAdmissionSignatureScope, "independent");
  });
  const reactivation = systemDocumentTemplateById("system-post-admission-transportation-voucher-reactivation");
  assert.equal(reactivation?.signatureScope, "independent");
  assert.equal(reactivation?.category, "Benefícios");
  assert.equal(reactivation?.variables.includes("transport_voucher_effective_date"), true);
});

test("consentimento de imagem integra o pacote inicial sem perder a alteração avulsa posterior", () => {
  const template = systemDocumentTemplateById("system-admission-image-voice-consent");
  assert.equal(template?.signatureScope, "bundle");
  assert.equal(template?.postAdmissionSignatureScope, "independent");
  assert.equal(template?.version, 4);
  assert.equal(template?.sourcePath?.endsWith("04-imagem-voz-v4.docx"), true);
  assert.ok(template?.variables.includes("integration.image_voice_authorized_mark"));
});

test("LGPD vigente remove vigência fixa e mantém índice do encerramento alinhado à esquerda", async () => {
  const lgpd = systemDocumentTemplateById("system-admission-lgpd-awareness-term");
  assert.equal(lgpd?.version, 6);
  assert.equal(lgpd?.fieldMapping?.term_effective_date, undefined);
  assert.equal(lgpd?.variables.includes("term_effective_date"), false);

  const lgpdSource = await readFile(path.join(process.cwd(), lgpd!.sourcePath!));
  const lgpdXml = new PizZip(lgpdSource).file("word/document.xml")?.asText() ?? "";
  assert.equal(lgpdXml.includes("Vigência:"), false);
  assert.equal(lgpdXml.includes("Versão 1.0"), false);
  const sections = [
    "3. Finalidades do tratamento",
    "3-A. Localização no registro de ponto e durante a jornada",
    "3-B. Acompanhamento da localização durante a jornada e aparelhos empresariais",
    "3-C. Metas, desempenho e premiação",
    "4. Dados de saúde",
  ].map((title) => lgpdXml.indexOf(title));
  assert.ok(sections.every((index, i) => index > 0 && (i === 0 || index > sections[i - 1]!)), JSON.stringify(sections));
  // Frequência e dados do acompanhamento descrevem o app atual (lease: 2 min em movimento, 15 min parado, sem sensores).
  assert.ok(lgpdXml.includes("no máximo uma posição a cada 2 minutos; com o aparelho parado, uma posição a cada 15 minutos"));
  assert.ok(lgpdXml.includes("As coordenadas não integram o registro de ponto, o comprovante nem os arquivos fiscais."));
  assert.equal(lgpdXml.includes("orientação, bateria, rede"), false);
  // A v6 parte da v5: componentes do DOCX idênticos e somente os parágrafos revisados (preâmbulo, 2-XVII/XVIII,
  // 3-XXII, 3-A-III/IV, 7-II/XII, 10-X e 15-IX) alterados; os demais acréscimos são parágrafos novos.
  const previous = new PizZip(await readFile(path.join(process.cwd(), "docs/modelos-documentos/admissionais/03-termo-lgpd-v5.docx")));
  const current = new PizZip(lgpdSource);
  assert.deepEqual(Object.keys(current.files).sort(), Object.keys(previous.files).sort());
  for (const name of Object.keys(previous.files).filter((name) => name !== "word/document.xml" && !previous.files[name].dir)) {
    assert.deepEqual(current.file(name)?.asUint8Array(), previous.file(name)?.asUint8Array(), name);
  }
  const paragraphPattern = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  const previousParagraphs = previous.file("word/document.xml")?.asText().match(paragraphPattern) ?? [];
  const paragraphs = lgpdXml.match(paragraphPattern) ?? [];
  const kept = new Set(paragraphs);
  assert.equal(previousParagraphs.filter((p) => !kept.has(p)).length, 10);
  assert.equal(paragraphs.length - previousParagraphs.length, 29);

  const closing = systemDocumentTemplateById("system-admission-bundle-closing-term");
  assert.equal(closing?.version, 4);
  const closingSource = await readFile(path.join(process.cwd(), closing!.sourcePath!));
  const closingXml = new PizZip(closingSource).file("word/document.xml")?.asText() ?? "";
  const summaryParagraph = (closingXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? [])
    .find((paragraph) => paragraph.includes("{{bundle_components_summary}}"));
  assert.ok(summaryParagraph);
  assert.match(summaryParagraph, /<w:jc w:val="left"\/>/);
  assert.equal(summaryParagraph.includes('w:val="both"'), false);
});

test("termo LGPD v6 limita acompanhamento a aparelhos empresariais", async () => {
  const { readFile } = await import("node:fs/promises");
  const { default: PizZip } = await import("pizzip");
  const source = SYSTEM_DOCUMENT_TEMPLATES.find((item) => item.id === "system-admission-lgpd-awareness-term")!;
  const zip = new PizZip(await readFile(source.sourcePath!));
  const xml = zip.file("word/document.xml")!.asText();
  const text = xml.replace(/<[^>]+>/g, "");
  assert.match(text, /O acompanhamento não será realizado em aparelhos pessoais/);
  assert.match(text, /cadastrado e autorizado como aparelho empresarial/);
});

test("fontes admissionais preservam os hashes catalogados", async () => {
  const admissionTemplates = SYSTEM_DOCUMENT_TEMPLATES.filter(
    (template) => template.renderer === "admission_docx",
  );
  for (const template of admissionTemplates) {
    assert.ok(template.sourcePath);
    assert.ok(template.contentHash);
    const source = await readFile(path.join(process.cwd(), template.sourcePath!));
    assert.equal(createHash("sha256").update(source).digest("hex"), template.contentHash);
  }
});

test("contrato de experiência v5 usa somente a razão social, preserva o layout e cita os documentos do pacote", async () => {
  const template = systemDocumentTemplateById(
    "system-admission-employment-probation-contract",
  );
  assert.equal(template?.version, 5);
  assert.equal(template?.status, "published");
  assert.equal(template?.sourcePath?.endsWith("01-contrato-experiencia-v5.docx"), true);
  const salaryBinding = template?.fieldMapping?.contract_monthly_salary;
  assert.equal(salaryBinding?.kind, "system");
  if (salaryBinding?.kind === "system") {
    assert.equal(salaryBinding.formatter, "currency_br_with_words");
  }
  assert.ok(template?.variables.includes("integration.employer_legal_name"));
  assert.equal(template?.variables.includes("integration.employer_name"), false);
  assert.ok(template?.variables.includes("contract_final_end_long"));
  assert.ok(template?.variables.includes("contract_first_period_days"));
  assert.ok(template?.variables.includes("contract_second_period_days"));
  assert.ok(template?.variables.includes("employee.address"));
  assert.ok(template?.variables.includes("contract_employee_cpf"));
  assert.equal(template?.variables.includes("employee.pis"), false);
  assert.equal(template?.variables.includes("employee.ctps_number"), false);
  assert.equal(template?.variables.includes("employee.ctps_series"), false);
  assert.equal(template?.fieldMapping?.contract_job_cbo?.kind, "system");
  assert.equal(template?.fieldMapping?.contract_work_scale, undefined);
  assert.equal(template?.fieldMapping?.contract_work_hours, undefined);
  assert.equal(template?.fieldMapping?.contract_workplace_address, undefined);
  assert.equal(template?.fieldMapping?.contract_cct_registry, undefined);
  assert.equal(template?.fieldMapping?.contract_cct_validity, undefined);
  assert.equal(template?.fieldMapping?.contract_union_employees, undefined);
  assert.equal(template?.fieldMapping?.contract_union_employers, undefined);
  assert.equal(template?.variables.length, 16);

  const prepared = await readFile(
    path.join(process.cwd(), "docs/modelos-documentos/admissionais/01-contrato-experiencia-v5.docx"),
  );
  const preparedZip = new PizZip(prepared);
  const documentXml = preparedZip.file("word/document.xml")?.asText() ?? "";
  assert.equal(documentXml.includes("PIS/NIT"), false);
  assert.equal(documentXml.includes("{{contract_monthly_salary_words}}"), false);
  assert.equal(documentXml.includes("{{contract_cct_registry}}"), false);
  assert.equal(documentXml.includes("{{contract_work_hours}}"), false);
  assert.equal(documentXml.includes("{{contract_workplace_address}}"), false);
  assert.ok(documentXml.includes("{{contract_monthly_salary}}"));
  assert.ok(documentXml.includes("{{contract_first_period_days}} dias"));
  assert.ok(documentXml.includes("{{contract_second_period_days}} dias"));
  assert.equal(documentXml.includes("vigorará por 45"), false);
  assert.equal(documentXml.includes("por igual período"), false);
  assert.ok(documentXml.includes("JORNADA DE TRABALHO"));
  assert.ok(documentXml.includes("CONFIDENCIALIDADE E PROPRIEDADE INTELECTUAL"));
  assert.ok(documentXml.includes("Termo de Confidencialidade que"));
  assert.ok(documentXml.includes("artigos 88 a 93 da Lei nº 9.279/1996"));
  assert.ok(documentXml.includes("na forma do Termo de Ciência sobre o Tratamento de Dados Pessoais, que integra"));
  assert.ok(documentXml.includes("Regulamento de Metas e Prêmios por Desempenho vigente para o período"));
  assert.equal(documentXml.includes("Regulamento de Bonificação"), false);
  assert.ok(documentXml.includes('<w:jc w:val="right"/>'));
  assert.equal((documentXml.match(/<w:spacing w:before="1000"\/>/g) ?? []).length, 2);
  for (const token of [
    "{{integration.employer_legal_name}}",
    "{{contract_employer_cnpj}}",
    "{{integration.employer_address}}",
    "{{employee.name}}",
    "{{contract_employee_cpf}}",
    "{{employee.address}}",
  ]) {
    assert.ok(
      documentXml.includes(
        `<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">${token}</w:t></w:r>`,
      ),
    );
  }
});

test("acordo de banco de horas v2 está parametrizado sem alterar partes opacas", async () => {
  const template = systemDocumentTemplateById(
    "system-admission-hours-bank-agreement",
  );
  assert.equal(template?.version, 2);
  assert.equal(template?.status, "published");
  assert.equal(template?.sourcePath?.endsWith("02-banco-horas-v2.docx"), true);
  assert.ok(template?.variables.includes("employee.ctps_number"));
  assert.ok(template?.variables.includes("integration.employer_name"));
  assert.equal(template?.variables.length, 6);

  const [original, prepared] = await Promise.all([
    readFile(path.join(process.cwd(), "docs/modelos-documentos/admissionais/02-banco-horas-v1.docx")),
    readFile(path.join(process.cwd(), "docs/modelos-documentos/admissionais/02-banco-horas-v2.docx")),
  ]);
  const originalZip = new PizZip(original);
  const preparedZip = new PizZip(prepared);
  const names = Array.from(new Set([
    ...Object.keys(originalZip.files),
    ...Object.keys(preparedZip.files),
  ])).filter((name) => !name.endsWith("/"));
  const changed = names.filter((name) => {
    const before = originalZip.file(name)?.asUint8Array();
    const after = preparedZip.file(name)?.asUint8Array();
    return !before || !after || Buffer.compare(Buffer.from(before), Buffer.from(after)) !== 0;
  }).sort();
  assert.deepEqual(changed, ["word/document.xml", "word/footer1.xml"]);
});

test("regulamento de metas v4 informa apuração pelo sistema e pedido de revisão", async () => {
  const template = systemDocumentTemplateById("system-admission-goals-awards-policy");
  assert.equal(template?.version, 4);
  assert.equal(template?.sourcePath?.endsWith("05-metas-premios-v4.docx"), true);
  const xml = new PizZip(await readFile(path.join(process.cwd(), template!.sourcePath!))).file("word/document.xml")?.asText() ?? "";
  assert.ok(xml.includes("A apuração será feita pelos sistemas internos da EMPREGADORA"));
  assert.ok(xml.includes("a demonstração e a revisão do resultado apurado."));
});
