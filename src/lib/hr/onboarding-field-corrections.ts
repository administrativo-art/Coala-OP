/**
 * Campos do formulário público que o RH pode devolver um a um. Módulo puro: a tela do RH,
 * as rotas, o e-mail e a página da pessoa leem daqui.
 */
import { ONBOARDING_MARITAL_STATUSES } from "@/features/hr/onboarding/marital-status";
import { CTPS_MAX_LENGTH, onboardingCtpsRequired } from "@/lib/hr/onboarding-ctps";

export const ONBOARDING_FIELD_REASONS = [
  "Diferente do documento enviado",
  "Informação incompleta",
  "Informação incorreta",
  "Campo em branco",
] as const;

export const ONBOARDING_FIELD_NOTE_MAX = 300;

export const ONBOARDING_SHIRT_SIZES = ["PP", "P", "M", "G", "GG", "XG"] as const;
export const ONBOARDING_SHOE_SIZES = ["33", "34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "45"] as const;
export const ONBOARDING_FOOD_RESTRICTIONS = ["Leite e derivados", "Trigo ou glúten", "Ovos", "Soja", "Amendoim", "Castanhas ou outras oleaginosas", "Corantes ou aromatizantes", "Outro ingrediente"] as const;
export const ONBOARDING_FOOD_ACTIVITY_EFFECTS = ["Apenas a ingestão ou degustação", "O contato ou a manipulação", "Ambos", "Preciso de avaliação pelo serviço de saúde ocupacional"] as const;
export const ONBOARDING_EMERGENCY_RELATIONS = ["Mãe/Pai", "Cônjuge", "Filho(a)", "Irmão/Irmã", "Parente", "Amigo(a)", "Outro"] as const;
export const ONBOARDING_EDUCATION_LEVELS = ["Fundamental incompleto", "Fundamental completo", "Médio incompleto", "Médio completo", "Superior incompleto", "Superior completo"] as const;

export type CorrectionInput = {
  key: string;
  label: string;
  type: "text" | "cpf" | "date" | "select" | "multi" | "tel" | "textarea" | "checkbox";
  options?: ReadonlyArray<{ value: string; label: string }>;
  maxLength?: number;
  optional?: boolean;
  /** Acompanha o campo no preenchimento, mas não aparece na leitura. */
  extra?: boolean;
};

export type CorrectionField = {
  id: string;
  label: string;
  /** Posição do filho (começa em 1); null é a própria pessoa. */
  child: number | null;
  inputs: CorrectionInput[];
};

export type FieldCorrectionStatus = "marked" | "requested" | "answered";

export type FieldCorrection = {
  id: string;
  reason: string | null;
  /** Texto do RH que a pessoa lê. */
  note: string | null;
  status: FieldCorrectionStatus;
  markedAt: string | null;
  markedBy: string | null;
  requestedAt?: string | null;
  answeredAt?: string | null;
};

type Answers = Record<string, unknown>;

const record = (value: unknown): Answers =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Answers : {};

const same = (values: ReadonlyArray<string>) => values.map(value => ({ value, label: value }));
const YES_NO = [{ value: "yes", label: "Sim" }, { value: "no", label: "Não" }] as const;

const one = (id: string, label: string, input: Omit<CorrectionInput, "key" | "label"> & { key?: string }): CorrectionField =>
  ({ id, label, child: null, inputs: [{ ...input, key: input.key ?? id, label }] });

export function onboardingCorrectionFields(answers: unknown, employmentRelationshipType?: unknown): CorrectionField[] {
  const data = record(answers);
  const fields: CorrectionField[] = [
    one("fullName", "Nome completo", { type: "text", maxLength: 120 }),
    one("cpf", "CPF", { type: "cpf", maxLength: 14 }),
    one("maritalStatus", "Estado civil", { type: "select", options: same(ONBOARDING_MARITAL_STATUSES) }),
    { id: "identification", label: "Identificação e CNH", child: null, inputs: [
      { key: "identityDocumentType", label: "Documento de identificação", type: "select", options: [{ value: "identity", label: "RG / CIN" }, { value: "cnh", label: "CNH" }] },
      { key: "hasCnh", label: "Possui CNH?", type: "select", options: YES_NO },
    ] },
    one("wantsTransportVoucher", "Deseja vale-transporte?", { type: "select", options: YES_NO }),
    one("pix", "Chave PIX", { key: "pixKey", type: "text", maxLength: 120 }),
    ...(onboardingCtpsRequired(employmentRelationshipType) ? [{
      id: "ctps", label: "Carteira de Trabalho", child: null, inputs: [
        { key: "ctpsNumber", label: "Número", type: "text" as const, maxLength: CTPS_MAX_LENGTH },
        { key: "ctpsSeries", label: "Série", type: "text" as const, maxLength: CTPS_MAX_LENGTH },
      ],
    }] : []),
    { id: "uniform", label: "Uniforme", child: null, inputs: [
      { key: "uniformShirtSize", label: "Camisa", type: "select", options: same(ONBOARDING_SHIRT_SIZES) },
      { key: "uniformPantsSize", label: "Calça", type: "select", options: same(ONBOARDING_SHIRT_SIZES) },
      { key: "uniformShoeSize", label: "Calçado", type: "select", options: same(ONBOARDING_SHOE_SIZES) },
    ] },
    { id: "food", label: "Alergia ou restrição alimentar", child: null, inputs: [
      { key: "hasFoodRestriction", label: "Possui alergia ou restrição?", type: "select", options: YES_NO },
      { key: "foodRestrictions", label: "Quais?", type: "multi", options: same(ONBOARDING_FOOD_RESTRICTIONS), optional: true },
      { key: "foodRestrictionOther", label: "Outro ingrediente", type: "text", maxLength: 160, optional: true },
      { key: "foodRestrictionActivityEffects", label: "O que afeta você?", type: "multi", options: same(ONBOARDING_FOOD_ACTIVITY_EFFECTS), optional: true },
    ] },
    { id: "emergency", label: "Contato de emergência", child: null, inputs: [
      { key: "emergencyName", label: "Nome", type: "text", maxLength: 120 },
      { key: "emergencyPhone", label: "Celular com DDD", type: "tel", maxLength: 15 },
      { key: "emergencyRelation", label: "Grau de parentesco", type: "select", options: same(ONBOARDING_EMERGENCY_RELATIONS) },
    ] },
    { id: "education", label: "Escolaridade", child: null, inputs: [
      { key: "educationLevel", label: "Nível", type: "select", options: same(ONBOARDING_EDUCATION_LEVELS) },
      { key: "educationCourse", label: "Curso", type: "text", maxLength: 120, optional: true },
      { key: "educationInstitution", label: "Instituição", type: "text", maxLength: 160, optional: true },
      { key: "educationEndDate", label: "Conclusão", type: "date", optional: true },
    ] },
    one("notes", "Observações", { type: "textarea", maxLength: 1000, optional: true }),
  ];

  const children = Array.isArray(data.children) ? data.children : [];
  children.forEach((_, index) => {
    const position = index + 1;
    const child = (key: string, label: string, input: Omit<CorrectionInput, "key" | "label">): CorrectionField =>
      ({ id: `child_${position}_${key}`, label: `${label} · Filho ${position}`, child: position, inputs: [{ ...input, key, label }] });
    fields.push(
      child("name", "Nome", { type: "text", maxLength: 120 }),
      child("birthDate", "Nascimento", { type: "date" }),
      child("cpf", "CPF", { type: "cpf", maxLength: 14, optional: true }),
      { id: `child_${position}_incomeTaxDependent`, label: `Dependente no IR · Filho ${position}`, child: position, inputs: [
        { key: "incomeTaxDependent", label: "Dependente no IR", type: "checkbox", optional: true },
        { key: "cpf", label: "CPF do filho (obrigatório para o IR)", type: "cpf", maxLength: 14, optional: true, extra: true },
      ] },
    );
  });
  return fields;
}

/**
 * Formulário inteiro reenviado (reabertura de nome/CPF): o que era da própria pessoa volta para
 * conferência; marcação de filho cai, porque a posição dos filhos pode ter mudado.
 */
export function correctionsAfterFullSubmission(process: { fieldCorrections?: unknown }, now: string): FieldCorrection[] {
  return readFieldCorrections(process)
    .filter(entry => !entry.id.startsWith("child_"))
    .map(entry => ({ ...entry, status: "answered", answeredAt: now }));
}

/** Valor de um controle de texto. */
export function fieldCorrectionInputValue(value: unknown) {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

export function correctionFieldValues(field: CorrectionField, answers: unknown): Answers {
  const data = record(answers);
  const source = field.child === null ? data : record(Array.isArray(data.children) ? data.children[field.child - 1] : null);
  return Object.fromEntries(field.inputs.map(input => [input.key, source[input.key]]));
}

function formatInput(input: CorrectionInput, value: unknown): string {
  if (input.type === "checkbox") return value === true ? "Sim" : "Não";
  if (Array.isArray(value)) return value.map(String).join(", ");
  const text = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  if (!text) return "";
  if (input.type === "date") {
    const [year, month, day] = text.slice(0, 10).split("-");
    return day ? `${day}/${month}/${year}` : text;
  }
  return input.options?.find(option => option.value === text)?.label ?? text;
}

/** Valor para leitura. Vazio quando nada foi preenchido. */
export function formatCorrectionField(field: CorrectionField, answers: unknown): string {
  const values = correctionFieldValues(field, answers);
  return field.inputs.filter(input => !input.extra).map(input => formatInput(input, values[input.key])).filter(Boolean).join(" · ");
}

export function readFieldCorrections(process: { fieldCorrections?: unknown }): FieldCorrection[] {
  if (!Array.isArray(process.fieldCorrections)) return [];
  return process.fieldCorrections.filter((entry): entry is FieldCorrection => {
    const value = record(entry);
    return typeof value.id === "string" && ["marked", "requested", "answered"].includes(String(value.status));
  });
}

/** Enquanto houver campo marcado, pedido ou respondido sem conferência, o processo não segue. */
export function onboardingFieldCorrectionsPending(process: { fieldCorrections?: unknown; currentStage?: unknown }) {
  const inReview = !process.currentStage || process.currentStage === "documents" || process.currentStage === "document_review";
  return inReview && readFieldCorrections(process).length > 0;
}

export function upsertFieldCorrection(
  entries: FieldCorrection[],
  input: { id: string; reason: string | null; note: string | null; actorId: string; now: string },
): FieldCorrection[] {
  const previous = entries.find(entry => entry.id === input.id);
  const entry: FieldCorrection = {
    id: input.id,
    reason: input.reason,
    note: input.note,
    // Pedido já enviado continua pedido; só muda o motivo que a pessoa lê.
    status: previous?.status === "requested" ? "requested" : "marked",
    markedAt: input.now,
    markedBy: input.actorId,
    requestedAt: previous?.status === "requested" ? previous.requestedAt ?? null : null,
    answeredAt: null,
  };
  return [...entries.filter(item => item.id !== input.id), entry];
}

export function fieldCorrectionReason(entry: Pick<FieldCorrection, "reason" | "note">) {
  return entry.note?.trim() || entry.reason || "Confira e envie novamente.";
}

/** Campos que a devolução atual pede à pessoa. */
export function requestedCorrectionFields(process: { fieldCorrections?: unknown; publicFormAnswers?: unknown; employmentRelationshipType?: unknown }) {
  const byId = new Map(onboardingCorrectionFields(process.publicFormAnswers, process.employmentRelationshipType).map(field => [field.id, field]));
  const requested = readFieldCorrections(process).flatMap(entry => {
    const field = byId.get(entry.id);
    return entry.status === "requested" && field ? [{ field, entry }] : [];
  });
  // Com o CPF do filho pedido à parte, ele não se repete no campo do IR.
  const ids = new Set(requested.map(item => item.field.id));
  return requested.map(item => item.field.child !== null && ids.has(`child_${item.field.child}_cpf`) && item.field.id.endsWith("_incomeTaxDependent")
    ? { ...item, field: { ...item.field, inputs: item.field.inputs.filter(input => !input.extra) } }
    : item);
}

/** Junta às respostas só as chaves dos campos pedidos; o resto continua como a pessoa enviou. */
export function mergeCorrectionValues(answers: unknown, fields: CorrectionField[], submitted: unknown): Answers {
  const next: Answers = { ...record(answers) };
  const children = Array.isArray(next.children) ? next.children.map(child => ({ ...record(child) })) : [];
  const values = record(submitted);
  for (const field of fields) {
    const given = record(values[field.id]);
    const target = field.child === null ? next : children[field.child - 1];
    if (!target) continue;
    for (const input of field.inputs) {
      if (Object.hasOwn(given, input.key)) target[input.key] = given[input.key];
    }
  }
  if (children.length) next.children = children;
  return next;
}

/** Valida as respostas já saneadas. Devolve a primeira falta, em texto para a pessoa. */
export function correctionValuesError(fields: CorrectionField[], answers: unknown): string | null {
  const data = record(answers);
  for (const field of fields) {
    const values = correctionFieldValues(field, data);
    for (const input of field.inputs) {
      if (input.optional) continue;
      const text = String(values[input.key] ?? "").trim();
      if (!text) return `Preencha: ${field.label}.`;
      if (input.type === "cpf" && text.replace(/\D/g, "").length !== 11) return `${field.label}: informe os 11 dígitos.`;
      if (input.type === "tel" && text.replace(/\D/g, "").length < 10) return `${field.label}: informe o celular com DDD.`;
    }
    if (field.id === "identification" && values.identityDocumentType === "cnh" && values.hasCnh !== "yes") {
      return "Para usar a CNH como identificação, marque que possui CNH.";
    }
    if (field.id === "food" && values.hasFoodRestriction === "yes" && !(Array.isArray(values.foodRestrictions) && values.foodRestrictions.length)) {
      return "Informe quais alergias ou restrições alimentares.";
    }
    if (field.id === "education" && String(values.educationLevel ?? "").startsWith("Superior") && !String(values.educationCourse ?? "").trim()) {
      return "Informe o curso da formação superior.";
    }
  }
  const children = Array.isArray(data.children) ? data.children.map(record) : [];
  if (fields.some(field => field.child !== null) && children.some(child => child.incomeTaxDependent === true
    && (!child.name || !child.birthDate || String(child.cpf ?? "").replace(/\D/g, "").length !== 11))) {
    return "Informe nome, nascimento e CPF dos filhos declarados para imposto de renda.";
  }
  return null;
}
