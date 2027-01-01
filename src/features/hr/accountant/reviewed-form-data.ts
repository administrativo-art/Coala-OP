import { maritalStatusIsInformed } from '@/features/hr/onboarding/marital-status';
import { CnpjValidator } from '@/lib/company/cnpj-validator';

export const REVIEWED_FORM_FIELDS = [
  ['companyName', 'Empresa contratante', 180],
  ['employerCnpj', 'CNPJ da empresa', 30],
  ['employeeName', 'Nome da candidata', 180],
  ['maritalStatus', 'Estado civil', 80],
  ['employeeCpf', 'CPF da candidata', 30],
  ['educationLevel', 'Escolaridade', 120],
  ['jobFunction', 'Função', 180],
  ['probationContract', 'Contrato de experiência', 120],
  ['weeklyRest', 'Descanso semanal', 120],
  ['workSchedule', 'Jornada de trabalho', 400],
] as const;

type ReviewedFormField = typeof REVIEWED_FORM_FIELDS[number];
export type AccountantFormTextField = ReviewedFormField[0];
export type AccountantFormText = Record<AccountantFormTextField, string>;

function text(value: unknown) { return typeof value === 'string' ? value.trim() : ''; }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function informed(value: unknown) {
  const cleaned = text(value);
  return /^(empresa não informada|não informad[oa])$/i.test(cleaned) ? '' : cleaned;
}

function normalizeField([key, label, max]: ReviewedFormField, value: unknown) {
  const normalized = informed(value).slice(0, max);
  if (!normalized) return { error: `Preencha o campo “${label}”.`, value: '' };
  if (key === 'employerCnpj' && !CnpjValidator.validate(CnpjValidator.clean(normalized)).valid) {
    return { error: 'Informe um CNPJ válido para a empresa contratante.', value: '' };
  }
  return { error: null, value: key === 'employerCnpj' ? CnpjValidator.clean(normalized) : normalized };
}

function approvedAccountantDocumentMaritalStatus(documents: unknown) {
  if (!Array.isArray(documents)) return '';
  for (const document of documents) {
    const row = record(document);
    const status = informed(record(row.extractedFields).maritalStatus);
    if (row.status === 'approved' && maritalStatusIsInformed(status)) return status;
  }
  return '';
}

export function accountantMaritalStatusUsesDocument(process: object, value: unknown) {
  const onboarding = record(process);
  const status = informed(value);
  return Boolean(status && status !== informed(record(onboarding.publicFormAnswers).maritalStatus)
    && status === approvedAccountantDocumentMaritalStatus(onboarding.documents));
}

export function accountantMaritalStatusNeedsDocumentReview(process: Record<string, unknown>) {
  const saved = record(record(process.accountantWorkflow).formData);
  const storedStatus = informed(saved.maritalStatus);
  const publicStatus = informed(record(process.publicFormAnswers).maritalStatus);
  return Boolean(storedStatus && storedStatus !== publicStatus && !accountantMaritalStatusUsesDocument(process, storedStatus));
}

export function resolveAccountantFormText(process: object | null, sources: { jobFunction?: object; role?: object } = {}): AccountantFormText {
  const onboarding = record(process);
  const saved = record(record(onboarding.accountantWorkflow).formData);
  const answers = record(onboarding.publicFormAnswers);
  const probation = record(onboarding.probationV2);
  const schedule = record(probation.schedule);
  const periodDays = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
  const firstPeriod = periodDays(record(probation.config).firstPeriodDays) ?? periodDays(record(schedule.firstPeriod).days);
  const secondPeriod = periodDays(record(probation.config).secondPeriodDays) ?? periodDays(record(schedule.secondPeriod).days);
  const defaults: Record<AccountantFormTextField, unknown[]> = {
    companyName: [onboarding.employerUnitName, onboarding.unitName],
    employerCnpj: [onboarding.employerCnpj],
    employeeName: [answers.fullName, onboarding.candidateName],
    maritalStatus: [answers.maritalStatus, approvedAccountantDocumentMaritalStatus(onboarding.documents)],
    employeeCpf: [answers.cpf],
    educationLevel: [answers.educationLevel],
    jobFunction: [onboarding.functionName, onboarding.jobRoleName],
    probationContract: [firstPeriod && (secondPeriod ? `${firstPeriod} dias + ${secondPeriod} dias` : `${firstPeriod} dias`)],
    weeklyRest: [onboarding.weeklyRest, 'Conforme escala'],
    workSchedule: [record(sources.jobFunction).workSchedule, record(sources.role).workSchedule, onboarding.shiftDefinitionName],
  };
  return Object.fromEntries(REVIEWED_FORM_FIELDS.map(([key, , max]) => [
    key,
    ([saved[key], ...defaults[key]].map(informed).find(Boolean) ?? '').slice(0, max),
  ])) as AccountantFormText;
}

export function missingAccountantGenerationFields(input: {
  form: AccountantFormText;
  admissionDate: unknown;
  salaryReady: boolean;
  hiddenCpfReady?: boolean;
  documentMaritalStatusReady?: boolean;
}) {
  const missing = REVIEWED_FORM_FIELDS.filter(field => {
    const [key] = field;
    if (key === 'maritalStatus' && input.documentMaritalStatusReady) return false;
    return key === 'employeeCpf' && input.hiddenCpfReady !== undefined
      ? !input.hiddenCpfReady
      : Boolean(normalizeField(field, input.form[key]).error);
  }).map(([, label]): string => label);
  if (!text(input.admissionDate)) missing.push('Data de admissão');
  if (!input.salaryReady) missing.push('Remuneração mensal');
  return missing;
}

/**
 * Só os dados enviados são conferidos: cada um é corrigido sozinho, mesmo que outro ainda falte.
 */
export function parseReviewedFormData(value: unknown): { error: string; data: null } | { error: null; data: Record<string, string> } {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const data: Record<string, string> = {};
  for (const field of REVIEWED_FORM_FIELDS) {
    const [key] = field;
    if (source[key] === undefined) continue;
    const normalized = normalizeField(field, source[key]);
    if (normalized.error) return { error: normalized.error, data: null };
    data[key] = normalized.value;
  }
  if (!Object.keys(data).length) return { error: 'Não há dado para salvar.', data: null };
  return { error: null, data };
}
