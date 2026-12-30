import "server-only";

import type { DocumentReference } from "firebase-admin/firestore";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { onboardingObjectKey } from "@/lib/hr/onboarding-upload-scope.server";
import { ONBOARDING_PRIVACY_NOTICE_VERSION } from "@/lib/hr/onboarding-privacy";
import { onboardingDraftOwner, onboardingDraftRef, onboardingNoticeAccepted, storedDraftFile, type OnboardingDraft } from "@/lib/hr/onboarding-public-draft.server";
import { allowedOnboardingResubmissionDocuments, closeOnboardingPublicLink, onboardingResubmissionOpen } from "@/lib/hr/onboarding-public-link";
import { validateOnboardingUploadReference } from "@/lib/hr/onboarding-upload-reference";
import { AppError } from "@/lib/observability/app-error";
import { missingAccountantPrerequisites } from "@/features/hr/accountant/workflow";
import { onboardingCtpsMissing, sanitizeCtpsNumber, sanitizeCtpsSeries } from "@/lib/hr/onboarding-ctps";
import { mergeOnboardingDocumentExtraction, type OnboardingDocumentExtractionRecord } from "@/features/hr/onboarding/document-ai-extraction";
import type { OnboardingDocument } from "@/types";

const unavailable = () => new AppError({
  code: "ONBOARDING_RESUBMISSION_CLOSED",
  kind: "CONFLICT",
  safeMessage: "O link de reenvio deixou de aceitar documentos. Solicite um novo link ao RH.",
});

export async function submitOnboardingDocumentReplacements({
  ref, token, bucket, files, extractions, ctps,
}: {
  ref: DocumentReference;
  token: string;
  bucket: string;
  files: Record<string, unknown>;
  extractions: Map<string, OnboardingDocumentExtractionRecord>;
  ctps?: { number?: unknown; series?: unknown };
}) {
  const auditRef = ref.collection("audit").doc();
  return hrDbAdmin.runTransaction(async tx => {
    const current = await tx.get(ref);
    const process = current.data() ?? {};
    const allowed = allowedOnboardingResubmissionDocuments(process);
    if (process.publicToken !== token || !onboardingResubmissionOpen(process)) throw unavailable();
    const draftRef = onboardingDraftRef(ref);
    const draft = ((await tx.get(draftRef)).data() ?? {}) as OnboardingDraft;
    if (
      Object.keys(files).some(id => !allowed.some(document => document.id === id))
      || allowed.some(document => !Object.hasOwn(files, document.id) && !draft.files?.[document.id]?.fileKey)
    ) {
      throw new AppError({
        code: "ONBOARDING_RESUBMISSION_DOCUMENTS_INVALID",
        kind: "VALIDATION",
        safeMessage: "Anexe todos os documentos solicitados neste link de reenvio.",
      });
    }
    if (!onboardingNoticeAccepted(process, draft)) {
      throw new AppError({ code: "ONBOARDING_RESUBMISSION_PRIVACY_REQUIRED", kind: "VALIDATION", safeMessage: "Confirme o Aviso de Privacidade antes de enviar." });
    }
    const askCtps = onboardingCtpsMissing(process);
    const ctpsNumber = sanitizeCtpsNumber(ctps?.number), ctpsSeries = sanitizeCtpsSeries(ctps?.series);
    if (askCtps && (!ctpsNumber || !ctpsSeries)) {
      throw new AppError({ code: "ONBOARDING_RESUBMISSION_CTPS_REQUIRED", kind: "VALIDATION", safeMessage: "Informe o número e a série da Carteira de Trabalho." });
    }
    const now = new Date();
    const replacements = await Promise.all(allowed.map(async document => {
      let file = files[document.id];
      if (!Object.hasOwn(files, document.id)) {
        const saved = await tx.get(ref.collection("documentFiles").doc(String(draft.files?.[document.id]?.fileKey)));
        file = storedDraftFile(saved.data(), { onboardingId: ref.id, slotId: document.id, bucket });
        if (!file) throw unavailable();
      }
      const submitted = file && typeof file === "object" && !Array.isArray(file) ? file as Record<string, unknown> : {};
      // Referência do rascunho vem do registro do servidor; a do navegador precisa ser do link atual.
      const { filePath } = Object.hasOwn(files, document.id)
        ? validateOnboardingUploadReference({ token, bucket, fileUrl: submitted.fileUrl, filePath: submitted.filePath })
        : { filePath: String(submitted.filePath) };
      const stored = await tx.get(ref.collection("documentFiles").doc(onboardingObjectKey(filePath)));
      const hash = stored.get("sha256");
      const downloadToken = stored.get("downloadToken");
      if (
        stored.get("status") !== "stored" || stored.get("path") !== filePath
        || stored.get("slotId") !== document.id || stored.get("onboardingId") !== ref.id
        || typeof hash !== "string" || hash !== submitted.sha256 || typeof downloadToken !== "string"
      ) throw unavailable();

      const extracted = mergeOnboardingDocumentExtraction({
        document,
        sourceFileHashSha256: hash,
        extraction: extractions.get(document.id + ":" + hash),
      });
      const { aiAnalysis, ...fields } = extracted;
      const replacement: OnboardingDocument = {
        ...document,
        ...fields,
        status: aiAnalysis ? "review_required" : "received",
        filePath,
        fileUrl: "https://firebasestorage.googleapis.com/v0/b/" + bucket + "/o/" + encodeURIComponent(filePath)
          + "?alt=media&token=" + encodeURIComponent(downloadToken),
        fileHashSha256: hash,
        note: null,
        receivedAt: now.toISOString(),
        approvedAt: null,
        updatedAt: now.toISOString(),
      };
      if (aiAnalysis) replacement.aiAnalysis = aiAnalysis;
      else delete replacement.aiAnalysis;
      return replacement;
    }));
    const byId = new Map(replacements.map(document => [document.id, document]));
    const documents = (process.documents as OnboardingDocument[]).map(document => byId.get(document.id) ?? document);
    const aso = (process.asoWorkflow as { asoDocument?: { status?: unknown } } | undefined)?.asoDocument;
    const advance = askCtps && !replacements.length && missingAccountantPrerequisites({
      documents, asoApproved: aso?.status === "approved", publicFormAnswers: process.publicFormAnswers,
    }).length === 0;
    tx.update(ref, {
      documents,
      ...(advance ? { currentStage: "accountant", currentStageStartedAt: now.toISOString(), status: "accountant_pending" } : {}),
      ...closeOnboardingPublicLink(now),
      documentResubmissionIds: null,
      publicDraftProgress: null,
      ...(askCtps ? {
        "publicFormAnswers.ctpsNumber": ctpsNumber,
        "publicFormAnswers.ctpsSeries": ctpsSeries,
        publicFormRevision: (Number(process.publicFormRevision) || 1) + 1,
      } : {}),
      updatedAt: now.toISOString(),
    });
    // Esvazia o rascunho junto com o envio: um arquivo já avaliado não pode voltar como novo.
    tx.set(draftRef, { ...onboardingDraftOwner(process, ref.id), files: {} });
    tx.create(auditRef, {
      action: "PUBLIC_DOCUMENTS_RESUBMITTED",
      // Já validada acima, no rascunho desta rodada ou no envio original.
      noticeVersion: ONBOARDING_PRIVACY_NOTICE_VERSION,
      tokenHash: onboardingObjectKey(token),
      documentIds: [...byId.keys()],
      documentHashes: Object.fromEntries(replacements.map(document => [document.id, (document as OnboardingDocument & { fileHashSha256?: string }).fileHashSha256 ?? null])),
      at: now.toISOString(),
    });
  });
}
