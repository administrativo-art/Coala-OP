import { readFieldCorrections, requestedCorrectionFields } from "@/lib/hr/onboarding-field-corrections";
import { onboardingCtpsMissing } from "@/lib/hr/onboarding-ctps";
import { applicableOnboardingDocuments, isOnboardingDocumentRequired, isRetiredOnboardingDocument } from "@/features/hr/onboarding/document-applicability";
import type { OnboardingDocument } from "@/types";

export const ONBOARDING_PUBLIC_LINK_TTL_HOURS = 72;
export const ONBOARDING_PUBLIC_LINK_EXTENSION_HOURS = 24;
export const ONBOARDING_PUBLIC_FORM_SUBMITTED_MESSAGE =
  "Este formulário já foi enviado e o prazo de acesso foi encerrado.";

type PublicLinkData = {
  createdAt?: unknown;
  publicFormSubmittedAt?: unknown;
  publicTokenClosedAt?: unknown;
  publicTokenClosedReason?: unknown;
  publicTokenExpiresAt?: unknown;
  publicTokenExtendedAt?: unknown;
  publicTokenExtensionUsed?: unknown;
};

function validDate(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function addHours(date: Date, hours: number) {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

export function createOnboardingPublicLinkWindow(now = new Date()) {
  return {
    publicTokenExpiresAt: addHours(now, ONBOARDING_PUBLIC_LINK_TTL_HOURS).toISOString(),
    publicTokenExtensionUsed: false,
    publicTokenExtendedAt: null,
    publicTokenExtendedBy: null,
  };
}

export function onboardingPublicLinkExpiresAt(data: PublicLinkData) {
  const explicit = validDate(data.publicTokenExpiresAt);
  if (explicit) return explicit;
  const createdAt = validDate(data.createdAt);
  return createdAt ? addHours(createdAt, ONBOARDING_PUBLIC_LINK_TTL_HOURS) : null;
}

export function onboardingPublicLinkExtensionUsed(data: PublicLinkData) {
  return data.publicTokenExtensionUsed === true || Boolean(validDate(data.publicTokenExtendedAt));
}

export function onboardingPublicLinkExpired(data: PublicLinkData, now = new Date()) {
  const expiresAt = onboardingPublicLinkExpiresAt(data);
  return !expiresAt || expiresAt.getTime() <= now.getTime();
}

export function closeOnboardingPublicLink(now = new Date()) {
  return {
    publicTokenClosedAt: now.toISOString(),
    publicTokenClosedReason: "form_submitted",
  };
}

export function onboardingPublicLinkClosedMessage(data: PublicLinkData) {
  if (!validDate(data.publicTokenClosedAt)) return null;
  if (data.publicTokenClosedReason === "form_submitted" || validDate(data.publicFormSubmittedAt)) {
    return ONBOARDING_PUBLIC_FORM_SUBMITTED_MESSAGE;
  }
  return "Este link de onboarding não está mais disponível.";
}

export function extendOnboardingPublicLink(data: PublicLinkData, now = new Date()) {
  if (onboardingPublicLinkExtensionUsed(data)) return null;
  const currentExpiry = onboardingPublicLinkExpiresAt(data);
  const base = currentExpiry && currentExpiry.getTime() > now.getTime() ? currentExpiry : now;
  return addHours(base, ONBOARDING_PUBLIC_LINK_EXTENSION_HOURS).toISOString();
}

type DocumentResubmissionProcess = PublicLinkData & {
  employmentRelationshipType?: unknown;
  status?: unknown;
  currentStage?: unknown;
  documentDiscard?: unknown;
  documentResubmissionIds?: unknown;
  documents?: unknown;
  publicFormAnswers?: unknown;
  fieldCorrections?: unknown;
};

/** Convite vencido sem envio: o RH gera um link novo, sem recriar a integração. */
export function onboardingInviteRenewable(process: DocumentResubmissionProcess, now = new Date()) {
  return process.employmentRelationshipType !== "pj" && !isOnboardingDocumentResubmission(process)
    && !process.publicFormSubmittedAt && !process.publicTokenClosedAt && !process.documentDiscard
    && process.status !== "cancelled" && process.status !== "completed"
    && onboardingPublicLinkExpired(process, now);
}

/** O que o RH pode devolver à pessoa: reprovados e obrigatórios que ainda faltam. */
export function onboardingDocumentsToReturn(process: DocumentResubmissionProcess) {
  if (
    !process.publicFormSubmittedAt || process.employmentRelationshipType === "pj"
    || process.currentStage !== "document_review" || process.documentDiscard
    || process.status === "cancelled" || process.status === "completed"
    || !Array.isArray(process.documents)
  ) return [];
  return applicableOnboardingDocuments(process.documents as OnboardingDocument[], process.publicFormAnswers).filter(
    document => !isRetiredOnboardingDocument(document) && document.id !== "aso_admission" && document.documentTypeCode !== "ASO_ADMISSION"
      && (document.status === "rejected" || document.status === "pending" && isOnboardingDocumentRequired(document)),
  );
}

function onboardingReturnEligible(process: DocumentResubmissionProcess) {
  return Boolean(process.publicFormSubmittedAt) && process.employmentRelationshipType !== "pj"
    && process.currentStage === "document_review" && !process.documentDiscard
    && process.status !== "cancelled" && process.status !== "completed";
}

/** Campos marcados pelo RH que ainda podem ser pedidos à pessoa. */
export function onboardingFieldsReturnable(process: DocumentResubmissionProcess) {
  return onboardingReturnEligible(process)
    && readFieldCorrections(process).some(entry => entry.status === "marked" || entry.status === "requested");
}

/** Campos que a devolução atual está pedindo. */
export function onboardingFieldsRequested(process: DocumentResubmissionProcess) {
  return onboardingReturnEligible(process) ? requestedCorrectionFields(process) : [];
}

/** Falta número ou série da CTPS e o processo ainda permite pedir. */
export function onboardingCtpsReturnable(process: DocumentResubmissionProcess) {
  return onboardingReturnEligible(process) && onboardingCtpsMissing(process);
}

/** Devolução em aberto, inclusive a que pede só número e série da CTPS. */
/**
 * Quem tem o e-mail recebe o link: numa admissão que já o tem, ele não muda ao salvar o candidato.
 * Só a admissão sem endereço aceita um novo.
 */
export function keptOnboardingEmail(current: unknown, ...fallbacks: unknown[]) {
  return [current, ...fallbacks].find(value => typeof value === "string" && value.trim()) as string | undefined ?? null;
}

export function onboardingResubmissionOpen(process: DocumentResubmissionProcess, now = new Date()) {
  if (!Array.isArray(process.documentResubmissionIds) || process.publicTokenClosedAt || onboardingPublicLinkExpired(process, now)) return false;
  return allowedOnboardingResubmissionDocuments(process, now).length > 0 || onboardingCtpsReturnable(process)
    || onboardingFieldsRequested(process).length > 0;
}

export function isOnboardingDocumentResubmission(process: DocumentResubmissionProcess) {
  return process.documentResubmissionIds != null;
}

export function allowedOnboardingResubmissionDocuments(process: DocumentResubmissionProcess, now = new Date()) {
  const ids = process.documentResubmissionIds;
  if (!Array.isArray(ids) || process.publicTokenClosedAt || onboardingPublicLinkExpired(process, now)) return [];
  return onboardingDocumentsToReturn(process).filter(document => ids.includes(document.id));
}
