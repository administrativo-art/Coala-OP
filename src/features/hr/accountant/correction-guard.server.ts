import 'server-only';

import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import type { File } from '@google-cloud/storage';
import { processSubjectRef } from '@/features/privacy/onboarding-person';
import { subjectKey } from '@/features/privacy/person-subject';
import { onboardingObjectKey } from '@/lib/hr/onboarding-upload-scope.server';
import { AppError } from '@/lib/observability';
import { reportSystemError } from '@/lib/observability/reporter';
import { canViewOnboardingCpf } from '@/lib/hr-formalization-permissions';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { adminApp } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';

type FormalizationAccess = {
  permissions: Parameters<typeof canViewOnboardingCpf>[0];
  isDefaultAdmin: boolean;
};

export function assertAccountantSensitiveAccess(access: FormalizationAccess) {
  if (!canViewOnboardingCpf(access.permissions, access.isDefaultAdmin)) {
    throw new AppError({
      code: 'ACCOUNTANT_DOCUMENT_SENSITIVE_FORBIDDEN',
      kind: 'AUTHORIZATION',
      safeMessage: 'É preciso permissão para consultar dados sensíveis deste documento.',
      httpStatus: 403,
    });
  }
}

export function assertAccountantProcessOpen(status: unknown) {
  if (status === 'cancelled' || status === 'completed') {
    throw new AppError({
      code: 'ACCOUNTANT_PROCESS_CLOSED',
      kind: 'CONFLICT',
      safeMessage: 'A integração já foi encerrada. Os dados não podem mais mudar por aqui.',
    });
  }
}

export function saveAccountantCorrection<T>(
  snapshot: FirebaseFirestore.DocumentSnapshot,
  save: (transaction: FirebaseFirestore.Transaction, current: FirebaseFirestore.DocumentSnapshot) => T | Promise<T>,
) {
  return hrDbAdmin.runTransaction(async (transaction) => {
    const current = await transaction.get(snapshot.ref);
    assertAccountantProcessOpen(current.get('status'));
    if (!current.updateTime || !snapshot.updateTime?.isEqual(current.updateTime)) {
      throw new AppError({
        code: 'ONBOARDING_STATE_CHANGED',
        kind: 'CONFLICT',
        safeMessage: 'O processo mudou. Atualize a tela antes de continuar.',
      });
    }
    return save(transaction, current);
  });
}

function isAccountantCorrectionConflict(error: unknown) {
  return error instanceof AppError
    && (error.code === 'ACCOUNTANT_PROCESS_CLOSED' || error.code === 'ONBOARDING_STATE_CHANGED');
}

export function saveAccountantSendResult(
  ref: FirebaseFirestore.DocumentReference,
  reservationId: string,
  save: (transaction: FirebaseFirestore.Transaction) => void | Promise<void>,
) {
  return hrDbAdmin.runTransaction(async (transaction) => {
    const current = await transaction.get(ref);
    assertAccountantProcessOpen(current.get('status'));
    if (current.get('accountantWorkflow.emailSending.id') !== reservationId) {
      throw new AppError({
        code: 'ACCOUNTANT_SEND_RESERVATION_LOST',
        kind: 'CONFLICT',
        safeMessage: 'O envio perdeu a reserva. Atualize a tela antes de tentar de novo.',
      });
    }
    await save(transaction);
  });
}

type AccountantArtifact = Pick<File, 'name' | 'bucket' | 'getMetadata'>;
type RemovableAccountantArtifact = { delete: (options: { ignoreNotFound: true }) => Promise<unknown> };
type AccountantSlot = 'accountant_form' | 'accountant_registry';

const accountantSlots: AccountantSlot[] = ['accountant_form', 'accountant_registry'];
const accountantUploadDeadlineMs = 10 * 60_000;

function documentGeneration(value: unknown) {
  const generation = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  return typeof generation === 'number' && Number.isSafeInteger(generation) && generation > 0 ? generation : null;
}

function pendingAccountantFiles(ref: FirebaseFirestore.DocumentReference) {
  return ref.collection('documentFiles').where('status', '==', 'uploading')
    .where('slotId', 'in', accountantSlots);
}

function accountantFilePath(ref: FirebaseFirestore.DocumentReference, doc: FirebaseFirestore.DocumentSnapshot) {
  const path: unknown = doc.get('path');
  const folder = doc.get('slotId') === 'accountant_form' ? 'generated/accountant-forms' : 'accountant/registry';
  const prefix = `hr/onboarding/${ref.id}/${folder}/`;
  return doc.get('onboardingId') === ref.id && typeof path === 'string' && path.startsWith(prefix)
    && /^[a-f0-9-]{36}\.pdf$/.test(path.slice(prefix.length)) && doc.id === onboardingObjectKey(path) ? path : null;
}

function accountantUploadExpired(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const startedAt: unknown = snapshot.get('createdAt');
  return startedAt instanceof Timestamp && snapshot.readTime.toMillis() - startedAt.toMillis() >= accountantUploadDeadlineMs;
}

function pendingAccountantFileError() {
  return new AppError({
    code: 'ACCOUNTANT_FILE_PENDING',
    kind: 'CONFLICT',
    safeMessage: 'Ainda há um documento do contador em envio ou em limpeza. Tente concluir depois.',
  });
}

export async function resolvePendingAccountantFiles(tx: FirebaseFirestore.Transaction, ref: FirebaseFirestore.DocumentReference) {
  const pending = await tx.get(pendingAccountantFiles(ref));
  for (const doc of pending.docs) {
    if (!accountantUploadExpired(doc) || !accountantFilePath(ref, doc)) throw pendingAccountantFileError();
  }
  for (const doc of pending.docs) {
    // The file may arrive after this commit. Keep its private manifest and leave the object untouched.
    tx.update(doc.ref, { status: 'quarantined', quarantinedAt: FieldValue.serverTimestamp() });
  }
}

export async function retryRejectedAccountantFiles(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const ref = snapshot.ref;
  const pending = await pendingAccountantFiles(ref).get();
  if (pending.empty) return;
  const bucket = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket);
  for (const doc of pending.docs) {
    if (doc.get('cleanupPending') !== true) continue;
    const path = accountantFilePath(ref, doc);
    const generation = documentGeneration(doc.get('generation'));
    if (!generation || !path) continue;
    try {
      await bucket.file(path, { generation }).delete({ ignoreNotFound: true });
      await doc.ref.update({ status: 'purged' }, { lastUpdateTime: doc.updateTime });
    } catch {
      // An expired attempt can still be quarantined in the transaction when removal is unavailable.
    }
  }
}

export async function discardRejectedAccountantFile(file: RemovableAccountantArtifact, error: unknown) {
  if (!isAccountantCorrectionConflict(error)) return false;
  try {
    await file.delete({ ignoreNotFound: true });
  } catch {
    try {
      await file.delete({ ignoreNotFound: true });
    } catch (cause) {
      reportSystemError({
        source: 'hr-onboarding',
        operation: 'accountant-file-discard',
        error: new AppError({
          code: 'ACCOUNTANT_FILE_DISCARD_FAILED',
          kind: 'TRANSIENT_EXTERNAL',
          safeMessage: 'O arquivo da correção recusada permanece no manifesto de limpeza.',
          cause,
        }),
      });
      return false;
    }
  }
  return true;
}

export async function saveAccountantFileCorrection(
  snapshot: FirebaseFirestore.DocumentSnapshot,
  file: AccountantArtifact,
  slotId: AccountantSlot,
  upload: () => Promise<unknown>,
  save: (transaction: FirebaseFirestore.Transaction) => void | Promise<void>,
) {
  const ref = snapshot.ref;
  const manifest = ref.collection('documentFiles').doc(onboardingObjectKey(file.name));
  const subject = processSubjectRef({ ...snapshot.data(), id: ref.id });
  await saveAccountantCorrection(snapshot, (tx) => {
    tx.create(manifest, {
      subjectKeys: subject ? [subjectKey(subject)] : [],
      onboardingId: ref.id,
      path: file.name,
      slotId,
      status: 'uploading',
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  await upload();
  const [metadata] = await file.getMetadata();
  const generation = documentGeneration(metadata.generation);
  if (!generation) throw pendingAccountantFileError();
  try {
    await saveAccountantCorrection(snapshot, async (tx) => {
      const attempt = await tx.get(manifest);
      if (attempt.get('status') !== 'uploading' || attempt.get('cleanupPending') === true
        || accountantUploadExpired(attempt)) throw pendingAccountantFileError();
      await save(tx);
      tx.update(manifest, { status: 'stored', generation: String(generation), storedAt: FieldValue.serverTimestamp() });
    });
  } catch (error) {
    if (isAccountantCorrectionConflict(error)) {
      const marked = await hrDbAdmin.runTransaction(async (tx) => {
        const attempt = await tx.get(manifest);
        if (attempt.get('status') !== 'uploading' || accountantUploadExpired(attempt)) return false;
        tx.update(manifest, { cleanupPending: true, generation: String(generation) });
        return true;
      });
      if (marked) {
        const attempt = await manifest.get();
        if (attempt.get('status') === 'uploading' && attempt.get('cleanupPending') === true) {
          const rejected = file.bucket.file(file.name, { generation });
          if (await discardRejectedAccountantFile(rejected, error)) {
            await manifest.update({ status: 'purged' }, { lastUpdateTime: attempt.updateTime }).catch(() => undefined);
          }
        }
      }
    }
    throw error;
  }
}
