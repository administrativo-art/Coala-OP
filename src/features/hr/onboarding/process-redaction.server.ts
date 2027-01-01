import { resolveAccountantFormText } from '@/features/hr/accountant/reviewed-form-data';
import { accountantGenerationBlockers } from '@/features/hr/accountant/workflow';
import { onboardingCtpsMissing } from '@/lib/hr/onboarding-ctps';
import { DOCUMENT_ANALYSIS_UNAVAILABLE } from '@/lib/hr/employee-document-options';
import type { assertFormalizationAccess } from '@/features/hr/lib/server-access';
import { canViewOnboardingCpf, hasFormalizationPermission } from '@/lib/hr-formalization-permissions';

type FormalizationAccess = NonNullable<Awaited<ReturnType<typeof assertFormalizationAccess>>>;

function numberValue(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function omitAsoRequestCpf<T extends Record<string, unknown>>(validation: T) {
  const redacted = { ...validation };
  delete redacted.candidateCpf;
  return redacted;
}

export function omitAsoWorkflowCpf(workflow: Record<string, unknown>) {
  const validation = workflow.requestValidation;
  if (!validation || typeof validation !== 'object' || Array.isArray(validation)) return workflow;
  return { ...workflow, requestValidation: omitAsoRequestCpf(validation as Record<string, unknown>) };
}

export function redactOnboardingProcess(
  process: Record<string, unknown>,
  access: FormalizationAccess,
) {
  const result = structuredClone(process) as Record<string, unknown>;
  if (result.documentDiscard) result.status = "cancelled";
  delete result.documentDiscardProgress;
  delete result.documentDiscardLease;
  delete result.documentDiscardRevision;
  const allowed = (action: Parameters<typeof hasFormalizationPermission>[1]) =>
    hasFormalizationPermission(access.permissions, action, access.isDefaultAdmin);
  const canGenerateAccountantForm = result.employmentRelationshipType !== 'pj' && allowed('accountant.manage');
  const canViewDocuments = allowed('documents.view');
  const canViewCpf = canViewOnboardingCpf(access.permissions, access.isDefaultAdmin);
  if (canGenerateAccountantForm) {
    result.accountantGenerationBlockers = [
      ...(!canViewCpf ? ['permissão para consultar dados sensíveis do formulário'] : []),
      ...accountantGenerationBlockers(result, canViewDocuments),
    ];
  }
  const accountantWorkflow = result.accountantWorkflow && typeof result.accountantWorkflow === 'object' && !Array.isArray(result.accountantWorkflow)
    ? result.accountantWorkflow as Record<string, unknown>
    : null;
  const accountantFormData = accountantWorkflow?.formData && typeof accountantWorkflow.formData === 'object' && !Array.isArray(accountantWorkflow.formData)
    ? accountantWorkflow.formData as Record<string, unknown>
    : null;
  const configuredSalary = numberValue(result.monthlySalary) ?? numberValue(accountantFormData?.monthlySalary);
  result.monthlySalaryConfigured = configuredSalary !== null && configuredSalary > 0;

  if (!allowed('aso.view')) delete result.asoWorkflow;
  if (!allowed('accountant.view')) delete result.accountantWorkflow;
  if (!allowed('consents.view')) {
    delete result.consentimento_imagem_voz;
    delete result.publicPrivacyAcceptance;
  }
  // Quem tem o link age como a pessoa: o de pessoa física segue só por e-mail.
  result.ctpsMissing = onboardingCtpsMissing(result);
  result.hasPublicLink = typeof result.publicToken === 'string' && result.publicToken.length > 0;
  if (result.employmentRelationshipType !== 'pj') delete result.publicToken;
  if (!allowed('onboarding.manage')) {
    delete result.publicToken;
    delete result.publicTokenExtendedBy;
  }
  if (!canViewDocuments) {
    const effectiveMaritalStatus = canGenerateAccountantForm ? resolveAccountantFormText(result).maritalStatus : '';
    // A cópia legada não identifica sua origem e pode sobreviver à troca ou retirada do documento.
    if (accountantFormData) delete accountantFormData.maritalStatus;
    const answers = result.publicFormAnswers as { maritalStatus?: unknown } | undefined;
    if (effectiveMaritalStatus && effectiveMaritalStatus !== answers?.maritalStatus) {
      result.accountantHiddenMaritalStatusReady = true;
    }
  }
  if (Array.isArray(result.documents) || !canViewDocuments) {
    const documents = Array.isArray(result.documents) ? result.documents : [];
    result.documents = documents.map(entry => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const document = { ...(entry as Record<string, unknown>) };
      if (canViewDocuments) {
        const analysis = document.aiAnalysis;
        if (analysis && typeof analysis === 'object'
          && (Reflect.get(analysis, 'status') === 'fallback' || Reflect.get(analysis, 'provider') === 'local_fallback')) {
          document.aiAnalysis = {
            ...analysis, issues: [DOCUMENT_ANALYSIS_UNAVAILABLE], warnings: [], documentTypeConfidence: null,
          };
        }
        return document;
      }
      delete document.fileUrl;
      delete document.filePath;
      delete document.storagePath;
      delete document.hashSha256;
      delete document.fileHashSha256;
      delete document.extractedFields;
      delete document.fieldConfidences;
      delete document.confirmedExtractedFields;
      delete document.correctedExtractedFields;
      delete document.aiAnalysis;
      delete document.personNote;
      return document;
    });
  }
  const answers = result.publicFormAnswers && typeof result.publicFormAnswers === 'object' && !Array.isArray(result.publicFormAnswers)
    ? result.publicFormAnswers as Record<string, unknown>
    : null;
  if (!allowed('sensitiveData.view')) {
    result.sensitiveHidden = true;
    if (canGenerateAccountantForm) {
      result.accountantEmployeeCpfReady = Boolean(resolveAccountantFormText(result).employeeCpf);
    }
    // Justificativa livre pode citar o próprio dado.
    if (Array.isArray(result.fieldCorrections)) {
      result.fieldCorrections = result.fieldCorrections.map(entry => ({ ...(entry as Record<string, unknown>), note: null }));
    }
    if (Array.isArray(result.documents)) {
      result.documents = result.documents.map(entry => ({ ...(entry as Record<string, unknown>), personNote: null }));
    }
    delete result.monthlySalary;
    if (accountantFormData) delete accountantFormData.monthlySalary;
    if (answers) {
      for (const key of ['rg', 'identityNumber', 'bankName', 'bankAgency', 'bankAccount', 'pixKey', 'ctpsNumber', 'ctpsSeries']) delete answers[key];
    }
  }
  if (!canViewCpf) {
    if (accountantFormData) delete accountantFormData.employeeCpf;
    if (answers) {
      delete answers.cpf;
      delete answers.representativeCpf;
      if (Array.isArray(answers.children)) {
        for (const child of answers.children) {
          if (child && typeof child === 'object' && !Array.isArray(child)) delete (child as Record<string, unknown>).cpf;
        }
      }
    }
    const aso = result.asoWorkflow;
    if (aso && typeof aso === 'object' && !Array.isArray(aso)) {
      result.asoWorkflow = omitAsoWorkflowCpf(aso as Record<string, unknown>);
    }
  }
  return result;
}
