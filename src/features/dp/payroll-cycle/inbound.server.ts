import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { PDFDocument } from 'pdf-lib';

import type { ResendReceivedEmail } from '@/features/financial/inbox/ingest.server';
import { extractEmailAddress } from '@/features/financial/inbox/parser';
import { adminApp } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { AppError } from '@/lib/observability/app-error';
import { payrollContactId } from './contact.server';
import { readPayrollPdfPages } from './pdf-pages.server';
import { assertPayrollExternalProvider } from './demo-external-guard';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, message: string) => new AppError({ code, kind: 'CONFLICT', safeMessage: message });
const MAX_INBOUND_PDF_BYTES = 15 * 1024 * 1024;
/** The declared length is only an early reject; the stream itself is the limit. */
export async function readBoundedPayrollAttachment(response: Response): Promise<Buffer | null> {
  if (!response.ok || Number(response.headers.get('content-length') ?? 0) > MAX_INBOUND_PDF_BYTES) {
    await response.body?.cancel(); return null;
  }
  if (!response.body) return null;
  const reader = response.body.getReader(), parts: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_INBOUND_PDF_BYTES) { await reader.cancel(); return null; }
      parts.push(Buffer.from(next.value));
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(parts, size);
}
type Archive = (input: { emailId: string; attachment: NonNullable<ResendReceivedEmail['attachments']>[number]; apiKey: string;
  basePath: string; beforeStorageWrite: (path: string, sha256: string) => Promise<void> }) => Promise<{
    archiveStatus: 'stored' | 'failed'; sha256: string | null; storagePath: string | null; size: number; pageCount?: number }>;
const archivePayrollPdf: Archive = async ({ emailId, attachment, apiKey, basePath, beforeStorageWrite }) => {
  assertPayrollExternalProvider('resend');
  const id = String(attachment.id ?? '').trim();
  const response = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
  const body = await response.json().catch(() => ({})) as { download_url?: string };
  if (!response.ok || !body.download_url) return { archiveStatus: 'failed', sha256: null, storagePath: null, size: 0 };
  const url = new URL(body.download_url);
  if (url.protocol !== 'https:' || !['resend.com', 'resend.app', 'cloudfront.net'].some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) {
    throw fail('DP_PAYROLL_ATTACHMENT_URL_INVALID', 'Endereço do anexo não permitido.');
  }
  const downloaded = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  const bytes = await readBoundedPayrollAttachment(downloaded);
  if (!bytes || bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return { archiveStatus: 'failed', sha256: null, storagePath: null, size: 0 };
  }
  const pageCount = (await readPayrollPdfPages(bytes, { startPage: 1, limit: 1 })).pageCount;
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const path = `${basePath}/attachments/${digest(id)}.pdf`;
  await beforeStorageWrite(path, sha256);
  await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).save(bytes, {
    resumable: false, metadata: { contentType: 'application/pdf', cacheControl: 'private, no-store', metadata: { sha256, providerEmailId: emailId } },
  });
  return { archiveStatus: 'stored', sha256, storagePath: path, size: bytes.length, pageCount };
};
type Dependencies = { hrDb: Firestore; now: () => Date; archive: Archive; resolveContact: typeof resolveCompanyProcessContact;
  sentMessageId: (providerId: string, apiKey: string) => Promise<string | null>;
  readFile: (path: string) => Promise<Buffer>; saveFile: (path: string, bytes: Buffer) => Promise<void> };
const defaults: Dependencies = { hrDb: hrDbAdmin, now: () => new Date(), archive: archivePayrollPdf, resolveContact: resolveCompanyProcessContact,
  async sentMessageId(providerId, apiKey) {
    assertPayrollExternalProvider('resend');
    if (!/^[A-Za-z0-9_-]{1,180}$/.test(providerId)) return null;
    const response = await fetch(`https://api.resend.com/emails/${encodeURIComponent(providerId)}`,
      { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw fail('DP_PAYROLL_SENT_THREAD_UNAVAILABLE', 'Não foi possível conferir a conversa enviada.');
    const sent = await response.json() as { id?: string; message_id?: string };
    return sent.id === providerId && typeof sent.message_id === 'string' ? sent.message_id : null;
  },
  async readFile(path) { assertPayrollExternalProvider('storage'); return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; },
  async saveFile(path, bytes) { assertPayrollExternalProvider('storage'); await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).save(bytes,
    { resumable: false, metadata: { contentType: 'application/pdf', cacheControl: 'private, no-store' } }); } };

const sourceId = (cycleId: string, emailId: string, attachmentId: string) => digest(`${cycleId}:statement-source:${emailId}:${attachmentId}`);
const safeLabel = (value: unknown, max: number) => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const rfcMessageId = /^<[^<>\s@]+@[^<>\s@]+>$/;
const messageIds = (value: string) => value.match(/<[^<>\s@]+@[^<>\s@]+>/g) ?? [];
const receivedHeader = (headers: Record<string, string> | undefined, name: string) =>
  Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1] ?? '';
async function holdUnverifiedInbound(input: Parameters<typeof ingestPayrollInbound>[0], deps: Dependencies,
  cycle: FirebaseFirestore.QueryDocumentSnapshot, reason: string, kind: 'statement' | 'receipt') {
  const id = digest(`${cycle.id}:inbound-triage:${input.emailId}`);
  const ref = deps.hrDb.collection('dp_payrollInboundTriage').doc(id);
  const duplicate = await deps.hrDb.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists) {
      if (existing.get('providerEmailId') !== input.emailId || existing.get('cycleId') !== cycle.id)
        throw fail('DP_PAYROLL_INBOUND_TRIAGE_CONFLICT', 'Evento de triagem mudou.');
      return true;
    }
    tx.create(ref, { workspaceId: cycle.get('workspaceId'), cycleId: cycle.id,
      competence: cycle.get('competence'), organizationKey: cycle.get('organizationKey'), kind,
      status: 'needs_origin_review', reason, providerEmailId: input.emailId, providerEventId: input.eventId,
      receivedAt: input.eventAt, senderHash: digest(String(input.received.from ?? '').toLowerCase()),
      attachmentCount: (input.received.attachments ?? []).length, subjectKeys: [], actorKeys: [] });
    return false;
  });
  return { matched: true as const, duplicate, status: 'needs_origin_review' as const, triageId: id, reason };
}
async function combinePdfs(parts: Buffer[]) {
  if (parts.length < 1 || parts.length > 6) throw fail('DP_PAYROLL_STATEMENT_SOURCE_LIMIT', 'Selecione entre um e seis PDFs originais.');
  const output = await PDFDocument.create({ updateMetadata: false });
  let pages = 0;
  for (const bytes of parts) {
    if (bytes.length > 15 * 1024 * 1024 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-')
      throw fail('DP_PAYROLL_STATEMENT_SOURCE_INVALID', 'PDF original inválido ou acima de 15 MiB.');
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: false });
    pages += pdf.getPageCount();
    if (pages > 1000) throw fail('DP_PAYROLL_STATEMENT_PAGE_LIMIT', 'Conjunto excede 1000 páginas; segregue a origem.');
    const copied = await output.copyPages(pdf, pdf.getPageIndices());
    copied.forEach((page) => output.addPage(page));
  }
  const combined = Buffer.from(await output.save());
  if (combined.length > 25 * 1024 * 1024) throw fail('DP_PAYROLL_STATEMENT_BUNDLE_LIMIT', 'Conjunto excede 25 MiB; segregue a origem.');
  return { bytes: combined, pageCount: pages };
}

/** Only the configured plus alias is routed here; no financial or ASO recipient is accepted. */
export function payrollInboundRecipient(recipients: string[]) {
  const configured = process.env.PAYROLL_INBOUND_ADDRESS?.trim().toLowerCase();
  const match = configured?.match(/^([a-z0-9._-]+)@([a-z0-9.-]+\.[a-z]{2,})$/);
  if (!match) return null;
  const pattern = new RegExp(`^${match[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\+([A-Za-z0-9_-]{32,64})@${match[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  for (const recipient of recipients) {
    const found = recipient.trim().match(pattern);
    if (found) return { address: recipient.trim().toLowerCase(), tokenHash: digest(found[1]) };
  }
  return null;
}

async function ingestStatementSources(input: Parameters<typeof ingestPayrollInbound>[0], deps: Dependencies,
  cycle: FirebaseFirestore.QueryDocumentSnapshot, pdfs: NonNullable<ResendReceivedEmail['attachments']>,
  thread: { from: string; sentRfcId: string; verifiedReplyToMessageId: string;
    threadMessageId: string | null; threadReferences: string[] }) {
  const versionId = digest(`${cycle.id}:statement:${input.emailId}`);
  const versionRef = deps.hrDb.collection('dp_payrollStatementVersions').doc(versionId);
  const combinedDocRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-statement-${versionId}`);
  const sources = pdfs.map((attachment) => {
    const id = sourceId(cycle.id, input.emailId, String(attachment.id));
    return { id, attachment, ref: deps.hrDb.collection('dp_payrollStatementSources').doc(id),
      documentRef: pdfs.length === 1 ? combinedDocRef : deps.hrDb.collection('employeeDocuments').doc(`payroll-statement-source-${id}`) };
  });
  if (new Set(sources.map((source) => source.id)).size !== sources.length)
    throw fail('DP_PAYROLL_STATEMENT_SOURCE_DUPLICATE', 'Anexo repetido no mesmo e-mail; faça a triagem.');
  const claimed = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, existing] = await Promise.all([tx.get(cycle.ref), tx.get(versionRef)]);
    if (existing.exists) {
      if (existing.get('providerEmailId') !== input.emailId || existing.get('cycleId') !== cycle.id)
        throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'O evento recebido diverge do ciclo.');
      if (input.resumeOperationId) {
        const status = existing.get('status');
        const staleReceiving = status === 'receiving' && deps.now().getTime() - Date.parse(String(existing.get('updatedAt') ?? '')) > 30 * 60_000;
        if (status !== 'archive_failed' && !staleReceiving) throw fail('DP_PAYROLL_INBOUND_RESUME_UNAVAILABLE', 'A recepção não está pronta para reconciliação.');
        tx.update(versionRef, { status: 'receiving', resumeOperationId: input.resumeOperationId, updatedAt: deps.now().toISOString() });
        return { duplicate: false as const, version: Number(existing.get('version')), autoSelected: Boolean(existing.get('autoSelected')) };
      }
      return { duplicate: true as const, version: Number(existing.get('version')), status: String(existing.get('status')) };
    }
    if (!['awaiting_statement', 'statement_review', 'correction_uncertain'].includes(String(freshCycle.get('status'))))
      throw fail('DP_PAYROLL_INBOUND_STATE', 'Este ciclo não recebe extrato.');
    // A response to an explicit correction request can replace a single-source version.
    // A multi-employer manifest always needs a human selection of the complete set.
    const previousId = String(freshCycle.get('latestStatementVersionId') ?? '');
    const previous = previousId ? await tx.get(deps.hrDb.collection('dp_payrollStatementVersions').doc(previousId)) : null;
    const autoSelected = !freshCycle.get('composingStatementVersionId') && !freshCycle.get('statementSourcesPending') && (!previousId
      || freshCycle.get('status') === 'awaiting_statement'
        && previous?.exists && Array.isArray(previous.get('sourceIds')) && previous.get('sourceIds').length === 1);
    const version = Number(freshCycle.get('statementVersion') ?? 0) + 1;
    const at = deps.now().toISOString();
    tx.create(versionRef, { workspaceId: cycle.get('workspaceId'), cycleId: cycle.id, competence: cycle.get('competence'),
      organizationKey: cycle.get('organizationKey'), version, status: 'receiving', providerEmailId: input.emailId,
      kind: 'statement', providerEventId: input.eventId, receivedAt: input.eventAt, updatedAt: at,
      sourceRecipientHash: input.recipient.tokenHash, threadMessageId: thread.threadMessageId,
      threadReferences: thread.threadReferences, authenticatedSentMessageId: thread.sentRfcId,
      verifiedReplyToMessageId: thread.verifiedReplyToMessageId,
      senderAuthentication: { dmarc: 'pass' }, personCount: cycle.get('personCount'), subjectKeys: cycle.get('subjectKeys'),
      actorKeys: [], analysisRevision: 0, reviewRevision: 0, autoSelected,
      sourceIds: sources.map((source) => source.id),
      sourceEmailHash: digest(JSON.stringify({ from: thread.from, subject: input.received.subject, id: input.emailId })) });
    for (const source of sources) {
      tx.create(source.ref, { id: source.id, workspaceId: cycle.get('workspaceId'), cycleId: cycle.id,
        competence: cycle.get('competence'), organizationKey: cycle.get('organizationKey'), versionId,
        providerEmailId: input.emailId, attachmentId: source.attachment.id, status: 'receiving',
        filename: safeLabel(source.attachment.filename, 160), emailSubject: safeLabel(input.received.subject, 200),
        threadMessageId: thread.threadMessageId, threadReferences: thread.threadReferences,
        authenticatedSentMessageId: thread.sentRfcId, senderAuthentication: { dmarc: 'pass' },
        verifiedReplyToMessageId: thread.verifiedReplyToMessageId,
        documentId: source.documentRef.id, subjectKeys: cycle.get('subjectKeys'), actorKeys: [],
        receivedAt: input.eventAt, createdAt: at });
      if (source.documentRef.id !== combinedDocRef.id) tx.create(source.documentRef, {
        workspaceId: cycle.get('workspaceId'), payrollCycleId: cycle.id, payrollStatementSourceId: source.id,
        documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY', status: 'pending_storage',
        subjectKeys: [], actorKeys: [], displayName: 'Extrato contábil original recebido',
        caseId: `payroll-${cycle.get('competence')}`, createdAt: at, createdBy: null });
    }
    tx.create(combinedDocRef, { workspaceId: cycle.get('workspaceId'), payrollCycleId: cycle.id,
      payrollStatementVersionId: versionId, documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY',
      status: 'pending_storage', subjectKeys: [], actorKeys: [],
      displayName: sources.length === 1 ? 'Extrato contábil original recebido' : 'Extrato regional combinado',
      ...(sources.length > 1 ? { systemTemplateId: 'system-dp-combined-payroll-statement', systemTemplateVersion: 1 } : {}),
      caseId: `payroll-${cycle.get('competence')}`, createdAt: at, createdBy: null });
    tx.update(cycle.ref, { statementVersion: version, revision: Number(freshCycle.get('revision') ?? 0) + 1,
      status: 'statement_review', micro: 'review_statement',
      ...(autoSelected ? { latestStatementVersionId: versionId, statementSourcesPending: false }
        : { statementSourcesPending: true }),
      ...(freshCycle.get('status') === 'awaiting_statement' ? { responseReminderDueAt: null,
        responseReminderStatus: 'responded', responseReminderRespondedAt: input.eventAt } : {}),
      updatedAt: at });
    return { duplicate: false as const, version, autoSelected };
  });
  if (claimed.duplicate) return { matched: true as const, duplicate: true as const,
    version: claimed.version, status: claimed.status, kind: 'statement' as const };
  const archived: Array<{ sourceId: string; documentId: string; providerEmailId: string; attachmentId: string;
    sha256: string; storagePath: string; pageCount: number; size: number }> = [];
  try {
    for (const source of sources) {
      const previous = await source.ref.get();
      const previousDocument = await source.documentRef.get();
      if (previous.get('status') === 'stored' && previousDocument.get('status') === 'stored'
        && previous.get('sha256') === previousDocument.get('contentHash')
        && previous.get('storagePath') === previousDocument.get('storagePath')) {
        archived.push({ sourceId: source.id, documentId: source.documentRef.id, providerEmailId: input.emailId,
          attachmentId: String(source.attachment.id), sha256: String(previous.get('sha256')),
          storagePath: String(previous.get('storagePath')), pageCount: Number(previous.get('pageCount')),
          size: Number(previous.get('size')) });
        continue;
      }
      const result = await deps.archive({ emailId: input.emailId, attachment: source.attachment, apiKey: input.apiKey,
        basePath: `hr/payroll-cycles/${cycle.get('workspaceId')}/${cycle.id}/statements/sources/${source.id}`,
        beforeStorageWrite: async (path, sha256) => {
          await deps.hrDb.runTransaction(async (tx) => {
            const document = await tx.get(source.documentRef);
            if (!['pending_storage', 'stored'].includes(String(document.get('status')))
              || document.get('contentHash') && document.get('contentHash') !== sha256
              || document.get('storagePath') && document.get('storagePath') !== path)
              throw fail('DP_PAYROLL_INBOUND_ARTIFACT_CONFLICT', 'O original reservado diverge do anexo.');
            tx.update(source.documentRef, { storagePath: path, contentHash: sha256,
              mimeType: 'application/pdf', size: source.attachment.size ?? null });
          });
        } });
      if (result.archiveStatus !== 'stored' || !result.sha256 || !result.storagePath || !result.pageCount)
        throw fail('DP_PAYROLL_INBOUND_ARCHIVE_FAILED', 'Anexo não arquivado; reconcilie a recepção.');
      archived.push({ sourceId: source.id, documentId: source.documentRef.id, providerEmailId: input.emailId,
        attachmentId: String(source.attachment.id), sha256: result.sha256, storagePath: result.storagePath,
        pageCount: result.pageCount, size: result.size });
      await source.ref.update({ status: 'stored', sha256: result.sha256, storagePath: result.storagePath,
        pageCount: result.pageCount, size: result.size, updatedAt: deps.now().toISOString() });
      if (source.documentRef.id !== combinedDocRef.id) await source.documentRef.update({ status: 'stored',
        size: result.size, storedAt: deps.now().toISOString() });
    }
    let statementHash: string, statementPath: string, pageCount: number, size: number;
    if (archived.length === 1) {
      statementHash = archived[0].sha256; statementPath = archived[0].storagePath;
      pageCount = archived[0].pageCount; size = archived[0].size;
    } else {
      const bytes = await Promise.all(archived.map(async (source) => {
        const value = await deps.readFile(source.storagePath);
        if (createHash('sha256').update(value).digest('hex') !== source.sha256)
          throw fail('DP_PAYROLL_STATEMENT_SOURCE_CHANGED', 'Original armazenado mudou.');
        return value;
      }));
      const combined = await combinePdfs(bytes);
      statementHash = createHash('sha256').update(combined.bytes).digest('hex');
      statementPath = `hr/payroll-cycles/${cycle.get('workspaceId')}/${cycle.id}/statements/${versionId}/${statementHash}.pdf`;
      pageCount = combined.pageCount; size = combined.bytes.length;
      await combinedDocRef.update({ storagePath: statementPath, contentHash: statementHash,
        mimeType: 'application/pdf', size });
      await deps.saveFile(statementPath, combined.bytes);
    }
    await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, document] = await Promise.all([tx.get(versionRef), tx.get(combinedDocRef)]);
      if (fresh.get('status') !== 'receiving' || document.get('contentHash') !== statementHash)
        throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'Extrato mudou durante o arquivamento.');
      tx.update(versionRef, { status: claimed.autoSelected ? 'awaiting_review' : 'awaiting_selection',
        documentId: combinedDocRef.id, statementHash, pageCount, size, sourceManifest: archived,
        sourceManifestHash: digest(JSON.stringify(archived)), updatedAt: deps.now().toISOString() });
      tx.update(combinedDocRef, { status: 'stored', size, storedAt: deps.now().toISOString() });
    });
    return { matched: true as const, duplicate: false as const, version: claimed.version,
      status: claimed.autoSelected ? 'awaiting_review' : 'awaiting_selection', kind: 'statement' as const,
      sourceIds: sources.map((source) => source.id) };
  } catch (cause) {
    await deps.hrDb.runTransaction(async (tx) => {
      const fresh = await tx.get(versionRef);
      if (fresh.get('status') === 'receiving') tx.update(versionRef, { status: 'archive_failed', updatedAt: deps.now().toISOString() });
    });
    throw cause;
  }
}

/** Claims a version before Storage, with a restricted Acervo record before each file write. */
export async function ingestPayrollInbound(input: { eventId: string; emailId: string; eventAt: string; apiKey: string;
  recipient: { address: string; tokenHash: string }; received: ResendReceivedEmail; resumeOperationId?: string }, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const matches = await deps.hrDb.collection('dp_payrollCycles').where('sendState.inboundTokenHash', '==', input.recipient.tokenHash).limit(2).get();
  if (matches.size !== 1) return { matched: false as const };
  const cycle = matches.docs[0];
  const state = cycle.get('sendState') as { inboundRecipient?: string; recipientHash?: string; providerId?: string; sentAt?: string } | undefined;
  if (state?.inboundRecipient !== input.recipient.address || !state.providerId || !state.sentAt
    || !Number.isFinite(Date.parse(state.sentAt))
    || !['awaiting_statement', 'statement_review', 'correction_uncertain', 'awaiting_receipts', 'receipt_review'].includes(String(cycle.get('status')))) return { matched: false as const };
  const triageId = digest(`${cycle.id}:inbound-triage:${input.emailId}`);
  const priorTriage = await deps.hrDb.collection('dp_payrollInboundTriage').doc(triageId).get();
  if (priorTriage.exists) return { matched: true as const, duplicate: true as const,
    status: 'needs_origin_review' as const, triageId, reason: String(priorTriage.get('reason') ?? 'origin_unproven') };
  const receipt = ['awaiting_receipts', 'receipt_review'].includes(String(cycle.get('status')));
  if (receipt) {
    const approvedId = String(cycle.get('latestStatementVersionId') ?? '');
    const approved = approvedId ? await deps.hrDb.collection('dp_payrollStatementVersions').doc(approvedId).get() : null;
    if (!approved?.exists || approved.get('status') !== 'approved' || approved.get('cycleId') !== cycle.id) {
      throw fail('DP_PAYROLL_RECEIPT_STATEMENT_NOT_APPROVED', 'O extrato regional vigente precisa estar aprovado antes dos recibos.');
    }
  }
  const contact = await deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(cycle.get('workspaceId'), cycle.get('organizationKey'))).get();
  const resolved = contact.exists ? await deps.resolveContact('payroll', { entityId: contact.get('accountantEntityId') }) : null;
  const from = extractEmailAddress(String(input.received.from ?? ''))?.toLowerCase();
  if (!from || !resolved || digest(from) !== state.recipientHash || resolved.email.toLowerCase() !== from)
    return holdUnverifiedInbound(input, deps, cycle, 'sender_mismatch', receipt ? 'receipt' : 'statement');
  // Resend computes authentication at receipt. Message headers, including Authentication-Results, are sender-controlled.
  if (input.received.authentication?.dmarc !== 'pass')
    return holdUnverifiedInbound(input, deps, cycle, 'sender_authentication_unproven', receipt ? 'receipt' : 'statement');
  const sentRfcId = await deps.sentMessageId(state.providerId, input.apiKey);
  if (!sentRfcId || !rfcMessageId.test(sentRfcId))
    return holdUnverifiedInbound(input, deps, cycle, 'sent_thread_unproven', receipt ? 'receipt' : 'statement');
  const replyIds = [...messageIds(receivedHeader(input.received.headers, 'in-reply-to')),
    ...messageIds(receivedHeader(input.received.headers, 'references'))];
  let verifiedReplyToMessageId = replyIds.includes(sentRfcId) ? sentRfcId : null;
  if (!verifiedReplyToMessageId) {
    // One exact current correction outbox, never an email header or a cross-cycle scan.
    const version = Number(cycle.get(receipt ? 'receiptVersion' : 'statementVersion') ?? 0);
    const currentVersionId = String(cycle.get(receipt ? 'latestReceiptVersionId' : 'latestStatementVersionId') ?? '');
    if (version > 0 && currentVersionId) {
      const id = `${cycle.id}_${version}`;
      const outbox = receipt
        ? await deps.hrDb.collection('dp_payrollReceiptCorrectionOutbox').doc(id).get()
        : await deps.hrDb.collection('dp_payrollCorrectionOutbox').doc(id).get();
      if (outbox.exists && outbox.get('workspaceId') === cycle.get('workspaceId')
        && outbox.get('cycleId') === cycle.id && outbox.get('versionId') === currentVersionId
        && outbox.get('recipientHash') === state.recipientHash && outbox.get('status') === 'sent'
        && Number.isFinite(Date.parse(String(outbox.get('sentAt') ?? '')))
        && typeof outbox.get('providerId') === 'string') {
        const correctionRfcId = await deps.sentMessageId(String(outbox.get('providerId')), input.apiKey);
        if (correctionRfcId && rfcMessageId.test(correctionRfcId) && replyIds.includes(correctionRfcId))
          verifiedReplyToMessageId = correctionRfcId;
      }
    }
  }
  if (!verifiedReplyToMessageId)
    return holdUnverifiedInbound(input, deps, cycle, 'thread_unlinked', receipt ? 'receipt' : 'statement');
  const attachments = input.received.attachments ?? [];
  const threadMessageId = typeof input.received.message_id === 'string' && /^<[^<>\s@]+@[^<>\s@]+>$/.test(input.received.message_id)
    ? input.received.message_id : null;
  const threadReferences = messageIds(receivedHeader(input.received.headers, 'references')).slice(-19);
  const pdf = attachments.filter((item) => item.content_disposition !== 'inline'
    && item.content_type?.toLowerCase() === 'application/pdf');
  if (attachments.length > 20 || pdf.length < 1 || pdf.length > (receipt ? 1 : 6)
    || pdf.some((item) => !item.id || Number(item.size ?? 0) > 15 * 1024 * 1024)
    || pdf.reduce((total, item) => total + Number(item.size ?? 0), 0) > 25 * 1024 * 1024) {
    throw fail('DP_PAYROLL_INBOUND_TRIAGE', 'Envie até seis PDFs de extrato, 15 MiB cada e 25 MiB no total; recibos exigem um PDF.');
  }
  if (!receipt) return ingestStatementSources(input, deps, cycle, pdf,
    { from, sentRfcId, verifiedReplyToMessageId, threadMessageId, threadReferences });
  const versionId = digest(`${cycle.id}:${receipt ? 'receipt' : 'statement'}:${input.emailId}`);
  const versionRef = receipt
    ? deps.hrDb.collection('dp_payrollReceiptVersions').doc(versionId)
    : deps.hrDb.collection('dp_payrollStatementVersions').doc(versionId);
  const docRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-${receipt ? 'receipt' : 'statement'}-${versionId}`);
  const claimed = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, existing] = await Promise.all([tx.get(cycle.ref), tx.get(versionRef)]);
    if (existing.exists) {
      if (existing.get('providerEmailId') !== input.emailId || existing.get('cycleId') !== cycle.id) throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'O evento recebido diverge do ciclo.');
      if (input.resumeOperationId) {
        const status = existing.get('status');
        const staleReceiving = status === 'receiving' && deps.now().getTime() - Date.parse(String(existing.get('updatedAt') ?? '')) > 30 * 60_000;
        if (status !== 'archive_failed' && !staleReceiving) throw fail('DP_PAYROLL_INBOUND_RESUME_UNAVAILABLE', 'A recepção não está pronta para reconciliação.');
        tx.update(versionRef, { status: 'receiving', resumeOperationId: input.resumeOperationId, updatedAt: deps.now().toISOString() });
        return { duplicate: false as const, version: existing.get('version') as number, status: 'receiving' };
      }
      return { duplicate: true as const, version: existing.get('version') as number, status: existing.get('status') as string };
    }
    if (!(receipt ? ['awaiting_receipts', 'receipt_review'] : ['awaiting_statement', 'statement_review', 'correction_uncertain'])
      .includes(String(freshCycle.get('status')))) throw fail('DP_PAYROLL_INBOUND_STATE', 'Este ciclo não recebe este documento.');
    const version = Number(freshCycle.get(receipt ? 'receiptVersion' : 'statementVersion') ?? 0) + 1;
    const pendingReceiptCorrectionId = receipt && freshCycle.get('receiptCorrectionPendingVersionId')
      ? `${cycle.id}_${Number(freshCycle.get('receiptVersion') ?? 0)}` : null;
    const pendingReceiptCorrection = pendingReceiptCorrectionId
      ? await tx.get(deps.hrDb.collection('dp_payrollReceiptCorrectionOutbox').doc(pendingReceiptCorrectionId)) : null;
    tx.create(versionRef, { workspaceId: cycle.get('workspaceId'), cycleId: cycle.id, competence: cycle.get('competence'),
      organizationKey: cycle.get('organizationKey'), version, status: 'receiving', providerEmailId: input.emailId,
      kind: receipt ? 'receipt' : 'statement', approvedStatementVersionId: receipt ? freshCycle.get('latestStatementVersionId') : null,
      approvedStatementHash: receipt ? freshCycle.get('approvedStatementHash') ?? null : null,
      providerEventId: input.eventId, receivedAt: input.eventAt, updatedAt: deps.now().toISOString(), sourceRecipientHash: input.recipient.tokenHash,
      threadMessageId, threadReferences,
      authenticatedSentMessageId: sentRfcId, verifiedReplyToMessageId,
      senderAuthentication: { dmarc: 'pass' },
      personCount: cycle.get('personCount'), subjectKeys: cycle.get('subjectKeys'), actorKeys: [],
      analysisRevision: 0, reviewRevision: 0,
      sourceEmailHash: digest(JSON.stringify({ from, subject: input.received.subject, id: input.emailId })) });
    tx.create(docRef, { workspaceId: cycle.get('workspaceId'), payrollCycleId: cycle.id,
      ...(receipt ? { payrollReceiptVersionId: versionId } : { payrollStatementVersionId: versionId }),
      documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY', status: 'pending_storage',
      subjectKeys: [], actorKeys: [], displayName: receipt ? 'Recibos contábeis recebidos' : 'Extrato contábil recebido',
      caseId: `payroll-${cycle.get('competence')}`, createdAt: deps.now().toISOString(), createdBy: null });
    tx.update(cycle.ref, { status: receipt ? 'receipt_review' : 'statement_review', micro: receipt ? 'review_receipts' : 'review_statement',
      [receipt ? 'receiptVersion' : 'statementVersion']: version,
      revision: Number(freshCycle.get('revision') ?? 0) + 1,
      [receipt ? 'latestReceiptVersionId' : 'latestStatementVersionId']: versionId,
      ...(receipt ? { receiptCorrectionPendingVersionId: null } : {}), updatedAt: deps.now().toISOString() });
    if (pendingReceiptCorrection?.exists && pendingReceiptCorrection.get('status') === 'sent')
      tx.update(pendingReceiptCorrection.ref, { responseVersionId: versionId, respondedAt: input.eventAt });
    return { duplicate: false as const, version, status: 'receiving' };
  });
  if (claimed.duplicate) return { matched: true as const, duplicate: true as const, version: claimed.version, status: claimed.status };
  let archived: Awaited<ReturnType<Archive>>;
  try {
    archived = await deps.archive({ emailId: input.emailId, attachment: pdf[0], apiKey: input.apiKey,
      basePath: `hr/payroll-cycles/${cycle.get('workspaceId')}/${cycle.id}/${receipt ? 'receipts' : 'statements'}/${versionId}`,
      beforeStorageWrite: async (path, sha256) => {
        await deps.hrDb.runTransaction(async (tx) => {
          const document = await tx.get(docRef);
          if (document.get('status') !== 'pending_storage'
            || document.get('contentHash') && document.get('contentHash') !== sha256
            || document.get('storagePath') && document.get('storagePath') !== path) {
            throw fail('DP_PAYROLL_INBOUND_ARTIFACT_CONFLICT', 'O arquivo reservado diverge do anexo recebido.');
          }
          tx.update(docRef, { storagePath: path, contentHash: sha256, mimeType: 'application/pdf', size: pdf[0].size ?? null });
        });
      } });
  } catch (cause) {
    await deps.hrDb.runTransaction(async (tx) => {
      const fresh = await tx.get(versionRef);
      if (fresh.get('status') === 'receiving') tx.update(versionRef, { status: 'archive_failed', updatedAt: deps.now().toISOString() });
    });
    throw cause;
  }
  if (archived.archiveStatus !== 'stored' || !archived.sha256 || !archived.storagePath || !archived.pageCount) {
    await versionRef.update({ status: 'archive_failed', updatedAt: deps.now().toISOString() });
    throw fail('DP_PAYROLL_INBOUND_ARCHIVE_FAILED', 'O anexo não foi arquivado; reconcilie a recepção.');
  }
  await deps.hrDb.runTransaction(async (tx) => {
    const [fresh, document] = await Promise.all([tx.get(versionRef), tx.get(docRef)]);
    if (fresh.get('status') !== 'receiving' || document.get('contentHash') !== archived.sha256) throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'O extrato mudou durante o arquivamento.');
    tx.update(versionRef, { status: 'awaiting_review', attachmentId: pdf[0].id, documentId: docRef.id,
      [receipt ? 'receiptHash' : 'statementHash']: archived.sha256, pageCount: archived.pageCount, updatedAt: deps.now().toISOString() });
    tx.update(docRef, { status: 'stored', size: archived.size, storedAt: deps.now().toISOString() });
  });
  return { matched: true as const, duplicate: false as const, version: claimed.version, status: 'awaiting_review', kind: receipt ? 'receipt' as const : 'statement' as const };
}
