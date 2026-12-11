import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import type { DocumentReference, DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { assertCurrentPayrollTeam, isCurrentPayrollTeam } from './launch-team.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { sendEmail } from '@/lib/email/resend';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { payrollContactId } from './contact.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { receiptRequestQuerySchema, sendReceiptRequestSchema, type RegionalPayrollCycle } from './model';
import type { ReceiptRequestState, ReceiptRequestView } from './receipt-request-model';
import { payrollSemanticHash } from './semantic-hash';
import { assertPayrollCyclePermission } from './service.server';
import { payrollCorrectionReferences } from './thread';

const MAX_RETRY_MS = 23 * 60 * 60_000; // provider idempotency lasts 24h; leave a margin
const SEND_LEASE_MS = 60_000; // the provider call aborts at 15s; the lease only keeps two callers from sending side by side
const RFC_MESSAGE_ID = /^<[^<>\s@]+@[^<>\s@]+>$/;
const APPROVED_STAGES = ['awaiting_receipts', 'receipt_review', 'financial_handoff', 'documents_available'];

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, safeMessage: string) => new AppError({ code, kind: 'CONFLICT', safeMessage });
const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/\r?\n/g, '<br>');

type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  send: typeof sendEmail; resolveContact: typeof resolveCompanyProcessContact };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  send: async (...args) => { assertPayrollExternalProvider('resend'); return sendEmail(...args); },
  resolveContact: resolveCompanyProcessContact };

type Cycle = RegionalPayrollCycle & { latestStatementVersionId?: string; approvedStatementVersionId?: string;
  approvedStatementHash?: string; latestReceiptVersionId?: string; statementSourcesPending?: boolean;
  composingStatementVersionId?: string | null;
  sendState?: { inboundRecipient?: string; recipientHash?: string; providerId?: string | null; sentAt?: string } };
type Outbox = { status: 'sending' | 'uncertain' | 'sent' | 'needs_reconciliation'; operationId: string; operationHash: string;
  actorUid: string; startedAt: string; leaseUntil: string | null; sentAt: string | null; contactVersion: number;
  expectedRevision: number; message: string };
type Source = { currentTeam: boolean; version: DocumentSnapshot; document: DocumentSnapshot | null; contact: DocumentSnapshot };
type Problem = { code: string; message: string } | null;
type Read = (ref: DocumentReference) => Promise<DocumentSnapshot>;

async function scopedCycle(actor: ServerUserContext, cycleId: string, permission: 'view' | 'sendToAccountant', deps: Dependencies) {
  assertPayrollCyclePermission(actor, permission);
  const ref = deps.hrDb.collection('dp_payrollCycles').doc(cycleId), snapshot = await ref.get();
  const cycle = snapshot.data() as Cycle | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  return { cycle, ref };
}

/** Reads the approved document, contact and bounded launch proof. */
async function readSource(deps: Dependencies, cycle: Cycle, tx?: Transaction): Promise<Source> {
  const read: Read = (target) => tx ? tx.get(target) : target.get();
  const [currentTeam, version, contact] = await Promise.all([
    isCurrentPayrollTeam(deps.hrDb, cycle, tx),
    read(deps.hrDb.collection('dp_payrollStatementVersions').doc(cycle.latestStatementVersionId || 'missing')),
    read(deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(cycle.workspaceId, cycle.organizationKey))),
  ]);
  const documentId = String(version.get('documentId') ?? '');
  const document = documentId ? await read(deps.hrDb.collection('employeeDocuments').doc(documentId)) : null;
  return { currentTeam, version, document, contact };
}

/** The current statement is the approved one, with the same closure, team and stored file. */
function approvedSourceProblem(cycle: Cycle, { currentTeam, version, document }: Source): Problem {
  if (!currentTeam) {
    return { code: 'DP_PAYROLL_CLOSURE_STALE', message: 'O fechamento da regional mudou. Refaça a preparação antes de solicitar os recibos.' };
  }
  const team = [...cycle.subjectKeys].sort().join('\n');
  if (!version.exists || cycle.statementSourcesPending || cycle.composingStatementVersionId
    || cycle.approvedStatementVersionId !== version.id || version.get('cycleId') !== cycle.id
    || version.get('workspaceId') !== cycle.workspaceId || version.get('status') !== 'approved'
    || version.get('statementHash') !== cycle.approvedStatementHash || !version.get('approvedBy')
    || !/^[a-f0-9]{64}$/.test(String(version.get('approvalHash') ?? ''))
    || cycle.subjectKeys.length !== cycle.personCount || version.get('approvedPersonCount') !== cycle.personCount
    || [...((version.get('subjectKeys') ?? []) as string[])].sort().join('\n') !== team
    || !document?.exists || document.get('workspaceId') !== cycle.workspaceId || document.get('status') !== 'stored'
    || document.get('accessPolicyId') !== 'ADMIN_ONLY' || document.get('contentHash') !== version.get('statementHash')) {
    return { code: 'DP_PAYROLL_RECEIPT_REQUEST_SOURCE', message: 'O extrato aprovado mudou ou sua origem está incompleta. Confira o extrato antes de solicitar os recibos.' };
  }
  return null;
}

/** Only the authenticated conversation of this version; a provider ID is never used as an RFC Message-ID. */
function threadProblem(cycle: Cycle, { version }: Source): Problem {
  const state = cycle.sendState;
  if (!state?.inboundRecipient || !state.recipientHash || !state.providerId || !state.sentAt
    || !RFC_MESSAGE_ID.test(String(version.get('threadMessageId') ?? ''))
    || !RFC_MESSAGE_ID.test(String(version.get('authenticatedSentMessageId') ?? ''))) {
    return { code: 'DP_PAYROLL_RECEIPT_REQUEST_THREAD', message: 'A conversa autenticada com o contador não está disponível para esta versão.' };
  }
  return null;
}

/** Re-resolves the registered contact; it must still be the address the conversation was opened with. */
async function resolveRecipient(deps: Dependencies, cycle: Cycle, contact: DocumentSnapshot) {
  const entityId = contact.exists && contact.get('workspaceId') === cycle.workspaceId ? String(contact.get('accountantEntityId') ?? '') : '';
  const resolved = entityId ? await deps.resolveContact('payroll', { entityId }) : null;
  if (!resolved?.email || resolved.entityId !== entityId) {
    return { recipient: null, problem: { code: 'DP_PAYROLL_CONTACT_MISSING', message: 'Não há destinatário cadastrado para a contabilidade desta regional.' } };
  }
  const recipient = { companyName: resolved.companyName, department: resolved.department, email: resolved.email.toLowerCase() };
  return { recipient, problem: sha(recipient.email) === cycle.sendState?.recipientHash ? null
    : { code: 'DP_PAYROLL_CONTACT_CHANGED', message: 'O contato contábil mudou; reconcilie a conversa antes de solicitar os recibos.' } };
}

const throwProblem = (problem: Problem) => { if (problem) throw fail(problem.code, problem.message); };

/** What the human confirmed on screen must still be what the server holds. */
function assertReviewed(input: ReturnType<typeof sendReceiptRequestSchema.parse>, { version, contact }: Source) {
  if (version.get('version') !== input.version || version.get('statementHash') !== input.statementHash
    || version.get('approvalHash') !== input.approvalHash) {
    throw fail('DP_PAYROLL_RECEIPT_REQUEST_SOURCE', 'O extrato aprovado mudou depois da revisão. Atualize a tela.');
  }
  if (contact.get('version') !== input.expectedContactVersion) {
    throw fail('DP_PAYROLL_CONTACT_CHANGED', 'O contato contábil mudou depois da revisão. Confira o destinatário.');
  }
}

function outboxState(outbox: Outbox, now: Date): ReceiptRequestState {
  if (outbox.status === 'sent' || outbox.status === 'needs_reconciliation') return outbox.status;
  if (now.getTime() - Date.parse(outbox.startedAt) > MAX_RETRY_MS) return 'expired';
  return outbox.status === 'sending' && Date.parse(outbox.leaseUntil ?? '') > now.getTime() ? 'sending' : 'uncertain';
}

function assertSameOperation(outbox: Outbox, operationId: string, operationHash: string) {
  if (outbox.operationId !== operationId || outbox.operationHash !== operationHash) {
    throw fail('DP_PAYROLL_RECEIPT_REQUEST_CONFLICT', 'Já existe um pedido de recibos para esta versão. Atualize a tela; somente a operação original pode ser retomada.');
  }
}

function assertResumable(outbox: Outbox, now: Date) {
  const state = outboxState(outbox, now);
  if (state === 'needs_reconciliation') throw fail('DP_PAYROLL_RECEIPT_REQUEST_RECONCILE', 'O pedido foi aceito pelo serviço de e-mail, mas a origem mudou durante o envio. Reconcilie antes de qualquer nova ação.');
  if (state === 'expired') throw fail('DP_PAYROLL_RECEIPT_REQUEST_EXPIRED', 'O pedido pode ter sido enviado e passou da janela de 23 horas. Confira no serviço de e-mail; ele não será reenviado.');
  if (state === 'sending') throw fail('DP_PAYROLL_RECEIPT_REQUEST_IN_PROGRESS', 'O pedido está sendo enviado. Aguarde um instante e atualize a tela.');
}

/** Read-only. Opening the screen never sends or records anything. */
export async function readReceiptRequest(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}): Promise<ReceiptRequestView> {
  const input = receiptRequestQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await scopedCycle(actor, input.cycleId, 'view', deps);
  const receiptsReceived = Boolean(cycle.latestReceiptVersionId);
  const unavailable: ReceiptRequestView = { state: 'not_approved', cycleRevision: cycle.revision, statement: null, recipient: null,
    contactVersion: null, blocker: null, sentAt: null, receiptsReceived, resume: null };
  if (!APPROVED_STAGES.includes(cycle.status) || !cycle.approvedStatementVersionId
    || cycle.approvedStatementVersionId !== cycle.latestStatementVersionId) return unavailable;
  const source = await readSource(deps, cycle);
  const versionNumber = Number(source.version.get('version'));
  if (!Number.isInteger(versionNumber)) return unavailable;
  const [snapshot, contact] = await Promise.all([
    deps.hrDb.collection('dp_payrollReceiptRequestOutbox').doc(`${cycle.id}_${versionNumber}`).get(),
    resolveRecipient(deps, cycle, source.contact),
  ]);
  const outbox = snapshot.data() as Outbox | undefined;
  const state = outbox ? outboxState(outbox, deps.now()) : 'not_requested';
  const contactVersion = source.contact.exists ? Number(source.contact.get('version')) : null;
  const changedSinceStart = state === 'uncertain' && outbox!.contactVersion !== contactVersion
    ? 'O contato contábil mudou depois do início do envio; reconcilie antes de retomar.' : null;
  const blocker = approvedSourceProblem(cycle, source)?.message ?? threadProblem(cycle, source)?.message
    ?? contact.problem?.message ?? changedSinceStart;
  const approvalHash = String(source.version.get('approvalHash') ?? '');
  const canResume = state === 'uncertain' && !blocker && !receiptsReceived && cycle.status === 'awaiting_receipts'
    && outbox!.actorUid === actor.decoded.uid && actor.permissions.dp?.payroll?.sendToAccountant === true;
  return { state, cycleRevision: cycle.revision,
    statement: { version: versionNumber, statementHash: String(source.version.get('statementHash')), approvalHash },
    recipient: contact.recipient, contactVersion, blocker, sentAt: outbox?.sentAt ?? null, receiptsReceived,
    resume: canResume ? { operationId: outbox!.operationId, expectedRevision: outbox!.expectedRevision,
      expectedContactVersion: outbox!.contactVersion, message: outbox!.message } : null };
}

/**
 * Explicit human action after approval: asks the accountant, in the same conversation, to issue the receipts.
 * Durable intent first, e-mail outside any transaction, then confirmation. One outbox per cycle and approved version.
 * It does not gate receipts, finance or signature: those keep revalidating the approved statement themselves.
 */
export async function sendReceiptRequest(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = sendReceiptRequestSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, ref } = await scopedCycle(actor, input.cycleId, 'sendToAccountant', deps);
  const outboxRef = deps.hrDb.collection('dp_payrollReceiptRequestOutbox').doc(`${cycle.id}_${input.version}`);
  const operationHash = payrollSemanticHash({ ...input, actorUid: actor.decoded.uid,
    recipientHash: cycle.sendState?.recipientHash ?? null });
  const prior = (await outboxRef.get()).data() as Outbox | undefined;
  if (prior) {
    assertSameOperation(prior, input.operationId, operationHash);
    // A confirmed send is answered from its record, even if receipts have arrived or the contact has changed since.
    if (prior.status === 'sent') return { status: 'sent' as const, sentAt: prior.sentAt, replayed: true };
    assertResumable(prior, deps.now());
  }
  const source = await readSource(deps, cycle);
  throwProblem(approvedSourceProblem(cycle, source));
  assertReviewed(input, source);
  throwProblem(threadProblem(cycle, source));
  const { recipient, problem } = await resolveRecipient(deps, cycle, source.contact);
  throwProblem(problem);
  const versionId = source.version.id, attemptId = randomUUID();
  const idempotencyKey = `payroll_receipt_request_${cycle.id}_${input.version}`;
  const threadMessageId = String(source.version.get('threadMessageId'));
  const message = { to: recipient!.email, subject: `Re: Fechamento regional ${cycle.competence}`,
    html: `<p>${escapeHtml(input.message)}</p>`, text: input.message, replyTo: cycle.sendState!.inboundRecipient!,
    thread: { inReplyTo: threadMessageId, references: payrollCorrectionReferences(source.version.get('authenticatedSentMessageId'),
      source.version.get('threadReferences'), threadMessageId) }, idempotencyKey };

  const alreadySent = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, existing] = await Promise.all([tx.get(ref), tx.get(outboxRef)]);
    const fresh = freshCycle.data() as Cycle | undefined;
    if (!fresh || fresh.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
    const outbox = existing.data() as Outbox | undefined;
    if (outbox) {
      assertSameOperation(outbox, input.operationId, operationHash);
      if (outbox.status === 'sent') return { sentAt: outbox.sentAt };
      assertResumable(outbox, deps.now());
    }
    const current = await readSource(deps, fresh, tx);
    throwProblem(approvedSourceProblem(fresh, current));
    assertReviewed(input, current);
    throwProblem(threadProblem(fresh, current));
    if (fresh.status !== 'awaiting_receipts' || fresh.latestReceiptVersionId) {
      throw fail('DP_PAYROLL_RECEIPT_REQUEST_STATE', 'Este ciclo não está aguardando recibos. Atualize a tela.');
    }
    if (!outbox && fresh.revision !== input.expectedRevision) throw fail('DP_PAYROLL_CYCLE_VERSION_CONFLICT', 'O ciclo mudou. Atualize a tela.');
    const at = deps.now().toISOString(), leaseUntil = new Date(deps.now().getTime() + SEND_LEASE_MS).toISOString();
    if (outbox) tx.update(outboxRef, { status: 'sending', attemptId, leaseUntil, updatedAt: at });
    else tx.create(outboxRef, { workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId, version: input.version,
      statementHash: input.statementHash, approvalHash: input.approvalHash, recipientHash: fresh.sendState!.recipientHash,
      contactVersion: input.expectedContactVersion, expectedRevision: input.expectedRevision, message: input.message,
      operationId: input.operationId, operationHash, idempotencyKey, actorUid: actor.decoded.uid,
      actorKeys: [`main.users:${actor.decoded.uid}`], subjectKeys: fresh.subjectKeys,
      status: 'sending', attemptId, leaseUntil, startedAt: at, updatedAt: at, sentAt: null, providerId: null });
    // The cycle keeps its status and revision: communicating is not a transition of the payroll.
    tx.update(ref, { receiptRequest: { versionId, status: 'sending', leaseUntil, sentAt: null }, updatedAt: at });
    return null;
  });
  if (alreadySent) return { status: 'sent' as const, sentAt: alreadySent.sentAt, replayed: true };

  let confirmed: { status: 'sent' | 'needs_reconciliation'; sentAt: string | null };
  await assertCurrentPayrollTeam(deps.hrDb, cycle);
  try {
    const sent = await deps.send(message);
    const contactAfter = await resolveRecipient(deps, cycle,
      await deps.hrDb.collection('dp_payrollContacts').doc(source.contact.id).get());
    confirmed = await deps.hrDb.runTransaction(async (tx) => {
      const [freshCycle, existing] = await Promise.all([tx.get(ref), tx.get(outboxRef)]);
      const fresh = freshCycle.data() as Cycle, outbox = existing.data() as Outbox;
      if (outbox.operationHash !== operationHash) throw fail('DP_PAYROLL_RECEIPT_REQUEST_CONFLICT', 'O envio mudou durante a confirmação.');
      if (outbox.status === 'sent' || outbox.status === 'needs_reconciliation') return { status: outbox.status, sentAt: outbox.sentAt };
      const current = await readSource(deps, fresh, tx);
      // Receipts arriving meanwhile are expected; a changed source or recipient is not.
      const changed = Boolean(approvedSourceProblem(fresh, current)) || current.version.id !== versionId
        || current.version.get('approvalHash') !== input.approvalHash
        || current.contact.get('version') !== input.expectedContactVersion || Boolean(contactAfter.problem);
      const status = changed ? 'needs_reconciliation' as const : 'sent' as const, at = deps.now().toISOString();
      tx.update(outboxRef, { status, providerId: sent.id, sentAt: at, leaseUntil: null, lastError: null, updatedAt: at });
      if (fresh.latestStatementVersionId === versionId) {
        tx.update(ref, { receiptRequest: { versionId, status, leaseUntil: null, sentAt: at }, updatedAt: at });
      }
      tx.create(deps.hrDb.collection('dp_payrollCycleEvents').doc(`${cycle.id}_receipt_request_${input.version}`), {
        workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId,
        action: changed ? 'receipt_request_needs_reconciliation' : 'receipts_requested',
        approvalHash: input.approvalHash, providerId: sent.id, actorUid: actor.decoded.uid,
        actorKeys: [`main.users:${actor.decoded.uid}`], at });
      return { status, sentAt: at };
    });
  } catch (cause) {
    // Never overwrites a confirmation. If this write also fails, the lease expires and the record reads as uncertain.
    await deps.hrDb.runTransaction(async (tx) => {
      const [freshCycle, existing] = await Promise.all([tx.get(ref), tx.get(outboxRef)]);
      if (existing.get('attemptId') !== attemptId || existing.get('status') !== 'sending') return;
      const at = deps.now().toISOString();
      tx.update(outboxRef, { status: 'uncertain', leaseUntil: null, lastError: 'Envio incerto; reconcilie no provedor.', updatedAt: at });
      if (freshCycle.get('receiptRequest.versionId') === versionId) {
        tx.update(ref, { receiptRequest: { versionId, status: 'uncertain', leaseUntil: null, sentAt: null }, updatedAt: at });
      }
    }).catch(() => undefined);
    throw new AppError({ code: 'DP_PAYROLL_RECEIPT_REQUEST_UNCERTAIN', kind: 'TRANSIENT_EXTERNAL',
      safeMessage: 'O pedido pode ter sido enviado. A aprovação continua válida; retome o mesmo pedido pela tela.', cause });
  }
  if (confirmed.status === 'needs_reconciliation') {
    throw fail('DP_PAYROLL_RECEIPT_REQUEST_RECONCILE', 'O pedido foi aceito pelo serviço de e-mail, mas a origem mudou durante o envio. Reconcilie antes de qualquer nova ação.');
  }
  return { status: 'sent' as const, sentAt: confirmed.sentAt, replayed: false };
}
