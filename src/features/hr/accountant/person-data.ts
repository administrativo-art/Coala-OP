import { accountantSendInProgress } from '@/features/hr/accountant/send-reservation';
import { ONBOARDING_MARITAL_STATUSES } from '@/features/hr/onboarding/marital-status';
import { isValidCpf } from '@/lib/hr/employee-document-match';
import { readFieldCorrections } from '@/lib/hr/onboarding-field-corrections';

/** Dados do formulário do contador que são da própria pessoa: corrigidos aqui, mudam o cadastro. */
export const PERSON_FORM_FIELDS = {
  employeeName: 'fullName',
  employeeCpf: 'cpf',
  maritalStatus: 'maritalStatus',
} as const;

export type PersonFormField = keyof typeof PERSON_FORM_FIELDS;

export function isPersonFormField(key: string): key is PersonFormField {
  return Object.prototype.hasOwnProperty.call(PERSON_FORM_FIELDS, key);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

/** Nome corrigido só em maiúsculas também é correção; no CPF, a pontuação não conta. */
function comparable(key: string, value: unknown) {
  return key === 'employeeCpf' ? text(value).replace(/\D/g, '') : text(value);
}

const ANSWER_COPIES = [...Object.entries(PERSON_FORM_FIELDS), ['educationLevel', 'educationLevel']];

/**
 * O formulário guarda cópias das respostas da pessoa, que venceriam uma correção posterior.
 * O que é cópia é limpo (volta a ler a resposta); o que o RH escreveu diferente fica.
 */
export function releaseCopiedAnswers(formData: unknown, answers: unknown) {
  const stored = record(formData);
  const source = record(answers);
  const released = ANSWER_COPIES.filter(([key, answerKey]) => {
    const value = comparable(key, stored[key]);
    return value && value === comparable(key, source[answerKey]);
  });
  // O Firestore mescla mapas: omitir a chave não apaga, por isso vai null.
  return { ...stored, ...Object.fromEntries(released.map(([key]) => [key, null])) };
}

type Correction =
  | { ok: false; status: 400 | 409; error: string }
  | {
      ok: true;
      /** Campos do formulário que de fato mudaram. */
      changedFields: PersonFormField[];
      /** Chaves das respostas da pessoa que mudam; vazio quando só o formulário muda. */
      cadastroFields: string[];
      formData: Partial<Record<PersonFormField, string | null>>;
      update: Record<string, unknown>;
    };

/** O que a correção dos dados da pessoa, feita na etapa do contador, grava no processo. */
export function planAccountantPersonCorrection(
  process: Record<string, unknown>,
  data: Record<string, string>,
  now = Date.now(),
): Correction {
  const workflow = record(process.accountantWorkflow);
  if (process.status === 'cancelled' || process.status === 'completed') {
    return { ok: false, status: 409, error: 'A integração já foi encerrada. Os dados não podem mais mudar por aqui.' };
  }
  // O e-mail em andamento leva o formulário antigo: nenhum dado muda até ele sair.
  if (accountantSendInProgress(workflow, now)) {
    return { ok: false, status: 409, error: 'O envio ao contador está em andamento. Aguarde terminar antes de corrigir.' };
  }
  const stored = record(workflow.formData);
  const hasAnswers = Boolean(process.publicFormAnswers);
  const answers = record(process.publicFormAnswers);
  const changedFields: PersonFormField[] = [];
  const formData: Partial<Record<PersonFormField, string | null>> = {};
  const nextAnswers: Record<string, string> = {};

  for (const [key, answerKey] of Object.entries(PERSON_FORM_FIELDS) as [PersonFormField, string][]) {
    const value = text(data[key]);
    if (!value) continue;
    const effective = text(stored[key]) || text(answers[answerKey]) || (key === 'employeeName' ? text(process.candidateName) : '');
    const changesCadastro = hasAnswers && comparable(key, value) !== comparable(key, answers[answerKey]);
    if (!changesCadastro && comparable(key, value) === comparable(key, effective)) continue;
    changedFields.push(key);
    // Com cadastro, a resposta é a única fonte: o formulário não guarda cópia.
    formData[key] = hasAnswers ? null : value;
    if (!changesCadastro) continue;
    if (key === 'employeeName' && value.length > 120) return { ok: false, status: 400, error: 'O nome pode ter até 120 caracteres.' };
    if (key === 'employeeCpf' && !isValidCpf(value)) return { ok: false, status: 400, error: 'Informe um CPF válido.' };
    if (key === 'maritalStatus' && !(ONBOARDING_MARITAL_STATUSES as readonly string[]).includes(value)) {
      return { ok: false, status: 400, error: 'Escolha o estado civil na lista.' };
    }
    nextAnswers[answerKey] = key === 'employeeCpf' ? value.replace(/\D/g, '') : value;
  }

  const cadastroFields = Object.keys(nextAnswers);
  if (!changedFields.length) return { ok: true, changedFields, cadastroFields, formData, update: {} };

  if (process.currentStage !== 'accountant') return { ok: false, status: 409, error: 'O processo não está mais na etapa do contador.' };
  if (record(workflow.registryDocument).status === 'approved') {
    return { ok: false, status: 409, error: 'A Ficha de Registro já foi aprovada. Os dados não podem mais mudar por aqui.' };
  }
  if (!cadastroFields.length) return { ok: true, changedFields, cadastroFields, formData, update: {} };

  // Depois que a conta existe, o cadastro vive em outro banco e não é alterado por aqui.
  if (text(process.collaboratorUserId) || text(record(process.personProvisioning).uid)) {
    return { ok: false, status: 409, error: 'A pessoa já tem conta no sistema. Corrija pelo cadastro do colaborador.' };
  }
  const identity = cadastroFields.some(field => field === 'fullName' || field === 'cpf');
  // Com a correção liberada, a pessoa reenvia o formulário inteiro e sobrescreveria qualquer um destes campos.
  if (record(process.identityCorrection).status === 'authorized'
    || readFieldCorrections(process).some(entry => cadastroFields.includes(entry.id))) {
    return { ok: false, status: 409, error: 'Há uma correção deste dado aberta com a pessoa. Conclua-a antes de alterar.' };
  }

  const aso = record(process.asoWorkflow);
  const guideOutdated = identity && Boolean(text(aso.latestGuideId)) && !text(record(aso.candidateNotification).sentAt)
    && record(aso.asoDocument).status !== 'approved';
  return {
    ok: true,
    changedFields,
    cadastroFields,
    formData,
    update: {
      publicFormAnswers: nextAnswers,
      publicFormRevision: (Number(process.publicFormRevision) || 1) + 1,
      ...(nextAnswers.fullName ? { candidateName: nextAnswers.fullName } : {}),
      ...(guideOutdated ? { asoWorkflow: { latestGuideRequiresRegeneration: true } } : {}),
    },
  };
}
