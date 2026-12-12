import { UNIFORM_SYSTEM_TEMPLATES } from "@/features/uniforms/template-catalog";
import {
  PROBATION_CONTRACT_V5_FIELD_MAPPING,
  PROBATION_CONTRACT_V5_HASH,
  PROBATION_CONTRACT_V5_SOURCE,
  PROBATION_CONTRACT_V5_VARIABLES,
} from "@/features/hr/documents/probation-contract-template";
import {
  HOURS_BANK_V2_HASH,
  HOURS_BANK_V2_SOURCE,
  HOURS_BANK_V2_VARIABLES,
} from "@/features/hr/documents/hours-bank-template";
import type { TemplateFieldMapping } from "@/features/hr/documents/field-mapping";
import {
  RECEIPT_FORM_SCHEMA,
  type DocumentFormSchema,
} from "@/features/hr/documents/document-form-schema";

export type SystemDocumentTemplateKind = "system_pdf" | "reference_docx";
export type SystemDocumentTemplateRenderer = "letterhead" | "uniform" | "admission_docx" | "rep_p_receipt" | "rep_p_pilot_receipt" | "time_mirror" | "asset_custody_term" | "asset_maintenance_order" | "editor_html" | "dre_report" | "payroll_receipt_isolation" | "payroll_statement_composition" | "payroll_person_bundle" | "payroll_person_refusal" | "payroll_regional_closing";
export type SystemDocumentGenerationMode = "direct" | "contextual" | "reference";

export type SystemDocumentTemplate = {
  id: string;
  name: string;
  documentTitle?: string;
  shortName?: string;
  slug?: string;
  category: string;
  description: string;
  status: "published" | "draft";
  version: number;
  templateKind: SystemDocumentTemplateKind;
  renderer: SystemDocumentTemplateRenderer;
  /** Define onde o documento nasce; modelos contextuais não aparecem no gerador avulso. */
  generationMode: SystemDocumentGenerationMode;
  sourceModule?: "documents" | "uniforms" | "admission" | "termination" | "time_recording" | "assets" | "financial" | "dp";
  sourceModulePath?: string;
  variables: string[];
  fieldMapping?: TemplateFieldMapping;
  formSchema?: DocumentFormSchema;
  letterheadVersion: "coala-letterhead-v2" | "none";
  signatureScope: "none" | "bundle" | "independent";
  postAdmissionSignatureScope?: "none" | "independent";
  retentionPolicyId: string;
  contentHash?: string;
  sourcePath?: string;
  sourceFormat: "pdf" | "docx";
  isSystem: true;
  previewUrl: string;
  downloadUrl?: string;
  updatedAt: string;
};

const UPDATED_AT = "2026-07-28T00:00:00.000Z";
const ADMISSION_PUBLISHED_AT = "2026-08-30T00:00:00.000Z";
const ADMISSION_BASE = "docs/modelos-documentos/admissionais";

const baseTemplates: SystemDocumentTemplate[] = [
  {
    id: "system-letterhead-blank",
    name: "Papel timbrado Coala Shakes - em branco",
    category: "Base institucional",
    description: "Página A4 oficial com faixa superior sem margem e marca institucional no canto inferior direito.",
    status: "published",
    version: 2,
    templateKind: "system_pdf",
    renderer: "letterhead",
    generationMode: "reference",
    sourceModule: "documents",
    variables: [],
    letterheadVersion: "coala-letterhead-v2",
    signatureScope: "none",
    retentionPolicyId: "institutional_active_version",
    sourceFormat: "pdf",
    isSystem: true,
    previewUrl: "/api/documents/templates/system-letterhead-blank/preview",
    updatedAt: UPDATED_AT,
  },
  {
    id: "system-receipt-standard",
    name: "Recibo de pagamento",
    category: "Financeiro e recibos",
    description: "Recibo guiado por schema, com partes livres, itens repetíveis, total automático e pagamento condicional.",
    status: "published",
    version: 3,
    templateKind: "reference_docx",
    renderer: "admission_docx",
    generationMode: "direct",
    sourceModule: "documents",
    variables: [
      "description",
      "name",
      "receipt.city",
      "receipt.direction",
      "receipt.issueDate",
      "receipt.issuer.snapshot.document",
      "receipt.issuer.snapshot.name",
      "receipt.items",
      "receipt.number",
      "receipt.state",
      "receipt.payment.account",
      "receipt.payment.agency",
      "receipt.payment.bank",
      "receipt.payment.method",
      "receipt.payment.methodLabel",
      "receipt.payment.pixKey",
      "receipt.recipient.snapshot.document",
      "receipt.recipient.snapshot.name",
      "receipt.total",
      "receipt.totalWithWords",
      "value",
    ],
    formSchema: RECEIPT_FORM_SCHEMA,
    letterheadVersion: "coala-letterhead-v2",
    signatureScope: "independent",
    retentionPolicyId: "fiscal_generation_date_pending",
    contentHash: "d461b8bf57b5860b73f57f431742bae1e0e35a79ffcddfa066ef41eebd430da7",
    sourcePath: "docs/modelos-documentos/recibos/recibo-v3.docx",
    sourceFormat: "docx",
    isSystem: true,
    previewUrl: "/api/documents/templates/system-receipt-standard/preview",
    downloadUrl: "/api/documents/templates/system-receipt-standard/source",
    updatedAt: UPDATED_AT,
  },
];

const uniformTemplates: SystemDocumentTemplate[] = UNIFORM_SYSTEM_TEMPLATES.map((template) => ({
  ...template,
  status: "published",
  version: 1,
  templateKind: "system_pdf",
  renderer: "uniform",
  generationMode: "contextual",
  sourceModule: "uniforms",
  sourceModulePath: "/dashboard/stock/uniforms",
  variables: [
    "collaborator.name",
    "collaborator.document",
    "movement.date",
    "movement.items",
    "movement.notes",
    "movement.signatures",
  ],
  letterheadVersion: "coala-letterhead-v2",
  signatureScope: "none",
  retentionPolicyId: "employment_plus_5y",
  sourceFormat: "pdf",
  isSystem: true,
  previewUrl: `/api/documents/templates/${template.id}/preview`,
  updatedAt: UPDATED_AT,
}));

const admissionTemplates: SystemDocumentTemplate[] = [
  {
    id: "system-admission-employment-probation-contract",
    name: "Contrato de Trabalho a Título de Experiência",
    documentTitle: "CONTRATO DE TRABALHO A TÍTULO DE EXPERIÊNCIA",
    shortName: "Contrato de experiência",
    slug: "contrato-experiencia",
    category: "Contratos",
    description: "Versão 5 no padrão documental CT Sorvetes, com qualificação destacada, área ampliada para assinatura e referências alinhadas ao Termo LGPD e ao Regulamento de Metas e Prêmios.",
    sourcePath: PROBATION_CONTRACT_V5_SOURCE,
    contentHash: PROBATION_CONTRACT_V5_HASH,
    version: 5,
    variables: [...PROBATION_CONTRACT_V5_VARIABLES],
    fieldMapping: PROBATION_CONTRACT_V5_FIELD_MAPPING,
  },
  {
    id: "system-admission-hours-bank-agreement",
    name: "Acordo Individual de Banco de Horas",
    category: "Admissão",
    description: "Modelo parametrizado e homologado para uso no fluxo admissional.",
    sourcePath: HOURS_BANK_V2_SOURCE,
    contentHash: HOURS_BANK_V2_HASH,
    version: 2,
    variables: [...HOURS_BANK_V2_VARIABLES],
  },
  {
    id: "system-admission-lgpd-awareness-term",
    name: "Termo de Ciência sobre o Tratamento de Dados Pessoais",
    category: "Admissão",
    description: "Versão 6 com localização no ponto e durante a jornada, aparelhos empresariais, metas e prêmios, aplicativos e IA, sem consentimento genérico.",
    sourcePath: `${ADMISSION_BASE}/03-termo-lgpd-v6.docx`,
    contentHash: "163eeb3601b5a8c632ef83e34a28dee1451483a2b91052aeced944b63b6c8e53",
    version: 6,
    variables: [
      "employee.cpf",
      "employee.name",
      "integration.employer_address",
      "integration.employer_cnpj",
      "integration.employer_name",
    ],
  },
  {
    id: "system-admission-image-voice-consent",
    name: "Termo de Consentimento para Uso de Imagem e Voz",
    category: "Admissão",
    description: "Modelo incluído no pacote admissional, com autorização facultativa e explicitamente assinalada.",
    sourcePath: `${ADMISSION_BASE}/04-imagem-voz-v4.docx`,
    contentHash: "a266bbf3ffa1e4e3fa06108b57f5755879151a1af4e99497ac099d27856d9a0a",
    version: 4,
    variables: [
      "employee.cpf",
      "employee.name",
      "integration.employer_address",
      "integration.employer_cnpj",
      "integration.employer_name",
      "integration.image_voice_authorized_mark",
    ],
    postAdmissionSignatureScope: "independent" as const,
  },
  {
    id: "system-admission-goals-awards-policy",
    name: "Regulamento de Metas e Prêmios por Desempenho",
    category: "Admissão",
    description: "Modelo parametrizado e homologado para uso no fluxo admissional.",
    sourcePath: `${ADMISSION_BASE}/05-metas-premios-v4.docx`,
    contentHash: "bb6c2c80561cbd2aa76d5dc62ffb29945b0bdf2751b561b5fcfcb7588a09857f",
    version: 4,
    variables: [
      "employee.ctps_number",
      "employee.ctps_series",
      "employee.name",
      "integration.employer_address",
      "integration.employer_cnpj",
      "integration.employer_name",
    ],
  },
  {
    id: "system-admission-transportation-voucher-request",
    name: "Solicitação de vale-transporte",
    category: "Admissão",
    description: "Modelo de solicitação, separado da declaração de não utilização.",
    sourcePath: `${ADMISSION_BASE}/06-vale-transporte-solicitacao-v3.docx`,
    contentHash: "ead7e2178545da7ee8ed0f77ebeaf0010fb87989c191b008f99730f07dd8c05c",
    version: 3,
    variables: [
      "employee.address",
      "employee.ctps_number",
      "employee.ctps_series",
      "employee.name",
      "integration.employer_name",
      "transport_voucher_decision_text",
    ],
    postAdmissionSignatureScope: "independent" as const,
    fieldMapping: {
      transport_voucher_decision_text: {
        kind: "manual",
        label: "Decisão de vale-transporte",
        format: "text",
        required: true,
        defaultValue: "opto",
      },
    },
  },
  {
    id: "system-admission-transportation-voucher-waiver",
    name: "Declaração de suspensão e não utilização de vale-transporte",
    category: "Admissão",
    description: "Pedido expresso de suspensão, com vigência, competência e data do contracheque calculadas pela regra de corte.",
    sourcePath: `${ADMISSION_BASE}/06-vale-transporte-renuncia-v3.docx`,
    contentHash: "925407b3a8749498296090e30ff6d4bbf2c9a7303b68c7ed6c9a658d05a2fdda",
    version: 3,
    variables: [
      "employee.ctps_number",
      "employee.ctps_series",
      "employee.name",
      "integration.employer_name",
      "transport_voucher_cutoff_day",
      "transport_voucher_effective_date",
      "transport_voucher_processing_competence",
      "transport_voucher_payslip_payment_date",
    ],
    postAdmissionSignatureScope: "independent" as const,
    fieldMapping: {
      transport_voucher_cutoff_day: {
        kind: "manual",
        label: "Dia de corte",
        format: "text",
        required: true,
        defaultValue: "20",
      },
      transport_voucher_effective_date: {
        kind: "manual",
        label: "Data de vigência",
        format: "text",
        required: true,
        defaultValue: "01/11/2026",
      },
      transport_voucher_processing_competence: {
        kind: "manual",
        label: "Competência de processamento",
        format: "text",
        required: true,
        defaultValue: "novembro de 2026",
      },
      transport_voucher_payslip_payment_date: {
        kind: "manual",
        label: "Data de pagamento do contracheque",
        format: "text",
        required: true,
        defaultValue: "07/12/2026",
      },
    },
  },
  {
    id: "system-post-admission-transportation-voucher-reactivation",
    name: "Solicitação de reativação de vale-transporte",
    category: "Benefícios",
    description: "Pedido expresso de reativação, com vigência, competência e data do contracheque calculadas pela regra de corte.",
    sourcePath: `${ADMISSION_BASE}/06-vale-transporte-reativacao-v1.docx`,
    contentHash: "5e6e82247be3a2ecbad7b2643481ea6aa237c1c6dfa8da253c85315699253e6a",
    version: 1,
    variables: [
      "employee.address",
      "employee.ctps_number",
      "employee.ctps_series",
      "employee.name",
      "integration.employer_name",
      "transport_voucher_cutoff_day",
      "transport_voucher_effective_date",
      "transport_voucher_processing_competence",
      "transport_voucher_payslip_payment_date",
    ],
    fieldMapping: {
      transport_voucher_cutoff_day: {
        kind: "manual",
        label: "Dia de corte",
        format: "text",
        required: true,
        defaultValue: "20",
      },
      transport_voucher_effective_date: {
        kind: "manual",
        label: "Data de vigência",
        format: "text",
        required: true,
        defaultValue: "01/11/2026",
      },
      transport_voucher_processing_competence: {
        kind: "manual",
        label: "Competência de processamento",
        format: "text",
        required: true,
        defaultValue: "novembro de 2026",
      },
      transport_voucher_payslip_payment_date: {
        kind: "manual",
        label: "Data de pagamento do contracheque",
        format: "text",
        required: true,
        defaultValue: "07/12/2026",
      },
    },
  },
  {
    id: "system-admission-confidentiality-agreement",
    name: "Termo de Confidencialidade e Sigilo",
    category: "Admissão",
    description: "Modelo parametrizado e homologado para uso no fluxo admissional.",
    sourcePath: `${ADMISSION_BASE}/07-confidencialidade-v2.docx`,
    contentHash: "56306e646b241ab3b0bb93c804dc3cf549a833efb583bf990c9a18c8ba275f80",
    version: 2,
    variables: [
      "employee.ctps_number",
      "employee.ctps_series",
      "employee.name",
      "integration.employer_address",
      "integration.employer_cnpj",
      "integration.employer_name",
    ],
  },
  {
    id: "system-admission-family-salary-term",
    name: "Termo de responsabilidade para salário-família",
    category: "Admissão",
    description: "Incluído quando o operador registra a concessão após a conclusão da contabilidade; a análise legal é informativa.",
    sourcePath: `${ADMISSION_BASE}/08-termo-salario-familia-v2.docx`,
    contentHash: "929c79c62097ca63a772af96435f40f5c0a7135cff0398735ee417aec31630d6",
    version: 2,
    variables: ["integration.employer_name", "integration.employer_cnpj", "employee.name", "employee.cpf", "family_salary_dependents_lines"],
    fieldMapping: {
      family_salary_dependents_lines: { kind: "manual", label: "Dependentes informados para salário-família", format: "multiline", required: true },
    },
  },
  {
    id: "system-admission-income-tax-dependents",
    name: "Declaração de dependentes para imposto de renda",
    category: "Admissão",
    description: "Incluída somente para filhos que a pessoa marcou expressamente como dependentes de IR.",
    sourcePath: `${ADMISSION_BASE}/08-declaracao-dependentes-ir-v1.docx`,
    contentHash: "d3271e2414a25867637c8412c76a9c767fba626d3c1fdcfeffc8cd64c93b5ce1",
    version: 1,
    variables: ["integration.employer_name", "integration.employer_cnpj", "employee.name", "employee.cpf", "income_tax_dependents_lines"],
    fieldMapping: {
      income_tax_dependents_lines: { kind: "manual", label: "Dependentes declarados para IR", format: "multiline", required: true },
    },
  },
  {
    id: "system-admission-bundle-closing-term",
    name: "Termo de Encerramento, Ciência e Assinatura",
    category: "Admissão",
    description: "Documento final obrigatório com lista dinâmica dos componentes reais do pacote.",
    sourcePath: `${ADMISSION_BASE}/09-termo-encerramento-v4.docx`,
    contentHash: "a98b162a2adfda8856a488870f8a462164a78f7e40ee29f63395f5d0f5e0221e",
    version: 4,
    variables: [
      "bundle_components_summary",
      "contract_start_long",
      "employee.name",
      "integration.employer_name",
    ],
    fieldMapping: {
      bundle_components_summary: {
        kind: "manual",
        label: "Componentes incluídos no pacote",
        format: "multiline",
        required: true,
      },
      contract_start_long: {
        kind: "system",
        key: "integration.expected_admission_date",
        formatter: "date_long_br",
      },
    },
  },
].map((template): SystemDocumentTemplate => ({
  ...template,
  status: "published",
  version: template.version ?? 1,
  templateKind: "reference_docx",
  renderer: "admission_docx",
  generationMode: "direct",
  sourceModule: "documents",
  variables: [...(template.variables ?? [])],
  fieldMapping: template.fieldMapping as TemplateFieldMapping | undefined,
  letterheadVersion: "coala-letterhead-v2",
  signatureScope: template.id === "system-post-admission-transportation-voucher-reactivation"
    ? "independent"
    : "bundle",
  retentionPolicyId: template.id === "system-admission-image-voice-consent"
    ? "consent_until_revoked_plus_5y"
    : "employment_plus_5y",
  sourceFormat: "docx",
  isSystem: true,
  previewUrl: `/api/documents/templates/${template.id}/preview`,
  downloadUrl: `/api/documents/templates/${template.id}/source`,
  updatedAt: ADMISSION_PUBLISHED_AT,
}));

/** Comprovante fiscal do REP-P: leiaute próprio, sem timbre, emitido e assinado a cada marcação. */
const timeRecordingTemplates: SystemDocumentTemplate[] = [{
  id: "system-rep-p-marking-receipt",
  name: "Comprovante de registro de ponto",
  documentTitle: "Comprovante de Registro de Ponto do Trabalhador",
  category: "Controle de ponto",
  description: "PDF individual de cada batida no REP-P, com NSR, empregador, local, trabalhador, horário e hash, assinado em PAdES.",
  status: "published",
  version: 1,
  templateKind: "system_pdf",
  renderer: "rep_p_receipt",
  generationMode: "contextual",
  sourceModule: "time_recording",
  sourceModulePath: "src/features/dp/rep-p/receipt.ts",
  variables: [],
  letterheadVersion: "none",
  signatureScope: "none",
  // Prescrição não autoriza descarte automático; a guarda por classe ainda depende da Fase 0 jurídica.
  retentionPolicyId: "manual_review",
  sourceFormat: "pdf",
  isSystem: true,
  previewUrl: "/api/documents/templates/system-rep-p-marking-receipt/preview",
  updatedAt: "2026-10-18T00:00:00.000Z",
}, {
  id: "system-rep-p-pilot-receipt",
  name: "Comprovante de ensaio do ponto",
  documentTitle: "Ensaio de registro de ponto",
  category: "Controle de ponto",
  description: "PDF individual de cada batida do ensaio pré-homologação, com identificação disponível de empregador e trabalhador e estado explícito de NSR, INPI, assinatura e integração fiscal, sempre sem validade como comprovante REP-P.",
  status: "published",
  version: 2,
  templateKind: "system_pdf",
  renderer: "rep_p_pilot_receipt",
  generationMode: "contextual",
  sourceModule: "time_recording",
  sourceModulePath: "src/features/dp/rep-p/pilot-receipt.ts",
  variables: [],
  letterheadVersion: "none",
  signatureScope: "none",
  retentionPolicyId: "manual_review",
  sourceFormat: "pdf",
  isSystem: true,
  previewUrl: "/api/documents/templates/system-rep-p-pilot-receipt/preview",
  updatedAt: "2026-10-26T00:00:00.000Z",
}, {
  id: "system-ptrp-time-mirror",
  name: "Espelho de ponto",
  documentTitle: "Espelho de ponto",
  category: "Controle de ponto",
  description: "Espelho do mês fechado por pessoa: escala, batidas originais com NSR, desconsideradas e incluídas por ajuste aprovado, ausências e a declaração do fechamento; no pacote do mês traz também o resumo e o destino das horas. Assinado pela empresa com o e-CNPJ e enviado com o contracheque do mês, num único PDF, para a assinatura do trabalhador na Autentique.",
  status: "published",
  version: 1,
  templateKind: "system_pdf",
  renderer: "time_mirror",
  generationMode: "contextual",
  sourceModule: "time_recording",
  sourceModulePath: "src/features/dp/time-adjustments/mirror-pdf.ts",
  variables: [],
  letterheadVersion: "coala-letterhead-v2",
  // Pacote do fechamento (20/10/2026): espelho e contracheque num PDF assinado na Autentique; e-CNPJ da empresa em .p7s destacado.
  signatureScope: "bundle",
  // Retenção de 20 anos decidida pelo programador (plano REP-P 10-B); descarte nunca é automático.
  retentionPolicyId: "manual_review",
  sourceFormat: "pdf",
  isSystem: true,
  previewUrl: "/api/documents/templates/system-ptrp-time-mirror/preview",
  updatedAt: "2026-12-03T00:00:00.000Z",
}, {
  id: "system-dp-person-payroll-bundle", name: "Espelho e contracheque individual",
  category: "Financeiro e recibos",
  description: "Documento único imutável do titular, composto do espelho completo, recibo visual conferido e, quando o salário já foi pago pelo sistema, o comprovante do Pix, para assinatura pessoal.",
  status: "published", version: 1, templateKind: "system_pdf", renderer: "payroll_person_bundle", generationMode: "contextual",
  sourceModule: "dp", sourceModulePath: "src/features/dp/payroll-cycle/payroll-signature.server.ts",
  variables: ["payrollPreview.id", "payrollPreview.hash", "receipt.derivedHash", "mirror.snapshotHash", "employerCnpj"],
  letterheadVersion: "none", signatureScope: "bundle", retentionPolicyId: "employment_plus_5y",
  sourceFormat: "pdf", isSystem: true,
  previewUrl: "/api/documents/templates/system-dp-person-payroll-bundle/preview",
  updatedAt: "2026-12-12T00:00:00.000Z",
}, {
  id: "system-dp-person-payroll-refusal", name: "Recusa de assinatura do espelho e contracheque",
  category: "Financeiro e recibos",
  description: "Documento da recusa da titular em assinar o pacote da folha: mesmo espelho, contracheque e comprovante, com a tarja da recusa, data, hora e motivo, assinado pela empresa com o e-CNPJ.",
  status: "published", version: 1, templateKind: "system_pdf", renderer: "payroll_person_refusal", generationMode: "contextual",
  sourceModule: "dp", sourceModulePath: "src/features/dp/payroll-cycle/payroll-signature.server.ts",
  variables: ["payrollPreview.id", "payrollPreview.hash", "refusal.at", "refusal.reason", "employerCnpj"],
  letterheadVersion: "none", signatureScope: "none", retentionPolicyId: "employment_plus_5y",
  sourceFormat: "pdf", isSystem: true,
  previewUrl: "/api/documents/templates/system-dp-person-payroll-refusal/preview",
  updatedAt: "2026-12-12T00:00:00.000Z",
}];

const assetTemplates: SystemDocumentTemplate[] = [{
  id: "system-asset-custody-term",
  name: "Termo de transferência de posse de patrimônio",
  documentTitle: "TERMO DE ENTREGA E RESPONSABILIDADE DE PATRIMÔNIO",
  shortName: "Termo de posse patrimonial",
  category: "Patrimônio",
  description: "Termo contextual emitido na transferência de posse de um patrimônio da empresa para um colaborador.",
  status: "published",
  version: 2,
  templateKind: "system_pdf",
  renderer: "asset_custody_term",
  generationMode: "contextual",
  sourceModule: "assets",
  sourceModulePath: "src/features/assets/custody-term.server.ts",
  variables: [
    "asset.code", "asset.name", "asset.brand", "asset.model", "asset.assetTag",
    "employee.name", "company.legalName", "company.cnpj", "transfer.effectiveAt",
    "transfer.condition", "transfer.accessories", "document.protocol",
  ],
  letterheadVersion: "coala-letterhead-v2",
  signatureScope: "independent",
  retentionPolicyId: "employment_plus_5y",
  sourceFormat: "pdf",
  isSystem: true,
  previewUrl: "/api/documents/templates/system-asset-custody-term/preview",
  updatedAt: "2026-11-02T00:00:00.000Z",
}, {
  id: "system-asset-maintenance-order", name: "Ordem de manutenção patrimonial", documentTitle: "ORDEM DE MANUTENÇÃO PATRIMONIAL", category: "Patrimônio", description: "Ordem contextual de manutenção preventiva, corretiva ou manual, sem assinatura eletrônica.", status: "published", version: 1, templateKind: "system_pdf", renderer: "asset_maintenance_order", generationMode: "contextual", sourceModule: "assets", sourceModulePath: "src/features/assets/maintenance.server.ts", variables: ["asset.code", "asset.name", "maintenance.type", "maintenance.description", "maintenance.checklist", "maintenance.components", "document.protocol"], letterheadVersion: "coala-letterhead-v2", signatureScope: "none", retentionPolicyId: "asset_lifecycle_plus_5y", sourceFormat: "pdf", isSystem: true, previewUrl: "/api/documents/templates/system-asset-maintenance-order/preview", updatedAt: "2026-10-30T00:00:00.000Z",
}];

/** Documento livre do editor (HTML -> PDF). A finalização grava o PDF resultante e o backend aceita titular; sem assinatura eletrônica. */
const editorTemplates: SystemDocumentTemplate[] = [{
  id: "system-editor-document",
  name: "Documento livre (editor)",
  documentTitle: "Documento",
  category: "Documentos",
  description: "Documento em branco redigido no editor, com campos do catálogo de variáveis, sobre o timbre institucional. Pode ser avulso ou vinculado a um titular, sem assinatura eletrônica; a publicação ao colaborador permanece restrita.",
  status: "published",
  version: 1,
  templateKind: "system_pdf",
  renderer: "editor_html",
  // `direct` o listaria no gerador DOCX legado, onde não funciona; o fluxo próprio nasce no editor.
  generationMode: "contextual",
  sourceModule: "documents",
  sourceModulePath: "src/features/documents/editor/render-html.ts",
  // Conjunto dinâmico: o autor escolhe campos do catálogo de variáveis; não há lista fixa.
  variables: [],
  letterheadVersion: "coala-letterhead-v2",
  signatureScope: "none",
  // PROVISÓRIO, pendente de validação jurídica pelo DEV. `employment_plus_5y` ancora no fim do vínculo,
  // inexistente em documento sem titular; escolhido o mais conservador disponível (sem prazo de descarte
  // automático, ancorado na geração). Não declara conformidade legal.
  retentionPolicyId: "fiscal_generation_date_pending",
  sourceFormat: "pdf",
  isSystem: true,
  previewUrl: "/api/documents/templates/system-editor-document/preview",
  updatedAt: "2026-11-05T00:00:00.000Z",
}];

const financialReportTemplates: SystemDocumentTemplate[] = [{
  id: "system-financial-dre-report", name: "Relatório de DRE mensal e de 12 meses", category: "Financeiro e recibos",
  description: "Relatório contextual transitório com CMV por movimentação de estoque, unidades autorizadas, situação das fontes e comparação de competências. Não é publicado ou armazenado pelo sistema.",
  status: "published", version: 1, templateKind: "system_pdf", renderer: "dre_report", generationMode: "contextual",
  sourceModule: "financial", sourceModulePath: "src/features/financial/dre/report-pdf.ts", variables: [],
  letterheadVersion: "coala-letterhead-v2", signatureScope: "none", retentionPolicyId: "manual_review",
  sourceFormat: "pdf", isSystem: true, previewUrl: "/api/documents/templates/system-financial-dre-report/preview", updatedAt: "2026-11-17T00:00:00.000Z",
}];

const payrollReceiptTemplates: SystemDocumentTemplate[] = [{
  id: "system-dp-isolated-payroll-receipt", name: "Recibo individual isolado da folha",
  category: "Financeiro e recibos",
  description: "Derivado visual de uma página integral do PDF do contador, após vínculo explícito e conferência individual; a origem regional fica restrita.",
  status: "published", version: 1, templateKind: "system_pdf", renderer: "payroll_receipt_isolation", generationMode: "contextual",
  sourceModule: "dp", sourceModulePath: "src/features/dp/payroll-cycle/receipts.server.ts",
  variables: ["payrollCycle.id", "receiptVersion.id", "receiptPage.number", "owner.uid", "owner.hrEmployeeId", "source.sha256"],
  letterheadVersion: "none", signatureScope: "none", retentionPolicyId: "employment_plus_5y",
  sourceFormat: "pdf", isSystem: true,
  previewUrl: "/api/documents/templates/system-dp-isolated-payroll-receipt/preview",
  updatedAt: "2026-12-09T00:00:00.000Z",
}, {
  id: "system-dp-combined-payroll-statement", name: "Extrato regional combinado da folha",
  category: "Financeiro e recibos",
  description: "Concatenação contextual de originais contábeis selecionados explicitamente, com manifesto imutável por origem autenticada, anexo, hash e página.",
  status: "published", version: 1, templateKind: "system_pdf", renderer: "payroll_statement_composition", generationMode: "contextual",
  sourceModule: "dp", sourceModulePath: "src/features/dp/payroll-cycle/statement-sources.server.ts",
  variables: ["payrollCycle.id", "statementVersion.id", "sourceManifest", "source.sha256"],
  letterheadVersion: "none", signatureScope: "none", retentionPolicyId: "employment_plus_5y",
  sourceFormat: "pdf", isSystem: true,
  previewUrl: "/api/documents/templates/system-dp-combined-payroll-statement/preview",
  updatedAt: "2026-12-09T00:00:00.000Z",
}, {
  id: "system-dp-regional-payroll-closing", name: "Fechamento regional para a contabilidade",
  category: "Financeiro e recibos",
  description: "Lista da apuração congelada por empregador fiscal e pessoa, com instrução de primeira remessa, cópia ou retificação. Arquivada na pasta Folha regional.",
  status: "published", version: 2, templateKind: "system_pdf", renderer: "payroll_regional_closing", generationMode: "contextual",
  sourceModule: "dp", sourceModulePath: "src/features/dp/payroll-cycle/send.server.ts",
  variables: ["payrollCycle.id", "closureVersion", "closureManifestHash", "employer.cnpj", "deliveryManifestHash"],
  letterheadVersion: "none", signatureScope: "none", retentionPolicyId: "manual_review",
  sourceFormat: "pdf", isSystem: true,
  previewUrl: "/api/documents/templates/system-dp-regional-payroll-closing/preview",
  updatedAt: "2026-12-10T00:00:00.000Z",
}];

export const SYSTEM_DOCUMENT_TEMPLATES: readonly SystemDocumentTemplate[] = [
  ...baseTemplates,
  ...uniformTemplates,
  ...admissionTemplates,
  ...timeRecordingTemplates,
  ...assetTemplates,
  ...editorTemplates,
  ...financialReportTemplates,
  ...payrollReceiptTemplates,
];

export function systemDocumentTemplateById(id: string) {
  return SYSTEM_DOCUMENT_TEMPLATES.find((template) => template.id === id) ?? null;
}

export function isSelectableAdmissionSignatureTemplate(template: Pick<
  SystemDocumentTemplate,
  "id" | "status" | "sourceFormat" | "category"
>) {
  return template.status === "published"
    && template.sourceFormat === "docx"
    && ["Admissão", "Contratos"].includes(template.category)
    && template.id !== "system-admission-bundle-closing-term";
}
