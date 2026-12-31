import { invalidateAccountantFormVersion } from '@/features/hr/accountant/form-version';
import { releaseCopiedAnswers } from '@/features/hr/accountant/person-data';
import { accountantSendInProgress } from '@/features/hr/accountant/send-reservation';
import { ONBOARDING_REJECTION_REASONS } from '@/lib/hr/employee-document-options';
import { onboardingDocumentsToReturn } from '@/lib/hr/onboarding-public-link';
import type { OnboardingDocument } from '@/types';

type AccountantProcess = Parameters<typeof onboardingDocumentsToReturn>[0] & {
  accountantWorkflow?: unknown;
  accountantTokenHash?: unknown;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** O pacote já saiu para o contador: o registro do envio vale mais que o status, que volta ao corrigir o formulário. */
export function accountantPackageSent(process: Pick<AccountantProcess, 'accountantWorkflow' | 'accountantTokenHash'>) {
  return Boolean(process.accountantTokenHash) || Boolean(record(record(process.accountantWorkflow).email).sentAt);
}

/**
 * Devolver um documento na etapa do contador volta o processo para a conferência, onde ficam a devolução,
 * o reenvio e a aprovação. Aprovado o documento, o processo retorna ao contador sozinho.
 */
export function planAccountantDocumentReturn(
  process: AccountantProcess,
  input: { documentId: string; reason: string; personNote: string; now: string },
): { ok: false; error: string; status: 400 | 404 | 409 } | {
  ok: true;
  documents: OnboardingDocument[];
  stage: { currentStage: 'document_review'; currentStageStartedAt: string; status: 'reviewing_documents' };
  accountantWorkflow: Record<string, unknown>;
} {
  if (process.currentStage !== 'accountant') {
    return { ok: false, status: 409, error: 'O processo não está mais na etapa do contador.' };
  }
  if (accountantPackageSent(process)) {
    return { ok: false, status: 409, error: 'O pacote já foi enviado ao contador. Não é mais possível devolver documento por aqui.' };
  }
  if (accountantSendInProgress(process.accountantWorkflow, Date.parse(input.now))) {
    return { ok: false, status: 409, error: 'O pacote está sendo enviado ao contador agora. Atualize a tela em instantes.' };
  }
  if (!ONBOARDING_REJECTION_REASONS.includes(input.reason)) {
    return { ok: false, status: 400, error: 'Escolha o motivo da devolução.' };
  }
  const documents = Array.isArray(process.documents) ? process.documents as OnboardingDocument[] : [];
  const rejected = documents.map(document => document.id === input.documentId
    ? {
        ...document,
        status: 'rejected' as const,
        note: input.reason,
        personNote: input.personNote || null,
        updatedAt: input.now,
        receivedAt: document.receivedAt ?? input.now,
        approvedAt: null,
        accountantReturnedAt: input.now,
      }
    : document);
  // Só volta o que a devolução consegue pedir à pessoa (ASO e formulário do contador ficam de fora).
  const returnable = onboardingDocumentsToReturn({ ...process, currentStage: 'document_review', documents: rejected });
  if (!returnable.some(document => document.id === input.documentId)) {
    return { ok: false, status: 404, error: 'Este documento não pode ser devolvido à pessoa.' };
  }
  const workflow = invalidateAccountantFormVersion(process.accountantWorkflow, 'candidate_document_returned', input.now);
  return {
    ok: true,
    documents: rejected,
    stage: { currentStage: 'document_review', currentStageStartedAt: input.now, status: 'reviewing_documents' },
    accountantWorkflow: {
      ...workflow,
      ...(record(workflow).formData ? { formData: releaseCopiedAnswers(record(workflow).formData, (process as { publicFormAnswers?: unknown }).publicFormAnswers) } : {}),
      documentSelection: null,
      updatedAt: input.now,
    },
  };
}
