import "server-only";

import type { DocumentReference } from "firebase-admin/firestore";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { onboardingObjectKey } from "@/lib/hr/onboarding-upload-scope.server";
import { ONBOARDING_PRIVACY_NOTICE_VERSION } from "@/lib/hr/onboarding-privacy";
import { onboardingDraftOwner, onboardingDraftRef, onboardingNoticeAccepted, storedDraftFile, type OnboardingDraft } from "@/lib/hr/onboarding-public-draft.server";
import { correctionFieldValues, correctionValuesError, mergeCorrectionValues, readFieldCorrections } from "@/lib/hr/onboarding-field-corrections";
import { allowedOnboardingResubmissionDocuments, closeOnboardingPublicLink, onboardingFieldsRequested, onboardingResubmissionOpen } from "@/lib/hr/onboarding-public-link";
import { validateOnboardingUploadReference } from "@/lib/hr/onboarding-upload-reference";
import { AppError } from "@/lib/observability/app-error";
import { missingAccountantPrerequisites } from "@/features/hr/accountant/workflow";
import { onboardingCtpsMissing, sanitizeCtpsNumber, sanitizeCtpsSeries } from "@/lib/hr/onboarding-ctps";
import { mergeOnboardingDocumentExtraction, type OnboardingDocumentExtractionRecord } from "@/features/hr/onboarding/document-ai-extraction";
import type { OnboardingDocument } from "@/types";

/** Campos respondidos voltam para a conferência; nome, CPF e filhos mexem no resto do processo. */
function fieldCorrectionEffects(
  process: FirebaseFirestore.DocumentData,
  previous: Record<string, unknown>,
  answers: Record<string, unknown>,
  ids: string[],
  now: Date,
) {
  const at = now.toISOString();
  const update: Record<string, unknown> = {
    fieldCorrections: readFieldCorrections(process).map(entry => entry.status === "requested" && ids.includes(entry.id)
      ? { ...entry, status: "answered", answeredAt: at }
      : entry),
  };
  const nameChanged = String(previous.fullName ?? "") !== String(answers.fullName ?? "");
  const cpfChanged = String(previous.cpf ?? "") !== String(answers.cpf ?? "");
  if (nameChanged && answers.fullName) update.candidateName = answers.fullName;
  // A guia do ASO ainda não enviada leva nome e CPF: precisa ser gerada de novo.
  const guide = (process.asoWorkflow ?? {}) as { latestGuideId?: unknown; candidateNotification?: { sentAt?: unknown } };
  if ((nameChanged || cpfChanged) && guide.latestGuideId && !guide.candidateNotification?.sentAt) {
    update["asoWorkflow.latestGuideRequiresRegeneration"] = true;
  }
  return update;
}

const unavailable = () => new AppError({
  code: "ONBOARDING_RESUBMISSION_CLOSED",
  kind: "CONFLICT",
  safeMessage: "O link de reenvio deixou de aceitar documentos. Solicite um novo link ao RH.",
});

export async function submitOnboardingDocumentReplacements({
  ref, token, bucket, files, extractions, ctps, fields: submittedFields, sanitizeAnswers, documentsForAnswers, allergyNotice,
}: {
  ref: DocumentReference;
  token: string;
  bucket: string;
  files: Record<string, unknown>;
  extractions: Map<string, OnboardingDocumentExtractionRecord>;
  ctps?: { number?: unknown; series?: unknown };
  /** Valores dos campos pedidos: `{ idDoCampo: { chave: valor } }`. */
  fields?: Record<string, unknown>;
  sanitizeAnswers: (answers: Record<string, unknown>) => Record<string, unknown>;
  /** Documentos que passam a ser esperados quando a idade de um filho muda. */
  documentsForAnswers: (answers: Record<string, unknown>, documents: OnboardingDocument[]) => OnboardingDocument[];
  allergyNotice?: { version: string; hash: string };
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
    const requested = onboardingFieldsRequested(process).map(item => item.field);
    if (Object.keys(submittedFields ?? {}).some(id => !requested.some(field => field.id === id))) {
      throw new AppError({ code: "ONBOARDING_RESUBMISSION_FIELDS_INVALID", kind: "VALIDATION", safeMessage: "Os pedidos do RH mudaram. Recarregue a página." });
    }
    const previousAnswers = (process.publicFormAnswers ?? {}) as Record<string, unknown>;
    let answers: Record<string, unknown> | null = null;
    if (requested.length) {
      // Página aberta antes de uma nova marcação: campo não exibido não conta como respondido.
      if (requested.some(field => !Object.hasOwn(submittedFields ?? {}, field.id))) {
        throw new AppError({ code: "ONBOARDING_RESUBMISSION_FIELDS_CHANGED", kind: "CONFLICT", safeMessage: "Os pedidos do RH mudaram. Recarregue a página." });
      }
      // Saneia o conjunto e copia só o que foi pedido: o resto fica como a pessoa enviou.
      const sanitized = sanitizeAnswers(mergeCorrectionValues(previousAnswers, requested, submittedFields));
      answers = mergeCorrectionValues(previousAnswers, requested,
        Object.fromEntries(requested.map(field => [field.id, correctionFieldValues(field, sanitized)])));
      const problem = correctionValuesError(requested, answers);
      if (problem) throw new AppError({ code: "ONBOARDING_RESUBMISSION_FIELD_REQUIRED", kind: "VALIDATION", safeMessage: problem });
      // Alergia é dado de saúde: exige a ciência própria, como no primeiro envio.
      if (requested.some(field => field.id === "food") && answers.hasFoodRestriction === "yes" && draft.allergyAcknowledged !== true) {
        throw new AppError({ code: "ONBOARDING_RESUBMISSION_ALLERGY_ACK_REQUIRED", kind: "VALIDATION", safeMessage: "Confirme a ciência sobre as informações de alergia antes de enviar." });
      }
    }
    const askCtps = onboardingCtpsMissing(process) && !requested.some(field => field.id === "ctps");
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
    const merged = (process.documents as OnboardingDocument[]).map(document => byId.get(document.id) ?? document);
    const documents = answers && requested.some(field => field.id.endsWith("_birthDate")) ? documentsForAnswers(answers, merged) : merged;
    const aso = (process.asoWorkflow as { asoDocument?: { status?: unknown } } | undefined)?.asoDocument;
    const advance = askCtps && !replacements.length && !answers && !readFieldCorrections(process).length && missingAccountantPrerequisites({
      documents, asoApproved: aso?.status === "approved", publicFormAnswers: process.publicFormAnswers,
    }).length === 0;
    tx.update(ref, {
      documents,
      ...(advance ? { currentStage: "accountant", currentStageStartedAt: now.toISOString(), status: "accountant_pending" } : {}),
      ...closeOnboardingPublicLink(now),
      documentResubmissionIds: null,
      publicDraftProgress: null,
      ...(answers
        ? { publicFormAnswers: askCtps ? { ...answers, ctpsNumber, ctpsSeries } : answers }
        : askCtps ? { "publicFormAnswers.ctpsNumber": ctpsNumber, "publicFormAnswers.ctpsSeries": ctpsSeries } : {}),
      ...(answers || askCtps ? { publicFormRevision: (Number(process.publicFormRevision) || 1) + 1 } : {}),
      ...(allergyNotice && requested.some(field => field.id === "food") && answers?.hasFoodRestriction === "yes" ? {
        "publicPrivacyAcceptance.allergyAcknowledged": true,
        "publicPrivacyAcceptance.allergyAcknowledgedAt": now.toISOString(),
        "publicPrivacyAcceptance.allergyNoticeVersion": allergyNotice.version,
        "publicPrivacyAcceptance.allergyNoticeHash": allergyNotice.hash,
      } : {}),
      ...(requested.length ? fieldCorrectionEffects(process, previousAnswers, answers!, requested.map(field => field.id), now) : {}),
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
      fieldIds: requested.map(field => field.id),
      identityChanged: ["fullName", "cpf"].filter(key => answers && String(previousAnswers[key] ?? "") !== String(answers[key] ?? "")),
      documentHashes: Object.fromEntries(replacements.map(document => [document.id, (document as OnboardingDocument & { fileHashSha256?: string }).fileHashSha256 ?? null])),
      at: now.toISOString(),
    });
  });
}
