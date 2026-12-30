import "server-only";

import { reportSystemError } from "@/lib/observability/reporter";
import { getActiveSystemPrompt, renderSystemPrompt } from "@/ai/prompts/registry";
import {
  DOCUMENT_ANALYSIS_UNAVAILABLE,
  EMPLOYEE_DOCUMENT_TYPE_CATALOG,
  employeeDocumentTypeConfigByCode,
  type EmployeeDocumentTypeConfig,
} from "@/lib/hr/employee-document-options";

const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const OPENAI_FILES_URL = "https://api.openai.com/v1/files";
const DOCUMENT_TYPE_CODES = EMPLOYEE_DOCUMENT_TYPE_CATALOG.map((item) => item.code);
const EXTRACTED_FIELD_KEYS = [
  "cpf",
  "employeeName",
  "motherName",
  "fatherName",
  "registrationNumber",
  "pisPasep",
  "ctpsNumber",
  "ctpsSeries",
  "ctpsIssueDate",
  "cnhNumber",
  "cnhCategory",
  "cnhExpiryDate",
  "cnhFirstLicenseDate",
  "maritalStatus",
  "birthDate",
  "admissionDate",
  "probationFirstEndDate",
  "probationFinalEndDate",
  "probationInitialDays",
  "probationExtensionDays",
  "employer",
  "cnpj",
  "position",
  "referenceMonth",
  "issueDate",
  "startDate",
  "endDate",
  "acquisitionPeriodStart",
  "acquisitionPeriodEnd",
  "vacationStartDate",
  "vacationEndDate",
  "numberOfDays",
  "installmentNumber",
  "amountGross",
  "amountDiscounts",
  "amountNet",
  "paymentDate",
  "asoType",
  "examDate",
  "fitnessStatus",
  "terminationDate",
  "dependentName",
  "dependentBirthDate",
  "dependentCpf",
  "dependentRg",
  "dependents",
  "vaccinationRecordDetected",
  "schoolAttendanceDetected",
  "responsibilityTermDetected",
  "signatureDetected",
  "transportVoucherAuthorized",
  "transportVoucherDailyValue",
] as const;

const STRING_OR_NULL_SCHEMA = { type: ["string", "null"] };
const NUMBER_OR_NULL_SCHEMA = { type: ["number", "null"] };
const BOOLEAN_OR_NULL_SCHEMA = { type: ["boolean", "null"] };
const DEPENDENTS_SCHEMA = {
  type: ["array", "null"],
  maxItems: 12,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["name", "birthDate", "cpf", "rg", "relationship"],
    properties: {
      name: STRING_OR_NULL_SCHEMA,
      birthDate: STRING_OR_NULL_SCHEMA,
      cpf: STRING_OR_NULL_SCHEMA,
      rg: STRING_OR_NULL_SCHEMA,
      relationship: STRING_OR_NULL_SCHEMA,
    },
  },
};

const EXTRACTED_FIELD_SCHEMA: Record<typeof EXTRACTED_FIELD_KEYS[number], unknown> = {
  cpf: STRING_OR_NULL_SCHEMA,
  employeeName: STRING_OR_NULL_SCHEMA,
  motherName: STRING_OR_NULL_SCHEMA,
  fatherName: STRING_OR_NULL_SCHEMA,
  registrationNumber: STRING_OR_NULL_SCHEMA,
  pisPasep: STRING_OR_NULL_SCHEMA,
  ctpsNumber: STRING_OR_NULL_SCHEMA,
  ctpsSeries: STRING_OR_NULL_SCHEMA,
  ctpsIssueDate: STRING_OR_NULL_SCHEMA,
  cnhNumber: STRING_OR_NULL_SCHEMA,
  cnhCategory: STRING_OR_NULL_SCHEMA,
  cnhExpiryDate: STRING_OR_NULL_SCHEMA,
  cnhFirstLicenseDate: STRING_OR_NULL_SCHEMA,
  maritalStatus: STRING_OR_NULL_SCHEMA,
  birthDate: STRING_OR_NULL_SCHEMA,
  admissionDate: STRING_OR_NULL_SCHEMA,
  probationFirstEndDate: STRING_OR_NULL_SCHEMA,
  probationFinalEndDate: STRING_OR_NULL_SCHEMA,
  probationInitialDays: NUMBER_OR_NULL_SCHEMA,
  probationExtensionDays: NUMBER_OR_NULL_SCHEMA,
  employer: STRING_OR_NULL_SCHEMA,
  cnpj: STRING_OR_NULL_SCHEMA,
  position: STRING_OR_NULL_SCHEMA,
  referenceMonth: STRING_OR_NULL_SCHEMA,
  issueDate: STRING_OR_NULL_SCHEMA,
  startDate: STRING_OR_NULL_SCHEMA,
  endDate: STRING_OR_NULL_SCHEMA,
  acquisitionPeriodStart: STRING_OR_NULL_SCHEMA,
  acquisitionPeriodEnd: STRING_OR_NULL_SCHEMA,
  vacationStartDate: STRING_OR_NULL_SCHEMA,
  vacationEndDate: STRING_OR_NULL_SCHEMA,
  numberOfDays: NUMBER_OR_NULL_SCHEMA,
  installmentNumber: NUMBER_OR_NULL_SCHEMA,
  amountGross: NUMBER_OR_NULL_SCHEMA,
  amountDiscounts: NUMBER_OR_NULL_SCHEMA,
  amountNet: NUMBER_OR_NULL_SCHEMA,
  paymentDate: STRING_OR_NULL_SCHEMA,
  asoType: STRING_OR_NULL_SCHEMA,
  examDate: STRING_OR_NULL_SCHEMA,
  fitnessStatus: STRING_OR_NULL_SCHEMA,
  terminationDate: STRING_OR_NULL_SCHEMA,
  dependentName: STRING_OR_NULL_SCHEMA,
  dependentBirthDate: STRING_OR_NULL_SCHEMA,
  dependentCpf: STRING_OR_NULL_SCHEMA,
  dependentRg: STRING_OR_NULL_SCHEMA,
  dependents: DEPENDENTS_SCHEMA,
  vaccinationRecordDetected: BOOLEAN_OR_NULL_SCHEMA,
  schoolAttendanceDetected: BOOLEAN_OR_NULL_SCHEMA,
  responsibilityTermDetected: BOOLEAN_OR_NULL_SCHEMA,
  signatureDetected: BOOLEAN_OR_NULL_SCHEMA,
  transportVoucherAuthorized: BOOLEAN_OR_NULL_SCHEMA,
  transportVoucherDailyValue: NUMBER_OR_NULL_SCHEMA,
};

const FIELD_CONFIDENCE_SCHEMA: Record<typeof EXTRACTED_FIELD_KEYS[number], unknown> = Object.fromEntries(
  EXTRACTED_FIELD_KEYS.map((key) => [key, { type: "number", minimum: 0, maximum: 1 }]),
) as Record<typeof EXTRACTED_FIELD_KEYS[number], unknown>;

const EMPLOYEE_DOCUMENT_ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "documentTypeCode",
    "documentTypeConfidence",
    "employeeMatchStatus",
    "identifiedEmployee",
    "extractedFields",
    "fieldConfidences",
    "structure",
    "issues",
    "warnings",
  ],
  properties: {
    documentTypeCode: { type: "string", enum: DOCUMENT_TYPE_CODES },
    documentTypeConfidence: { type: "number", minimum: 0, maximum: 1 },
    employeeMatchStatus: { type: "string", enum: ["MATCH", "POSSIBLE_MATCH", "MISMATCH", "UNKNOWN"] },
    identifiedEmployee: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: {
        name: STRING_OR_NULL_SCHEMA,
      },
    },
    extractedFields: {
      type: "object",
      additionalProperties: false,
      required: EXTRACTED_FIELD_KEYS,
      properties: EXTRACTED_FIELD_SCHEMA,
    },
    fieldConfidences: {
      type: "object",
      additionalProperties: false,
      required: EXTRACTED_FIELD_KEYS,
      properties: FIELD_CONFIDENCE_SCHEMA,
    },
    structure: {
      type: "object",
      additionalProperties: false,
      required: ["legibility", "multipleDocumentsDetected", "pageCount"],
      properties: {
        legibility: { type: "string", enum: ["GOOD", "PARTIAL", "POOR"] },
        multipleDocumentsDetected: { type: "boolean" },
        pageCount: NUMBER_OR_NULL_SCHEMA,
      },
    },
    issues: {
      type: "array",
      items: { type: "string" },
      maxItems: 8,
    },
    warnings: {
      type: "array",
      items: { type: "string" },
      maxItems: 8,
    },
  },
};

export type AiEmployeeDocumentAnalysis = {
  provider: "openai" | "local_fallback";
  model: string;
  documentTypeCode: string;
  documentTypeConfidence: number;
  employeeMatchStatus: "MATCH" | "POSSIBLE_MATCH" | "MISMATCH" | "UNKNOWN";
  identifiedEmployeeName?: string | null;
  extractedFields: Record<string, unknown>;
  fieldConfidences: Record<string, number>;
  structure: {
    legibility: "GOOD" | "PARTIAL" | "POOR";
    multipleDocumentsDetected: boolean;
    pageCount?: number | null;
  };
  issues: string[];
  warnings: string[];
  inputTokens?: number | null;
  outputTokens?: number | null;
  estimatedCostUsd?: number | null;
  promptVersion: string;
  schemaVersion: string;
};

type OpenAiFileResponse = {
  id?: string;
  error?: { message?: string };
};

type OpenAiResponse = {
  output_text?: string;
  output?: Array<{ content?: Array<{ text?: string; type?: string }> }>;
  error?: { message?: string };
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
};

type RawAiResult = {
  documentTypeCode?: unknown;
  documentTypeConfidence?: unknown;
  employeeMatchStatus?: unknown;
  identifiedEmployee?: {
    name?: unknown;
  };
  extractedFields?: unknown;
  fieldConfidences?: unknown;
  structure?: {
    legibility?: unknown;
    multipleDocumentsDetected?: unknown;
    pageCount?: unknown;
  };
  issues?: unknown;
  warnings?: unknown;
};

const EMPLOYEE_DOCUMENT_PROMPT = getActiveSystemPrompt("hr.employee-document-analysis");

function normalizeText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function clampConfidence(value: unknown, fallback = 0.5) {
  const numberValue = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(0, Math.min(1, numberValue));
}

function normalizedFieldConfidences(value: unknown): Record<string, number> {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return Object.fromEntries(EXTRACTED_FIELD_KEYS.map((key) => [key, clampConfidence(input[key], 0)]));
}

function estimateCostUsd(model: string, inputTokens: number | null, outputTokens: number | null) {
  if (inputTokens == null && outputTokens == null) return null;
  const normalized = model.toLowerCase();
  // Standard synchronous processing, per 1M tokens (OpenAI pricing, 2026-08-25).
  const rates = normalized.includes("luna") ? [0.2, 1.2] : normalized.includes("sol") ? [4, 20] : [2, 12];
  return Number((((inputTokens ?? 0) * rates[0] + (outputTokens ?? 0) * rates[1]) / 1_000_000).toFixed(8));
}

function stringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 220))
    : [];
}

function outputText(response: OpenAiResponse) {
  if (typeof response.output_text === "string") return response.output_text;
  return response.output
    ?.flatMap((item) => item.content ?? [])
    .map((item) => item.text)
    .filter((item): item is string => typeof item === "string")
    .join("\n") ?? "";
}

function parseJsonObject(text: string): RawAiResult {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
  const candidate = fenced || trimmed.match(/\{[\s\S]*\}/)?.[0] || trimmed;
  const parsed = JSON.parse(candidate);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as RawAiResult : {};
}

function fallbackByFilename(fileName: string): AiEmployeeDocumentAnalysis {
  const normalizedFile = normalizeText(fileName);
  const ranked = EMPLOYEE_DOCUMENT_TYPE_CATALOG
    .filter((item) => item.code !== "UNKNOWN_DOCUMENT")
    .map((item) => {
      const terms = [item.label, ...item.aliases].map(normalizeText);
      const score = terms.reduce((best, term) => normalizedFile.includes(term) ? Math.max(best, 0.68) : best, 0);
      const wordScore = normalizeText(item.label)
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length > 3 && normalizedFile.includes(word))
        .length * 0.08;
      return { item, score: Math.min(0.74, score + wordScore) };
    })
    .sort((a, b) => b.score - a.score);

  const winner = ranked[0]?.score ? ranked[0].item : employeeDocumentTypeConfigByCode("UNKNOWN_DOCUMENT");

  return {
    provider: "local_fallback",
    model: "local-filename-classifier",
    documentTypeCode: winner.code,
    documentTypeConfidence: ranked[0]?.score || 0.35,
    employeeMatchStatus: "UNKNOWN",
    identifiedEmployeeName: null,
    extractedFields: {},
    fieldConfidences: {},
    structure: {
      legibility: "PARTIAL",
      multipleDocumentsDetected: false,
      pageCount: null,
    },
    issues: [DOCUMENT_ANALYSIS_UNAVAILABLE],
    warnings: [],
    inputTokens: null,
    outputTokens: null,
    estimatedCostUsd: null,
    promptVersion: EMPLOYEE_DOCUMENT_PROMPT.version,
    schemaVersion: EMPLOYEE_DOCUMENT_PROMPT.schemaVersion!,
  };
}

async function uploadFileToOpenAi(file: File, apiKey: string, image: boolean) {
  const form = new FormData();
  form.set("purpose", image ? "vision" : "user_data");
  const normalizedFilename = file.type === "application/pdf" ? "document.pdf"
    : file.type === "image/png" ? "document.png"
    : file.type === "image/jpeg" ? "document.jpg"
    : file.name;
  form.set("file", file, normalizedFilename);

  const response = await fetch(OPENAI_FILES_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json() as OpenAiFileResponse;
  if (!response.ok || !payload.id) {
    throw Object.assign(new Error("Falha ao enviar arquivo para análise."), { status: response.status });
  }
  return payload.id;
}

async function deleteOpenAiFile(fileId: string, apiKey: string) {
  try {
    await fetch(`${OPENAI_FILES_URL}/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Best-effort cleanup. The definitive copy remains only in private Storage after confirmation.
  }
}

async function createOpenAiResponse({
  apiKey,
  fileId,
  image,
  fileName,
  expectedEmployeeName,
}: {
  apiKey: string;
  fileId: string;
  image: boolean;
  fileName: string;
  expectedEmployeeName?: string | null;
}) {
  const model = employeeDocumentAiConfiguration().model;
  const requestBody: Record<string, unknown> = {
    model,
    store: false,
    input: [
      {
        role: "user",
        content: [
          image ? { type: "input_image", file_id: fileId, detail: "auto" } : { type: "input_file", file_id: fileId },
          {
            type: "input_text",
            text: `${renderSystemPrompt("hr.employee-document-analysis", { expectedEmployeeName })}\n\nArquivo original: ${fileName}`,
          },
        ],
      },
    ],
    max_output_tokens: 1800,
    reasoning: { effort: "low" },
    text: {
      format: {
        type: "json_schema",
        name: "employee_document_analysis",
        strict: true,
        schema: EMPLOYEE_DOCUMENT_ANALYSIS_SCHEMA,
      },
    },
  };

  if (!model.toLowerCase().startsWith("gpt-5")) {
    requestBody.temperature = 0;
  }

  const response = await fetch(OPENAI_RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(40_000),
  });
  const payload = await response.json() as OpenAiResponse;
  if (!response.ok) {
    throw Object.assign(new Error("Falha ao analisar documento com OpenAI."), { status: response.status });
  }
  const inputTokens = typeof payload.usage?.input_tokens === "number" ? payload.usage.input_tokens : null;
  const outputTokens = typeof payload.usage?.output_tokens === "number" ? payload.usage.output_tokens : null;
  return { model, text: outputText(payload), inputTokens, outputTokens, estimatedCostUsd: estimateCostUsd(model, inputTokens, outputTokens) };
}

export function employeeDocumentAiConfiguration() {
  return {
    model: process.env.OPENAI_DOCUMENT_MODEL?.trim() || "gpt-5.6-terra",
    promptVersion: EMPLOYEE_DOCUMENT_PROMPT.version,
    schemaVersion: EMPLOYEE_DOCUMENT_PROMPT.schemaVersion!,
  };
}

function normalizeAiResult(raw: RawAiResult, response: { model: string; inputTokens: number | null; outputTokens: number | null; estimatedCostUsd: number | null }): AiEmployeeDocumentAnalysis {
  const config: EmployeeDocumentTypeConfig = employeeDocumentTypeConfigByCode(
    typeof raw.documentTypeCode === "string" ? raw.documentTypeCode : "UNKNOWN_DOCUMENT"
  );
  const matchStatus = raw.employeeMatchStatus === "MATCH" || raw.employeeMatchStatus === "POSSIBLE_MATCH" || raw.employeeMatchStatus === "MISMATCH"
    ? raw.employeeMatchStatus
    : "UNKNOWN";
  const legibility = raw.structure?.legibility === "GOOD" || raw.structure?.legibility === "POOR"
    ? raw.structure.legibility
    : "PARTIAL";

  return {
    provider: "openai",
    model: response.model,
    documentTypeCode: config.code,
    documentTypeConfidence: clampConfidence(raw.documentTypeConfidence, config.code === "UNKNOWN_DOCUMENT" ? 0.25 : 0.7),
    employeeMatchStatus: matchStatus,
    identifiedEmployeeName: typeof raw.identifiedEmployee?.name === "string" ? raw.identifiedEmployee.name.slice(0, 160) : null,
    extractedFields: raw.extractedFields && typeof raw.extractedFields === "object" && !Array.isArray(raw.extractedFields)
      ? raw.extractedFields as Record<string, unknown>
      : {},
    fieldConfidences: normalizedFieldConfidences(raw.fieldConfidences),
    structure: {
      legibility,
      multipleDocumentsDetected: raw.structure?.multipleDocumentsDetected === true,
      pageCount: typeof raw.structure?.pageCount === "number" ? raw.structure.pageCount : null,
    },
    issues: stringArray(raw.issues),
    warnings: stringArray(raw.warnings),
    inputTokens: response.inputTokens,
    outputTokens: response.outputTokens,
    estimatedCostUsd: response.estimatedCostUsd,
    promptVersion: EMPLOYEE_DOCUMENT_PROMPT.version,
    schemaVersion: EMPLOYEE_DOCUMENT_PROMPT.schemaVersion!,
  };
}

export async function analyzeEmployeeDocumentWithAi({
  file,
  expectedEmployeeName,
}: {
  file: File;
  expectedEmployeeName?: string | null;
}): Promise<AiEmployeeDocumentAnalysis> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return fallbackByFilename(file.name);

  let openAiFileId: string | null = null;
  const image = file.type === "image/jpeg" || file.type === "image/png";
  try {
    openAiFileId = await uploadFileToOpenAi(file, apiKey, image);
    const response = await createOpenAiResponse({
      apiKey,
      fileId: openAiFileId,
      image,
      fileName: file.name,
      expectedEmployeeName,
    });
    return normalizeAiResult(parseJsonObject(response.text), response);
  } catch (error) {
    // Só o status HTTP: a mensagem do provedor pode repetir conteúdo do documento.
    reportSystemError({
      error: new Error(`Análise documental indisponível (HTTP ${(error as { status?: number }).status ?? "sem resposta"}).`),
      source: "hr-document-ai",
      operation: "analyze",
      kind: "TRANSIENT_EXTERNAL",
      code: "HR_DOCUMENT_ANALYSIS_FAILED",
    });
    return fallbackByFilename(file.name);
  } finally {
    if (openAiFileId) await deleteOpenAiFile(openAiFileId, apiKey);
  }
}
