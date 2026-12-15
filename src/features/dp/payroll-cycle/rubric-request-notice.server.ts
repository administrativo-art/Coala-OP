import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';
import { sendEmail } from '@/lib/email/resend';
import { assertPayrollExternalProvider } from './demo-external-guard';

export const RUBRIC_REQUEST_PORTAL_URL = 'https://op.coalashakes.com/prestadores';

/**
 * Texto do aviso ao contador. Propositalmente sem nome, CPF, valores nem rubricas: só diz que há pedido no portal.
 * (Decisão do plano, seção 5, passo 4.)
 */
export function rubricRequestNoticeContent(competence: string) {
  const month = `${competence.slice(5, 7)}/${competence.slice(0, 4)}`;
  const text = `Há uma solicitação de correção da folha de ${month} no Portal do Contador.\nAcesse: ${RUBRIC_REQUEST_PORTAL_URL}`;
  return { subject: `Solicitação de correção no portal · folha ${month}`, text,
    html: `<p>Há uma solicitação de correção da folha de ${month} no Portal do Contador.</p><p><a href="${RUBRIC_REQUEST_PORTAL_URL}">Abrir o portal</a></p>` };
}

export type RubricRequestNoticeDeps = { mainDb: Firestore; hrDb: Firestore; now: () => Date; send: typeof sendEmail };
export const defaultRubricNoticeSend: typeof sendEmail = async (...args) => { assertPayrollExternalProvider('resend'); return sendEmail(...args); };

/** Envia um aviso por lote de pedidos (chave de idempotência do provedor) e grava o resultado em cada um; nunca desfaz o pedido se falhar. */
export async function sendRubricRequestNotice(deps: RubricRequestNoticeDeps,
  request: { ids: string[]; batchId: string; competence: string; memberId: string; workspaceId: string }): Promise<'sent' | 'failed'> {
  const refs = request.ids.map((id) => deps.hrDb.collection('dp_payrollRubricRequests').doc(id));
  const record = (fields: Record<string, unknown>) => Promise.all(refs.map((ref) => ref.update(fields).catch(() => undefined)));
  let sent: { id: string };
  try {
    const member = await deps.mainDb.collection('providerMembers').doc(request.memberId).get();
    const email = member.get('email');
    if (!member.exists || member.get('workspaceId') !== request.workspaceId || member.get('active') !== true
      || member.get('profile') !== 'accounting' || typeof email !== 'string' || !email.includes('@')) throw new Error('recipient');
    const content = rubricRequestNoticeContent(request.competence);
    sent = await deps.send({ to: email, ...content, idempotencyKey: `payroll_rubric_request_${request.batchId}` });
  } catch {
    await record({ noticeStatus: 'failed', noticeAt: deps.now().toISOString() });
    return 'failed';
  }
  // O e-mail já saiu: falhar só em registrar o resultado não pode virar falso aviso de falha para o RH.
  await record({ noticeStatus: 'sent', noticeProviderId: sent.id, noticeAt: deps.now().toISOString() });
  return 'sent';
}
