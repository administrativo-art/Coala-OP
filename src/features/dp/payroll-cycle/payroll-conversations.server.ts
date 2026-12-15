import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { resolveResponsibilityCoverage } from '@/features/dp/responsibility-coverage/service.server';
import { payrollConversationActionSchema, payrollConversationReadSchema, payrollStaffActionSchema,
  payrollStaffConversationSchema, payrollStaffQueueSchema, payrollStaffRubricActionSchema } from './model';
import { suggestRubricTreatment, type RubricLine } from './rubric-treatment';
import type { MirrorSnapshot } from '@/features/dp/time-adjustments/mirror-core';
import { assertActionablePayrollPreview, currentPayrollPreview } from './preview-head.server';
import { assertPayslipCoverage } from './payslip-coverage.server';
import { payrollSemanticHash } from './semantic-hash';
import { deliverPayrollNotice } from './payroll-notification.server';
import { defaultRubricNoticeSend, sendRubricRequestNotice } from './rubric-request-notice.server';
import type { sendEmail } from '@/lib/email/resend';
import { buildCaseRecord, caseRecordId, type CaseOutcome } from './case-record';

const fail = (code: string, safeMessage: string, kind: 'CONFLICT' | 'AUTHORIZATION' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage });
/** Horas corridas sem resposta da colaboradora, contadas a partir da resposta do RH (decisão de 12/12/2026; eram 48). */
export const PAYROLL_CONVERSATION_INACTIVITY_HOURS = 12;
const deadline = (now: Date) => new Date(now.getTime() + PAYROLL_CONVERSATION_INACTIVITY_HOURS * 60 * 60_000).toISOString();
/** Chave estável da rubrica dentro do mapa de revisões (o código do recibo pode ter caracteres que quebram caminhos). */
const rubricKey = (code: string) => payrollSemanticHash(['rubric', code]).slice(0, 16);
type RubricEntry = { key: string; code: string; name: string; side: string; amountCents: number; raisedAt: string };
type RubricReview = { status: 'analysis' | 'clarified' | 'rectify'; conclusion: string | null; decidedBy?: string; decidedByName?: string; decidedAt?: string };
const printedLines = (preview: FirebaseFirestore.DocumentSnapshot) =>
  (((preview.get('printed') as { lines?: RubricLine[] } | undefined)?.lines) ?? []);
/** Rubrica levantada: só existe se estiver no recibo congelado da prévia; nunca confia no texto enviado. */
function rubricFromReceipt(preview: FirebaseFirestore.DocumentSnapshot, code: string, at: string): RubricEntry {
  const line = printedLines(preview).find((item) => item.code === code);
  if (!line) throw fail('DP_PAYSLIP_RUBRIC_UNKNOWN', 'Esta rubrica não está no recibo.');
  return { key: rubricKey(code), code: line.code, name: line.description, side: line.side, amountCents: line.amountCents, raisedAt: at };
}
const rubricsOf = (conversation: FirebaseFirestore.DocumentSnapshot) => ((conversation.get('rubrics') ?? []) as RubricEntry[]);
const photoOf = (user: FirebaseFirestore.DocumentSnapshot) => {
  const url = user.get('avatarUrl');
  return typeof url === 'string' && url.length <= 600 && url.startsWith('https://') ? url : null;
};
const employeeNameOf = (preview: FirebaseFirestore.DocumentSnapshot) =>
  ((preview.get('mirrorSnapshot') as { employee?: { name?: string } } | undefined)?.employee?.name ?? '').slice(0, 120) || null;
/** Fecha o resumo pendente quando outra coisa o invalida (rubrica nova, decisão alterada, encerramento). */
function supersedePending(tx: FirebaseFirestore.Transaction, deps: Dependencies, conversation: FirebaseFirestore.DocumentSnapshot,
  summary: FirebaseFirestore.DocumentSnapshot | null, at: string) {
  if (summary?.exists && summary.get('state') === 'pending') {
    tx.update(summary.ref, { state: 'superseded', supersededAt: at });
    // O pedido ao Portal do Contador acompanha o resumo: resumo substituído, pedido substituído.
    const requestId = summary.get('rubricRequestId');
    if (typeof requestId === 'string' && requestId) tx.update(rubricRequests(deps).doc(requestId), { state: 'superseded', supersededAt: at });
  }
  return conversation.get('pendingSummaryId') ? { pendingSummaryId: null } : {};
}
/** Registro estruturado do caso, gravado na mesma transação que encerra a conversa (idempotente: id fixo pela conversa). */
function recordCase(tx: FirebaseFirestore.Transaction, deps: Dependencies, conversation: FirebaseFirestore.DocumentSnapshot,
  preview: FirebaseFirestore.DocumentSnapshot, outcome: CaseOutcome, closedAt: string, decisions?: Record<string, string>) {
  tx.set(deps.hrDb.collection('dp_payrollCaseRecords').doc(caseRecordId(conversation.id)),
    buildCaseRecord({ conversation: { get: (field) => field === 'id' ? conversation.id : conversation.get(field) }, preview, outcome, closedAt, decisions }));
}
const rubricRequests = (deps: Dependencies) => deps.hrDb.collection('dp_payrollRubricRequests');
const messagesCollection = (deps: Dependencies) => deps.hrDb.collection('dp_payrollConversationMessages');
async function pendingSummary(tx: FirebaseFirestore.Transaction, deps: Dependencies, conversation: FirebaseFirestore.DocumentSnapshot) {
  const id = String(conversation.get('pendingSummaryId') ?? '');
  return id ? tx.get(messagesCollection(deps).doc(id)) : null;
}
const messageId = (conversationId: string, sequence: number) => payrollSemanticHash([conversationId, sequence]);
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  coverage: typeof assertPayslipCoverage; send: typeof sendEmail };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(), coverage: assertPayslipCoverage, send: defaultRubricNoticeSend };

async function ownerPreview(actor: ServerUserContext, competence: string, deps: Dependencies, previewId?: string) {
  if (actor.viewAs || !/^[A-Za-z0-9_-]{1,180}$/.test(actor.decoded.uid))
    throw fail('DP_PAYSLIP_OWNER_DENIED', 'Consulte apenas seu contracheque.', 'AUTHORIZATION');
  const user = await deps.mainDb.collection('users').doc(actor.decoded.uid).get();
  const employeeId = String(user.get('hrEmployeeId') ?? '');
  const employee = employeeId ? await deps.hrDb.collection('employees').doc(employeeId).get() : null;
  const preview = previewId ? await deps.hrDb.collection('dp_payrollPersonPreviews').doc(previewId).get()
    : (await currentPayrollPreview(deps.hrDb, actor.workspace_id, competence, actor.decoded.uid)).preview;
  const ref = preview.ref;
  if (!user.exists || user.get('workspaceId') && user.get('workspaceId') !== actor.workspace_id
    || !employee?.exists || employee.get('auth_uid') !== actor.decoded.uid
    || !preview.exists || preview.get('workspaceId') !== actor.workspace_id
    || preview.get('uid') !== actor.decoded.uid || preview.get('employeeId') !== employeeId || preview.get('competence') !== competence
    || !(preview.get('subjectKeys') as string[] | undefined)?.includes(`main.users:${actor.decoded.uid}`)
    || !(preview.get('subjectKeys') as string[] | undefined)?.includes(`hr.employees:${employeeId}`))
    throw fail('DP_PAYSLIP_OWNER_DENIED', 'Contracheque não pertence ao titular.', 'AUTHORIZATION');
  return { ref, preview, employeeId };
}

async function ownerConversation(actor: ServerUserContext, competence: string, id: string, deps: Dependencies) {
  const conversation = await deps.hrDb.collection('dp_payrollConversations').doc(id).get();
  const previewId = conversation.get('previewId');
  if (conversation.get('workspaceId') !== actor.workspace_id || conversation.get('competence') !== competence
    || conversation.get('uid') !== actor.decoded.uid || !/^[a-f0-9]{64}$/.test(previewId))
    throw fail('DP_PAYSLIP_CONVERSATION_OWNER_DENIED', 'Conversa não pertence ao titular.', 'AUTHORIZATION');
  const result = await ownerPreview(actor, competence, deps, previewId);
  if (conversation.get('previewHash') !== result.preview.get('previewHash') || conversation.get('employeeId') !== result.employeeId)
    throw fail('DP_PAYSLIP_CONVERSATION_OWNER_DENIED', 'O vínculo da conversa mudou.', 'AUTHORIZATION');
  return { ...result, conversation };
}

async function staffPreview(actor: ServerUserContext, previewId: string, deps: Dependencies) {
  if (actor.viewAs || actor.permissions.dp?.view !== true || actor.permissions.dp?.payslips?.respond !== true)
    throw fail('DP_PAYSLIP_RESPOND_DENIED', 'Sem permissão de atendimento de contracheques.', 'AUTHORIZATION');
  const ref = deps.hrDb.collection('dp_payrollPersonPreviews').doc(previewId), preview = await ref.get();
  if (!preview.exists || preview.get('workspaceId') !== actor.workspace_id
    || !(preview.get('subjectKeys') as string[] | undefined)?.includes(`main.users:${preview.get('uid')}`))
    throw fail('DP_PAYSLIP_CONVERSATION_SOURCE_INVALID', 'Prévia da conversa indisponível.');
  await deps.coverage(actor.workspace_id, (preview.get('unitIds') ?? []) as string[], actor);
  return { ref, preview };
}

/** Employee opens, writes, raises rubrics, confirms a summary or closes; HR cannot close on their behalf. Messages are append-only. */
export async function actOnOwnPayrollConversation(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollConversationActionSchema.parse(raw), deps = { ...defaults, ...injected };
  const { ref, preview, employeeId } = input.action === 'open' ? await ownerPreview(actor, input.competence, deps)
    : await ownerConversation(actor, input.competence, input.conversationId, deps);
  const uid = actor.decoded.uid, at = deps.now().toISOString();
  const activeId = String(preview.get('activeConversationId') ?? '');
  const targetId = input.action === 'open'
    ? payrollSemanticHash([ref.id, input.operationId]) : input.conversationId;
  const conversationRef = deps.hrDb.collection('dp_payrollConversations').doc(targetId);
  const operationHash = payrollSemanticHash({ input, uid });
  const profile = await deps.mainDb.collection('users').doc(uid).get();
  const author = { authorUid: uid, authorRole: 'employee', authorName: employeeNameOf(preview), authorPhotoUrl: photoOf(profile) };
  const keys = { subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`], actorKeys: [`main.users:${uid}`] };
  const noticePending = (fresh: FirebaseFirestore.DocumentSnapshot) =>
    !fresh.get('supersededBy') && !['signed', 'refused'].includes(String(fresh.get('signatureStatus')));
  return deps.hrDb.runTransaction(async (tx) => {
    const [freshPreview, conversation] = await Promise.all([tx.get(ref), tx.get(conversationRef)]);
    if (freshPreview.get('previewHash') !== preview.get('previewHash') || freshPreview.get('status') !== 'available')
      throw fail('DP_PAYSLIP_CONVERSATION_SOURCE_STALE', 'O contracheque mudou. Atualize a conversa.');
    if (input.action === 'open') {
      if (conversation.exists) {
        if (conversation.get('previewId') !== ref.id || conversation.get('openOperationHash') !== operationHash)
          throw fail('DP_PAYSLIP_CONVERSATION_REPLAY_CONFLICT', 'A operação mudou.');
        return { conversationId: targetId, revision: conversation.get('revision'), replayed: true };
      }
      if ((freshPreview.get('signatureStatus') ?? 'not_started') !== 'not_started')
        throw fail('DP_PAYSLIP_CONVERSATION_FINAL', 'Este documento já iniciou a decisão de assinatura.');
      if (freshPreview.get('activeConversationId')) throw fail('DP_PAYSLIP_CONVERSATION_ALREADY_OPEN', 'Já existe conversa aberta.');
      if (input.expectedPreviewHash !== preview.get('previewHash')) throw fail('DP_PAYSLIP_CONVERSATION_SOURCE_STALE', 'A prévia mudou.');
      await assertActionablePayrollPreview(deps.hrDb, tx, freshPreview);
      const rubrics = [...new Set(input.rubricCodes)].map((code) => rubricFromReceipt(preview, code, at));
      const sequence = Number(freshPreview.get('conversationSequence') ?? 0) + 1;
      // A conversa só existe a partir da primeira mensagem; as rubricas escolhidas antes entram junto com ela.
      tx.create(conversationRef, { id: targetId, workspaceId: actor.workspace_id, previewId: ref.id,
        previewHash: preview.get('previewHash'), uid, employeeId, competence: input.competence,
        unitIds: preview.get('unitIds'), status: 'open', waitingFor: 'hr', deadlineAt: null,
        revision: 1, messageCount: 1, openedAt: at, openOperationId: input.operationId,
        openOperationHash: operationHash, rubrics,
        rubricReviews: Object.fromEntries(rubrics.map((item) => [item.key, { status: 'analysis', conclusion: null }])),
        pendingSummaryId: null, ...keys });
      tx.create(messagesCollection(deps).doc(messageId(targetId, 1)), {
        workspaceId: actor.workspace_id, previewId: ref.id, conversationId: targetId, uid, employeeId,
        sequence: 1, kind: 'text', ...author, text: input.message, at, operationId: input.operationId, operationHash, ...keys });
      tx.update(ref, { activeConversationId: targetId, conversationSequence: sequence,
        conversationStatus: 'awaiting_hr', noticePending: true, updatedAt: at });
      return { conversationId: targetId, revision: 1, replayed: false };
    }
    if (!conversation.exists || conversation.get('workspaceId') !== actor.workspace_id
      || conversation.get('previewId') !== ref.id || conversation.get('uid') !== uid)
      throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa atual indisponível.');
    if (conversation.get('lastOperationId') === input.operationId) {
      if (conversation.get('lastOperationHash') !== operationHash) throw fail('DP_PAYSLIP_CONVERSATION_REPLAY_CONFLICT', 'A operação mudou.');
      return { conversationId: targetId, revision: conversation.get('revision'), replayed: true,
        ...(input.action === 'confirmSummary' ? { rectifyRubricCodes: conversation.get('rectifyRubricCodes') ?? [] } : {}) };
    }
    if (activeId !== targetId || freshPreview.get('activeConversationId') !== targetId)
      throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa atual indisponível.');
    if (conversation.get('status') !== 'open' || conversation.get('revision') !== input.expectedRevision)
      throw fail('DP_PAYSLIP_CONVERSATION_CAS', 'Conversa atualizada; recarregue.');
    const summary = await pendingSummary(tx, deps, conversation);
    const revision = input.expectedRevision + 1;
    const op = { lastOperationId: input.operationId, lastOperationHash: operationHash };
    const appendEmployeeMessage = (text: string) => {
      const sequence = Number(conversation.get('messageCount') ?? 0) + 1;
      tx.create(messagesCollection(deps).doc(messageId(targetId, sequence)), {
        workspaceId: actor.workspace_id, previewId: ref.id, conversationId: targetId, uid, employeeId,
        sequence, kind: 'text', ...author, text, at, operationId: input.operationId, operationHash, ...keys });
      return sequence;
    };
    if (input.action === 'close') {
      recordCase(tx, deps, conversation, freshPreview, input.result === 'resolved' ? 'employee_resolved' : 'employee_unresolved', at);
      tx.update(conversationRef, { status: 'closed', waitingFor: null, deadlineAt: null, closeKind: 'employee',
        result: input.result, closeReason: input.reason, closedBy: uid, closedAt: at, revision,
        ...supersedePending(tx, deps, conversation, summary, at), ...op });
      tx.update(ref, { activeConversationId: null, conversationStatus: 'closed', noticePending: noticePending(freshPreview), updatedAt: at });
    } else if (input.action === 'addRubric') {
      const rubrics = rubricsOf(conversation), entry = rubricFromReceipt(preview, input.rubricCode, at);
      if (rubrics.some((item) => item.key === entry.key)) throw fail('DP_PAYSLIP_RUBRIC_ALREADY_RAISED', 'Esta rubrica já está na conversa.');
      if (rubrics.length >= 20) throw fail('DP_PAYSLIP_RUBRIC_LIMIT', 'Limite de rubricas na conversa atingido.');
      // Rubrica nova invalida o resumo pendente: o RH precisa tratá-la e enviar outro.
      tx.update(conversationRef, { rubrics: [...rubrics, entry], [`rubricReviews.${entry.key}`]: { status: 'analysis', conclusion: null },
        waitingFor: 'hr', deadlineAt: null, revision, lastEmployeeAt: at, ...supersedePending(tx, deps, conversation, summary, at), ...op });
      tx.update(ref, { conversationStatus: 'awaiting_hr', noticePending: noticePending(freshPreview), updatedAt: at });
    } else if (input.action === 'confirmSummary' || input.action === 'requestReview') {
      if (!summary?.exists || summary.id !== input.summaryId || summary.get('state') !== 'pending'
        || summary.get('conversationId') !== targetId)
        throw fail('DP_PAYSLIP_SUMMARY_NOT_PENDING', 'Este resumo não está mais aguardando sua resposta.');
      if (input.action === 'confirmSummary') {
        const rectify = ((summary.get('summary') as { items: Array<{ code: string; status: string }> }).items)
          .filter((item) => item.status === 'rectify').map((item) => item.code);
        tx.update(summary.ref, { state: 'confirmed', confirmedAt: at });
        recordCase(tx, deps, conversation, freshPreview, 'summary_confirmed', at, Object.fromEntries(
          ((summary.get('summary') as { items: Array<{ code: string; status: string }> }).items).map((item) => [item.code, item.status])));
        const requestId = summary.get('rubricRequestId');
        if (typeof requestId === 'string' && requestId) tx.update(rubricRequests(deps).doc(requestId), { state: 'confirmed', confirmedAt: at });
        // Quem encerra é a colaboradora, ao confirmar. As rubricas a retificar ficam registradas para a retificação (P6).
        tx.update(conversationRef, { status: 'closed', waitingFor: null, deadlineAt: null, closeKind: 'summary_confirmed',
          result: 'resolved', closeReason: null, closedBy: uid, closedAt: at, pendingSummaryId: null,
          rectifyRubricCodes: rectify, revision, ...op });
        // Reconhecido como errado pelo RH: enquanto a retificação não chega (P6), a decisão de assinar ou recusar fica travada.
        tx.update(ref, { activeConversationId: null, conversationStatus: 'closed', noticePending: noticePending(freshPreview), updatedAt: at,
          ...(rectify.length ? { rectificationPending: { conversationId: targetId, rubricCodes: rectify, since: at } } : {}) });
        return { conversationId: targetId, revision, replayed: false, rectifyRubricCodes: rectify };
      }
      const sequence = appendEmployeeMessage(input.message);
      tx.update(summary.ref, { state: 'review_requested', reviewRequestedAt: at });
      // "Ainda tenho dúvida" cancela o pedido ao contador: nada é corrigido enquanto ela não confirmar um resumo.
      const requestId = summary.get('rubricRequestId');
      if (typeof requestId === 'string' && requestId) tx.update(rubricRequests(deps).doc(requestId), { state: 'superseded', supersededAt: at });
      // Dúvida: as rubricas voltam para o RH decidir de novo, mantendo a conclusão anterior como ponto de partida.
      const reset = Object.fromEntries(rubricsOf(conversation).map((item) => [`rubricReviews.${item.key}.status`, 'analysis']));
      tx.update(conversationRef, { ...reset, pendingSummaryId: null, waitingFor: 'hr', deadlineAt: null,
        messageCount: sequence, revision, lastEmployeeAt: at, ...op });
      tx.update(ref, { conversationStatus: 'awaiting_hr', noticePending: noticePending(freshPreview), updatedAt: at });
    } else {
      const sequence = appendEmployeeMessage(input.message);
      tx.update(conversationRef, { waitingFor: 'hr', deadlineAt: null, messageCount: sequence,
        revision, lastEmployeeAt: at, ...op });
      tx.update(ref, { conversationStatus: 'awaiting_hr', noticePending: noticePending(freshPreview), updatedAt: at });
    }
    return { conversationId: targetId, revision, replayed: false };
  });
}

/** Staff message stores the current public HR name and current named coverage; no payroll or admin bypass. */
export async function replyPayrollConversation(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollStaffConversationSchema.parse(raw), deps = { ...defaults, ...injected };
  const conversationRef = deps.hrDb.collection('dp_payrollConversations').doc(input.conversationId);
  const conversation = await conversationRef.get();
  if (!conversation.exists || conversation.get('workspaceId') !== actor.workspace_id || conversation.get('status') !== 'open')
    throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa indisponível.');
  const { ref: previewRef, preview } = await staffPreview(actor, String(conversation.get('previewId')), deps);
  if (preview.get('activeConversationId') !== conversation.id || preview.get('previewHash') !== conversation.get('previewHash'))
    throw fail('DP_PAYSLIP_CONVERSATION_SOURCE_STALE', 'Vínculo da conversa mudou.');
  const staff = await deps.mainDb.collection('users').doc(actor.decoded.uid).get();
  const authorName = String(staff.get('username') ?? '').trim().slice(0, 120), authorPhotoUrl = photoOf(staff);
  if (!staff.exists || !authorName || staff.get('isActive') === false) throw fail('DP_PAYSLIP_RESPONDER_INVALID', 'Nome do responsável indisponível.');
  const operationHash = payrollSemanticHash({ input, actorUid: actor.decoded.uid }), at = deps.now().toISOString();
  const result = await deps.hrDb.runTransaction(async (tx) => {
    const [current, latestPreview] = await Promise.all([tx.get(conversationRef), tx.get(previewRef)]);
    if (current.get('lastOperationId') === input.operationId) {
      if (current.get('lastOperationHash') !== operationHash) throw fail('DP_PAYSLIP_CONVERSATION_REPLAY_CONFLICT', 'A operação mudou.');
      return { conversationId: current.id, revision: current.get('revision'),
        messageId: messageId(current.id, Number(current.get('messageCount'))), replayed: true };
    }
    if (current.get('status') !== 'open' || current.get('revision') !== input.expectedRevision
      || current.get('previewHash') !== latestPreview.get('previewHash')
      || latestPreview.get('activeConversationId') !== current.id)
      throw fail('DP_PAYSLIP_CONVERSATION_CAS', 'Conversa atualizada; recarregue.');
    const sequence = Number(current.get('messageCount') ?? 0) + 1, revision = input.expectedRevision + 1;
    const replyMessageId = messageId(current.id, sequence);
    tx.create(deps.hrDb.collection('dp_payrollConversationMessages').doc(replyMessageId), {
      workspaceId: actor.workspace_id, previewId: previewRef.id, conversationId: current.id,
      uid: current.get('uid'), employeeId: current.get('employeeId'), sequence,
      kind: 'text', authorUid: actor.decoded.uid, authorRole: 'hr', authorName, authorPhotoUrl, text: input.message, at,
      operationId: input.operationId, operationHash,
      recipientUid: current.get('uid'), notificationKind: 'hr_reply', notificationStatus: 'pending',
      subjectKeys: current.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`] });
    tx.update(conversationRef, { waitingFor: 'employee', deadlineAt: deadline(deps.now()),
      messageCount: sequence, revision, lastHrReplyAt: at, lastHrName: authorName,
      lastOperationId: input.operationId, lastOperationHash: operationHash });
    tx.update(previewRef, { conversationStatus: 'awaiting_employee', noticePending: !latestPreview.get('supersededBy'), updatedAt: at });
    return { conversationId: current.id, revision, messageId: replyMessageId, replayed: false };
  });
  await deliverPayrollNotice(deps.hrDb.collection('dp_payrollConversationMessages').doc(result.messageId),
    actor.workspace_id, String(conversation.get('uid')), 'hr_reply', deps);
  return result;
}

type StaffRubricInput = Extract<ReturnType<typeof payrollStaffRubricActionSchema.parse>, { action: 'decide' | 'sendSummary' }>;

/** Decisão por rubrica e envio do resumo: mesma autoridade e cobertura nomeada da resposta; nunca altera pagamento nem assinatura. */
async function staffRubricAction(actor: ServerUserContext, input: StaffRubricInput, deps: Dependencies) {
  const conversationRef = deps.hrDb.collection('dp_payrollConversations').doc(input.conversationId);
  const conversation = await conversationRef.get();
  if (!conversation.exists || conversation.get('workspaceId') !== actor.workspace_id || conversation.get('status') !== 'open')
    throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa indisponível.');
  const { ref: previewRef, preview } = await staffPreview(actor, String(conversation.get('previewId')), deps);
  if (preview.get('activeConversationId') !== conversation.id || preview.get('previewHash') !== conversation.get('previewHash'))
    throw fail('DP_PAYSLIP_CONVERSATION_SOURCE_STALE', 'Vínculo da conversa mudou.');
  const staff = await deps.mainDb.collection('users').doc(actor.decoded.uid).get();
  const authorName = String(staff.get('username') ?? '').trim().slice(0, 120);
  if (!staff.exists || !authorName || staff.get('isActive') === false) throw fail('DP_PAYSLIP_RESPONDER_INVALID', 'Nome do responsável indisponível.');
  const operationHash = payrollSemanticHash({ input, actorUid: actor.decoded.uid }), at = deps.now().toISOString();
  const cycleRef = deps.hrDb.collection('dp_payrollCycles').doc(String(preview.get('cycleId')));
  const result = await deps.hrDb.runTransaction(async (tx) => {
    const [current, latestPreview] = await Promise.all([tx.get(conversationRef), tx.get(previewRef)]);
    if (current.get('lastOperationId') === input.operationId) {
      if (current.get('lastOperationHash') !== operationHash) throw fail('DP_PAYSLIP_CONVERSATION_REPLAY_CONFLICT', 'A operação mudou.');
      return { conversationId: current.id, revision: current.get('revision'), summaryId: current.get('lastSummaryId') ?? null, replayed: true, request: null };
    }
    if (current.get('status') !== 'open' || current.get('revision') !== input.expectedRevision
      || current.get('previewHash') !== latestPreview.get('previewHash') || latestPreview.get('activeConversationId') !== current.id)
      throw fail('DP_PAYSLIP_CONVERSATION_CAS', 'Conversa atualizada; recarregue.');
    const summary = await pendingSummary(tx, deps, current);
    const rubrics = rubricsOf(current), revision = input.expectedRevision + 1;
    const reviews = (current.get('rubricReviews') ?? {}) as Record<string, RubricReview>;
    const op = { lastOperationId: input.operationId, lastOperationHash: operationHash };
    if (input.action === 'decide') {
      const entry = rubrics.find((item) => item.code === input.rubricCode);
      if (!entry) throw fail('DP_PAYSLIP_RUBRIC_UNKNOWN', 'Esta rubrica não está na conversa.');
      // Mudar uma decisão invalida o resumo já enviado: a colaboradora não confirma uma conclusão que deixou de valer.
      const supersede = supersedePending(tx, deps, current, summary, at);
      tx.update(conversationRef, { [`rubricReviews.${entry.key}`]: { status: input.status, conclusion: input.conclusion,
        decidedBy: actor.decoded.uid, decidedByName: authorName, decidedAt: at },
        ...(summary?.exists && summary.get('state') === 'pending' ? { waitingFor: 'hr', deadlineAt: null } : {}),
        revision, ...supersede, ...op });
      return { conversationId: current.id, revision, summaryId: null, replayed: false, request: null };
    }
    if (!rubrics.length || rubrics.some((item) => !['clarified', 'rectify'].includes(String(reviews[item.key]?.status))))
      throw fail('DP_PAYSLIP_SUMMARY_INCOMPLETE', 'Decida todas as rubricas antes de enviar o resumo.');
    const sequence = Number(current.get('messageCount') ?? 0) + 1, summaryId = messageId(current.id, sequence);
    const items = rubrics.map((item) => ({ key: item.key, code: item.code, name: item.name, status: reviews[item.key].status,
      conclusion: reviews[item.key].conclusion }));
    // Rubrica a corrigir pede o Portal do Contador no mesmo clique; sem portal habilitado, nada é enviado.
    const needsRequest = items.some((item) => item.status === 'rectify');
    const cycle = needsRequest ? await tx.get(cycleRef) : null;
    if (needsRequest && (!cycle?.exists || cycle.get('workspaceId') !== actor.workspace_id || cycle.id !== latestPreview.get('cycleId')
      || !cycle.get('portalEnableId') || !cycle.get('portalMemberId') || !cycle.get('portalOfficeId')))
      throw fail('DP_PAYSLIP_PORTAL_REQUIRED', 'Habilite o Portal do Contador desta regional antes de enviar um resumo com rubrica a corrigir.');
    supersedePending(tx, deps, current, summary, at);
    const requestId = needsRequest ? payrollSemanticHash(['rubric-request', summaryId]) : null;
    if (requestId && cycle) tx.create(rubricRequests(deps).doc(requestId), {
      workspaceId: actor.workspace_id, cycleId: cycle.id, previewId: previewRef.id, conversationId: current.id, summaryId,
      uid: current.get('uid'), competence: latestPreview.get('competence'), state: 'awaiting_employee',
      items: items.filter((item) => item.status === 'rectify').map((item) => ({ code: item.code, name: item.name, conclusion: item.conclusion })),
      recipientMemberId: cycle.get('portalMemberId'), recipientOfficeId: cycle.get('portalOfficeId'),
      createdBy: actor.decoded.uid, createdByName: authorName, createdAt: at, noticeStatus: 'pending',
      subjectKeys: current.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`] });
    tx.create(messagesCollection(deps).doc(summaryId), {
      workspaceId: actor.workspace_id, previewId: previewRef.id, conversationId: current.id,
      uid: current.get('uid'), employeeId: current.get('employeeId'), sequence, kind: 'summary', state: 'pending',
      ...(requestId ? { rubricRequestId: requestId } : {}),
      summary: { items }, authorUid: actor.decoded.uid, authorRole: 'hr', authorName, authorPhotoUrl: photoOf(staff),
      text: 'Resumo do RH', at, operationId: input.operationId, operationHash,
      recipientUid: current.get('uid'), notificationKind: 'hr_reply', notificationStatus: 'pending',
      subjectKeys: current.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`] });
    tx.update(conversationRef, { waitingFor: 'employee', deadlineAt: deadline(deps.now()), pendingSummaryId: summaryId,
      lastSummaryId: summaryId, messageCount: sequence, revision, lastHrReplyAt: at, lastHrName: authorName, ...op });
    tx.update(previewRef, { conversationStatus: 'awaiting_employee', noticePending: !latestPreview.get('supersededBy'), updatedAt: at });
    return { conversationId: current.id, revision, summaryId, replayed: false,
      request: requestId && cycle ? { id: requestId, competence: String(latestPreview.get('competence')), memberId: String(cycle.get('portalMemberId')) } : null };
  });
  if (input.action === 'sendSummary' && result.summaryId && !result.replayed)
    await deliverPayrollNotice(messagesCollection(deps).doc(result.summaryId), actor.workspace_id, String(conversation.get('uid')), 'hr_reply', deps);
  const accountantNotice = result.request && !result.replayed
    ? await sendRubricRequestNotice(deps, { ...result.request, workspaceId: actor.workspace_id }) : null;
  return { ...result, request: undefined, accountantNotice };
}

/** Entrada única do atendimento: resposta simples (compatível com o corpo antigo) ou ação por rubrica. */
export async function actOnStaffPayrollConversation(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollStaffActionSchema.parse(raw), deps = { ...defaults, ...injected };
  if ('action' in input) return staffRubricAction(actor, input, deps);
  return replyPayrollConversation(actor, input, injected);
}

async function messages(deps: Dependencies, conversationId: string, workspaceId: string, uid: string,
  limit: number, cursorId?: string) {
  const cursor = cursorId ? await deps.hrDb.collection('dp_payrollConversationMessages').doc(cursorId).get() : null;
  if (cursor && (!cursor.exists || cursor.get('conversationId') !== conversationId
    || cursor.get('workspaceId') !== workspaceId || cursor.get('uid') !== uid))
    throw fail('DP_PAYSLIP_MESSAGE_CURSOR_INVALID', 'Atualize a conversa.');
  let query = deps.hrDb.collection('dp_payrollConversationMessages').where('conversationId', '==', conversationId)
    .orderBy('sequence').limit(limit + 1);
  if (cursor) query = query.startAfter(cursor);
  const page = await query.get();
  if (page.docs.some((doc) => doc.get('workspaceId') !== workspaceId || doc.get('uid') !== uid))
    throw fail('DP_PAYSLIP_MESSAGE_SCOPE_INVALID', 'Histórico da conversa inconsistente.');
  return { items: page.docs.slice(0, limit).map((doc) => ({ id: doc.id, sequence: doc.get('sequence'),
    kind: doc.get('kind') ?? 'text', authorRole: doc.get('authorRole'), authorName: doc.get('authorName') ?? null,
    authorPhotoUrl: doc.get('authorPhotoUrl') ?? null, text: doc.get('text'), at: doc.get('at'),
    ...(doc.get('kind') === 'summary' ? { state: doc.get('state'), summary: doc.get('summary') } : {}) })),
    nextCursor: page.size > limit ? page.docs[limit - 1].id : null };
}

export async function readOwnPayrollConversation(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollConversationReadSchema.parse(raw), deps = { ...defaults, ...injected };
  if (input.conversationId) {
    const { conversation, ref } = await ownerConversation(actor, input.competence, input.conversationId, deps);
    if (input.previewId && input.previewId !== ref.id)
      throw fail('DP_PAYSLIP_CONVERSATION_OWNER_DENIED', 'Conversa não pertence ao titular.', 'AUTHORIZATION');
    return { conversation: { id: conversation.id, previewId: ref.id, status: conversation.get('status'), waitingFor: conversation.get('waitingFor'),
      deadlineAt: conversation.get('deadlineAt'), revision: conversation.get('revision'), result: conversation.get('result') ?? null,
      closeReason: conversation.get('closeReason') ?? null, closeKind: conversation.get('closeKind') ?? null,
      rubrics: rubricsOf(conversation), pendingSummaryId: conversation.get('pendingSummaryId') ?? null },
      messages: await messages(deps, conversation.id, actor.workspace_id, actor.decoded.uid, input.limit, input.cursor) };
  }
  const { ref, preview } = await ownerPreview(actor, input.competence, deps, input.previewId);
  const cursor = input.cursor ? await deps.hrDb.collection('dp_payrollConversations').doc(input.cursor).get() : null;
  if (cursor && (!cursor.exists || cursor.get('previewId') !== ref.id || cursor.get('uid') !== actor.decoded.uid))
    throw fail('DP_PAYSLIP_CONVERSATION_CURSOR_INVALID', 'Atualize suas conversas.');
  let query = deps.hrDb.collection('dp_payrollConversations').where('previewId', '==', ref.id)
    .orderBy('openedAt', 'desc').limit(input.limit + 1);
  if (cursor) query = query.startAfter(cursor);
  const page = await query.get();
  if (page.docs.some((doc) => doc.get('workspaceId') !== actor.workspace_id || doc.get('uid') !== actor.decoded.uid))
    throw fail('DP_PAYSLIP_CONVERSATION_SCOPE_INVALID', 'Histórico pessoal inconsistente.');
  return { activeConversationId: preview.get('activeConversationId') ?? null,
    items: page.docs.slice(0, input.limit).map((doc) => ({ id: doc.id, status: doc.get('status'),
      waitingFor: doc.get('waitingFor'), deadlineAt: doc.get('deadlineAt'), result: doc.get('result') ?? null,
      openedAt: doc.get('openedAt'), closedAt: doc.get('closedAt') ?? null, revision: doc.get('revision'),
      closeKind: doc.get('closeKind') ?? null, rubricCount: rubricsOf(doc).length })),
    nextCursor: page.size > input.limit ? page.docs[input.limit - 1].id : null };
}

/** Conversas anteriores já encerradas da mesma pessoa e do mesmo recibo, só para leitura (no máximo 5, mais recentes). */
async function staffHistory(deps: Dependencies, workspaceId: string, conversation: FirebaseFirestore.DocumentSnapshot) {
  const page = await deps.hrDb.collection('dp_payrollConversations').where('previewId', '==', conversation.get('previewId'))
    .orderBy('openedAt', 'desc').limit(6).get();
  return page.docs.filter((doc) => doc.id !== conversation.id && doc.get('status') === 'closed' && doc.get('workspaceId') === workspaceId
    && doc.get('uid') === conversation.get('uid')).slice(0, 5).map((doc) => ({ id: doc.id, openedAt: doc.get('openedAt'),
    closedAt: doc.get('closedAt') ?? null, closeKind: doc.get('closeKind') ?? null, result: doc.get('result') ?? null,
    rubricCount: rubricsOf(doc).length, rectifyRubricCodes: doc.get('rectifyRubricCodes') ?? [] }));
}

/** Current named coverages drive the queue; old assignedUid is never an access grant. One unit per page bounds cost. */
export async function readStaffPayrollConversations(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollStaffQueueSchema.parse(raw), deps = { ...defaults, ...injected };
  if (actor.viewAs || actor.permissions.dp?.view !== true || actor.permissions.dp?.payslips?.respond !== true)
    throw fail('DP_PAYSLIP_RESPOND_DENIED', 'Sem permissão de atendimento.', 'AUTHORIZATION');
  if (input.conversationId) {
    const conversation = await deps.hrDb.collection('dp_payrollConversations').doc(input.conversationId).get();
    if (!conversation.exists || conversation.get('workspaceId') !== actor.workspace_id)
      throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa indisponível.');
    const { preview } = await staffPreview(actor, String(conversation.get('previewId')), deps);
    if (input.cycleId && preview.get('cycleId') !== input.cycleId)
      throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa indisponível.');
    return { conversation: { id: conversation.id, competence: conversation.get('competence'),
      status: conversation.get('status'), waitingFor: conversation.get('waitingFor'), deadlineAt: conversation.get('deadlineAt'),
      revision: conversation.get('revision'), uid: conversation.get('uid'),
      displayName: (preview.get('mirrorSnapshot') as { employee?: { name?: string } } | undefined)?.employee?.name ?? null,
      closeKind: conversation.get('closeKind') ?? null, pendingSummaryId: conversation.get('pendingSummaryId') ?? null,
      rubrics: rubricsOf(conversation).map((item) => ({ ...item,
        review: ((conversation.get('rubricReviews') ?? {}) as Record<string, RubricReview>)[item.key] ?? { status: 'analysis', conclusion: null },
        suggestion: suggestRubricTreatment({ code: item.code, description: item.name, side: item.side, amountCents: item.amountCents },
          preview.get('mirrorSnapshot') as MirrorSnapshot) })) },
      history: await staffHistory(deps, actor.workspace_id, conversation),
      messages: await messages(deps, conversation.id, actor.workspace_id, String(conversation.get('uid')),
        input.limit, input.messageCursor) };
  }
  const coverageDocs = await deps.mainDb.collection('dp_responsibilityCoverages')
    .where('workspaceId', '==', actor.workspace_id).where('activity', '==', 'payslips')
    .where('participantKeys', 'array-contains', `main.users:${actor.decoded.uid}`).limit(101).get();
  if (coverageDocs.size > 100) throw fail('DP_PAYSLIP_COVERAGE_QUEUE_LIMIT', 'Há coberturas demais para esta fila.');
  const units = new Set<string>();
  for (const config of coverageDocs.docs) {
    const scope = config.get('scope') as { kind: 'unit' | 'unit_group'; id: string };
    const current = await resolveResponsibilityCoverage({ workspaceId: actor.workspace_id, activity: 'payslips', scope });
    if (current.active && current.eligibleUserIds.includes(actor.decoded.uid))
      current.unitIds.forEach((unit) => units.add(unit));
  }
  const ordered = [...units].sort(), index = input.unitCursor ? ordered.indexOf(input.unitCursor) : 0;
  if (input.unitCursor && index < 0) throw fail('DP_PAYSLIP_QUEUE_CURSOR_INVALID', 'Sua cobertura mudou; atualize a fila.');
  if (!ordered.length) return { items: [], nextUnitCursor: null, nextConversationCursor: null };
  const unitId = ordered[index];
  const cursor = input.conversationCursor ? await deps.hrDb.collection('dp_payrollConversations').doc(input.conversationCursor).get() : null;
  if (cursor && (!cursor.exists || cursor.get('workspaceId') !== actor.workspace_id
    || !(cursor.get('unitIds') as string[] | undefined)?.includes(unitId)))
    throw fail('DP_PAYSLIP_QUEUE_CURSOR_INVALID', 'Atualize a fila.');
  let query = deps.hrDb.collection('dp_payrollConversations').where('workspaceId', '==', actor.workspace_id)
    .where('status', '==', 'open').where('unitIds', 'array-contains', unitId).orderBy('__name__').limit(input.limit + 1);
  if (cursor) query = query.startAfter(cursor);
  const page = await query.get();
  const items = [];
  for (const doc of page.docs.slice(0, input.limit)) {
    let preview: FirebaseFirestore.DocumentSnapshot;
    try { ({ preview } = await staffPreview(actor, String(doc.get('previewId')), deps)); }
    catch (cause) { if ((cause as { code?: string }).code === 'DP_PAYSLIP_RESPOND_NOT_ASSIGNED') continue; throw cause; }
    if (input.cycleId && preview.get('cycleId') !== input.cycleId) continue;
    if (preview.get('activeConversationId') !== doc.id || preview.get('previewHash') !== doc.get('previewHash')) continue;
    items.push({ id: doc.id, competence: doc.get('competence'), uid: doc.get('uid'),
      displayName: (preview.get('mirrorSnapshot') as { employee?: { name?: string } } | undefined)?.employee?.name ?? null,
      waitingFor: doc.get('waitingFor'), revision: doc.get('revision'), openedAt: doc.get('openedAt'),
      rubricCount: rubricsOf(doc).length, summaryPending: Boolean(doc.get('pendingSummaryId')) });
  }
  return { items, unitId, nextUnitCursor: page.size > input.limit ? unitId : ordered[index + 1] ?? null,
    nextConversationCursor: page.size > input.limit ? page.docs[input.limit - 1].id : null };
}

/** Server job: only HR reply starts the 12-hour clock. CAS leaves new employee messages untouched. */
export async function closeInactivePayrollConversations(workspaceId: string, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected }, at = deps.now().toISOString();
  const page = await deps.hrDb.collection('dp_payrollConversations').where('workspaceId', '==', workspaceId)
    .where('status', '==', 'open').where('waitingFor', '==', 'employee')
    .where('deadlineAt', '<=', at).orderBy('deadlineAt').limit(101).get();
  let closed = 0;
  for (const doc of page.docs.slice(0, 100)) {
    const previewRef = deps.hrDb.collection('dp_payrollPersonPreviews').doc(String(doc.get('previewId')));
    const changed = await deps.hrDb.runTransaction(async (tx) => {
      const [current, preview] = await Promise.all([tx.get(doc.ref), tx.get(previewRef)]);
      const summary = await pendingSummary(tx, deps, current);
      if (current.get('status') !== 'open' || current.get('waitingFor') !== 'employee'
        || String(current.get('deadlineAt') ?? '') > at || current.get('revision') !== doc.get('revision')
        || preview.get('activeConversationId') !== doc.id) return false;
      recordCase(tx, deps, current, preview, 'inactivity', at);
      tx.update(doc.ref, { status: 'closed', waitingFor: null, deadlineAt: null,
        result: 'inactivity_after_hr_reply', closeKind: 'inactivity', closeReason: null, closedBy: 'system:inactivity', closedAt: at,
        revision: Number(current.get('revision')) + 1, ...supersedePending(tx, deps, current, summary, at) });
      tx.update(previewRef, { activeConversationId: null, conversationStatus: 'closed',
        noticePending: !preview.get('supersededBy') && !['signed', 'refused'].includes(String(preview.get('signatureStatus'))), updatedAt: at });
      return true;
    });
    if (changed) closed++;
  }
  return { examined: Math.min(page.size, 100), closed, hasMore: page.size > 100 };
}
