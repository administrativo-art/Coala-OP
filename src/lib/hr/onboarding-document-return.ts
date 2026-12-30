import { presentOnboardingDocumentForAnswers } from "@/features/hr/onboarding/document-applicability";
import { readFieldCorrections, requestedCorrectionFields } from "@/lib/hr/onboarding-field-corrections";
import { onboardingCtpsMissing } from "@/lib/hr/onboarding-ctps";
import {
  createOnboardingPublicLinkWindow,
  isOnboardingDocumentResubmission,
  onboardingCtpsReturnable,
  onboardingDocumentsToReturn,
  onboardingFieldsReturnable,
  onboardingPublicLinkExpired,
} from "@/lib/hr/onboarding-public-link";

type ReturnProcess = Parameters<typeof onboardingDocumentsToReturn>[0] & {
  publicToken?: unknown;
  employmentRelationshipType?: unknown;
};

/** O que muda no processo quando o RH devolve documentos, e o que a pessoa precisa saber. */
export function planOnboardingDocumentReturn(process: ReturnProcess, newToken: () => string, now = new Date()) {
  const documents = onboardingDocumentsToReturn(process);
  const fieldsReturnable = onboardingFieldsReturnable(process);
  if (!documents.length && !fieldsReturnable && !onboardingCtpsReturnable(process)) return null;
  // Com o link ainda aberto, a pessoa continua no mesmo endereço e o prazo é renovado.
  const token = typeof process.publicToken === "string" ? process.publicToken : "";
  const keepLink = isOnboardingDocumentResubmission(process) && Boolean(token)
    && !process.publicTokenClosedAt && !onboardingPublicLinkExpired(process, now);
  // Tudo o que está marcado vai junto, numa devolução só.
  const entries = readFieldCorrections(process).map(entry => entry.status === "marked"
    ? { ...entry, status: "requested" as const, requestedAt: now.toISOString() }
    : entry);
  const fields = fieldsReturnable ? requestedCorrectionFields({ ...process, fieldCorrections: entries }) : [];
  const asksCtpsAsField = fields.some(item => item.field.id === "ctps");
  return {
    update: {
      ...(entries.length ? { fieldCorrections: entries } : {}),
      documentResubmissionIds: documents.map(document => document.id),
      publicToken: keepLink ? token : newToken(),
      ...createOnboardingPublicLinkWindow(now),
    },
    items: [
      ...documents.map(document => presentOnboardingDocumentForAnswers(document, process.publicFormAnswers).label),
      ...fields.map(item => item.field.label),
      ...(onboardingCtpsMissing(process) && !asksCtpsAsField ? ["Número e série da Carteira de Trabalho"] : []),
    ],
  };
}
