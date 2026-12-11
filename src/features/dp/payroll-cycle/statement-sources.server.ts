import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { PDFDocument } from 'pdf-lib';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { assertCurrentPayrollTeam } from './launch-team.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { composeStatementSchema, statementSourceListSchema, type RegionalPayrollCycle } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { readPayrollPdfPages } from './pdf-pages.server';
import { MAX_INBOUND_PDF_BYTES, savePayrollOriginal } from './inbound.server';
import { payrollSemanticHash } from './semantic-hash';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, safeMessage: string) => new AppError({ code, kind: 'CONFLICT', safeMessage });
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  readFile: (path: string) => Promise<Buffer>; saveFile: (path: string, bytes: Buffer) => Promise<void> };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  async readFile(path) { assertPayrollExternalProvider('storage'); return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; },
  saveFile: savePayrollOriginal };

async function scoped(actor: ServerUserContext, cycleId: string, action: 'view' | 'approveStatement', deps: Dependencies) {
  assertPayrollCyclePermission(actor, action);
  const ref = deps.hrDb.collection('dp_payrollCycles').doc(cycleId), snap = await ref.get();
  const cycle = snap.data() as RegionalPayrollCycle & { latestStatementVersionId?: string; approvedStatementVersionId?: string } | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  if (action !== 'view') await assertCurrentPayrollTeam(deps.hrDb, cycle);
  return { ref, cycle };
}

/** Bounded source inventory for a human selection; original IDs are opaque and never derived from names. */
export async function listStatementSources(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = statementSourceListSchema.parse(raw), deps = { ...defaults, ...injected };
  if (input.view !== 'list') throw fail('DP_PAYROLL_SOURCE_QUERY_INVALID', 'Selecione a lista de origens.');
  const { cycle } = await scoped(actor, input.cycleId, 'view', deps);
  const cursor = input.cursor ? await deps.hrDb.collection('dp_payrollStatementSources').doc(input.cursor).get() : null;
  if (cursor && (!cursor.exists || cursor.get('workspaceId') !== cycle.workspaceId || cursor.get('cycleId') !== cycle.id))
    throw fail('DP_PAYROLL_SOURCE_CURSOR_INVALID', 'Atualize a lista de extratos.');
  const triageCursor = input.triageCursor ? await deps.hrDb.collection('dp_payrollInboundTriage').doc(input.triageCursor).get() : null;
  if (triageCursor && (!triageCursor.exists || triageCursor.get('workspaceId') !== cycle.workspaceId
    || triageCursor.get('cycleId') !== cycle.id)) throw fail('DP_PAYROLL_SOURCE_CURSOR_INVALID', 'Atualize a triagem de origem.');
  let query = deps.hrDb.collection('dp_payrollStatementSources').where('cycleId', '==', cycle.id).orderBy('__name__').limit(input.limit + 1);
  if (cursor) query = query.startAfter(cursor);
  let versionQuery = deps.hrDb.collection('dp_payrollStatementVersions')
    .where('cycleId', '==', cycle.id).orderBy('version', 'desc').limit(input.limit + 1);
  if (input.versionCursor) versionQuery = versionQuery.startAfter(input.versionCursor);
  let triageQuery = deps.hrDb.collection('dp_payrollInboundTriage').where('cycleId', '==', cycle.id)
    .orderBy('__name__').limit(input.limit + 1);
  if (triageCursor) triageQuery = triageQuery.startAfter(triageCursor);
  const [sources, versions, triage, pending] = await Promise.all([query.get(), versionQuery.get(), triageQuery.get(),
    (cycle as typeof cycle & { composingStatementVersionId?: string }).composingStatementVersionId
      ? deps.hrDb.collection('dp_payrollStatementVersions')
        .doc(String((cycle as typeof cycle & { composingStatementVersionId?: string }).composingStatementVersionId)).get()
      : Promise.resolve(null)]);
  return { sources: sources.docs.slice(0, input.limit).filter((doc) => doc.get('workspaceId') === cycle.workspaceId)
    .map((doc) => ({ sourceId: doc.id, emailId: doc.get('providerEmailId') ?? null,
      channel: doc.get('origin.kind') === 'portal' ? 'portal' : 'email', receivedAt: doc.get('receivedAt'),
      filename: doc.get('filename') ?? null, emailSubject: doc.get('emailSubject') ?? null,
      status: doc.get('status'), size: doc.get('size') ?? null, pageCount: doc.get('pageCount') ?? null,
      sha256: doc.get('sha256') ?? null, versionId: doc.get('versionId') })),
    nextCursor: sources.size > input.limit ? sources.docs[input.limit - 1].id : null,
    triage: triage.docs.slice(0, input.limit).filter((doc) => doc.get('workspaceId') === cycle.workspaceId)
      .map((doc) => ({ triageId: doc.id, kind: doc.get('kind'), status: doc.get('status'),
        reason: doc.get('reason'), receivedAt: doc.get('receivedAt'), providerEmailId: doc.get('providerEmailId'),
        attachmentCount: doc.get('attachmentCount') })),
    nextTriageCursor: triage.size > input.limit ? triage.docs[input.limit - 1].id : null,
    pendingComposition: pending?.exists && pending.get('workspaceId') === cycle.workspaceId && pending.get('cycleId') === cycle.id
      ? { versionId: pending.id, version: pending.get('version'), operationId: pending.get('operationId'),
        expectedRevision: pending.get('expectedRevision'), sourceIds: pending.get('sourceIds'), status: pending.get('status') } : null,
    versions: versions.docs.slice(0, input.limit).filter((doc) => doc.get('workspaceId') === cycle.workspaceId).map((doc) => ({
      versionId: doc.id, version: doc.get('version'), status: doc.get('status'), statementHash: doc.get('statementHash') ?? null,
      pageCount: doc.get('pageCount') ?? null, sourceIds: doc.get('sourceIds') ?? [],
      channel: doc.get('origin.kind') ?? (doc.get('providerEmailId') ? 'email' : 'composition'),
      current: cycle.latestStatementVersionId === doc.id, approved: cycle.approvedStatementVersionId === doc.id })),
    nextVersionCursor: versions.size > input.limit ? Number(versions.docs[input.limit - 1].get('version')) : null };
}

/** Human preview of an original, not a publishable PDF; exact source/document/hash checks precede page extraction. */
export async function readStatementSourcePage(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = statementSourceListSchema.parse(raw), deps = { ...defaults, ...injected };
  if (input.view !== 'page' || !input.sourceId || !input.page) throw fail('DP_PAYROLL_SOURCE_QUERY_INVALID', 'Selecione uma página da origem.');
  const { cycle } = await scoped(actor, input.cycleId, 'view', deps);
  const source = await deps.hrDb.collection('dp_payrollStatementSources').doc(input.sourceId).get();
  if (!source.exists || source.get('workspaceId') !== cycle.workspaceId || source.get('cycleId') !== cycle.id
    || source.get('competence') !== cycle.competence || source.get('organizationKey') !== cycle.organizationKey
    || source.get('status') !== 'stored' || input.page > Number(source.get('pageCount') ?? 0))
    throw fail('DP_PAYROLL_SOURCE_INVALID', 'Origem não encontrada ou fora da regional.');
  const document = await deps.hrDb.collection('employeeDocuments').doc(String(source.get('documentId') ?? '')).get();
  if (document.get('workspaceId') !== cycle.workspaceId || document.get('payrollCycleId') !== cycle.id
    || document.get('status') !== 'stored' || document.get('accessPolicyId') !== 'ADMIN_ONLY'
    || document.get('contentHash') !== source.get('sha256') || document.get('storagePath') !== source.get('storagePath'))
    throw fail('DP_PAYROLL_SOURCE_DOCUMENT_INVALID', 'Original contábil inconsistente.');
  const bytes = await deps.readFile(String(source.get('storagePath')));
  if (bytes.length !== source.get('size') || hash(bytes) !== source.get('sha256'))
    throw fail('DP_PAYROLL_SOURCE_CHANGED', 'Original contábil alterado.');
  const page = await readPayrollPdfPages(bytes, { startPage: input.page, limit: 1 });
  return { sourceId: source.id, sha256: source.get('sha256'), pageCount: page.pageCount, page: page.pages[0],
    filename: source.get('filename') ?? null, emailSubject: source.get('emailSubject') ?? null };
}

/** Explicit human manifest. The current approved statement remains usable until the new PDF is stored. */
export async function composeRegionalStatement(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = composeStatementSchema.parse(raw), deps = { ...defaults, ...injected };
  const { ref: cycleRef, cycle } = await scoped(actor, input.cycleId, 'approveStatement', deps);
  const sourceDocs = await deps.hrDb.getAll(...input.sourceIds.map((id) => deps.hrDb.collection('dp_payrollStatementSources').doc(id)));
  const sources = sourceDocs.map((source) => {
    if (!source.exists || source.get('workspaceId') !== cycle.workspaceId || source.get('cycleId') !== cycle.id
      || source.get('competence') !== cycle.competence || source.get('organizationKey') !== cycle.organizationKey
      || source.get('status') !== 'stored' || !/^[a-f0-9]{64}$/.test(String(source.get('sha256') ?? ''))
      || !Number.isInteger(source.get('pageCount')) || source.get('pageCount') < 1
      || !Number.isInteger(source.get('size')) || source.get('size') < 5 || source.get('size') > MAX_INBOUND_PDF_BYTES) {
      throw fail('DP_PAYROLL_SOURCE_INVALID', 'Seleção contém origem ausente, incompleta ou de outro ciclo.');
    }
    const origin = source.get('origin');
    const common = { sourceId: source.id, documentId: String(source.get('documentId')),
      attachmentId: String(source.get('attachmentId')), sha256: String(source.get('sha256')),
      storagePath: String(source.get('storagePath')), pageCount: Number(source.get('pageCount')), size: Number(source.get('size')),
      receivedAt: String(source.get('receivedAt') ?? '') };
    if (origin?.kind === 'portal') {
      if (source.get('actorKeys')?.length !== 1 || source.get('actorKeys')[0] !== 'main.providerMembers:' + origin.memberId
        || !/^[A-Za-z0-9_-]{1,180}$/.test(origin.memberId) || !/^[A-Za-z0-9_-]{1,180}$/.test(origin.officeId)
        || !/^[a-f0-9]{64}$/.test(origin.operationHash) || !/^[a-f0-9]{64}$/.test(origin.coverageHash)
        || origin.size !== common.size || origin.sha256 !== common.sha256 || !/^[a-f0-9]{64}$/.test(source.get('versionId')))
        throw fail('DP_PAYROLL_SOURCE_ORIGIN_INVALID', 'Origem autenticada do portal incompleta.');
      return { ...common, origin: { kind: 'portal' as const, memberId: origin.memberId as string,
        officeId: origin.officeId as string, operationId: origin.operationId as string, operationHash: origin.operationHash as string },
        portalVersionId: String(source.get('versionId')) };
    }
    if (!source.get('providerEmailId') || source.get('senderAuthentication.dmarc') !== 'pass'
      || !/^<[^<>\s@]+@[^<>\s@]+>$/.test(String(source.get('verifiedReplyToMessageId') ?? '')))
      throw fail('DP_PAYROLL_SOURCE_ORIGIN_INVALID', 'Origem autenticada do e-mail incompleta.');
    return { ...common, providerEmailId: String(source.get('providerEmailId')),
      threadMessageId: String(source.get('threadMessageId') ?? ''), threadReferences: (source.get('threadReferences') ?? []) as string[],
      authenticatedSentMessageId: String(source.get('authenticatedSentMessageId') ?? '') };
  });
  if (sources.reduce((sum, source) => sum + source.size, 0) > 25 * 1024 * 1024
    || sources.reduce((sum, source) => sum + source.pageCount, 0) > 1000)
    throw fail('DP_PAYROLL_SOURCE_LIMIT', 'Conjunto excede 25 MiB ou 1000 páginas.');
  const originalDocuments = await deps.hrDb.getAll(...sources.map((source) => deps.hrDb.collection('employeeDocuments').doc(source.documentId)));
  const portalVersionRefs = sources.flatMap((source) => 'portalVersionId' in source
    ? [deps.hrDb.collection('dp_payrollStatementVersions').doc(source.portalVersionId)] : []);
  const portalVersions = portalVersionRefs.length ? await deps.hrDb.getAll(...portalVersionRefs) : [];
  const originals = await Promise.all(sources.map(async (source, index) => {
    const document = originalDocuments[index];
    if (document.get('workspaceId') !== cycle.workspaceId || document.get('payrollCycleId') !== cycle.id
      || document.get('status') !== 'stored' || document.get('accessPolicyId') !== 'ADMIN_ONLY'
      || document.get('contentHash') !== source.sha256 || document.get('storagePath') !== source.storagePath)
      throw fail('DP_PAYROLL_SOURCE_DOCUMENT_INVALID', 'Documento original não corresponde ao manifesto.');
    if ('portalVersionId' in source) {
      const version = portalVersions.find((doc) => doc.id === source.portalVersionId);
      if (!version || version.get('workspaceId') !== cycle.workspaceId || version.get('cycleId') !== cycle.id
        || version.get('documentId') !== document.id || version.get('statementHash') !== source.sha256
        || !version.get('sourceIds')?.includes(source.sourceId)
        || payrollSemanticHash(version.get('origin')) !== payrollSemanticHash(sourceDocs[index].get('origin')))
        throw fail('DP_PAYROLL_SOURCE_ORIGIN_INVALID', 'Protocolo do portal diverge do arquivo original.');
    }
    const bytes = await deps.readFile(source.storagePath);
    if (bytes.length !== source.size || hash(bytes) !== source.sha256 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-')
      throw fail('DP_PAYROLL_SOURCE_CHANGED', 'Bytes originais mudaram; reconcilie a origem.');
    return bytes;
  }));
  const evidence = [...sourceDocs, ...originalDocuments, ...portalVersions];
  const assertEvidence = async (tx: FirebaseFirestore.Transaction) => {
    const fresh = await tx.getAll(...evidence.map((doc) => doc.ref));
    if (fresh.some((doc, index) => payrollSemanticHash(doc.data()) !== payrollSemanticHash(evidence[index].data())))
      throw fail('DP_PAYROLL_SOURCE_CHANGED', 'Manifesto de fontes mudou durante a montagem.');
  };
  let combined: Buffer, pageCount: number;
  if (originals.length === 1) { combined = originals[0]; pageCount = sources[0].pageCount; }
  else {
    const pdf = await PDFDocument.create({ updateMetadata: false }); pageCount = 0;
    for (const bytes of originals) {
      const source = await PDFDocument.load(bytes, { ignoreEncryption: false });
      pageCount += source.getPageCount();
      if (pageCount > 1000) throw fail('DP_PAYROLL_SOURCE_PAGE_LIMIT', 'Conjunto excede 1000 páginas.');
      (await pdf.copyPages(source, source.getPageIndices())).forEach((page) => pdf.addPage(page));
    }
    combined = Buffer.from(await pdf.save());
  }
  if (combined.length > 25 * 1024 * 1024) throw fail('DP_PAYROLL_SOURCE_BUNDLE_LIMIT', 'PDF combinado excede 25 MiB.');
  const versionId = hash(`${cycle.id}:compose:${input.operationId}`), versionRef = deps.hrDb.collection('dp_payrollStatementVersions').doc(versionId);
  const documentRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-statement-composed-${versionId}`);
  const statementHash = hash(combined), sourceManifestHash = payrollSemanticHash(sources);
  const emailSources = sources.flatMap((source) => 'threadMessageId' in source ? [source] : []);
  const replyAnchor = [...emailSources].filter((source) => /^<[^<>\s@]+@[^<>\s@]+>$/.test(source.threadMessageId ?? ''))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.sourceId.localeCompare(a.sourceId))[0];
  if (emailSources.length && (!replyAnchor || !/^<[^<>\s@]+@[^<>\s@]+>$/.test(replyAnchor.authenticatedSentMessageId ?? '')
    || emailSources.some((source) => source.authenticatedSentMessageId !== replyAnchor.authenticatedSentMessageId)))
    throw fail('DP_PAYROLL_COMPOSE_THREAD_MISSING', 'Fontes de e-mail sem mesma conversa enviada comprovada.');
  const storagePath = `hr/payroll-cycles/${cycle.workspaceId}/${cycle.id}/statements/composed/${versionId}/${statementHash}.pdf`;
  const operationHash = payrollSemanticHash({ cycleId: cycle.id, sourceIds: input.sourceIds, actorUid: actor.decoded.uid,
    expectedRevision: input.expectedRevision, sourceManifestHash, statementHash });
  const claim = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, existing] = await Promise.all([tx.get(cycleRef), tx.get(versionRef)]);
    await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    if (existing.exists) {
      if (existing.get('operationHash') !== operationHash) throw fail('DP_PAYROLL_COMPOSE_REPLAY_CONFLICT', 'Operação reutilizada com outras fontes.');
      return { replayed: true, complete: existing.get('status') === 'awaiting_review', version: Number(existing.get('version')) };
    }
    if (freshCycle.get('revision') !== input.expectedRevision || freshCycle.get('workspaceId') !== cycle.workspaceId
      || freshCycle.get('latestStatementVersionId') !== cycle.latestStatementVersionId)
      throw fail('DP_PAYROLL_COMPOSE_CAS', 'O ciclo mudou. Atualize o conjunto de extratos.');
    if (freshCycle.get('composingStatementVersionId'))
      throw fail('DP_PAYROLL_COMPOSE_PENDING', 'Há montagem anterior pendente; retome a mesma operação.');
    await assertEvidence(tx);
    const version = Number(freshCycle.get('statementVersion') ?? 0) + 1, at = deps.now().toISOString();
    tx.create(versionRef, { workspaceId: cycle.workspaceId, cycleId: cycle.id, competence: cycle.competence,
      organizationKey: cycle.organizationKey, version, status: 'composing', kind: 'statement', operationId: input.operationId,
      operationHash, sourceIds: input.sourceIds, sourceManifest: sources, sourceManifestHash, statementHash,
      expectedRevision: input.expectedRevision,
      origin: { kind: 'composition', channels: [...new Set(sources.map((source) => 'portalVersionId' in source ? 'portal' : 'email'))] },
      ...(replyAnchor ? { threadMessageId: replyAnchor.threadMessageId, threadReferences: replyAnchor.threadReferences,
        authenticatedSentMessageId: replyAnchor.authenticatedSentMessageId } : {}),
      documentId: documentRef.id, pageCount, size: combined.length, previousStatementVersionId: cycle.latestStatementVersionId ?? null,
      previousApprovedStatementVersionId: cycle.approvedStatementVersionId ?? null,
      personCount: cycle.personCount, subjectKeys: cycle.subjectKeys, actorKeys: [`main.users:${actor.decoded.uid}`],
      analysisRevision: 0, reviewRevision: 0, createdAt: at, updatedAt: at });
    tx.create(documentRef, { workspaceId: cycle.workspaceId, payrollCycleId: cycle.id, payrollStatementVersionId: versionId,
      sourceManifestHash, systemTemplateId: 'system-dp-combined-payroll-statement', systemTemplateVersion: 1,
      documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY', archiveContext: 'regionalPayroll', status: 'pending_storage',
      subjectKeys: [], participantKeys: cycle.subjectKeys, actorKeys: [`main.users:${actor.decoded.uid}`], displayName: 'Extrato regional combinado',
      caseId: `payroll-${cycle.competence}`, storagePath, contentHash: statementHash,
      mimeType: 'application/pdf', size: combined.length, createdAt: at, createdBy: actor.decoded.uid });
    tx.update(cycleRef, { statementVersion: version, revision: input.expectedRevision + 1, updatedAt: at,
      composingStatementVersionId: versionId });
    return { replayed: false, complete: false, version };
  });
  if (claim.complete) return { version: claim.version, statementHash, replayed: true, status: 'awaiting_review' as const };
  await assertCurrentPayrollTeam(deps.hrDb, cycle);
  await deps.saveFile(storagePath, combined);
  const financial = await deps.hrDb.collection('dp_payrollFinanceHandoffs').where('cycleId', '==', cycle.id).limit(1).get();
  await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion, document] = await Promise.all([
      tx.get(cycleRef), tx.get(versionRef), tx.get(documentRef)]);
    await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    if (freshCycle.get('composingStatementVersionId') !== versionId || freshVersion.get('status') !== 'composing'
      || freshCycle.get('latestStatementVersionId') !== cycle.latestStatementVersionId
      || freshVersion.get('statementHash') !== statementHash || document.get('contentHash') !== statementHash)
      throw fail('DP_PAYROLL_COMPOSE_STALE', 'O ciclo mudou durante a montagem; reconcilie a intenção.');
    await assertEvidence(tx);
    const at = deps.now().toISOString();
    tx.update(versionRef, { status: 'awaiting_review', updatedAt: at });
    tx.update(documentRef, { status: 'stored', storedAt: at });
    tx.update(cycleRef, { status: 'statement_review', micro: 'review_statement', latestStatementVersionId: versionId,
      approvedStatementVersionId: null, approvedStatementHash: null, dependentReceiptsStale: Boolean(cycle.approvedStatementVersionId),
      statementSourcesPending: Number(freshCycle.get('statementVersion') ?? 0) > claim.version,
      financialTreatmentRequired: !financial.empty, composingStatementVersionId: null,
      revision: Number(freshCycle.get('revision')) + 1, updatedAt: at });
    tx.create(deps.hrDb.collection('dp_payrollCycleEvents').doc(`${cycle.id}_${Number(freshCycle.get('revision')) + 1}`), {
      workspaceId: cycle.workspaceId, cycleId: cycle.id, action: 'statement_composed', versionId,
      sourceManifestHash, actorUid: actor.decoded.uid, actorKeys: [`main.users:${actor.decoded.uid}`], at });
  });
  return { version: claim.version, statementHash, replayed: false, status: 'awaiting_review' as const };
}
