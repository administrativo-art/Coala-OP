import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { sendEmail } from '@/lib/email/resend';
import { AppError } from '@/lib/observability/app-error';

import { payrollContactId } from './contact.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { receiptCorrectionPreviewSchema, sendReceiptCorrectionsSchema, type RegionalPayrollCycle } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { payrollSemanticHash } from './semantic-hash';
import { payrollCorrectionReferences } from './thread';

const hash = payrollSemanticHash;
const emailHash = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, safeMessage: string) => new AppError({ code, kind: 'CONFLICT', safeMessage });
const html = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
const MAX_RETRY_MS = 23 * 60 * 60_000;
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  send: typeof sendEmail; resolveContact: typeof resolveCompanyProcessContact };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  send: async (...args) => { assertPayrollExternalProvider('resend'); return sendEmail(...args); },
  resolveContact: resolveCompanyProcessContact };

async function context(actor: ServerUserContext, cycleId: string, deps: Dependencies) {
  assertPayrollCyclePermission(actor, 'sendCorrections');
  const ref = deps.hrDb.collection('dp_payrollCycles').doc(cycleId), snap = await ref.get();
  const cycle = snap.data() as RegionalPayrollCycle & { latestReceiptVersionId?: string;
    approvedStatementVersionId?: string; approvedStatementHash?: string;
    sendState?: { inboundRecipient?: string; recipientHash?: string } } | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  const closureRef = competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence);
  const closure = await closureRef.get();
  const entry = (closure.get('organizations') as Record<string, { status: string; version: number; manifestHash: string }> | undefined)?.[cycle.organizationKey];
  if (entry?.status !== 'closed' || entry.version !== cycle.closureVersion
    || entry.manifestHash !== cycle.closureManifestHash) throw fail('DP_PAYROLL_CLOSURE_STALE', 'Fechamento da regional mudou.');
  return { cycle, ref, closureRef };
}

async function selectedPages(actor: ServerUserContext, input: ReturnType<typeof receiptCorrectionPreviewSchema.parse>, deps: Dependencies) {
  const { cycle, ref, closureRef } = await context(actor, input.cycleId, deps);
  if (cycle.status !== 'receipt_review' || !cycle.latestReceiptVersionId)
    throw fail('DP_PAYROLL_RECEIPT_CORRECTION_STATE', 'Recibos não estão em revisão.');
  const versionRef = deps.hrDb.collection('dp_payrollReceiptVersions').doc(cycle.latestReceiptVersionId);
  const version = await versionRef.get();
  const rfc = String(version.get('threadMessageId') ?? '');
  if (version.get('workspaceId') !== cycle.workspaceId || version.get('cycleId') !== cycle.id
    || version.get('version') !== input.version || version.get('receiptHash') !== input.receiptHash
    || version.get('approvedStatementVersionId') !== cycle.approvedStatementVersionId
    || version.get('approvedStatementHash') !== cycle.approvedStatementHash
    || version.get('status') !== 'awaiting_review' || !/^<[^<>\s@]+@[^<>\s@]+>$/.test(rfc))
    throw fail('DP_PAYROLL_RECEIPT_CORRECTION_SOURCE', 'Versão ou mensagem RFC do recibo indisponível.');
  const pages = await deps.hrDb.getAll(...input.pageIds.map((id) => deps.hrDb.collection('dp_payrollReceiptPages').doc(id)));
  if (pages.some((page) => !page.exists || page.get('workspaceId') !== cycle.workspaceId || page.get('cycleId') !== cycle.id
    || page.get('versionId') !== version.id || page.get('receiptHash') !== input.receiptHash
    || !['divergent', 'unbound', 'segregation_required'].includes(String(page.get('status')))
    || !Number.isInteger(page.get('pageNumber')) || page.get('pageNumber') < 1
    || page.get('pageNumber') > Number(version.get('pageCount') ?? 0)
    || !/^[a-f0-9]{64}$/.test(String(page.get('analysisHash') ?? ''))))
    throw fail('DP_PAYROLL_RECEIPT_CORRECTION_PAGE', 'Seleção contém página alheia, correta ou sem análise atual.');
  const contactRef = deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(cycle.workspaceId, cycle.organizationKey));
  const contact = await contactRef.get();
  const resolved = contact.exists && contact.get('workspaceId') === cycle.workspaceId
    ? await deps.resolveContact('payroll', { entityId: contact.get('accountantEntityId') }) : null;
  if (!resolved || emailHash(resolved.email.toLowerCase()) !== cycle.sendState?.recipientHash
    || !cycle.sendState?.inboundRecipient) throw fail('DP_PAYROLL_CONTACT_CHANGED', 'Contato contábil mudou; reconcilie a conversa.');
  const items = pages.map((page) => ({ pageId: page.id, page: Number(page.get('pageNumber')),
    status: String(page.get('status')), uid: page.get('uid') ?? null, employeeId: page.get('employeeId') ?? null,
    pageTextHash: page.get('pageTextHash'), analysisHash: page.get('analysisHash'),
    differences: page.get('status') === 'divergent' ? (page.get('comparison.differences') ?? []) : [] }));
  return { cycle, ref, closureRef, versionRef, version, contactRef, contact, resolved, items };
}

export async function previewReceiptCorrections(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = receiptCorrectionPreviewSchema.parse(raw), deps = { ...defaults, ...injected };
  const source = await selectedPages(actor, input, deps);
  return { cycleId: source.cycle.id, version: input.version, receiptHash: input.receiptHash,
    accountant: source.resolved.email, items: source.items, expectedRevision: source.cycle.revision,
    threadMessageId: source.version.get('threadMessageId'),
    confirmationRequired: true };
}

/** Human send only; one receipt outbox per version, independent of statement corrections. */
export async function sendReceiptCorrections(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = sendReceiptCorrectionsSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, ref } = await context(actor, input.cycleId, deps);
  const outboxRef = deps.hrDb.collection('dp_payrollReceiptCorrectionOutbox').doc(`${cycle.id}_${input.version}`);
  const requestHash = hash({ input, actorUid: actor.decoded.uid });
  const replay = await outboxRef.get();
  if (replay.exists && replay.get('status') === 'sent') {
    if (replay.get('requestHash') !== requestHash) throw fail('DP_PAYROLL_RECEIPT_CORRECTION_CONFLICT', 'Envio existente diverge da operação.');
    return { status: 'sent' as const, providerId: replay.get('providerId'), replayed: true };
  }
  const source = await selectedPages(actor, input, deps);
  const operationHash = hash({ requestHash, analysisHashes: source.items.map((item) => item.analysisHash),
    contactVersion: source.contact.get('version'), email: source.resolved.email.toLowerCase() });
  const outbox = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion, freshContact, existing, ...freshPages] = await Promise.all([
      tx.get(ref), tx.get(source.versionRef), tx.get(source.contactRef), tx.get(outboxRef),
      ...input.pageIds.map((id) => tx.get(deps.hrDb.collection('dp_payrollReceiptPages').doc(id)))]);
    if (freshCycle.get('latestReceiptVersionId') !== source.version.id || freshCycle.get('status') !== 'receipt_review'
      || freshVersion.get('receiptHash') !== input.receiptHash || freshVersion.get('status') !== 'awaiting_review'
      || freshContact.get('version') !== source.contact.get('version')
      || freshPages.some((page, index) => page.get('analysisHash') !== source.items[index].analysisHash
        || page.get('status') !== source.items[index].status))
      throw fail('DP_PAYROLL_RECEIPT_CORRECTION_STALE', 'Origem, análise ou contato mudou.');
    if (existing.exists) {
      if (existing.get('requestHash') !== requestHash || existing.get('operationHash') !== operationHash)
        throw fail('DP_PAYROLL_RECEIPT_CORRECTION_CONFLICT', 'Envio existente diverge da operação.');
      return existing.data() as { status: string; startedAt: string; providerId?: string };
    }
    if (freshCycle.get('revision') !== input.expectedRevision)
      throw fail('DP_PAYROLL_RECEIPT_CORRECTION_CAS', 'Ciclo mudou; atualize a prévia.');
    const state = { workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId: source.version.id,
      version: input.version, receiptHash: input.receiptHash, pageIds: input.pageIds,
      pageManifest: source.items.map((item) => ({ pageId: item.pageId, page: item.page,
        analysisHash: item.analysisHash, uid: item.uid, employeeId: item.employeeId })),
      subjectKeys: source.items.flatMap((item) => item.uid && item.employeeId
        ? [`main.users:${item.uid}`, `hr.employees:${item.employeeId}`] : []),
      actorKeys: [`main.users:${actor.decoded.uid}`], actorUid: actor.decoded.uid,
      requestHash, operationHash, operationId: input.operationId, status: 'reserved', message: input.message,
      recipientHash: cycle.sendState!.recipientHash,
      startedAt: deps.now().toISOString(), providerId: null,
      idempotencyKey: `payroll_receipt_correction_${cycle.id}_${input.version}` };
    tx.create(outboxRef, state);
    return state;
  });
  if (outbox.providerId) return { status: 'sent' as const, providerId: outbox.providerId, replayed: true };
  if (deps.now().getTime() - Date.parse(outbox.startedAt) > MAX_RETRY_MS)
    throw fail('DP_PAYROLL_RECEIPT_CORRECTION_EXPIRED', 'Envio incerto excedeu 23 horas; reconcilie no provedor.');
  try {
    const sent = await deps.send({ to: source.resolved.email,
      subject: `Re: Recibos da folha regional ${cycle.competence}`,
      html: `<p>Correção humana de recibos v${input.version}, páginas ${source.items.map((item) => item.page).join(', ')}:</p><p>${html(input.message)}</p>`,
      text: input.message, replyTo: cycle.sendState!.inboundRecipient!,
      thread: { inReplyTo: String(source.version.get('threadMessageId')),
        references: payrollCorrectionReferences(source.version.get('authenticatedSentMessageId'),
          source.version.get('threadReferences'), String(source.version.get('threadMessageId'))) },
      idempotencyKey: `payroll_receipt_correction_${cycle.id}_${input.version}` });
    await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, existing] = await Promise.all([tx.get(ref), tx.get(outboxRef)]);
      if (existing.get('operationHash') !== operationHash) throw fail('DP_PAYROLL_RECEIPT_CORRECTION_CONFLICT', 'Outbox mudou.');
      const at = deps.now().toISOString();
      tx.update(outboxRef, { status: 'sent', providerId: sent.id, sentAt: at });
      if (fresh.get('latestReceiptVersionId') === source.version.id)
        tx.update(ref, { receiptCorrectionPendingVersionId: source.version.id,
          receiptCorrectionSentAt: at, updatedAt: at });
      tx.create(deps.hrDb.collection('dp_payrollReceiptCorrectionEvents').doc(`${outboxRef.id}_sent`), {
        workspaceId: cycle.workspaceId, cycleId: cycle.id, outboxId: outboxRef.id,
        versionId: source.version.id, action: 'sent', providerId: sent.id, at,
        subjectKeys: existing.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`] });
    });
    return { status: 'sent' as const, providerId: sent.id, replayed: false };
  } catch (cause) {
    await outboxRef.update({ status: 'uncertain', lastError: 'Envio incerto; reconcilie no provedor.' });
    throw new AppError({ code: 'DP_PAYROLL_RECEIPT_CORRECTION_UNCERTAIN', kind: 'TRANSIENT_EXTERNAL',
      safeMessage: 'A correção pode ter sido enviada. Reconcilie antes de retentar.', cause });
  }
}
