import { createHash, randomBytes } from 'node:crypto';

import {
  applicableOnboardingDocuments,
  isOnboardingDocumentRequired,
  presentOnboardingDocumentForAnswers,
} from '@/features/hr/onboarding/document-applicability';
import type { OnboardingDocument } from '@/types';
import { isAutomaticAccountantDocument } from '@/features/hr/accountant/document-selection';
import { accountantMaritalStatusNeedsDocumentReview } from '@/features/hr/accountant/reviewed-form-data';
import { onboardingCtpsBlocksAdvance } from '@/lib/hr/onboarding-ctps';
import { onboardingFieldCorrectionsPending } from '@/lib/hr/onboarding-field-corrections';

function availableCandidateDocuments(
  documents: OnboardingDocument[],
  publicFormAnswers?: unknown,
) {
  return applicableOnboardingDocuments(documents, publicFormAnswers)
    .filter((document) => (
      document.status === 'approved'
      && document.id !== 'aso_admission'
      && document.documentTypeCode !== 'ASO_ADMISSION'
      && typeof document.filePath === 'string'
      && document.filePath.trim().length > 0
    ))
    .map(document => presentOnboardingDocumentForAnswers(document, publicFormAnswers));
}

export function selectableCandidateDocumentsForAccountant(
  documents: OnboardingDocument[],
  publicFormAnswers?: unknown,
) {
  return availableCandidateDocuments(documents, publicFormAnswers)
    .filter((document) => !isAutomaticAccountantDocument(document));
}

export function createAccountantToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashAccountantToken(token) };
}

export function hashAccountantToken(token: string) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function accountantTokenExpiresAt(days = 30) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function candidateDocumentsForAccountant(
  documents: OnboardingDocument[],
  selectedDocumentIds?: string[],
  publicFormAnswers?: unknown,
) {
  const selectedIds = selectedDocumentIds ? new Set(selectedDocumentIds) : null;
  return availableCandidateDocuments(documents, publicFormAnswers)
    .filter((document) => (
      !selectedIds
      || isAutomaticAccountantDocument(document)
      || selectedIds.has(document.id)
    ));
}

/** A clínica só recebe o pedido admissional com a identidade aprovada e sem correção de nome ou CPF pendente. */
export function onboardingIdentityReadyForClinic(process: {
  documents?: unknown; fieldCorrections?: unknown; processKind?: unknown; employmentRelationshipType?: unknown;
}) {
  if (process.processKind === 'termination_aso' || process.employmentRelationshipType === 'pj') return true;
  const documents = Array.isArray(process.documents) ? process.documents as OnboardingDocument[] : [];
  const fields = Array.isArray(process.fieldCorrections) ? process.fieldCorrections as Array<{ id?: unknown }> : [];
  return documents.find(document => document.id === 'identity_document')?.status === 'approved'
    && !fields.some(entry => entry?.id === 'fullName' || entry?.id === 'cpf');
}

type ReturnableDocument = Pick<OnboardingDocument, 'id' | 'accountantReturnedAt' | 'status'>;

/** Documento devolvido na etapa do contador segura o processo até ser aprovado, mesmo sendo opcional. */
function holdsAccountantStage(document: ReturnableDocument & Parameters<typeof isOnboardingDocumentRequired>[0]) {
  return isOnboardingDocumentRequired(document) || Boolean(document.accountantReturnedAt);
}

export function accountantReturnPending(documents: OnboardingDocument[], publicFormAnswers?: unknown) {
  return applicableOnboardingDocuments(documents, publicFormAnswers)
    .some(document => Boolean(document.accountantReturnedAt) && document.status !== 'approved');
}

export function missingAccountantPrerequisites(input: {
  documents: OnboardingDocument[];
  asoApproved: boolean;
  publicFormAnswers?: unknown;
  ctpsMissing?: boolean;
  fieldCorrectionsPending?: boolean;
}) {
  const missing: string[] = [];
  const requiredCandidateDocuments = applicableOnboardingDocuments(
    input.documents,
    input.publicFormAnswers,
  ).filter(holdsAccountantStage);
  if (requiredCandidateDocuments.some((document) => document.status !== 'approved')) {
    missing.push('aprovação de todos os documentos obrigatórios do candidato');
  }
  if (requiredCandidateDocuments.some((document) => document.status === 'approved' && (!document.filePath || !document.filePath.trim()))) {
    missing.push('arquivo auditável dos documentos aprovados');
  }
  if (!input.asoApproved) missing.push('aprovação do ASO admissional');
  if (input.ctpsMissing) missing.push('número e série da Carteira de Trabalho');
  if (input.fieldCorrectionsPending) missing.push('conferência dos campos corrigidos');
  return missing;
}

export function accountantGenerationBlockers(process: Record<string, unknown>, canViewDocuments = true) {
  const asoWorkflow = process.asoWorkflow as { asoDocument?: { status?: unknown } } | null | undefined;
  const missing = missingAccountantPrerequisites({
    documents: Array.isArray(process.documents) ? process.documents as OnboardingDocument[] : [],
    asoApproved: asoWorkflow?.asoDocument?.status === 'approved',
    publicFormAnswers: process.publicFormAnswers,
    ctpsMissing: onboardingCtpsBlocksAdvance(process),
    fieldCorrectionsPending: onboardingFieldCorrectionsPending(process),
  });
  if (!canViewDocuments && accountantMaritalStatusNeedsDocumentReview(process)) {
    missing.push('conferência do estado civil por um perfil com acesso aos documentos');
  }
  return missing;
}

export function accountantAttachmentName(index: number, label: string, extension = 'pdf') {
  const clean = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 90) || 'Documento';
  const ext = extension.toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf';
  return `Anexo ${String(index).padStart(2, '0')} - ${clean}.${ext}`;
}
