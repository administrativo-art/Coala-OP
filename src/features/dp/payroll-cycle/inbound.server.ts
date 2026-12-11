import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import type { DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';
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
import { assertCurrentPayrollTeam } from './launch-team.server';
import { readDeliveryEvent } from './delivery.server';
import type { RegionalPayrollCycle } from './model';
import { assertPayrollExternalProvider } from './demo-external-guard';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, message: string) => new AppError({ code, kind: 'CONFLICT', safeMessage: message });
export const MAX_INBOUND_PDF_BYTES = 15 * 1024 * 1024;
/** The declared length is only an early reject; the stream itself is the limit. */
export async function readBoundedPayrollAttachment(response: Response, maxBytes = MAX_INBOUND_PDF_BYTES): Promise<Buffer | null> {
  if (!response.ok || Number(response.headers.get('content-length') ?? 0) > maxBytes) {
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
      if (size > maxBytes) { await reader.cancel(); return null; }
      parts.push(Buffer.from(next.value));
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(parts, size);
}
const bytesHash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
function payrollStorageFile(path: string) {
  assertPayrollExternalProvider('storage');
  return getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path);
}
export async function savePayrollOriginal(path: string, bytes: Buffer, originMetadata: Record<string, string> = {},
  fileForPath = payrollStorageFile) {
  const file = fileForPath(path);
  const sha256 = bytesHash(bytes);
  try {
    await file.save(bytes, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: 'application/pdf', cacheControl: 'private, no-store', metadata: { ...originMetadata, sha256 } } });
  } catch (cause) {
    if (Number((cause as { code?: number }).code) !== 412) throw cause;
    const [metadata] = await file.getMetadata();
    if (Number(metadata.size) !== bytes.length || metadata.metadata?.sha256 !== sha256
      || bytesHash((await file.download())[0]) !== sha256)
      throw fail('DP_PAYROLL_INBOUND_ARTIFACT_CONFLICT', 'O objeto reservado tem conteúdo diferente.');
  }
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
  await savePayrollOriginal(path, bytes, { providerEmailId: emailId });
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
  saveFile: savePayrollOriginal };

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

type Attachment = NonNullable<ResendReceivedEmail['attachments']>[number];
type EmailThread = { from: string; sentRfcId: string; verifiedReplyToMessageId: string;
  threadMessageId: string | null; threadReferences: string[] };
type PortalOrigin = { kind: 'portal'; memberId: string; officeId: string; operationId: string; operationHash: string;
  coverageHash: string; enableId: string; deliveryManifestHash: string; filename: string; size: number; sha256: string };
type Receive = { key: string; receivedAt: string; metadata: Record<string, unknown>; actorKeys: string[];
  archive: (attachment: Attachment, basePath: string, reserve: Parameters<Archive>[0]['beforeStorageWrite']) => ReturnType<Archive>;
  email?: { id: string; subject: string; resume?: string };
  portal?: { origin: PortalOrigin; attempt: string;
    verify: (tx: Transaction, freshCycle: DocumentSnapshot, replay?: boolean) => Promise<void> } };

function emailReception(input: Parameters<typeof ingestPayrollInbound>[0], deps: Dependencies, thread: EmailThread): Receive {
  return { key: input.emailId, receivedAt: input.eventAt, actorKeys: [],
    email: { id: input.emailId, subject: safeLabel(input.received.subject, 200), resume: input.resumeOperationId },
    metadata: { origin: { kind: 'email', providerEmailId: input.emailId }, providerEmailId: input.emailId, providerEventId: input.eventId,
      sourceRecipientHash: input.recipient.tokenHash, threadMessageId: thread.threadMessageId, threadReferences: thread.threadReferences,
      authenticatedSentMessageId: thread.sentRfcId, verifiedReplyToMessageId: thread.verifiedReplyToMessageId,
      senderAuthentication: { dmarc: 'pass' },
      sourceEmailHash: digest(JSON.stringify({ from: thread.from, subject: input.received.subject, id: input.emailId })) },
    archive: (attachment, basePath, beforeStorageWrite) => deps.archive({ emailId: input.emailId, apiKey: input.apiKey, attachment, basePath, beforeStorageWrite }) };
}

export function payrollPortalInboundId(cycleId: string, kind: 'statement' | 'receipt', memberId: string, officeId: string, operationId: string) {
  return digest(`${cycleId}:${kind}:${portalKey(memberId, officeId, operationId)}`);
}
const portalKey = (memberId: string, officeId: string, operationId: string) => 'portal:' + digest(JSON.stringify([memberId, officeId, operationId]));

function claimExisting(tx: Transaction, clock: Date, intake: Receive, existing: DocumentSnapshot, cycle: DocumentSnapshot) {
  if (existing.get('cycleId') !== cycle.id || existing.get('workspaceId') !== cycle.get('workspaceId')
    || (intake.portal ? existing.get('origin.kind') !== 'portal'
      || existing.get('origin.operationHash') !== intake.portal.origin.operationHash
      || existing.get('origin.coverageHash') !== intake.portal.origin.coverageHash
      || existing.get('origin.enableId') !== intake.portal.origin.enableId
      || existing.get('origin.deliveryManifestHash') !== intake.portal.origin.deliveryManifestHash
      : existing.get('providerEmailId') !== intake.email?.id))
    throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'A operação de recepção diverge da reserva anterior.');
  const status = String(existing.get('status')), version = Number(existing.get('version'));
  const stale = status === 'receiving' && clock.getTime() - Date.parse(String(existing.get('updatedAt') ?? '')) > 30 * 60_000;
  if (intake.email?.resume && status !== 'archive_failed' && !stale)
    throw fail('DP_PAYROLL_INBOUND_RESUME_UNAVAILABLE', 'A recepção não está pronta para reconciliação.');
  if (intake.email?.resume || intake.portal && (status === 'archive_failed' || stale)) {
    tx.update(existing.ref, { status: 'receiving', updatedAt: clock.toISOString(),
      ...(intake.portal ? { receiveAttemptId: intake.portal.attempt } : { resumeOperationId: intake.email!.resume }) });
    return { duplicate: false as const, version, status: 'receiving', autoSelected: Boolean(existing.get('autoSelected')) };
  }
  return { duplicate: true as const, version, status };
}
const ownsReception = (version: DocumentSnapshot, intake: Receive) =>
  version.get('status') === 'receiving' && (!intake.portal || version.get('receiveAttemptId') === intake.portal.attempt);

async function markArchiveFailed(deps: Dependencies, versionRef: DocumentSnapshot['ref'], intake: Receive) {
  await deps.hrDb.runTransaction(async (tx) => {
    if (ownsReception(await tx.get(versionRef), intake))
      tx.update(versionRef, { status: 'archive_failed', updatedAt: deps.now().toISOString() });
  });
}

async function ingestStatementSources(intake: Receive, deps: Dependencies, cycle: DocumentSnapshot, pdfs: Attachment[]) {
  const versionId = digest(`${cycle.id}:statement:${intake.key}`);
  const versionRef = deps.hrDb.collection('dp_payrollStatementVersions').doc(versionId);
  const combinedDocRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-statement-${versionId}`);
  const sources = pdfs.map((attachment) => {
    const id = sourceId(cycle.id, intake.key, String(attachment.id));
    return { id, attachment, ref: deps.hrDb.collection('dp_payrollStatementSources').doc(id),
      documentRef: pdfs.length === 1 ? combinedDocRef : deps.hrDb.collection('employeeDocuments').doc(`payroll-statement-source-${id}`) };
  });
  if (new Set(sources.map((source) => source.id)).size !== sources.length)
    throw fail('DP_PAYROLL_STATEMENT_SOURCE_DUPLICATE', 'Anexo repetido no mesmo e-mail; faça a triagem.');
  const claimed = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, existing] = await Promise.all([tx.get(cycle.ref), tx.get(versionRef)]);
    if (!intake.portal) await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    if (intake.portal) await intake.portal.verify(tx, freshCycle, existing.exists && !['receiving', 'archive_failed'].includes(existing.get('status')));
    if (existing.exists) return claimExisting(tx, deps.now(), intake, existing, cycle);
    if (intake.portal && (await tx.get(deps.hrDb.collection('dp_payrollReceiptVersions').doc(digest(`${cycle.id}:receipt:${intake.key}`)))).exists)
      throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'A operação já foi usada para outro tipo de arquivo.');
    if (!['awaiting_statement', 'statement_review', 'correction_uncertain', ...(intake.portal ? ['prepared'] : [])].includes(String(freshCycle.get('status'))))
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
      organizationKey: cycle.get('organizationKey'), version, status: 'receiving', ...intake.metadata,
      kind: 'statement', receivedAt: intake.receivedAt, updatedAt: at,
      personCount: cycle.get('personCount'), subjectKeys: cycle.get('subjectKeys'), actorKeys: intake.actorKeys,
      analysisRevision: 0, reviewRevision: 0, autoSelected, ...(intake.portal ? { receiveAttemptId: intake.portal.attempt } : {}),
      sourceIds: sources.map((source) => source.id) });
    for (const source of sources) {
      tx.create(source.ref, { id: source.id, workspaceId: cycle.get('workspaceId'), cycleId: cycle.id,
        competence: cycle.get('competence'), organizationKey: cycle.get('organizationKey'), versionId,
        ...intake.metadata, attachmentId: source.attachment.id, status: 'receiving',
        filename: safeLabel(source.attachment.filename, 160), ...(intake.email ? { emailSubject: intake.email.subject } : {}),
        documentId: source.documentRef.id, subjectKeys: cycle.get('subjectKeys'), actorKeys: intake.actorKeys,
        receivedAt: intake.receivedAt, createdAt: at });
      if (source.documentRef.id !== combinedDocRef.id) tx.create(source.documentRef, {
        workspaceId: cycle.get('workspaceId'), payrollCycleId: cycle.id, payrollStatementSourceId: source.id,
        documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY', archiveContext: 'regionalPayroll', status: 'pending_storage',
        subjectKeys: [], participantKeys: cycle.get('subjectKeys'), actorKeys: intake.actorKeys, displayName: 'Extrato contábil original recebido',
        caseId: `payroll-${cycle.get('competence')}`, createdAt: at, createdBy: null });
    }
    tx.create(combinedDocRef, { workspaceId: cycle.get('workspaceId'), payrollCycleId: cycle.id,
      payrollStatementVersionId: versionId, documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY',
      archiveContext: 'regionalPayroll', status: 'pending_storage', subjectKeys: [], participantKeys: cycle.get('subjectKeys'), actorKeys: intake.actorKeys,
      displayName: sources.length === 1 ? 'Extrato contábil original recebido' : 'Extrato regional combinado',
      ...(sources.length > 1 ? { systemTemplateId: 'system-dp-combined-payroll-statement', systemTemplateVersion: 1 } : {}),
      caseId: `payroll-${cycle.get('competence')}`, createdAt: at, createdBy: null });
    tx.update(cycle.ref, { statementVersion: version, revision: Number(freshCycle.get('revision') ?? 0) + 1,
      ...(intake.portal ? { statementSourcesPending: true } : {
        status: 'statement_review', micro: 'review_statement',
        ...(autoSelected ? { latestStatementVersionId: versionId, statementSourcesPending: false }
          : { statementSourcesPending: true }),
        ...(freshCycle.get('status') === 'awaiting_statement' ? { responseReminderDueAt: null,
          responseReminderStatus: 'responded', responseReminderRespondedAt: intake.receivedAt } : {}),
      }),
      updatedAt: at });
    return { duplicate: false as const, version, autoSelected };
  });
  if (claimed.duplicate) return { matched: true as const, duplicate: true as const,
    version: claimed.version, status: claimed.status, kind: 'statement' as const, protocol: versionId };
  const archived: Array<{ sourceId: string; documentId: string; providerEmailId?: string; origin?: PortalOrigin; attachmentId: string;
    sha256: string; storagePath: string; pageCount: number; size: number }> = [];
  try {
    const manifestOrigin = intake.portal ? { origin: intake.portal.origin } : { providerEmailId: intake.email!.id };
    for (const source of sources) {
      const previous = await source.ref.get();
      const previousDocument = await source.documentRef.get();
      if (previous.get('status') === 'stored' && previousDocument.get('status') === 'stored'
        && previous.get('sha256') === previousDocument.get('contentHash')
        && previous.get('storagePath') === previousDocument.get('storagePath')) {
        archived.push({ sourceId: source.id, documentId: source.documentRef.id, ...manifestOrigin,
          attachmentId: String(source.attachment.id), sha256: String(previous.get('sha256')),
          storagePath: String(previous.get('storagePath')), pageCount: Number(previous.get('pageCount')),
          size: Number(previous.get('size')) });
        continue;
      }
      const result = await intake.archive(source.attachment, `hr/payroll-cycles/${cycle.get('workspaceId')}/${cycle.id}/statements/sources/${source.id}`,
        async (path, sha256) => {
          await deps.hrDb.runTransaction(async (tx) => {
            const [document, freshCycle, version] = await Promise.all([tx.get(source.documentRef), tx.get(cycle.ref), tx.get(versionRef)]);
            if (!ownsReception(version, intake)) throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'A reserva desta recepção mudou.');
            if (intake.portal) await intake.portal.verify(tx, freshCycle);
            else await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
            if (!['pending_storage', 'stored'].includes(String(document.get('status')))
              || document.get('contentHash') && document.get('contentHash') !== sha256
              || document.get('storagePath') && document.get('storagePath') !== path)
              throw fail('DP_PAYROLL_INBOUND_ARTIFACT_CONFLICT', 'O original reservado diverge do anexo.');
            tx.update(source.documentRef, { storagePath: path, contentHash: sha256,
              mimeType: 'application/pdf', size: source.attachment.size ?? null });
          });
        });
      if (result.archiveStatus !== 'stored' || !result.sha256 || !result.storagePath || !result.pageCount)
        throw fail('DP_PAYROLL_INBOUND_ARCHIVE_FAILED', 'Anexo não arquivado; reconcilie a recepção.');
      archived.push({ sourceId: source.id, documentId: source.documentRef.id, ...manifestOrigin,
        attachmentId: String(source.attachment.id), sha256: result.sha256, storagePath: result.storagePath,
        pageCount: result.pageCount, size: result.size });
      if (!intake.portal) await source.ref.update({ status: 'stored', sha256: result.sha256, storagePath: result.storagePath,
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
      await assertCurrentPayrollTeam(deps.hrDb, cycle.data() as RegionalPayrollCycle);
      await combinedDocRef.update({ storagePath: statementPath, contentHash: statementHash,
        mimeType: 'application/pdf', size });
      await deps.saveFile(statementPath, combined.bytes);
    }
    const status = await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, document, freshCycle] = await Promise.all([tx.get(versionRef), tx.get(combinedDocRef), tx.get(cycle.ref)]);
      if (!ownsReception(fresh, intake) || document.get('contentHash') !== statementHash
        || document.get('storagePath') !== statementPath)
        throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'Extrato mudou durante o arquivamento.');
      if (intake.portal) await intake.portal.verify(tx, freshCycle);
      else await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
      const shouldSelect = claimed.autoSelected && (!intake.portal ||
        Number(freshCycle.get('statementVersion')) === claimed.version && !freshCycle.get('composingStatementVersionId'));
      const status = shouldSelect ? 'awaiting_review' : 'awaiting_selection';
      const at = deps.now().toISOString();
      if (intake.portal) {
        // The portal sends one original per operation. Expose the source to RH only when the whole version commits.
        const source = archived[0];
        tx.update(sources[0].ref, { status: 'stored', sha256: source.sha256, storagePath: source.storagePath,
          pageCount: source.pageCount, size: source.size, updatedAt: at });
        tx.update(cycle.ref, { status: 'statement_review', micro: 'review_statement', updatedAt: at,
          ...(shouldSelect ? { latestStatementVersionId: versionId, statementSourcesPending: false } : { statementSourcesPending: true }),
          ...(freshCycle.get('status') === 'awaiting_statement' ? { responseReminderDueAt: null,
            responseReminderStatus: 'responded', responseReminderRespondedAt: intake.receivedAt } : {}),
          revision: Number(freshCycle.get('revision')) + 1 });
      }
      tx.update(versionRef, { status, documentId: combinedDocRef.id, statementHash, pageCount, size,
        sourceManifest: archived, sourceManifestHash: digest(JSON.stringify(archived)), updatedAt: at });
      tx.update(combinedDocRef, { status: 'stored', size, storedAt: at });
      return status;
    });
    return { matched: true as const, duplicate: false as const, version: claimed.version, status,
      kind: 'statement' as const, protocol: versionId, sourceIds: sources.map((source) => source.id) };
  } catch (cause) {
    await markArchiveFailed(deps, versionRef, intake);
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
  const state = cycle.get('sendState') as { inboundRecipient?: string; recipientHash?: string; providerId?: string; sentAt?: string;
    exposureId?: string; exposureHash?: string } | undefined;
  if (state?.inboundRecipient !== input.recipient.address || !state.providerId || !state.sentAt
    || !Number.isFinite(Date.parse(state.sentAt))
    || !['awaiting_statement', 'statement_review', 'correction_uncertain', 'awaiting_receipts', 'receipt_review'].includes(String(cycle.get('status')))) return { matched: false as const };
  const triageId = digest(`${cycle.id}:inbound-triage:${input.emailId}`);
  const priorTriage = await deps.hrDb.collection('dp_payrollInboundTriage').doc(triageId).get();
  if (priorTriage.exists) return { matched: true as const, duplicate: true as const,
    status: 'needs_origin_review' as const, triageId, reason: String(priorTriage.get('reason') ?? 'origin_unproven') };
  const receipt = ['awaiting_receipts', 'receipt_review'].includes(String(cycle.get('status')));
  let approvedStatement: FirebaseFirestore.DocumentSnapshot | null = null;
  if (receipt) {
    const approvedId = String(cycle.get('latestStatementVersionId') ?? '');
    const approved = approvedId ? await deps.hrDb.collection('dp_payrollStatementVersions').doc(approvedId).get() : null;
    if (!approved?.exists || approved.get('status') !== 'approved' || approved.get('cycleId') !== cycle.id) {
      throw fail('DP_PAYROLL_RECEIPT_STATEMENT_NOT_APPROVED', 'O extrato regional vigente precisa estar aprovado antes dos recibos.');
    }
    approvedStatement = approved;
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
  // One exact confirmed outbox, never an email header or a cross-cycle scan.
  const replyToSent = async (outbox: FirebaseFirestore.DocumentSnapshot, versionId: string) => {
    if (!outbox.exists || outbox.get('workspaceId') !== cycle.get('workspaceId')
      || outbox.get('cycleId') !== cycle.id || outbox.get('versionId') !== versionId
      || outbox.get('recipientHash') !== state.recipientHash || outbox.get('status') !== 'sent'
      || !Number.isFinite(Date.parse(String(outbox.get('sentAt') ?? '')))
      || typeof outbox.get('providerId') !== 'string') return null;
    const rfcId = await deps.sentMessageId(String(outbox.get('providerId')), input.apiKey);
    return rfcId && rfcMessageId.test(rfcId) && replyIds.includes(rfcId) ? rfcId : null;
  };
  if (!verifiedReplyToMessageId) {
    const version = Number(cycle.get(receipt ? 'receiptVersion' : 'statementVersion') ?? 0);
    const currentVersionId = String(cycle.get(receipt ? 'latestReceiptVersionId' : 'latestStatementVersionId') ?? '');
    if (version > 0 && currentVersionId) {
      const id = `${cycle.id}_${version}`;
      const outbox = receipt
        ? await deps.hrDb.collection('dp_payrollReceiptCorrectionOutbox').doc(id).get()
        : await deps.hrDb.collection('dp_payrollCorrectionOutbox').doc(id).get();
      verifiedReplyToMessageId = await replyToSent(outbox, currentVersionId);
    }
  }
  if (!verifiedReplyToMessageId && approvedStatement) {
    // A reply to the receipt request of the approved statement; receipts without any request stay acceptable.
    const outbox = await deps.hrDb.collection('dp_payrollReceiptRequestOutbox')
      .doc(`${cycle.id}_${Number(approvedStatement.get('version') ?? 0)}`).get();
    verifiedReplyToMessageId = await replyToSent(outbox, approvedStatement.id);
  }
  if (!verifiedReplyToMessageId)
    return holdUnverifiedInbound(input, deps, cycle, 'thread_unlinked', receipt ? 'receipt' : 'statement');
  if (state.exposureId) {
    const event = readDeliveryEvent(await deps.hrDb.collection('dp_payrollCycleEvents').doc(state.exposureId).get(),
      cycle.data() as RegionalPayrollCycle, 'email');
    if (event.manifestHash !== state.exposureHash || event.manifest.recipient[2] !== state.recipientHash)
      return holdUnverifiedInbound(input, deps, cycle, 'delivery_manifest_unproven', receipt ? 'receipt' : 'statement');
  }
  try {
    await assertCurrentPayrollTeam(deps.hrDb, cycle.data() as RegionalPayrollCycle);
  } catch (cause) {
    if (!(cause instanceof AppError) || cause.code !== 'DP_PAYROLL_CLOSURE_STALE') throw cause;
    return holdUnverifiedInbound(input, deps, cycle, 'closure_superseded', receipt ? 'receipt' : 'statement');
  }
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
  const intake = emailReception(input, deps, { from, sentRfcId, verifiedReplyToMessageId, threadMessageId, threadReferences });
  if (!receipt) return ingestStatementSources(intake, deps, cycle, pdf);
  return ingestReceipt(intake, deps, cycle, pdf[0]);
}

async function receiptApproval(deps: Dependencies, tx: Transaction, cycle: DocumentSnapshot) {
  const id = cycle.get('approvedStatementVersionId'), sha256 = cycle.get('approvedStatementHash');
  if (id !== cycle.get('latestStatementVersionId') || typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(id)
    || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256))
    throw fail('DP_PAYROLL_RECEIPT_STATEMENT_NOT_APPROVED', 'O extrato regional vigente precisa estar aprovado antes dos recibos.');
  const version = await tx.get(deps.hrDb.collection('dp_payrollStatementVersions').doc(id));
  if (version.get('status') !== 'approved' || version.get('statementHash') !== sha256
    || version.get('workspaceId') !== cycle.get('workspaceId') || version.get('cycleId') !== cycle.id)
    throw fail('DP_PAYROLL_RECEIPT_STATEMENT_NOT_APPROVED', 'O extrato regional vigente precisa estar aprovado antes dos recibos.');
  return { id, sha256 };
}

async function ingestReceipt(intake: Receive, deps: Dependencies, cycle: DocumentSnapshot, attachment: Attachment) {
  const versionId = digest(`${cycle.id}:receipt:${intake.key}`);
  const versionRef = deps.hrDb.collection('dp_payrollReceiptVersions').doc(versionId);
  const docRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-receipt-${versionId}`);
  const receiptGuard = async (tx: Transaction, freshCycle: DocumentSnapshot, existing?: DocumentSnapshot) => {
    if (!['awaiting_receipts', 'receipt_review'].includes(String(freshCycle.get('status'))))
      throw fail('DP_PAYROLL_INBOUND_STATE', 'Este ciclo não recebe recibos.');
    const approved = await receiptApproval(deps, tx, freshCycle);
    if (existing && (existing.get('approvedStatementVersionId') !== approved.id || existing.get('approvedStatementHash') !== approved.sha256))
      throw fail('DP_PAYROLL_INBOUND_STATE', 'O extrato aprovado mudou durante a recepção dos recibos.');
    if (intake.portal) await intake.portal.verify(tx, freshCycle);
    else await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    return approved;
  };
  const claimed = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, existing] = await Promise.all([tx.get(cycle.ref), tx.get(versionRef)]);
    if (existing.exists) {
      if ((intake.portal || intake.email?.resume) && ['receiving', 'archive_failed'].includes(existing.get('status')))
        await receiptGuard(tx, freshCycle, existing);
      else if (intake.portal) await intake.portal.verify(tx, freshCycle, true);
      else await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
      return claimExisting(tx, deps.now(), intake, existing, cycle);
    }
    if (intake.portal && (await tx.get(deps.hrDb.collection('dp_payrollStatementVersions').doc(digest(`${cycle.id}:statement:${intake.key}`)))).exists)
      throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'A operação já foi usada para outro tipo de arquivo.');
    const approved = await receiptGuard(tx, freshCycle);
    const version = Number(freshCycle.get('receiptVersion') ?? 0) + 1;
    const pendingReceiptCorrectionId = intake.email && freshCycle.get('receiptCorrectionPendingVersionId')
      ? `${cycle.id}_${version - 1}` : null;
    const pendingReceiptCorrection = pendingReceiptCorrectionId
      ? await tx.get(deps.hrDb.collection('dp_payrollReceiptCorrectionOutbox').doc(pendingReceiptCorrectionId)) : null;
    const at = deps.now().toISOString();
    tx.create(versionRef, { workspaceId: cycle.get('workspaceId'), cycleId: cycle.id, competence: cycle.get('competence'),
      organizationKey: cycle.get('organizationKey'), version, status: 'receiving', kind: 'receipt', ...intake.metadata,
      approvedStatementVersionId: approved.id, approvedStatementHash: approved.sha256, receivedAt: intake.receivedAt, updatedAt: at,
      personCount: cycle.get('personCount'), subjectKeys: cycle.get('subjectKeys'), actorKeys: intake.actorKeys,
      analysisRevision: 0, reviewRevision: 0, ...(intake.portal ? { receiveAttemptId: intake.portal.attempt } : {}) });
    tx.create(docRef, { workspaceId: cycle.get('workspaceId'), payrollCycleId: cycle.id, payrollReceiptVersionId: versionId,
      documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY', archiveContext: 'regionalPayroll', status: 'pending_storage',
      subjectKeys: [], participantKeys: cycle.get('subjectKeys'), actorKeys: intake.actorKeys, displayName: 'Recibos contábeis recebidos',
      caseId: `payroll-${cycle.get('competence')}`, createdAt: at, createdBy: null });
    tx.update(cycle.ref, { receiptVersion: version, revision: Number(freshCycle.get('revision') ?? 0) + 1, updatedAt: at,
      ...(intake.email ? { status: 'receipt_review', micro: 'review_receipts', latestReceiptVersionId: versionId,
        receiptCorrectionPendingVersionId: null } : {}) });
    if (pendingReceiptCorrection?.exists && pendingReceiptCorrection.get('status') === 'sent')
      tx.update(pendingReceiptCorrection.ref, { responseVersionId: versionId, respondedAt: intake.receivedAt });
    return { duplicate: false as const, version, status: 'receiving' };
  });
  if (claimed.duplicate) return { matched: true as const, duplicate: true as const, version: claimed.version, status: claimed.status, protocol: versionId };
  try {
    const archived = await intake.archive(attachment,
      `hr/payroll-cycles/${cycle.get('workspaceId')}/${cycle.id}/receipts/${versionId}`, async (path, sha256) => {
        await deps.hrDb.runTransaction(async (tx) => {
          const [document, freshCycle, version] = await Promise.all([tx.get(docRef), tx.get(cycle.ref), tx.get(versionRef)]);
          if (!ownsReception(version, intake)) throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'A reserva desta recepção mudou.');
          await receiptGuard(tx, freshCycle, version);
          if (document.get('status') !== 'pending_storage'
            || document.get('contentHash') && document.get('contentHash') !== sha256
            || document.get('storagePath') && document.get('storagePath') !== path)
            throw fail('DP_PAYROLL_INBOUND_ARTIFACT_CONFLICT', 'O arquivo reservado diverge do anexo recebido.');
          tx.update(docRef, { storagePath: path, contentHash: sha256, mimeType: 'application/pdf', size: attachment.size ?? null });
        });
      });
    if (archived.archiveStatus !== 'stored' || !archived.sha256 || !archived.storagePath || !archived.pageCount)
      throw fail('DP_PAYROLL_INBOUND_ARCHIVE_FAILED', 'O anexo não foi arquivado; reconcilie a recepção.');
    const status = await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, document, freshCycle] = await Promise.all([tx.get(versionRef), tx.get(docRef), tx.get(cycle.ref)]);
      if (!ownsReception(fresh, intake) || document.get('contentHash') !== archived.sha256
        || document.get('storagePath') !== archived.storagePath)
        throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'Recibos mudaram durante o arquivamento.');
      await receiptGuard(tx, freshCycle, fresh);
      const latestId = freshCycle.get('latestReceiptVersionId');
      const latest = intake.portal && typeof latestId === 'string'
        ? await tx.get(deps.hrDb.collection('dp_payrollReceiptVersions').doc(latestId)) : null;
      if (latest && (!latest.exists || latest.get('workspaceId') !== cycle.get('workspaceId') || latest.get('cycleId') !== cycle.id
        || !Number.isSafeInteger(latest.get('version')))) throw fail('DP_PAYROLL_INBOUND_CONFLICT', 'A versão vigente dos recibos precisa de conferência.');
      const portalSelect = intake.portal && (!latest || Number(latest.get('version')) < claimed.version);
      const status = intake.portal && !portalSelect ? 'superseded' : 'awaiting_review', at = deps.now().toISOString();
      tx.update(versionRef, { status, attachmentId: attachment.id, documentId: docRef.id,
        receiptHash: archived.sha256, pageCount: archived.pageCount, updatedAt: at });
      tx.update(docRef, { status: 'stored', size: archived.size, storedAt: at });
      if (portalSelect) tx.update(cycle.ref, { status: 'receipt_review', micro: 'review_receipts', latestReceiptVersionId: versionId,
        receiptCorrectionPendingVersionId: null, updatedAt: at, revision: Number(freshCycle.get('revision')) + 1 });
      return status;
    });
    return { matched: true as const, duplicate: false as const, version: claimed.version, status, protocol: versionId, kind: 'receipt' as const };
  } catch (cause) {
    await markArchiveFailed(deps, versionRef, intake);
    throw cause;
  }
}

/** Authenticated bytes use the same version reservations, originals and RH selectors as verified e-mail. */
export async function ingestPayrollPortalFile(input: { cycle: DocumentSnapshot; kind: 'statement' | 'receipt';
  origin: Omit<PortalOrigin, 'kind' | 'size' | 'sha256'>; bytes: Buffer;
  verify: NonNullable<Receive['portal']>['verify'] }, injected: Partial<Pick<Dependencies, 'hrDb' | 'now' | 'saveFile'>> = {}) {
  if (input.bytes.length < 5 || input.bytes.length > MAX_INBOUND_PDF_BYTES || input.bytes.subarray(0, 5).toString('ascii') !== '%PDF-')
    throw new AppError({ code: 'DP_PAYROLL_PORTAL_PDF_INVALID', kind: 'VALIDATION', safeMessage: 'Envie um PDF de até 15 MiB.' });
  let pageCount;
  try {
    pageCount = (await readPayrollPdfPages(input.bytes, { startPage: 1, limit: 1 })).pageCount;
  } catch {
    throw new AppError({ code: 'DP_PAYROLL_PORTAL_PDF_INVALID', kind: 'VALIDATION',
      safeMessage: 'Envie um PDF legível com texto extraível, de até 1000 páginas.' });
  }
  const deps = { ...defaults, ...injected }, sha256 = bytesHash(input.bytes);
  const origin: PortalOrigin = { kind: 'portal', ...input.origin, size: input.bytes.length, sha256 };
  const intake: Receive = { key: portalKey(origin.memberId, origin.officeId, origin.operationId),
    receivedAt: deps.now().toISOString(), actorKeys: ['main.providerMembers:' + origin.memberId], metadata: { origin },
    portal: { origin, attempt: randomUUID(), verify: input.verify },
    async archive(_attachment, basePath, reserve) {
      const path = `${basePath}/${sha256}.pdf`;
      await reserve(path, sha256);
      await deps.saveFile(path, input.bytes);
      return { archiveStatus: 'stored', sha256, storagePath: path, size: input.bytes.length, pageCount };
    } };
  const attachment = { id: sha256, filename: origin.filename, size: input.bytes.length, content_type: 'application/pdf' } as Attachment;
  return input.kind === 'statement' ? ingestStatementSources(intake, deps, input.cycle, [attachment]) : ingestReceipt(intake, deps, input.cycle, attachment);
}
