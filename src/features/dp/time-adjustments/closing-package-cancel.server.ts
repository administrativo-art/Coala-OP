import 'server-only';

/**
 * Reabrir uma organização cancela, na Autentique, os pacotes ainda não assinados de quem perdeu o resultado do mês.
 * A intenção é gravada na transação da reabertura; a exclusão no provedor vem depois e, se falhar, a rotina de hora
 * em hora tenta de novo. Pacote já assinado nunca é tocado. O fechamento geral não usa este caminho.
 */
import type { DocumentReference, Firestore, Transaction } from 'firebase-admin/firestore';

import { deleteAutentiqueDocument, getAutentiqueDocumentSignatures } from '@/lib/autentique.server';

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
  return found.filter((doc) => doc.exists && CANCELLABLE.includes(String(doc.get('status'))));
}

/**
 * Exclui no provedor e marca o pacote como cancelado, só com a confirmação do provedor de que ninguém assinou nem
 * recusou. Com ato do trabalhador, a intenção é encerrada e o documento fica. Sem conseguir consultar, nada é excluído.
 */
export async function cancelRequestedPackage(ref: DocumentReference, deps: CancelPackageDependencies): Promise<'cancelled' | 'skipped' | 'failed'> {
  const pack = (await ref.get()).data();
  if (!pack?.cancelRequestedAt || !CANCELLABLE.includes(String(pack.status))) return 'skipped';
  const requestRef = deps.hrDb.collection('hrSignatureRequests').doc(String(pack.signatureRequestId));
  const request = await requestRef.get();
  const keep = async () => { await ref.update({ cancelRequestedAt: null, cancelError: KEPT }); return 'skipped' as const; };
  const retry = async (message: string) => { await ref.update({ cancelError: message }); return 'failed' as const; };
  if (ACTED.includes(String(request.get('status')))) return keep();
  // Só exclui o que a própria solicitação diz ser deste pacote: mesma finalidade, pessoa, mês e versão.
  const belongs = request.exists && request.get('purpose') === 'time_closing_package' && request.get('employeeUid') === pack.uid
    && request.get('competence') === pack.competence && Number(request.get('closureVersion')) === Number(pack.closureVersion);
  if (!belongs) return retry('A solicitação de assinatura não confere com este pacote. Confira com o desenvolvimento.');
  const providerDocumentId = String(pack.providerDocumentId ?? request.get('providerDocumentId') ?? '');
  if (!providerDocumentId) return retry('O envio ainda não tem documento criado na Autentique.');
  const confirm = deps.hasProviderAct ?? providerAct;
  const remove = deps.deleteDocument ?? deleteAutentiqueDocument;
  try {
    if (await confirm(providerDocumentId)) return keep();
    // Tentativas anteriores continuam assináveis no provedor: as sem ato nenhum também saem, uma vez cada.
    const earlier = (Array.isArray(pack.attempts) ? pack.attempts : []) as Array<{ providerDocumentId?: string | null; signedStoragePath?: string | null; endedStatus?: string }>;
    const done = new Set<string>(Array.isArray(pack.cancelledDocumentIds) ? pack.cancelledDocumentIds : []);
    for (const attempt of earlier) {
      const id = attempt.providerDocumentId;
      if (!id || done.has(id) || id === providerDocumentId || attempt.signedStoragePath || ['signed', 'refused'].includes(String(attempt.endedStatus))) continue;
      if (await confirm(id)) continue;
      await remove(id);
      done.add(id);
      await ref.update({ cancelledDocumentIds: [...done] });
    }
    await remove(providerDocumentId);
  } catch {
    return retry('A Autentique não confirmou o cancelamento. Nova tentativa na próxima hora.');
  }
  const at = deps.now().toISOString();
  return deps.hrDb.runTransaction(async (tx) => {
    const [current, signature] = await Promise.all([tx.get(ref), tx.get(requestRef)]);
    // O webhook pode ter gravado um ato entre a conferência e agora: ele prevalece sobre o cancelamento.
    if (!CANCELLABLE.includes(String(current.get('status'))) || ACTED.includes(String(signature.get('status')))) return 'skipped' as const;
    tx.update(ref, { status: 'cancelled', cancelledAt: at, cancelError: null, lastError: CANCELLED_BY_REOPENING });
    if (signature.exists) tx.update(requestRef, { status: 'cancelled', cancelledAt: at, updatedAt: at });
    return 'cancelled' as const;
  });
}
