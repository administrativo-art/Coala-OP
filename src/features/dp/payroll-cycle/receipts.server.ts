import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { PDFDocument } from 'pdf-lib';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { readEmploymentHeadVersionForSystem } from '@/features/dp/employment-reference/service.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { receiptListSchema, receiptPageQuerySchema, reviewReceiptSchema, type RegionalPayrollCycle } from './model';
import { readPayrollPdfPages } from './pdf-pages.server';
import { compareReceiptWithApprovedStatement, isolateReceiptPage, normalizeReceiptCopies, receiptApprovedNetCents } from './receipt';
import { assertPayrollCyclePermission } from './service.server';
import { statementPageSchema, suggestStatementPage, type StatementPrintedPerson } from './statement';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { payrollSemanticHash } from './semantic-hash';
import { pageProvesCompetence } from './printed-competence';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, safeMessage: string) => new AppError({ code, kind: 'CONFLICT', safeMessage });
const bindingId = (workspaceId: string, competence: string, cnpj: string, registration: string) =>
  hash(JSON.stringify([workspaceId, competence, cnpj, registration]));
const personId = (cycleId: string, uid: string) => hash(JSON.stringify([cycleId, uid]));
const reviewId = (versionId: string, uid: string) => hash(`${versionId}:${uid}`);
export function assertReceiptRenderSize(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1
    || width > 6000 || height > 6000 || width * height > 16_000_000) {
    throw fail('DP_PAYROLL_RECEIPT_PAGE_OVERSIZE', 'Página do recibo grande demais para isolamento seguro; peça arquivo segregado válido.');
  }
}
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  readFile: (path: string) => Promise<Buffer>; saveFile: (path: string, bytes: Buffer) => Promise<void>;
  suggest: typeof suggestStatementPage; renderImage: (bytes: Buffer, pageNumber: number) => Promise<Buffer> };

/** Raster rendering prevents hidden PDF text, attachments and annotations from crossing into the owner's derivative. */
export async function renderReceiptPageImage(bytes: Buffer, pageNumber: number): Promise<Buffer> {
  const pdfjs = await import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const loading = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  try {
    const source = await loading.promise;
    if (pageNumber < 1 || pageNumber > source.numPages) throw fail('DP_PAYROLL_RECEIPT_PAGE_INVALID', 'Página fora do recibo.');
    const page = await source.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 2 });
    assertReceiptRenderSize(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    await page.render({ canvasContext: context as never, viewport, canvas: canvas as never }).promise;
    return canvas.toBuffer('image/png');
  } finally { await loading.destroy().catch(() => undefined); }
}
export async function receiptPdfFromPixels(png: Buffer): Promise<Buffer> {
  const output = await PDFDocument.create({ updateMetadata: false });
  const image = await output.embedPng(png);
  const target = output.addPage([image.width / 2, image.height / 2]);
  target.drawImage(image, { x: 0, y: 0, width: target.getWidth(), height: target.getHeight() });
  return Buffer.from(await output.save());
}
export async function renderIsolatedReceiptPage(bytes: Buffer, pageNumber: number): Promise<Buffer> {
  return receiptPdfFromPixels(await renderReceiptPageImage(bytes, pageNumber));
}
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(), suggest: suggestStatementPage,
  renderImage: renderReceiptPageImage,
  async readFile(path) { assertPayrollExternalProvider('storage'); return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; },
  async saveFile(path, bytes) { assertPayrollExternalProvider('storage'); await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).save(bytes, {
    resumable: false, metadata: { contentType: 'application/pdf', cacheControl: 'private, no-store' } }); } };

async function scopedCycle(actor: ServerUserContext, cycleId: string, permission: 'view' | 'reviewReceipts', deps: Dependencies) {
  assertPayrollCyclePermission(actor, permission);
  const ref = deps.hrDb.collection('dp_payrollCycles').doc(cycleId), snap = await ref.get();
  const cycle = snap.data() as RegionalPayrollCycle & { approvedStatementVersionId?: string; approvedStatementHash?: string } | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  const closure = await competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence).get();
  const entry = (closure.get('organizations') as Record<string, { status: string; version: number; manifestHash: string }> | undefined)?.[cycle.organizationKey];
  if (permission !== 'view' && (entry?.status !== 'closed' || entry.version !== cycle.closureVersion
    || entry.manifestHash !== cycle.closureManifestHash)) throw fail('DP_PAYROLL_CLOSURE_STALE', 'O fechamento mudou.');
  return { cycle, ref };
}
async function receiptVersion(deps: Dependencies, cycle: RegionalPayrollCycle, version: number, allowHistorical = false) {
  const query = await deps.hrDb.collection('dp_payrollReceiptVersions').where('cycleId', '==', cycle.id)
    .where('version', '==', version).limit(2).get();
  if (query.size !== 1 || query.docs[0].get('workspaceId') !== cycle.workspaceId
    || !(['awaiting_review', ...(allowHistorical ? ['superseded', 'approved'] : [])].includes(String(query.docs[0].get('status'))))
    ) throw fail('DP_PAYROLL_RECEIPT_VERSION_MISSING', 'Versão do recibo indisponível.');
  return query.docs[0];
}
async function sourceBytes(deps: Dependencies, version: FirebaseFirestore.DocumentSnapshot) {
  const doc = await deps.hrDb.collection('employeeDocuments').doc(String(version.get('documentId') ?? '')).get();
  if (doc.get('status') !== 'stored' || doc.get('accessPolicyId') !== 'ADMIN_ONLY'
    || doc.get('contentHash') !== version.get('receiptHash')) throw fail('DP_PAYROLL_RECEIPT_FILE_INVALID', 'Origem do recibo inconsistente.');
  const bytes = await deps.readFile(String(doc.get('storagePath') ?? ''));
  if (hash(bytes) !== version.get('receiptHash')) throw fail('DP_PAYROLL_RECEIPT_FILE_CHANGED', 'Origem do recibo alterada.');
  return bytes;
}

/** Three bounded views: owner pointers, analyzed pages, and immutable receipt versions. */
export async function listRegionalReceipts(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = receiptListSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await scopedCycle(actor, input.cycleId, 'view', deps);
  const latestId = (cycle as RegionalPayrollCycle & { latestReceiptVersionId?: string }).latestReceiptVersionId ?? null;
  const collection = input.view === 'people' ? deps.hrDb.collection('dp_payrollReceipts')
    : input.view === 'pages' ? deps.hrDb.collection('dp_payrollReceiptPages')
      : deps.hrDb.collection('dp_payrollReceiptVersions');
  let versionId: string | null = null;
  if (input.view === 'pages') versionId = (await receiptVersion(deps, cycle, input.version!, true)).id;
  const cursor = input.cursor ? await collection.doc(input.cursor).get() : null;
  if (cursor && (!cursor.exists || cursor.get('workspaceId') !== cycle.workspaceId || cursor.get('cycleId') !== cycle.id
    || versionId && cursor.get('versionId') !== versionId))
    throw fail('DP_PAYROLL_RECEIPT_CURSOR_INVALID', 'Atualize a lista de recibos.');
  let query = collection.where(input.view === 'pages' ? 'versionId' : 'cycleId', '==',
    versionId ?? cycle.id).orderBy('__name__').limit(input.limit + 1);
  if (cursor) query = query.startAfter(cursor);
  const snapshot = await query.get();
  if (snapshot.docs.some((doc) => doc.get('workspaceId') !== cycle.workspaceId || doc.get('cycleId') !== cycle.id))
    throw fail('DP_PAYROLL_RECEIPT_SCOPE_INVALID', 'Origem dos recibos inconsistente.');
  const docs = snapshot.docs.slice(0, input.limit);
  const namedUids = input.view === 'versions' ? [] : [...new Set(docs.map((doc) => String(doc.get('uid') ?? ''))
    .filter((uid) => uid && cycle.subjectKeys.includes(`main.users:${uid}`)))];
  const namedUsers = namedUids.length ? await deps.mainDb.getAll(...namedUids.map((uid) => deps.mainDb.collection('users').doc(uid))) : [];
  const nameOf = new Map(namedUsers.map((doc) => [doc.id,
    doc.exists && (!doc.get('workspaceId') || doc.get('workspaceId') === cycle.workspaceId)
      ? String(doc.get('username') ?? 'Pessoa da equipe').slice(0, 120) : 'Pessoa da equipe']));
  let items: Record<string, unknown>[];
  if (input.view === 'people') items = docs.map((doc) => ({ uid: doc.get('uid'), employeeId: doc.get('employeeId'),
    displayName: nameOf.get(String(doc.get('uid') ?? '')) ?? 'Pessoa da equipe',
    receiptId: doc.id, status: doc.get('status'), current: doc.get('versionId') === latestId,
    version: doc.get('version'), versionId: doc.get('versionId'), receiptHash: doc.get('receiptHash'),
    pageId: doc.get('pageId'), page: doc.get('pageNumber'), pageTextHash: doc.get('pageTextHash'),
    analysisHash: doc.get('analysisHash'), approvedStatementHash: doc.get('approvedStatementHash'),
    netCents: doc.get('netCents') ?? null, financialStatus: doc.get('financialStatus') ?? null,
    pendingFinancialIntentId: doc.get('financialIntentId') ?? null,
    previousPaymentExists: Boolean(doc.get('previousPaymentRequestId')) }));
  else if (input.view === 'versions') items = docs.map((doc) => ({ versionId: doc.id, version: doc.get('version'),
    status: doc.get('status'), current: doc.id === latestId, receiptHash: doc.get('receiptHash') ?? null,
    pageCount: doc.get('pageCount') ?? null, receivedAt: doc.get('receivedAt') ?? null,
    approvedStatementHash: doc.get('approvedStatementHash') ?? null }));
  else {
    const owners = await Promise.all(docs.map((doc) => doc.get('uid')
      ? deps.hrDb.collection('dp_payrollReceipts').doc(personId(cycle.id, String(doc.get('uid')))).get()
      : Promise.resolve(null)));
    items = docs.map((doc, index) => ({ pageId: doc.id, page: doc.get('pageNumber'),
      displayName: nameOf.get(String(doc.get('uid') ?? '')) ?? null,
      version: doc.get('version'), versionId: doc.get('versionId'), current: doc.get('versionId') === latestId,
      receiptHash: doc.get('receiptHash'), pageTextHash: doc.get('pageTextHash'), analysisHash: doc.get('analysisHash'),
      status: doc.get('status'), uid: doc.get('uid') ?? null, employeeId: doc.get('employeeId') ?? null,
      ownerStatus: owners[index]?.exists && owners[index]?.get('pageId') === doc.id
        ? owners[index]?.get('status') : null,
      differences: doc.get('comparison.differences') ?? [] }));
  }
  return { cycleId: cycle.id, view: input.view, latestVersionId: latestId, items,
    nextCursor: snapshot.size > input.limit ? docs.at(-1)!.id : null };
}

export async function readReceiptPage(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = receiptPageQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await scopedCycle(actor, input.cycleId, 'view', deps);
  const version = await receiptVersion(deps, cycle, input.version, true);
  const bytes = await sourceBytes(deps, version);
  const result = await readPayrollPdfPages(bytes, { startPage: input.page, limit: 1 });
  return { version: input.version, receiptHash: version.get('receiptHash'), pageCount: result.pageCount, page: result.pages[0] };
}
export async function readReceiptVisualPage(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = receiptPageQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await scopedCycle(actor, input.cycleId, 'view', deps);
  const version = await receiptVersion(deps, cycle, input.version, true);
  const png = await deps.renderImage(await sourceBytes(deps, version), input.page);
  const visualHash = hash(png);
  const analyzed = await deps.hrDb.collection('dp_payrollReceiptPages').doc(hash(`${version.id}:${input.page}`)).get();
  if (analyzed.exists && (analyzed.get('workspaceId') !== cycle.workspaceId
    || analyzed.get('receiptHash') !== version.get('receiptHash') || analyzed.get('visualHash') !== visualHash))
    throw fail('DP_PAYROLL_RECEIPT_VISUAL_CHANGED', 'Prévia visual diverge da página analisada.');
  return { png, visualHash, receiptHash: version.get('receiptHash'), versionId: version.id };
}

/** One page and one exact accountant binding per action. Unbound or shared pages remain restricted triage. */
export async function analyzeReceiptPage(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = receiptPageQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, ref: cycleRef } = await scopedCycle(actor, input.cycleId, 'reviewReceipts', deps);
  const version = await receiptVersion(deps, cycle, input.version);
  if (version.id !== (cycle as RegionalPayrollCycle & { latestReceiptVersionId?: string }).latestReceiptVersionId
    || version.get('approvedStatementVersionId') !== cycle.approvedStatementVersionId
    || version.get('approvedStatementHash') !== cycle.approvedStatementHash) throw fail('DP_PAYROLL_RECEIPT_SOURCE_STALE', 'O extrato aprovado mudou.');
  const bytes = await sourceBytes(deps, version);
  const page = (await readPayrollPdfPages(bytes, { startPage: input.page, limit: 1 })).pages[0];
  if (!pageProvesCompetence(page.text, cycle.competence)) throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa no recibo está ausente, ambígua ou diverge do ciclo.');
  const pageId = hash(`${version.id}:${input.page}`), pageRef = deps.hrDb.collection('dp_payrollReceiptPages').doc(pageId);
  const existing = await pageRef.get();
  if (existing.exists) {
    if (existing.get('receiptHash') !== version.get('receiptHash') || existing.get('pageTextHash') !== page.textHash)
      throw fail('DP_PAYROLL_RECEIPT_ANALYSIS_CHANGED', 'A página analisada mudou.');
    return { pageId, status: existing.get('status'), uid: existing.get('uid') ?? null, replayed: true };
  }
  const originalSuggestion = statementPageSchema.parse(await deps.suggest({ pageNumber: input.page, text: page.text }));
  if (originalSuggestion.pageNumber !== input.page) throw fail('DP_PAYROLL_RECEIPT_PAGE_MISMATCH', 'A análise retornou outra página.');
  if (originalSuggestion.people.some((person) => person.printedCompetence !== cycle.competence))
    throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa do titular diverge do ciclo.');
  const normalized = normalizeReceiptCopies(originalSuggestion.people);
  const suggestion = { ...originalSuggestion, people: normalized.people };
  const visualHash = hash(await deps.renderImage(bytes, input.page));
  const printed = suggestion.people.length === 1 ? suggestion.people[0] : null;
  let linked: { uid: string; employeeId: string; bindingId: string; bindingVersion: number;
    statementEntryId: string; statementHash: string; comparison: ReturnType<typeof compareReceiptWithApprovedStatement> } | null = null;
  if (printed && !printed.ambiguous && printed.registration && printed.employerCnpj && !printed.continuesOnNextPage) {
    const id = bindingId(cycle.workspaceId, cycle.competence, printed.employerCnpj, printed.registration);
    const binding = await deps.hrDb.collection('dp_payrollIdentityBindings').doc(id).get();
    const uid = String(binding.get('uid') ?? ''), employeeId = String(binding.get('employeeId') ?? '');
    if (binding.exists && binding.get('workspaceId') === cycle.workspaceId && binding.get('statementVersionId') === cycle.approvedStatementVersionId
      && binding.get('statementHash') === cycle.approvedStatementHash && cycle.subjectKeys.includes(`main.users:${uid}`)) {
      const review = await deps.hrDb.collection('dp_payrollStatementPeople').doc(reviewId(cycle.approvedStatementVersionId!, uid)).get();
      const entry = await deps.hrDb.collection('dp_payrollStatementEntries').doc(String(review.get('entryId') ?? '')).get();
      if (review.get('status') === 'confirmed' && review.get('employeeId') === employeeId && review.get('bindingId') === id
        && review.get('bindingVersion') === binding.get('version') && review.get('statementHash') === cycle.approvedStatementHash
        && entry.get('versionId') === cycle.approvedStatementVersionId && entry.get('analysisHash') === review.get('analysisHash')) {
        linked = { uid, employeeId, bindingId: id, bindingVersion: Number(binding.get('version')),
          statementEntryId: entry.id, statementHash: cycle.approvedStatementHash!,
          comparison: compareReceiptWithApprovedStatement(printed, entry.get('printed')) };
      }
    }
  }
  const status = suggestion.people.length !== 1 || suggestion.warnings.length || printed?.warnings.length
    || printed?.continuesOnNextPage ? 'segregation_required' : !linked ? 'unbound'
      : linked.comparison.status === 'matched' && printed && receiptApprovedNetCents(printed) !== null ? 'matched' : 'divergent';
  const analysisHash = payrollSemanticHash({ receiptHash: version.get('receiptHash'), pageTextHash: page.textHash,
    visualHash, originalSuggestion, suggestion, linked, status });
  const ownerRef = linked ? deps.hrDb.collection('dp_payrollReceipts').doc(personId(cycle.id, linked.uid)) : null;
  await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion, freshPage, previous] = await Promise.all([
      tx.get(cycleRef), tx.get(version.ref), tx.get(pageRef), ownerRef ? tx.get(ownerRef) : Promise.resolve(null)]);
    if (freshCycle.get('approvedStatementVersionId') !== cycle.approvedStatementVersionId
      || freshCycle.get('latestReceiptVersionId') !== version.id || freshVersion.get('receiptHash') !== version.get('receiptHash')
      || freshPage.exists) throw fail('DP_PAYROLL_RECEIPT_ANALYSIS_RACE', 'O recibo mudou durante a análise.');
    if (previous?.exists && previous.get('versionId') === version.id && previous.get('pageNumber') !== input.page) {
      throw fail('DP_PAYROLL_RECEIPT_PERSON_AMBIGUOUS', 'A pessoa aparece em mais de uma página nesta versão; segregue o recibo.');
    }
    const at = deps.now().toISOString();
    tx.create(pageRef, { id: pageId, workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId: version.id,
      version: input.version, pageNumber: input.page, receiptHash: version.get('receiptHash'), pageTextHash: page.textHash,
      visualHash, originalSuggestion, normalizedCopies: normalized.normalized ? normalized.sourceCount : null,
      suggestion, analysisHash, status, comparison: linked?.comparison ?? null,
      uid: linked?.uid ?? null, employeeId: linked?.employeeId ?? null,
      subjectKeys: linked ? [`main.users:${linked.uid}`, `hr.employees:${linked.employeeId}`] : [],
      actorKeys: [`main.users:${actor.decoded.uid}`], analyzedAt: at });
    if (ownerRef && linked) {
      const previousPaymentId = String(previous?.get('paymentRequestId') ?? previous?.get('previousPaymentRequestId') ?? '');
      const previousIntentId = String(previous?.get('financialIntentId') ?? previous?.get('previousFinancialIntentId') ?? '');
      tx.set(ownerRef, { id: ownerRef.id, workspaceId: cycle.workspaceId, cycleId: cycle.id, competence: cycle.competence,
        uid: linked.uid, employeeId: linked.employeeId, subjectKeys: [`main.users:${linked.uid}`, `hr.employees:${linked.employeeId}`],
        actorKeys: [`main.users:${actor.decoded.uid}`], versionId: version.id, version: input.version,
        receiptHash: version.get('receiptHash'), pageId, pageNumber: input.page, pageTextHash: page.textHash, visualHash, analysisHash,
        bindingId: linked.bindingId, bindingVersion: linked.bindingVersion, statementEntryId: linked.statementEntryId,
        approvedStatementVersionId: cycle.approvedStatementVersionId, approvedStatementHash: linked.statementHash,
        comparison: linked.comparison, netCents: printed ? receiptApprovedNetCents(printed) : null,
        status: previousPaymentId || previousIntentId ? 'needs_financial_treatment' : status,
        previousPaymentRequestId: previousPaymentId || null, paymentRequestId: null,
        previousExpenseId: previous?.get('expenseId') ?? previous?.get('previousExpenseId') ?? null,
        previousFinancialIntentId: previousIntentId || null, financialIntentId: null, updatedAt: at });
    }
    tx.update(version.ref, { analysisRevision: Number(freshVersion.get('analysisRevision') ?? 0) + 1 });
  });
  return { pageId, status, uid: linked?.uid ?? null, differences: linked?.comparison.differences ?? [], replayed: false };
}

export async function reviewReceipt(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = reviewReceiptSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, ref: cycleRef } = await scopedCycle(actor, input.cycleId, 'reviewReceipts', deps);
  const version = await receiptVersion(deps, cycle, input.version);
  const ownerRef = deps.hrDb.collection('dp_payrollReceipts').doc(personId(cycle.id, input.uid));
  const pageRef = deps.hrDb.collection('dp_payrollReceiptPages').doc(hash(`${version.id}:${input.page}`));
  const [owner, page, user, employee, approved] = await Promise.all([
    ownerRef.get(), pageRef.get(), deps.mainDb.collection('users').doc(input.uid).get(),
    deps.hrDb.collection('employees').doc(input.employeeId).get(),
    deps.hrDb.collection('dp_payrollStatementVersions').doc(cycle.approvedStatementVersionId ?? '').get(),
  ]);
  if ((cycle as RegionalPayrollCycle & { latestReceiptVersionId?: string }).latestReceiptVersionId !== version.id
    || !cycle.subjectKeys.includes(`main.users:${input.uid}`) || !user.exists || !employee.exists
    || user.get('hrEmployeeId') !== input.employeeId || employee.get('auth_uid') !== input.uid
    || approved.get('status') !== 'approved' || approved.get('statementHash') !== cycle.approvedStatementHash
    || !owner.exists || !['matched', 'isolating', 'approved'].includes(String(owner.get('status'))) || owner.get('versionId') !== version.id
    || owner.get('receiptHash') !== input.receiptHash || owner.get('pageTextHash') !== input.pageTextHash
    || owner.get('analysisHash') !== input.analysisHash || owner.get('employeeId') !== input.employeeId
    || !page.exists || page.get('analysisHash') !== input.analysisHash || page.get('status') !== 'matched') {
    throw fail('DP_PAYROLL_RECEIPT_STALE', 'Recibo, titular ou extrato aprovado mudou. Atualize a revisão.');
  }
  const binding = await deps.hrDb.collection('dp_payrollIdentityBindings').doc(String(owner.get('bindingId'))).get();
  const head = await readEmploymentHeadVersionForSystem({ workspaceId: cycle.workspaceId, userId: input.uid, database: deps.mainDb });
  if (binding.get('uid') !== input.uid || binding.get('employeeId') !== input.employeeId
    || binding.get('version') !== owner.get('bindingVersion') || head?.historyId !== binding.get('employmentHistoryId')
    || head?.revision !== binding.get('employmentRevision')) throw fail('DP_PAYROLL_RECEIPT_BINDING_STALE', 'Vínculo contábil ou histórico mudou.');
  const bytes = await sourceBytes(deps, version);
  const sourcePage = (await readPayrollPdfPages(bytes, { startPage: input.page, limit: 1 })).pages[0];
  if (sourcePage.textHash !== input.pageTextHash) throw fail('DP_PAYROLL_RECEIPT_PAGE_CHANGED', 'Página original mudou.');
  if (!pageProvesCompetence(sourcePage.text, cycle.competence)) throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa do recibo diverge do ciclo.');
  if (input.attestedPrintedCompetence !== cycle.competence) throw fail('DP_PAYROLL_VISUAL_COMPETENCE_MISMATCH', 'A competência conferida na prévia visual diverge do ciclo.');
  const suggestion = page.get('suggestion') as { people: StatementPrintedPerson[]; warnings: string[] };
  if (suggestion.people.some((person) => person.printedCompetence !== cycle.competence))
    throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa do titular diverge do ciclo.');
  const reviews = await deps.hrDb.collection('dp_payrollStatementPeople').where('versionId', '==', cycle.approvedStatementVersionId)
    .limit(501).get();
  if (reviews.size > 500) throw fail('DP_PAYROLL_RECEIPT_TEAM_LIMIT', 'Equipe excede o limite de conferência.');
  const bindingIds = reviews.docs.map((doc) => String(doc.get('bindingId') ?? '')).filter(Boolean);
  const bindings = bindingIds.length ? await deps.hrDb.getAll(...bindingIds.map((id) => deps.hrDb.collection('dp_payrollIdentityBindings').doc(id))) : [];
  const registrations = bindings.map((doc) => String(doc.get('accountantRegistration') ?? '')).filter(Boolean);
  if (isolateReceiptPage(suggestion.people, suggestion.warnings, registrations, sourcePage.text,
    input.attestedSinglePersonPage).status !== 'isolated') {
    throw fail('DP_PAYROLL_RECEIPT_SEGREGATION_REQUIRED', 'A página pode conter outra pessoa; peça arquivo segregado ao contador.');
  }
  const pixels = await deps.renderImage(bytes, input.page);
  if (hash(pixels) !== input.visualHash || page.get('visualHash') !== input.visualHash
    || owner.get('visualHash') !== input.visualHash)
    throw fail('DP_PAYROLL_RECEIPT_VISUAL_CHANGED', 'Confirme a prévia visual atual antes de liberar o recibo.');
  const rendered = await receiptPdfFromPixels(pixels), derivedHash = hash(rendered);
  const artifactId = `payroll-receipt-${ownerRef.id}-${version.id}`;
  const artifactRef = deps.hrDb.collection('employeeDocuments').doc(artifactId);
  const closureRef = competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence);
  const path = `hr/payroll-cycles/${cycle.workspaceId}/${cycle.id}/people/${input.uid}/receipts/${version.id}/${derivedHash}.pdf`;
  const operationHash = payrollSemanticHash({ ...input, actorUid: actor.decoded.uid, derivedHash });
  const claimed = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshOwner, freshPage, artifact, closure] = await Promise.all([
      tx.get(cycleRef), tx.get(ownerRef), tx.get(pageRef), tx.get(artifactRef), tx.get(closureRef)]);
    const closureEntry = (closure.get('organizations') as Record<string, { status: string; version: number; manifestHash: string }> | undefined)?.[cycle.organizationKey];
    if (freshCycle.get('approvedStatementVersionId') !== cycle.approvedStatementVersionId
      || freshCycle.get('approvedStatementHash') !== cycle.approvedStatementHash
      || freshCycle.get('latestReceiptVersionId') !== version.id
      || freshOwner.get('receiptHash') !== input.receiptHash
      || freshOwner.get('analysisHash') !== input.analysisHash || freshPage.get('analysisHash') !== input.analysisHash
      || freshOwner.get('visualHash') !== input.visualHash || freshPage.get('visualHash') !== input.visualHash
      || closureEntry?.status !== 'closed' || closureEntry.version !== cycle.closureVersion
      || closureEntry.manifestHash !== cycle.closureManifestHash) {
      throw fail('DP_PAYROLL_RECEIPT_STALE', 'O recibo mudou durante a revisão.');
    }
    if (freshOwner.get('status') === 'approved') {
      if (freshOwner.get('operationHash') !== operationHash) throw fail('DP_PAYROLL_RECEIPT_REVIEW_CONFLICT', 'Recibo já conferido por outra operação.');
      return 'approved' as const;
    }
    if (freshOwner.get('status') !== 'matched' && !(freshOwner.get('status') === 'isolating'
      && freshOwner.get('operationHash') === operationHash)) throw fail('DP_PAYROLL_RECEIPT_REVIEW_CONFLICT', 'Revisão concorrente ou divergente.');
    if (artifact.exists && (artifact.get('contentHash') !== derivedHash || artifact.get('storagePath') !== path)) {
      throw fail('DP_PAYROLL_RECEIPT_ARTIFACT_CONFLICT', 'Derivado reservado diverge do arquivo.');
    }
    const at = deps.now().toISOString();
    if (!artifact.exists) tx.create(artifactRef, { workspaceId: cycle.workspaceId, payrollCycleId: cycle.id,
      payrollReceiptVersionId: version.id, sourceDocumentId: version.get('documentId'), sourcePage: input.page,
      sourcePageTextHash: input.pageTextHash, sourceVisualHash: input.visualHash,
      systemTemplateId: 'system-dp-isolated-payroll-receipt',
      systemTemplateVersion: 1, documentTypeCode: 'PAYSLIP', accessPolicyId: 'ADMIN_ONLY',
      status: 'pending_storage', subjectKeys: [`main.users:${input.uid}`, `hr.employees:${input.employeeId}`],
      actorKeys: [`main.users:${actor.decoded.uid}`], displayName: 'Recibo individual da folha',
      caseId: `payroll-${cycle.competence}`, storagePath: path, contentHash: derivedHash,
      mimeType: 'application/pdf', size: rendered.length, createdAt: at, createdBy: actor.decoded.uid });
    tx.update(ownerRef, { status: 'isolating', operationId: input.operationId, operationHash,
      derivedDocumentId: artifactId, derivedHash, updatedAt: at });
    return 'write' as const;
  });
  if (claimed === 'approved') return { status: 'approved' as const, replayed: true, receiptId: ownerRef.id };
  await deps.saveFile(path, rendered);
  await deps.hrDb.runTransaction(async (tx) => {
    const [freshOwner, artifact, freshCycle, closure] = await Promise.all([
      tx.get(ownerRef), tx.get(artifactRef), tx.get(cycleRef), tx.get(closureRef)]);
    const closureEntry = (closure.get('organizations') as Record<string, { status: string; version: number; manifestHash: string }> | undefined)?.[cycle.organizationKey];
    if (freshOwner.get('operationHash') !== operationHash || artifact.get('contentHash') !== derivedHash
      || freshOwner.get('receiptHash') !== input.receiptHash || freshOwner.get('visualHash') !== input.visualHash
      || freshCycle.get('approvedStatementVersionId') !== cycle.approvedStatementVersionId
      || freshCycle.get('approvedStatementHash') !== cycle.approvedStatementHash
      || freshCycle.get('latestReceiptVersionId') !== version.id
      || closureEntry?.status !== 'closed' || closureEntry.version !== cycle.closureVersion
      || closureEntry.manifestHash !== cycle.closureManifestHash) {
      throw fail('DP_PAYROLL_RECEIPT_STALE', 'Recibo mudou durante o armazenamento.');
    }
    const at = deps.now().toISOString();
    tx.update(artifactRef, { status: 'stored', storedAt: at });
    tx.update(ownerRef, { status: 'approved', reviewedAt: at, reviewedBy: actor.decoded.uid,
      attestedSinglePersonPage: true, attestedPrintedValues: true,
      attestedVisualHash: input.visualHash, updatedAt: at });
    tx.create(deps.hrDb.collection('dp_payrollReceiptEvents').doc(`${ownerRef.id}_${version.id}`), {
      workspaceId: cycle.workspaceId, cycleId: cycle.id, receiptId: ownerRef.id, versionId: version.id,
      action: 'receipt_approved', uid: input.uid, employeeId: input.employeeId,
      subjectKeys: [`main.users:${input.uid}`, `hr.employees:${input.employeeId}`],
      actorKeys: [`main.users:${actor.decoded.uid}`], at, receiptHash: input.receiptHash,
      visualHash: input.visualHash, attestedPrintedValues: true, derivedHash });
  });
  return { status: 'approved' as const, replayed: false, receiptId: ownerRef.id };
}

export async function readReceiptReview(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = receiptPageQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await scopedCycle(actor, input.cycleId, 'view', deps);
  const version = await receiptVersion(deps, cycle, input.version, true);
  const page = await deps.hrDb.collection('dp_payrollReceiptPages').doc(hash(`${version.id}:${input.page}`)).get();
  if (!page.exists || page.get('workspaceId') !== cycle.workspaceId) return null;
  return { page: input.page, version: input.version, receiptHash: page.get('receiptHash'), pageTextHash: page.get('pageTextHash'),
    visualHash: page.get('visualHash'), normalizedCopies: page.get('normalizedCopies') ?? null,
    analysisHash: page.get('analysisHash'), suggestion: page.get('suggestion'), status: page.get('status'),
    uid: page.get('uid') ?? null, employeeId: page.get('employeeId') ?? null };
}
