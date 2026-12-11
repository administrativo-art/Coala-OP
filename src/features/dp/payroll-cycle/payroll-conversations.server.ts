import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { resolveResponsibilityCoverage } from '@/features/dp/responsibility-coverage/service.server';
import { payrollConversationActionSchema, payrollConversationReadSchema, payrollStaffConversationSchema,
  payrollStaffQueueSchema } from './model';
import { assertActionablePayrollPreview, currentPayrollPreview } from './preview-head.server';
import { assertPayslipCoverage } from './payslip-coverage.server';
import { payrollSemanticHash } from './semantic-hash';
import { deliverPayrollNotice } from './payroll-notification.server';

const fail = (code: string, safeMessage: string, kind: 'CONFLICT' | 'AUTHORIZATION' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage });
const deadline = (now: Date) => new Date(now.getTime() + 48 * 60 * 60_000).toISOString();
const messageId = (conversationId: string, sequence: number) => payrollSemanticHash([conversationId, sequence]);
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  coverage: typeof assertPayslipCoverage };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(), coverage: assertPayslipCoverage };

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

/** Employee opens, writes or closes; HR cannot close on their behalf. Messages are append-only. */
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
      const sequence = Number(freshPreview.get('conversationSequence') ?? 0) + 1;
      tx.create(conversationRef, { id: targetId, workspaceId: actor.workspace_id, previewId: ref.id,
        previewHash: preview.get('previewHash'), uid, employeeId, competence: input.competence,
        unitIds: preview.get('unitIds'), status: 'open', waitingFor: 'hr', deadlineAt: null,
        revision: 1, messageCount: 1, openedAt: at, openOperationId: input.operationId,
        openOperationHash: operationHash, subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`],
        actorKeys: [`main.users:${uid}`] });
      tx.create(deps.hrDb.collection('dp_payrollConversationMessages').doc(messageId(targetId, 1)), {
        workspaceId: actor.workspace_id, previewId: ref.id, conversationId: targetId, uid, employeeId,
        sequence: 1, authorUid: uid, authorRole: 'employee', authorName: null, text: input.message,
        at, operationId: input.operationId, operationHash,
        subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`], actorKeys: [`main.users:${uid}`] });
      tx.update(ref, { activeConversationId: targetId, conversationSequence: sequence,
        conversationStatus: 'awaiting_hr', noticePending: true, updatedAt: at });
      return { conversationId: targetId, revision: 1, replayed: false };
    }
    if (!conversation.exists || conversation.get('workspaceId') !== actor.workspace_id
      || conversation.get('previewId') !== ref.id || conversation.get('uid') !== uid)
      throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa atual indisponível.');
    if (conversation.get('lastOperationId') === input.operationId) {
      if (conversation.get('lastOperationHash') !== operationHash) throw fail('DP_PAYSLIP_CONVERSATION_REPLAY_CONFLICT', 'A operação mudou.');
      return { conversationId: targetId, revision: conversation.get('revision'), replayed: true };
    }
    if (activeId !== targetId || freshPreview.get('activeConversationId') !== targetId)
      throw fail('DP_PAYSLIP_CONVERSATION_NOT_OPEN', 'Conversa atual indisponível.');
    if (conversation.get('status') !== 'open' || conversation.get('revision') !== input.expectedRevision)
      throw fail('DP_PAYSLIP_CONVERSATION_CAS', 'Conversa atualizada; recarregue.');
    const revision = input.expectedRevision + 1;
    if (input.action === 'close') {
      tx.update(conversationRef, { status: 'closed', waitingFor: null, deadlineAt: null,
        result: input.result, closeReason: input.reason, closedBy: uid, closedAt: at, revision,
        lastOperationId: input.operationId, lastOperationHash: operationHash });
      tx.update(ref, { activeConversationId: null, conversationStatus: 'closed',
        noticePending: !freshPreview.get('supersededBy') && !['signed', 'refused'].includes(String(freshPreview.get('signatureStatus'))), updatedAt: at });
    } else {
      const sequence = Number(conversation.get('messageCount') ?? 0) + 1;
      tx.create(deps.hrDb.collection('dp_payrollConversationMessages').doc(messageId(targetId, sequence)), {
        workspaceId: actor.workspace_id, previewId: ref.id, conversationId: targetId, uid, employeeId,
        sequence, authorUid: uid, authorRole: 'employee', authorName: null, text: input.message,
        at, operationId: input.operationId, operationHash,
        subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`], actorKeys: [`main.users:${uid}`] });
      tx.update(conversationRef, { waitingFor: 'hr', deadlineAt: null, messageCount: sequence,
        revision, lastEmployeeAt: at, lastOperationId: input.operationId, lastOperationHash: operationHash });
      tx.update(ref, { conversationStatus: 'awaiting_hr',
        noticePending: !freshPreview.get('supersededBy') && !['signed', 'refused'].includes(String(freshPreview.get('signatureStatus'))), updatedAt: at });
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
  const authorName = String(staff.get('username') ?? '').trim().slice(0, 120);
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
      authorUid: actor.decoded.uid, authorRole: 'hr', authorName, text: input.message, at,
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
    authorRole: doc.get('authorRole'), authorName: doc.get('authorRole') === 'hr' ? doc.get('authorName') : null,
    text: doc.get('text'), at: doc.get('at') })),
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
      closeReason: conversation.get('closeReason') ?? null },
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
      openedAt: doc.get('openedAt'), closedAt: doc.get('closedAt') ?? null, revision: doc.get('revision') })),
    nextCursor: page.size > input.limit ? page.docs[input.limit - 1].id : null };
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
      displayName: (preview.get('mirrorSnapshot') as { employee?: { name?: string } } | undefined)?.employee?.name ?? null },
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
      waitingFor: doc.get('waitingFor'), revision: doc.get('revision'), openedAt: doc.get('openedAt') });
  }
  return { items, unitId, nextUnitCursor: page.size > input.limit ? unitId : ordered[index + 1] ?? null,
    nextConversationCursor: page.size > input.limit ? page.docs[input.limit - 1].id : null };
}

/** Server job: only HR reply starts the 48-hour clock. CAS leaves new employee messages untouched. */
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
      if (current.get('status') !== 'open' || current.get('waitingFor') !== 'employee'
        || String(current.get('deadlineAt') ?? '') > at || current.get('revision') !== doc.get('revision')
        || preview.get('activeConversationId') !== doc.id) return false;
      tx.update(doc.ref, { status: 'closed', waitingFor: null, deadlineAt: null,
        result: 'inactivity_after_hr_reply', closeReason: null, closedBy: 'system:inactivity', closedAt: at,
        revision: Number(current.get('revision')) + 1 });
      tx.update(previewRef, { activeConversationId: null, conversationStatus: 'closed',
        noticePending: !preview.get('supersededBy') && !['signed', 'refused'].includes(String(preview.get('signatureStatus'))), updatedAt: at });
      return true;
    });
    if (changed) closed++;
  }
  return { examined: Math.min(page.size, 100), closed, hasMore: page.size > 100 };
}
