import "server-only";

import type { DocumentReference } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";

import { processSubjectRef } from "@/features/privacy/onboarding-person";
import { subjectKey } from "@/features/privacy/person-subject";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { AppError } from "@/lib/observability/app-error";
import { ONBOARDING_PRIVACY_NOTICE_VERSION } from "@/lib/hr/onboarding-privacy";
import { isOnboardingDocumentResubmission, onboardingPublicLinkExpired } from "@/lib/hr/onboarding-public-link";

/**
 * Rascunho do formulário público: o que a pessoa anexou e preencheu e ainda não enviou.
 * Fica fora do processo para o RH não receber arquivos nem respostas antes do envio.
 */
export type OnboardingDraft = {
  files?: Record<string, { fileKey?: string } | undefined>;
  answers?: Record<string, unknown>;
  noticeVersion?: string;
  noticeHash?: string;
  allergyAcknowledged?: boolean;
};

export type OnboardingDraftFileReference = { fileUrl: string; filePath: string; sha256: string };

const HEALTH_ANSWERS = ["hasFoodRestriction", "foodRestrictions", "foodRestrictionOther", "foodRestrictionActivityEffects"];

export const onboardingDraftRef = (processRef: DocumentReference) => processRef.collection("publicDrafts").doc("current");

export async function readOnboardingDraft(processRef: DocumentReference): Promise<OnboardingDraft> {
  return ((await onboardingDraftRef(processRef).get()).data() ?? {}) as OnboardingDraft;
}

export function onboardingNoticeAccepted(process: Record<string, unknown>, draft: OnboardingDraft) {
  const submitted = process.publicPrivacyAcceptance as { noticeVersion?: unknown } | undefined;
  return draft.noticeVersion === ONBOARDING_PRIVACY_NOTICE_VERSION || submitted?.noticeVersion === ONBOARDING_PRIVACY_NOTICE_VERSION;
}

export function onboardingDraftFileIds(draft: OnboardingDraft) {
  return Object.entries(draft.files ?? {}).filter(([, file]) => Boolean(file?.fileKey)).map(([id]) => id);
}

export function onboardingDraftOwner(process: Record<string, unknown>, id: string) {
  const subject = processSubjectRef({ ...process, id });
  return { onboardingId: id, subjectKeys: subject ? [subjectKey(subject)] : [] };
}

/** Contagem sem conteúdo, para o RH saber que há arquivos ainda não enviados. */
export function onboardingDraftProgress(process: Record<string, unknown>, saved: number) {
  const total = isOnboardingDocumentResubmission(process) && Array.isArray(process.documentResubmissionIds)
    ? process.documentResubmissionIds.length
    : null;
  return saved ? { saved, total, at: new Date().toISOString() } : null;
}

/**
 * Referência montada só a partir do registro do servidor. O arquivo pode ter sido salvo por um link
 * anterior do mesmo processo, por isso a origem é o registro e não o endereço enviado pelo navegador.
 */
export function storedDraftFile(
  record: Record<string, unknown> | undefined,
  { onboardingId, slotId, bucket }: { onboardingId: string; slotId: string; bucket: string },
): OnboardingDraftFileReference | null {
  const path = record?.path, sha256 = record?.sha256, downloadToken = record?.downloadToken;
  if (
    record?.status !== "stored" || record.slotId !== slotId || record.onboardingId !== onboardingId
    || typeof path !== "string" || !path.startsWith("hr/onboarding/") || typeof sha256 !== "string" || typeof downloadToken !== "string"
  ) return null;
  return {
    filePath: path,
    sha256,
    fileUrl: "https://firebasestorage.googleapis.com/v0/b/" + bucket + "/o/" + encodeURIComponent(path)
      + "?alt=media&token=" + encodeURIComponent(downloadToken),
  };
}

export async function resolveOnboardingDraftFiles(processRef: DocumentReference, bucket: string, draft: OnboardingDraft) {
  const entries = await Promise.all(onboardingDraftFileIds(draft).map(async slotId => {
    const stored = await processRef.collection("documentFiles").doc(String(draft.files?.[slotId]?.fileKey)).get();
    return [slotId, storedDraftFile(stored.data(), { onboardingId: processRef.id, slotId, bucket })] as const;
  }));
  return Object.fromEntries(entries.filter(([, file]) => file)) as Record<string, OnboardingDraftFileReference>;
}

export async function saveOnboardingDraft(processRef: DocumentReference, token: string, input: {
  notice?: { version: string; hash: string; allergyAcknowledged: boolean };
  answers?: Record<string, unknown>;
  removeDocumentId?: string;
  tokenHash: string;
}) {
  const draftRef = onboardingDraftRef(processRef);
  await hrDbAdmin.runTransaction(async tx => {
    const [current, stored] = [await tx.get(processRef), await tx.get(draftRef)];
    const process = current.data() ?? {};
    if (
      !current.exists || process.publicToken !== token || process.publicTokenClosedAt || process.documentDiscard
      || ["cancelled", "completed"].includes(String(process.status)) || onboardingPublicLinkExpired(process)
    ) throw new AppError({ code: "ONBOARDING_DRAFT_CLOSED", kind: "CONFLICT", safeMessage: "Este link não aceita mais alterações." });
    const draft = (stored.data() ?? {}) as OnboardingDraft;
    if (input.answers && !input.notice && !onboardingNoticeAccepted(process, draft)) {
      throw new AppError({ code: "ONBOARDING_DRAFT_PRIVACY_REQUIRED", kind: "VALIDATION", safeMessage: "Confirme o Aviso de Privacidade antes de anexar." });
    }
    const allergyAcknowledged = input.notice
      ? input.notice.allergyAcknowledged
      : draft.allergyAcknowledged === true && draft.noticeVersion === ONBOARDING_PRIVACY_NOTICE_VERSION;
    // Informação de saúde só é guardada com a ciência específica.
    const answers = input.answers && {
      ...input.answers,
      ...(allergyAcknowledged ? {} : Object.fromEntries(HEALTH_ANSWERS.map(key => [key, FieldValue.delete()]))),
    };
    const now = new Date().toISOString();
    tx.set(draftRef, {
      ...onboardingDraftOwner(process, processRef.id),
      ...(input.notice ? { noticeVersion: input.notice.version, noticeHash: input.notice.hash, allergyAcknowledged } : {}),
      ...(answers ? { answers } : {}),
      ...(input.removeDocumentId ? { files: { [input.removeDocumentId]: FieldValue.delete() } } : {}),
      updatedAt: now,
    }, { merge: true });
    if (input.removeDocumentId) {
      const saved = onboardingDraftFileIds(draft).filter(id => id !== input.removeDocumentId).length;
      tx.update(processRef, { publicDraftProgress: onboardingDraftProgress(process, saved) });
    }
    if (input.notice && draft.noticeHash !== input.notice.hash) {
      tx.create(processRef.collection("audit").doc(), {
        action: "PUBLIC_DRAFT_PRIVACY_ACKNOWLEDGED",
        noticeVersion: input.notice.version,
        noticeHash: input.notice.hash,
        tokenHash: input.tokenHash,
        at: now,
      });
    }
  });
}
