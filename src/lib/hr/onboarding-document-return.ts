import { presentOnboardingDocumentForAnswers } from "@/features/hr/onboarding/document-applicability";
import { onboardingCtpsMissing } from "@/lib/hr/onboarding-ctps";
import {
  createOnboardingPublicLinkWindow,
  isOnboardingDocumentResubmission,
  onboardingCtpsReturnable,
  onboardingDocumentsToReturn,
  onboardingPublicLinkExpired,
} from "@/lib/hr/onboarding-public-link";

type ReturnProcess = Parameters<typeof onboardingDocumentsToReturn>[0] & {
  publicToken?: unknown;
  employmentRelationshipType?: unknown;
};

/** O que muda no processo quando o RH devolve documentos, e o que a pessoa precisa saber. */
export function planOnboardingDocumentReturn(process: ReturnProcess, newToken: () => string, now = new Date()) {
  const documents = onboardingDocumentsToReturn(process);
  if (!documents.length && !onboardingCtpsReturnable(process)) return null;
  // Com o link ainda aberto, a pessoa continua no mesmo endereço e o prazo é renovado.
  const token = typeof process.publicToken === "string" ? process.publicToken : "";
  const keepLink = isOnboardingDocumentResubmission(process) && Boolean(token)
    && !process.publicTokenClosedAt && !onboardingPublicLinkExpired(process, now);
  return {
    update: {
      documentResubmissionIds: documents.map(document => document.id),
      publicToken: keepLink ? token : newToken(),
      ...createOnboardingPublicLinkWindow(now),
    },
    items: [
      ...documents.map(document => presentOnboardingDocumentForAnswers(document, process.publicFormAnswers).label),
      ...(onboardingCtpsMissing(process) ? ["Número e série da Carteira de Trabalho"] : []),
    ],
  };
}
