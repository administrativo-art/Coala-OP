import 'server-only';

import type { DocumentReference, DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';

import { deleteAutentiqueDocument, getAutentiqueDocumentSignatures } from '@/lib/autentique.server';

import { closingPackageMonthlyLink, closingPackageScope, closingRequestBelongs } from './closing-package-evidence.server';

const CANCELLABLE = ['sending', 'sent'];
export const CANCELLED_BY_REOPENING = 'Cancelado pela reabertura da organização.';

export type CancelPackageDependencies = { hrDb: Firestore; now: () => Date; deleteDocument?: (providerDocumentId: string) => Promise<void>;
  /** O provedor é quem diz se alguém já assinou ou recusou; o retorno por webhook pode estar atrasado. */
  hasProviderAct?: (providerDocumentId: string) => Promise<boolean> };

/** Situações da solicitação em que já existe ato do trabalhador: o documento é prova e não se exclui. */
const ACTED = ['partially_signed', 'signed', 'completed', 'rejected'];
const KEPT = 'Há assinatura ou recusa registrada: o documento foi mantido na Autentique.';

async function providerAct(providerDocumentId: string) {
  const found = await getAutentiqueDocumentSignatures(providerDocumentId);
  return found.completed || found.signedCount > 0 || found.signatures.some((signature) => signature.signed || signature.rejected);
}

/** Na transação da reabertura: leia todos antes de gravar. Devolve os pacotes que precisam de cancelamento. */
export async function readCancellationIntents(tx: Transaction, refs: DocumentReference[]) {
  const found = refs.length ? await tx.getAll(...refs) : [];
  const eligible = found.filter((doc) => doc.exists && CANCELLABLE.includes(String(doc.get('status'))));
  const links = await Promise.all(eligible.map((doc) => closingPackageMonthlyLink(tx, doc)));
  return eligible.filter((_, index) => links[index] === 'unlinked');
}

/**
 * Exclui no provedor e marca o pacote como cancelado, só com a confirmação do provedor de que ninguém assinou nem
 * recusou. Com ato do trabalhador, a intenção é encerrada e o documento fica. Sem conseguir consultar, nada é excluído.
 */
export async function cancelRequestedPackage(ref: DocumentReference, deps: CancelPackageDependencies): Promise<'cancelled' | 'skipped' | 'failed'> {
  const check = async (expected?: DocumentSnapshot, signature?: DocumentSnapshot) => deps.hrDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (!current.get('cancelRequestedAt')) return null;
    const link = await closingPackageMonthlyLink(tx, current);
    if (link !== 'unlinked') {
      tx.update(ref, { cancelRequestedAt: null,
        cancelError: link === 'linked' ? 'Pacote preservado pelo vínculo com a folha.' : 'Pacote preservado: vínculo ou origem não pôde ser confirmado.',
        cancelPreservedAt: deps.now().toISOString(), cancelPreservationReason: link });
      return null;
    }
    if (expected && !current.updateTime?.isEqual(expected.updateTime!)) return null;
    const status = String(current.get('status'));
    if (!CANCELLABLE.includes(status)) {
      tx.update(ref, { cancelRequestedAt: null, cancelPreservedAt: deps.now().toISOString(),
        cancelError: ACTED.includes(status) || status === 'refused' ? KEPT : 'Intenção encerrada: pacote fora do estado de cancelamento.' });
      return null;
    }
    if (signature) {
      const fresh = await tx.get(signature.ref);
      if (!fresh.updateTime?.isEqual(signature.updateTime!)) return null;
    }
    return current;
  });
  let snapshot = await check();
  if (!snapshot) return 'skipped';
  const pack = snapshot.data()!;
  const scope = closingPackageScope(snapshot)!;
  const requestId = pack.signatureRequestId;
  const retry = async (message: string) => {
    await ref.update({ cancelError: message }, { lastUpdateTime: snapshot!.updateTime! });
    return 'failed' as const;
  };
  if (typeof requestId !== 'string' || !requestId || requestId.includes('/'))
    return retry('A solicitação de assinatura não confere com este pacote.');
  const requestRef = deps.hrDb.collection('hrSignatureRequests').doc(requestId);
  const request = await requestRef.get();
  const keep = async () => {
    await ref.update({ cancelRequestedAt: null, cancelError: KEPT }, { lastUpdateTime: snapshot!.updateTime! });
    return 'skipped' as const;
  };
  if (!closingRequestBelongs(request, scope)
    || pack.providerDocumentId && request.get('providerDocumentId') && pack.providerDocumentId !== request.get('providerDocumentId'))
    return retry('A solicitação de assinatura não confere com este pacote. Confira com o desenvolvimento.');
  if (ACTED.includes(String(request.get('status')))) return keep();
  const providerDocumentId = String(pack.providerDocumentId ?? request.get('providerDocumentId') ?? '');
  if (!providerDocumentId) return retry('O envio ainda não tem documento criado na Autentique.');
  const confirm = deps.hasProviderAct ?? providerAct;
  const remove = deps.deleteDocument ?? deleteAutentiqueDocument;
  try {
    if (!await check(snapshot, request)) return 'skipped';
    if (await confirm(providerDocumentId)) return keep();
    // Tentativas anteriores continuam assináveis no provedor: as sem ato nenhum também saem, uma vez cada.
    const earlier = (Array.isArray(pack.attempts) ? pack.attempts : []) as Array<{ providerDocumentId?: string | null; signedStoragePath?: string | null; endedStatus?: string }>;
    const done = new Set<string>(Array.isArray(pack.cancelledDocumentIds) ? pack.cancelledDocumentIds : []);
    for (const attempt of earlier) {
      const id = attempt.providerDocumentId;
      if (!id || done.has(id) || id === providerDocumentId || attempt.signedStoragePath || ['signed', 'refused'].includes(String(attempt.endedStatus))) continue;
      if (!await check(snapshot, request)) return 'skipped';
      if (await confirm(id)) continue;
      if (!await check(snapshot, request)) return 'skipped';
      await remove(id);
      done.add(id);
      const updated = await ref.update({ cancelledDocumentIds: [...done] }, { lastUpdateTime: snapshot.updateTime! });
      const latest = await ref.get();
      if (!latest.updateTime?.isEqual(updated.writeTime)) return 'skipped';
      snapshot = latest;
    }
    if (!await check(snapshot, request)) return 'skipped';
    await remove(providerDocumentId);
  } catch {
    return retry('A Autentique não confirmou o cancelamento. Nova tentativa na próxima hora.');
  }
  const at = deps.now().toISOString();
  return deps.hrDb.runTransaction(async (tx) => {
    const [current, signature] = await Promise.all([tx.get(ref), tx.get(requestRef)]);
    // O webhook pode ter gravado um ato entre a conferência e agora: ele prevalece sobre o cancelamento.
    if (!current.updateTime?.isEqual(snapshot!.updateTime!) || !closingRequestBelongs(signature, scope)
      || !signature.updateTime?.isEqual(request.updateTime!) || ACTED.includes(String(signature.get('status')))) return 'skipped' as const;
    tx.update(ref, { cancelRequestedAt: null, status: 'cancelled', cancelledAt: at, cancelError: null, lastError: CANCELLED_BY_REOPENING });
    if (signature.exists) tx.update(requestRef, { status: 'cancelled', cancelledAt: at, updatedAt: at });
    return 'cancelled' as const;
  });
}
