import 'server-only';

import { canReview } from './service.server';
import { resolveUnitAccess } from '@/lib/unit-access';
import type { Transaction } from 'firebase-admin/firestore';
import type { PayslipReconciliationStamp } from './payslip-reconciliation';
import { assertCurrentPayslipReconciliation, reserveReconciliationForPackage, assertReconciliationPackageLease, releaseReconciliationPackageLease, readPayslipReconciliationGate, type ReconciliationLease, type ReconciliationDocument, type PayslipReconciliationDependencies } from './payslip-reconciliation.server';

import { createHash } from 'node:crypto';

import { FieldPath, Timestamp, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { PDFDocument } from 'pdf-lib';

import { signPtrpDetached } from '@/features/dp/rep-p/service.server';
import { readClosedMonthHours } from '@/features/dp/time-bank/service.server';
import { autoPublishDocument } from '@/features/hr/documents/publication.server';
import { buildSignatureDocumentName, buildSignatureFileName } from '@/features/hr/documents/signature-document-name';
import { signaturePersonFields } from '@/features/privacy/signature-person-fields';
import { openSystemNotice, resolveSystemNoticeKeys as resolveNoticeKeys, resolveSystemNotices, type SystemNoticeInput } from '@/features/system-notices/service.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { createAutentiqueDocument } from '@/lib/autentique.server';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { getHrEmployeeId } from '@/lib/hr/person-link';
import { AppError } from '@/lib/observability/app-error';

import { closingPackagePath, composeClosingPackage, isOverdue, SIGNATURE_POSITION } from './closing-package';
import { buildClosingHours } from './closing-hours';
import { assertClosureAccess, type ClosureRecord } from './closure.server';
import { mirrorIncompleteReason } from './mirror-core';
import { generateMirror, mirrorPdf } from './mirror.server';
import type { ClosingPackageActionInput } from './schemas';
import { CLOSURES, closureKey } from './service.server';
import { organizationClosureView, personClosureView, usesOrganizations } from './closure-view';
import { assertOrganizationAccess } from './organization-access.server';
import { cancelRequestedPackage } from './closing-package-cancel.server';
import type { ClosureOrganizationKey } from './closure-organization';

const SIGNATURE_REQUESTS = 'hrSignatureRequests';
const EMPLOYEE_DOCUMENTS = 'employeeDocuments';
const PURPOSE = 'time_closing_package';
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const SIGNED_HOSTS = ['painel.autentique.com.br', 'api.autentique.com.br', 'storage.googleapis.com'];
const MAX_SIGNED_BYTES = 30 * 1024 * 1024;
/** PDF assinado da Autentique: só das origens conhecidas, até 30 MB e com cabeçalho de PDF. */
async function downloadAutentiqueSigned(url: string) {
  const host = (() => { try { const parsed = new URL(url); return parsed.protocol === 'https:' ? parsed.hostname : null; } catch { return null; } })();
  if (!host || !SIGNED_HOSTS.includes(host)) throw new AppError({ code: 'PTRP_PACKAGE_SIGNED_URL_REJECTED', kind: 'SECURITY_INCIDENT', safeMessage: 'A origem do documento assinado não foi autorizada.' });
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: 'no-store' });
  if (!response.ok) throw new AppError({ code: 'PTRP_PACKAGE_SIGNED_DOWNLOAD_FAILED', kind: 'TRANSIENT_EXTERNAL', safeMessage: 'O documento assinado ainda não pôde ser arquivado.' });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > MAX_SIGNED_BYTES || bytes.subarray(0, 4).toString() !== '%PDF') throw new AppError({ code: 'PTRP_PACKAGE_SIGNED_INVALID', kind: 'DATA_INTEGRITY', safeMessage: 'O arquivo assinado recebido não é um PDF válido.' });
  return bytes;
}

type Storage = { save(path: string, bytes: Buffer, contentType: string): Promise<void>; download(path: string): Promise<Buffer> };
const bucketStorage: Storage = {
  async save(path, bytes, contentType) {
    await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path)
      .save(bytes, { resumable: false, metadata: { contentType, cacheControl: 'private, max-age=0, no-store' } });
  },
  async download(path) { return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; },
};
export type ClosingPackageReconciliationGate = {
  reserve(context: ServerUserContext, query: { competence: string; employeeUid: string; closureVersion: number }): Promise<{ stamp: PayslipReconciliationStamp; lease: ReconciliationLease; document: ReconciliationDocument }>;
  check(context: ServerUserContext, query: { competence: string; employeeUid: string; closureVersion: number }, stamp: PayslipReconciliationStamp, lease: ReconciliationLease, tx?: Transaction): Promise<void>;
  release(context: ServerUserContext, query: { competence: string; employeeUid: string }, lease: ReconciliationLease): Promise<void>;
  current(context: ServerUserContext, query: { competence: string; employeeUid: string; closureVersion: number }, tx?: Transaction): Promise<PayslipReconciliationStamp>;
};
type Dependencies = {
  reconciliationGate?: ClosingPackageReconciliationGate;
  reconciliationDependencies?: Partial<PayslipReconciliationDependencies>;
  mainDb: Firestore; hrDb: Firestore; storage: Storage; now: () => Date;
  /** Só o cancelamento por reabertura de organização usa. */
  deleteDocument?: (providerDocumentId: string) => Promise<void>;
  hasProviderAct?: (providerDocumentId: string) => Promise<boolean>;
  sign: (bytes: Buffer) => Promise<{ bytes: Uint8Array; certificateCnpj: string }>;
  createDocument: typeof createAutentiqueDocument; downloadSigned: (url: string) => Promise<Buffer>;
  mirror: Parameters<typeof generateMirror>[2];
  publish: (documentId: string) => Promise<unknown>;
  notices: { open: (input: SystemNoticeInput) => Promise<unknown>; resolve: (workspaceId: string, keys: string[], onlyThese: boolean) => Promise<unknown> };
};
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, storage: bucketStorage, now: () => new Date(), sign: (bytes) => signPtrpDetached(bytes),
  createDocument: createAutentiqueDocument, downloadSigned: downloadAutentiqueSigned, mirror: {},
  publish: (documentId) => autoPublishDocument(documentId, 'signed'),
  notices: {
    open: (input) => openSystemNotice(input),
    // Na finalização, resolve só o aviso daquela versão; na rotina, resolve os que deixaram de ter atraso.
    resolve: async (workspaceId, keys, onlyThese) => onlyThese
      ? resolveNoticeKeys(workspaceId, keys)
      : resolveSystemNotices({ workspaceId, category: 'dp.time-closing', keepDedupeKeys: keys, reason: 'Sem pacote atrasado no fechamento.' }),
  } };

/** Tentativa anterior: o que foi enviado (arquivos e hash) e como terminou; assinatura recebida depois também fica aqui. */
type AttemptEntry = { reconciliation?: PayslipReconciliationStamp | null; attempt: number; signatureRequestId: string; providerDocumentId: string | null; sentAt: string | null; endedStatus: string;
  bundle: { storagePath: string; sha256: string } | null; employerSignaturePath: string | null; signedStoragePath?: string | null; signedSha256?: string | null; signedAt?: string | null };
const attemptEntry = (pack: ClosingPackageRecord, endedStatus: string): AttemptEntry => ({ reconciliation: pack.reconciliation ?? null, attempt: pack.attempt ?? 1, signatureRequestId: pack.signatureRequestId,
  providerDocumentId: pack.providerDocumentId, sentAt: pack.sentAt, endedStatus, bundle: pack.bundle ? { storagePath: pack.bundle.storagePath, sha256: pack.bundle.sha256 } : null,
  employerSignaturePath: pack.employerSignature?.storagePath ?? null });

function sameReconciliation(left?: PayslipReconciliationStamp | null, right?: PayslipReconciliationStamp | null) {
  if (!left || !right) return !left && !right;
  return (['id', 'inputHash', 'releaseId', 'documentId', 'documentHash', 'documentVersion'] as const).every((key) => left[key] === right[key]);
}
function sameAttemptEvidence(left: { bundle: { sha256: string } | null; reconciliation?: PayslipReconciliationStamp | null }, right: { bundle: { sha256: string } | null; reconciliation?: PayslipReconciliationStamp | null }) {
  return Boolean(left.bundle && right.bundle && left.bundle.sha256 === right.bundle.sha256 && sameReconciliation(left.reconciliation, right.reconciliation));
}

export type ClosingPackageRecord = {
  reconciliation?: PayslipReconciliationStamp | null;
  /** Reabertura de organização: intenção de cancelar o envio ainda não assinado, e o resultado. */
  cancelRequestedAt?: string; cancelledAt?: string; cancelError?: string | null;
  schemaVersion: 1; status: 'sending' | 'sent' | 'signed' | 'refused' | 'failed' | 'cancelled'; uid: string; employeeId: string; competence: string; closureVersion: number;
  mirrorHash: string; payslip: { documentId: string; sha256: string }; bundle: { storagePath: string; sha256: string; pageCount: number };
  employerSignature: { storagePath: string; certificateCnpj: string }; signatureRequestId: string; providerDocumentId: string | null;
  createdBy: string; createdAt: string; sentAt: string | null; signedAt: string | null; signedStoragePath: string | null; signedSha256: string | null;
  archivedDocumentId: string | null; lastError: string | null;
  /** Tentativa atual (1 na primeira) e as anteriores, que nunca são apagadas. */
  attempt?: number;
  attempts?: AttemptEntry[];
};

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'NOT_FOUND' | 'TRANSIENT_EXTERNAL' | 'DATA_INTEGRITY' = 'CONFLICT') {
  return new AppError({ code, kind, safeMessage });
}
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const CLOSING_PACKAGES = 'packages';
function closingPackages(ref: DocumentReference) { return ref.collection(CLOSING_PACKAGES); }
const packageRef = (deps: Dependencies, workspaceId: string, competence: string, version: number, uid: string) =>
  deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence)).collection('versions').doc(String(version)).collection('packages').doc(uid);
const requestIdOf = (workspaceId: string, competence: string, version: number, uid: string) => `time_closing_${workspaceId}_${competence}_v${version}_${uid}`;
const monthLabel = (competence: string) => `${MONTHS[Number(competence.slice(5, 7)) - 1]} de ${competence.slice(0, 4)}`;

/** Contracheque do mês nos documentos do colaborador (tipo PAYSLIP, caso `month-AAAA-MM`): a versão válida mais recente. */
async function findPayslip(deps: Dependencies, employeeId: string, competence: string) {
  const snapshot = await deps.hrDb.collection(EMPLOYEE_DOCUMENTS).where('employeeId', '==', employeeId).where('documentTypeCode', '==', 'PAYSLIP')
    .where('caseId', '==', `month-${competence}`).limit(21).get();
  if (snapshot.size > 20) throw fail('PTRP_PACKAGE_PAYSLIP_LIMIT', 'Confira o histórico de contracheques desta competência antes de enviar.');
  const date = (value: unknown) => typeof value === 'string' ? Date.parse(value) || 0 : value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function' ? value.toMillis() : 0;
  const candidates = snapshot.docs.filter((doc) => !doc.get('deletedAt') && !['rejected', 'archived'].includes(String(doc.get('status'))) && text(doc.get('storagePath')))
    .sort((left, right) => Number(right.get('version') ?? 0) - Number(left.get('version') ?? 0)
      || date(right.get('createdAt') ?? right.get('uploadedAt')) - date(left.get('createdAt') ?? left.get('uploadedAt')) || left.id.localeCompare(right.id));
  return candidates[0] ?? null;
}

/** A recusa chega pelo webhook genérico como `rejected` na solicitação; o pacote enviado passa a aparecer como recusado. */
export async function withRefusal<T extends { status: string; signatureRequestId: string }>(deps: Pick<Dependencies, 'hrDb'>, record: T): Promise<T> {
  if (record.status !== 'sent') return record;
  const request = await deps.hrDb.collection(SIGNATURE_REQUESTS).doc(record.signatureRequestId).get();
  return request.get('status') === 'rejected' ? { ...record, status: 'refused', lastError: 'O trabalhador recusou a assinatura. Trate a divergência com ele.' } : record;
}

const STALE_SENDING_MS = 10 * 60_000;
/**
 * Pode enviar de novo: falha antes de a Autentique criar o documento, ou envio parado em "enviando" há mais de 10 minutos
 * sem documento criado (nem no pacote nem na solicitação), para não duplicar a assinatura.
 */
async function retryable(deps: Dependencies, pack: ClosingPackageRecord) {
  if (pack.status === 'failed') return !pack.providerDocumentId;
  if (pack.status !== 'sending' || pack.providerDocumentId) return false;
  if (deps.now().getTime() - Date.parse(pack.createdAt) < STALE_SENDING_MS) return false;
  const request = await deps.hrDb.collection(SIGNATURE_REQUESTS).doc(pack.signatureRequestId).get();
  return !text(request.get('providerDocumentId'));
}

/** Quando a pessoa abriu o documento na Autentique (registrado pelo webhook genérico na solicitação). */
async function viewedAtOf(deps: Pick<Dependencies, 'hrDb'>, pack: ClosingPackageRecord) {
  const request = await deps.hrDb.collection(SIGNATURE_REQUESTS).doc(pack.signatureRequestId).get();
  return text(request.get('viewedAt'));
}

async function readiness(deps: Dependencies, workspaceId: string, competence: string, uid: string) {
  const closure = personClosureView((await deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence)).get()).data() as ClosureRecord | undefined, uid);
  const user = await deps.mainDb.collection('users').doc(uid).get();
  if (!user.exists) throw fail('PTRP_PACKAGE_SUBJECT_INVALID', 'Pessoa não encontrada.', 'NOT_FOUND');
  const employeeId = getHrEmployeeId({ id: uid, hrEmployeeId: text(user.get('hrEmployeeId')), registrationIdBizneo: text(user.get('registrationIdBizneo')) })!;
  const [payslip, pack, subject] = await Promise.all([findPayslip(deps, employeeId, competence),
    closure?.status === 'closed' ? packageRef(deps, workspaceId, competence, closure.version, uid).get() : Promise.resolve(null),
    closure?.status === 'closed' ? deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence)).collection('versions').doc(String(closure.version)).collection('people').doc(uid).get() : Promise.resolve(null)]);
  const record = (pack?.data() as ClosingPackageRecord | undefined) ?? null;
  return { closure, user, employeeId, payslip, subject: Boolean(subject?.exists), pack: record ? await withRefusal(deps, record) : null };
}

async function closingHours(deps: Dependencies, workspaceId: string, competence: string, uid: string, version: number) {
  const found = await readClosedMonthHours(workspaceId, uid, competence, version, { mainDb: deps.mainDb, hrDb: deps.hrDb, now: deps.now });
  return found ? buildClosingHours(found) : null;
}
function reconciliationDependencies(deps: Dependencies): Partial<PayslipReconciliationDependencies> {
  return { mainDb: deps.mainDb, hrDb: deps.hrDb, now: deps.now, readStorage: (path) => deps.storage.download(path), ...deps.reconciliationDependencies };
}
function reconciliationGate(deps: Dependencies): ClosingPackageReconciliationGate {
  if (deps.reconciliationGate) return deps.reconciliationGate;
  const injected = reconciliationDependencies(deps);
  return {
    reserve: (context, query) => reserveReconciliationForPackage(context, query, injected),
    check: async (context, query, stamp, lease, tx) => { await assertReconciliationPackageLease(context, query, stamp, lease, injected, tx); },
    release: (context, query, lease) => releaseReconciliationPackageLease(context, query, lease, injected),
    current: async (context, query, tx) => (await assertCurrentPayslipReconciliation(context, query, injected, tx)).stamp,
  };
}
function canReadReconciliation(context: ServerUserContext) {
  return !context.viewAs && (context.isDefaultAdmin || context.permissions.dp?.timeClosure?.close === true)
    && canReview(context) && resolveUnitAccess(context.userDoc, { isDefaultAdmin: context.isDefaultAdmin }).allUnits;
}
/** GET: o que falta para enviar o pacote da pessoa (mês fechado, contracheque, e-mail) e a situação do envio. Sem escrita. */
export async function readClosingPackage(context: ServerUserContext, query: { competence: string; employeeUid: string }, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'read');
  const { closure, user, payslip, pack } = await readiness(deps, context.workspace_id, query.competence, query.employeeUid);
  return {
    closure: closure ? { status: closure.status, version: closure.version } : null,
    payslip: payslip ? { documentId: payslip.id, name: text(payslip.get('displayName')) ?? 'Contracheque' } : null,
    reconciliation: canReadReconciliation(context) ? await readPayslipReconciliationGate(context, query, reconciliationDependencies(deps)) : { status: 'restricted' as const, stamp: null },
    email: Boolean(text(user.get('email'))),
    package: pack ? { status: pack.status, sentAt: pack.sentAt, signedAt: pack.signedAt, lastError: pack.lastError, viewedAt: await viewedAtOf(deps, pack), reconciliationId: pack.reconciliation?.id ?? null } : null,
  };
}

/**
 * POST (DP, `dp.timeClosure.close`): monta o pacote da pessoa no mês fechado (espelho gerado uma vez por versão e
 * contracheque do mês), assina com o e-CNPJ em arquivo destacado, guarda os dois e envia o PDF à Autentique para a
 * assinatura do trabalhador. Uma vez por pessoa e versão do fechamento; falha de envio pode ser repetida.
 */
export async function sendClosingPackage(context: ServerUserContext, input: Extract<ClosingPackageActionInput, { action: 'send' }>, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'close');
  const { closure, user, employeeId, payslip, subject, pack } = await readiness(deps, context.workspace_id, input.competence, input.employeeUid);
  if (closure?.status !== 'closed') throw fail('PTRP_PACKAGE_NOT_CLOSED', 'O pacote sai depois do fechamento do mês.');
  if (closure.version !== input.expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.');
  if (!subject) throw fail('PTRP_PACKAGE_SUBJECT_OUTSIDE_CLOSURE', 'A pessoa não faz parte desta versão do fechamento.', 'CONFLICT');
  const resend = Boolean(pack && isOverdue(pack, deps.now()));
  // Reenvio depois de recusa ou de 24 horas sem assinatura: nova tentativa, com a anterior guardada no histórico.
  const attempt = pack ? (pack.attempt ?? 1) + 1 : 1;
  if (pack && !resend && !(await retryable(deps, pack))) return pack;
  const gate = reconciliationGate(deps);
  const gateQuery = { competence: input.competence, employeeUid: input.employeeUid, closureVersion: closure.version };
  const reservation = await gate.reserve(context, gateQuery);
  try {
    const name = text(user.get('username'));
    const email = text(user.get('email'))?.toLowerCase();
    if (!name || !email) throw fail('PTRP_PACKAGE_CONTACT_REQUIRED', 'Cadastre o nome e o e-mail da pessoa antes de enviar.');
    if (!payslip || payslip.id !== reservation.document.id) throw fail('PTRP_PACKAGE_PAYSLIP_MISSING', 'O contracheque mais recente precisa corresponder à conferência aprovada.');
    await gate.check(context, gateQuery, reservation.stamp, reservation.lease);

    const mirror = await generateMirror(context, { action: 'generate', competence: input.competence, expectedVersion: closure.version, employeeUid: input.employeeUid }, deps.mirror);
    const incomplete = mirrorIncompleteReason(mirror.snapshot);
    if (incomplete) throw fail('PTRP_PACKAGE_MIRROR_INCOMPLETE', `${incomplete} Corrija antes de enviar.`);
    // O resumo das horas usa os mesmos lançamentos da lista do contador; sem o extrato desta versão, o pacote não sai.
    const hours = await closingHours(deps, context.workspace_id, input.competence, input.employeeUid, closure.version);
    const mirrorFile = await mirrorPdf(context, input.competence, input.employeeUid, deps.mirror, { hours });
    const payslipBytes = await deps.storage.download(String(payslip.get('storagePath')));
    const expectedHash = text(payslip.get('contentHash'));
    if (expectedHash !== reservation.stamp.documentHash || Number(payslip.get('version')) !== reservation.stamp.documentVersion) throw fail('PTRP_PACKAGE_RECONCILIATION_STALE', 'O contracheque mudou depois da conferência.');
    if (!expectedHash) throw fail('PTRP_PACKAGE_PAYSLIP_UNVERIFIED', 'O contracheque não tem código de conferência (hash). Reenvie o arquivo pelos documentos da pessoa.', 'DATA_INTEGRITY');
    if (expectedHash !== sha256(payslipBytes)) throw fail('PTRP_PACKAGE_PAYSLIP_INTEGRITY', 'O contracheque falhou na conferência de integridade.', 'DATA_INTEGRITY');
    const documentName = `Coala Shakes - DP | Espelho de ponto e contracheque - ${monthLabel(input.competence)} - ${name}`;
    // Keep the PDF/manifest title stable; only the external presentation changes.
    const providerDocumentName = buildSignatureDocumentName({ department: 'RH', documentType: `Espelho de ponto e contracheque - ${monthLabel(input.competence)}`, holderName: name });
    const bundle = await composeClosingPackage({ mirror: mirrorFile.bytes, payslip: payslipBytes, title: documentName, name, month: monthLabel(input.competence) })
      .catch(() => { throw fail('PTRP_PACKAGE_PDF_INVALID', 'Não foi possível juntar o espelho e o contracheque (PDF inválido ou protegido).', 'DATA_INTEGRITY'); });
    await gate.check(context, gateQuery, reservation.stamp, reservation.lease);
    const signed = await deps.sign(bundle.bytes);
    // Uma pasta por conteúdo: nova tentativa com outro contracheque não regrava o pacote anterior.
    const base = `${closingPackagePath(context.workspace_id, input.competence, closure.version, input.employeeUid)}/t${attempt}/${reservation.stamp.id}-${reservation.lease.id}`;
    await gate.check(context, gateQuery, reservation.stamp, reservation.lease);
    await deps.storage.save(`${base}/pacote.pdf`, bundle.bytes, 'application/pdf');
    await gate.check(context, gateQuery, reservation.stamp, reservation.lease);
    await deps.storage.save(`${base}/pacote.pdf.p7s`, Buffer.from(signed.bytes), 'application/pkcs7-signature');

    const now = deps.now().toISOString();
    const signatureRequestId = `${requestIdOf(context.workspace_id, input.competence, closure.version, input.employeeUid)}${attempt > 1 ? `_t${attempt}` : ''}`;
    const target = packageRef(deps, context.workspace_id, input.competence, closure.version, input.employeeUid);
    const closureRef = deps.hrDb.collection(CLOSURES).doc(closureKey(context.workspace_id, input.competence));
    const record: ClosingPackageRecord = {
      reconciliation: reservation.stamp,
      schemaVersion: 1, status: 'sending', uid: input.employeeUid, employeeId, competence: input.competence, closureVersion: closure.version,
      mirrorHash: mirror.snapshotHash, payslip: { documentId: payslip.id, sha256: sha256(payslipBytes) },
      bundle: { storagePath: `${base}/pacote.pdf`, sha256: bundle.sha256, pageCount: bundle.pageCount },
      employerSignature: { storagePath: `${base}/pacote.pdf.p7s`, certificateCnpj: signed.certificateCnpj }, signatureRequestId, providerDocumentId: null,
      createdBy: context.decoded.uid, createdAt: now, sentAt: null, signedAt: null, signedStoragePath: null, signedSha256: null, archivedDocumentId: null, lastError: null,
      attempt, attempts: pack ? [...(pack.attempts ?? []), attemptEntry(pack, pack.status)] : [],
    };
    const started = await deps.hrDb.runTransaction(async (tx) => {
      const [again, current] = await Promise.all([tx.get(target), tx.get(closureRef)]);
      const own = personClosureView(current.data() as ClosureRecord | undefined, input.employeeUid);
      if (own?.status !== 'closed' || own.version !== closure.version) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou durante o envio. Atualize e confira.');
      if (again.exists) {
        const fresh = await withRefusal(deps, again.data() as ClosingPackageRecord);
        const allowed = resend ? isOverdue(fresh, deps.now()) && fresh.signatureRequestId === pack?.signatureRequestId : await retryable(deps, fresh);
        if (!allowed) return again.data() as ClosingPackageRecord;
      }
      await gate.check(context, gateQuery, reservation.stamp, reservation.lease, tx);
      tx.set(target, record);
      tx.set(deps.hrDb.collection(SIGNATURE_REQUESTS).doc(signatureRequestId), {
        ...signaturePersonFields({ subject: { namespace: 'main.users', id: input.employeeUid }, employeeSigns: true, actorUserId: context.decoded.uid }),
        reconciliation: reservation.stamp,
        type: PURPOSE, purpose: PURPOSE, status: 'sending', provider: 'autentique', workspaceId: context.workspace_id, competence: input.competence,
        closureVersion: closure.version, employeeUid: input.employeeUid, employeeId, documentName: providerDocumentName, documentStoragePath: record.bundle.storagePath,
        documentHash: bundle.sha256, signers: [{ party: 'employee', name, email }], requestedAt: now, requestedBy: context.decoded.uid, updatedAt: now,
      }, { merge: true });
      return null;
    });
    if (started) return started;
    let created: Awaited<ReturnType<typeof deps.createDocument>>;
    try {
      created = await deps.createDocument({
        buffer: bundle.bytes, fileName: buildSignatureFileName(providerDocumentName, 'pdf'), documentName: providerDocumentName,
        message: `Olá, ${name}. Este documento traz o seu espelho de ponto e o contracheque de ${monthLabel(input.competence)}. Confira e assine. Se discordar do espelho, fale com o Departamento Pessoal antes de assinar.`,
        signers: [{ email, name, action: 'SIGN', positions: [{ x: SIGNATURE_POSITION.x.toFixed(1), y: SIGNATURE_POSITION.y.toFixed(1), z: bundle.pageCount, element: 'SIGNATURE' }] }],
      });
    } catch (cause) {
      const failedAt = deps.now().toISOString();
      const safeMessage = 'Não foi possível enviar o pacote para assinatura.';
      await deps.hrDb.runTransaction(async (tx) => {
        const requestRef = deps.hrDb.collection(SIGNATURE_REQUESTS).doc(signatureRequestId);
        const [latest, request] = await Promise.all([tx.get(target), tx.get(requestRef)]);
        const fresh = latest.data() as ClosingPackageRecord | undefined;
        if (fresh?.signatureRequestId === signatureRequestId && sameAttemptEvidence(fresh, record) && fresh.status === 'sending') tx.update(target, { status: 'failed', lastError: safeMessage });
        if (request.get('status') === 'sending') tx.update(requestRef, { status: 'failed', lastError: safeMessage, failedAt, updatedAt: failedAt });
      });
      throw new AppError({ code: 'PTRP_PACKAGE_SEND_FAILED', kind: 'TRANSIENT_EXTERNAL', safeMessage, cause });
    }
    // Criado na Autentique: daqui em diante nada marca "failed", para um novo envio não duplicar o documento.
    const sentAt = deps.now().toISOString();
    const saved = await deps.hrDb.runTransaction(async (tx) => {
      const requestRef = deps.hrDb.collection(SIGNATURE_REQUESTS).doc(signatureRequestId);
      const [latest, request] = await Promise.all([tx.get(target), tx.get(requestRef)]);
      const fresh = latest.data() as ClosingPackageRecord | undefined;
      if (!fresh) throw fail('PTRP_PACKAGE_ATTEMPT_CHANGED', 'A tentativa foi substituída durante o envio.');
      if (request.get('status') === 'sending') tx.update(requestRef, { status: 'sent', sandbox: created.sandbox, providerDocumentId: created.document.id, providerCreatedAt: created.document.created_at, sentAt, updatedAt: sentAt });
      else tx.update(requestRef, { providerDocumentId: created.document.id, providerCreatedAt: created.document.created_at });
      if (fresh.signatureRequestId === signatureRequestId) {
        if (!sameAttemptEvidence(fresh, record)) throw fail('PTRP_PACKAGE_ATTEMPT_CHANGED', 'O pacote e a conferência não correspondem a esta tentativa.');
        const update = { providerDocumentId: created.document.id, sentAt, ...(fresh.status === 'sending' ? { status: 'sent' as const } : {}) };
        tx.update(target, update); return { ...fresh, ...update };
      }
      const index = fresh.attempts?.findIndex((entry) => entry.signatureRequestId === signatureRequestId) ?? -1;
      if (index < 0 || !sameAttemptEvidence(fresh.attempts![index], record)) throw fail('PTRP_PACKAGE_ATTEMPT_CHANGED', 'A tentativa enviada não está no histórico do pacote.');
      const attempts = [...fresh.attempts!]; attempts[index] = { ...attempts[index], providerDocumentId: created.document.id, sentAt };
      tx.update(target, { attempts }); return { ...fresh, attempts };
    });
    // A organização foi reaberta enquanto o documento era criado: ele já nasce a cancelar.
    if (saved.cancelRequestedAt) {
      await cancelRequestedPackage(target, { hrDb: deps.hrDb, now: deps.now, deleteDocument: deps.deleteDocument, hasProviderAct: deps.hasProviderAct })
        .catch(() => undefined);
    }
    return saved;
  } finally { await gate.release(context, gateQuery, reservation.lease); }
}

/**
 * Retorno da Autentique (webhook): assinado, guarda o PDF assinado e o arquiva nos documentos do colaborador; recusado,
 * marca o pacote para o DP tratar a divergência (reabrindo o mês). Idempotente.
 */
export async function syncClosingPackageSignature(params: { signatureRequestId: string; eventType: string; signedUrl?: string | null; at?: string | null },
  injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const request = await deps.hrDb.collection(SIGNATURE_REQUESTS).doc(params.signatureRequestId).get();
  if (!request.exists || request.get('purpose') !== PURPOSE) return null;
  const target = packageRef(deps, String(request.get('workspaceId')), String(request.get('competence')), Number(request.get('closureVersion')), String(request.get('employeeUid')));
  const current = (await target.get()).data() as ClosingPackageRecord | undefined;
  if (!current) return null;
  const candidate = current.signatureRequestId === params.signatureRequestId ? current
    : current.attempts?.find((entry) => entry.signatureRequestId === params.signatureRequestId);
  if (!candidate) return current;
  if (candidate.bundle?.sha256 !== request.get('documentHash') || !sameReconciliation(candidate.reconciliation, request.get('reconciliation'))) {
    throw fail('PTRP_PACKAGE_ATTEMPT_PROOF', 'A assinatura não corresponde ao pacote e à conferência desta tentativa.', 'DATA_INTEGRITY');
  }
  if (current.signatureRequestId === params.signatureRequestId && current.status === 'signed') {
    if (current.archivedDocumentId) await deps.publish(current.archivedDocumentId).catch(() => undefined);
    return current;
  }
  const at = params.at ?? deps.now().toISOString();
  if (params.eventType === 'signature.rejected') {
    return deps.hrDb.runTransaction(async (tx) => {
      const fresh = (await tx.get(target)).data() as ClosingPackageRecord | undefined;
      if (!fresh) return null;
      if (fresh.signatureRequestId === params.signatureRequestId) {
        if (!sameAttemptEvidence(fresh, candidate)) throw fail('PTRP_PACKAGE_ATTEMPT_CHANGED', 'A tentativa mudou durante o retorno da assinatura.');
        if (fresh.status === 'signed') return fresh;
        tx.update(target, { status: 'refused', lastError: 'O trabalhador recusou a assinatura. Trate a divergência com ele.' });
        return { ...fresh, status: 'refused' as const };
      }
      const index = fresh.attempts?.findIndex((entry) => entry.signatureRequestId === params.signatureRequestId) ?? -1;
      if (index < 0 || fresh.attempts![index].signedStoragePath) return fresh;
      if (!sameAttemptEvidence(fresh.attempts![index], candidate)) throw fail('PTRP_PACKAGE_ATTEMPT_CHANGED', 'A tentativa histórica não corresponde à assinatura.');
      const attempts = [...fresh.attempts!]; attempts[index] = { ...attempts[index], endedStatus: 'refused' };
      tx.update(target, { attempts }); return { ...fresh, attempts };
    });
  }
  if (params.eventType !== 'document.finished' || !params.signedUrl) return current;
  if ('signedStoragePath' in candidate && candidate.signedStoragePath) return current;
  const signedBytes = await deps.downloadSigned(params.signedUrl);
  const pdf = await PDFDocument.load(signedBytes, { updateMetadata: false }).catch(() => null);
  if (!pdf) throw fail('PTRP_PACKAGE_SIGNED_INVALID', 'O arquivo assinado recebido não é um PDF válido.', 'DATA_INTEGRITY');
  const signedSha256 = sha256(signedBytes);
  const signedStoragePath = `${closingPackagePath(String(request.get('workspaceId')), current.competence, current.closureVersion, current.uid)}/t${candidate.attempt ?? 1}/signed/${sha256(Buffer.from(params.signatureRequestId)).slice(0, 16)}/${signedSha256}.pdf`;
  await deps.storage.save(signedStoragePath, signedBytes, 'application/pdf');
  const archivedDocumentId = `time_closing_${current.competence}_v${current.closureVersion}_${current.uid}`;
  const documentRef = deps.hrDb.collection(EMPLOYEE_DOCUMENTS).doc(archivedDocumentId);
  const [year, month] = current.competence.split('-');
  const label = `Espelho de ponto e contracheque — ${MONTHS[Number(month) - 1]} de ${year}`;
  const timestamp = Timestamp.fromDate(new Date(at));
  const result = await deps.hrDb.runTransaction(async (tx) => {
    const [latest, existing] = await Promise.all([tx.get(target), tx.get(documentRef)]);
    const fresh = latest.data() as ClosingPackageRecord | undefined;
    if (!fresh) return null;
    if (fresh.signatureRequestId !== params.signatureRequestId) {
      const index = fresh.attempts?.findIndex((entry) => entry.signatureRequestId === params.signatureRequestId) ?? -1;
      if (index < 0 || fresh.attempts![index].signedStoragePath) return fresh;
      if (!sameAttemptEvidence(fresh.attempts![index], candidate)) throw fail('PTRP_PACKAGE_ATTEMPT_CHANGED', 'A tentativa histórica não corresponde à assinatura.');
      const attempts = [...fresh.attempts!];
      attempts[index] = { ...attempts[index], endedStatus: 'signed', signedStoragePath, signedSha256, signedAt: at };
      tx.update(target, { attempts }); return { ...fresh, attempts };
    }
    if (!sameAttemptEvidence(fresh, candidate)) throw fail('PTRP_PACKAGE_ATTEMPT_CHANGED', 'A tentativa mudou durante o retorno da assinatura.');
    if (fresh.status === 'signed') return fresh;
    if (existing.exists && (existing.get('signatureRequestId') !== params.signatureRequestId || existing.get('contentHash') !== signedSha256)) {
      throw fail('PTRP_PACKAGE_ARCHIVE_CONFLICT', 'O documento arquivado pertence a outra tentativa de assinatura.', 'DATA_INTEGRITY');
    }
    if (!existing.exists) {
      tx.create(documentRef, {
        subjectKeys: signaturePersonFields({ subject: { namespace: 'main.users', id: fresh.uid } }).subjectKeys,
        employeeId: fresh.employeeId, category: 'remuneration', documentType: 'Espelho de ponto e contracheque', documentTypeCode: 'TIME_CLOSING_PACKAGE',
        accessLevel: 'confidential', accessPolicyId: 'HR_FINANCE', status: 'validated', signatureRequired: true, signatureStatus: 'signed',
        folderCode: 'REMUNERATION', caseId: `month-${fresh.competence}`, subcaseId: null, destinationTrail: [year, MONTHS[Number(month) - 1]],
        displayName: label, storedName: `espelho-e-contracheque-${fresh.competence}.pdf`, originalName: `espelho-e-contracheque-${fresh.competence}.pdf`,
        mimeType: 'application/pdf', size: signedBytes.byteLength, contentHash: signedSha256, hashAlgorithm: 'sha256',
        logicalKey: `${fresh.employeeId}:TIME_CLOSING_PACKAGE:${fresh.competence}:v${fresh.closureVersion}`, version: fresh.closureVersion,
        versionResolution: 'NEW_DOCUMENT', storagePath: signedStoragePath, storageSubfolder: signedStoragePath.slice(0, signedStoragePath.lastIndexOf('/')),
        source: 'autentique_signature', signatureRequestId: params.signatureRequestId, providerDocumentId: fresh.providerDocumentId,
        reconciliation: fresh.reconciliation ?? null,
        employerSignatureStoragePath: fresh.employerSignature.storagePath, bundleSha256: fresh.bundle.sha256,
        signedAt: timestamp, validatedBy: 'system:autentique', validatedByName: 'Autentique', validatedAt: timestamp, uploadedAt: timestamp,
        updatedAt: timestamp, accessCount: 0, deletedAt: null,
      });
    }
    tx.update(target, { status: 'signed', signedAt: at, signedStoragePath, signedSha256, archivedDocumentId, lastError: null });
    return { ...fresh, status: 'signed' as const, signedAt: at, signedStoragePath, signedSha256, archivedDocumentId };
  });
  if (result?.signatureRequestId === params.signatureRequestId && result.status === 'signed' && result.archivedDocumentId) {
    await deps.publish(result.archivedDocumentId).catch(() => undefined);
  }
  return result;
}

type TeamClosure = ClosureRecord & { finalization?: { at: string; by: string; people?: number; signed?: number } | null };
type StoredClosure = TeamClosure & { completions?: Record<string, { version: number; parts: Record<string, number> } | null> };
/** A equipe do fechamento: a da competência inteira ou, por organização, a da organização escolhida. */
async function teamClosure(deps: Dependencies, workspaceId: string, competence: string, organizationKey?: string) {
  const stored = (await deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence)).get()).data() as StoredClosure | undefined;
  const byOrganization = stored?.status !== 'closed' && usesOrganizations(stored);
  const closure: TeamClosure | undefined = byOrganization
    ? organizationKey ? organizationClosureView<TeamClosure>(stored, organizationKey) : undefined : stored;
  return { stored, closure, byOrganization };
}
async function closedOrFail(deps: Dependencies, workspaceId: string, competence: string, expectedVersion: number, organizationKey?: string) {
  const { closure } = await teamClosure(deps, workspaceId, competence, organizationKey);
  if (closure?.status !== 'closed') throw fail('PTRP_PACKAGE_NOT_CLOSED', 'O mês precisa estar fechado.');
  if (closure.version !== expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.');
  return closure;
}

type ClosingSummaryPerson = { uid: string; name: string | null; status: 'closed' | 'pending'; packageStatus: string; sentAt: string | null;
  closedAt: string | null; overdue: boolean;
  /** Só no fechamento por organização: a versão que completou o mês da pessoa, ou a espera pelas outras. */
  closureVersion?: number; awaitingOrganization?: true };

/** Situação dos fechamentos individuais e do fechamento geral da competência. */
export async function readClosingSummary(context: ServerUserContext, competence: string, injected: Partial<Dependencies> = {},
  organizationKey?: string) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'read');
  const { stored, closure, byOrganization } = await teamClosure(deps, context.workspace_id, competence, organizationKey);
  // A lista traz nomes e situação da equipe: exige alcançar todas as unidades da organização, atuais e congeladas.
  if (byOrganization && organizationKey) {
    await assertOrganizationAccess(context, deps.mainDb, organizationKey as ClosureOrganizationKey, (closure as { unitIds?: string[] } | undefined)?.unitIds
      ?? (stored as unknown as { organizations?: Record<string, { unitIds?: string[] }> }).organizations?.[organizationKey]?.unitIds);
  }
  if (closure?.status !== 'closed') return { closure: stored ? { status: (closure ?? stored).status, version: (closure ?? stored).version } : null,
    counts: { total: 0, closed: 0, pending: 0, overdue: 0 }, people: [] as ClosingSummaryPerson[],
    overdue: [] as Array<{ uid: string; name: string | null; status: string; sentAt: string | null }>, finalization: null };
  const closureDocument = deps.hrDb.collection(CLOSURES).doc(closureKey(context.workspace_id, competence));
  const versionRef = closureDocument.collection('versions').doc(String(closure.version));
  const [versionPacks, subjects] = await Promise.all([byOrganization ? null : closingPackages(versionRef).limit(501).get(), versionRef.collection('people').limit(501).get()]);
  // Por organização, o pacote de quem mudou fica na versão que completou o mês dela; sem completar, não há pacote.
  const completedAt = new Map(byOrganization ? subjects.docs.flatMap((doc) => {
    const completion = stored?.completions?.[doc.id];
    return completion && completion.parts[organizationKey!] === closure.version ? [[doc.id, completion.version] as const] : [];
  }) : []);
  const ownPacks = byOrganization && completedAt.size ? await deps.hrDb.getAll(...[...completedAt].map(([uid, version]) =>
    closingPackages(closureDocument.collection('versions').doc(String(version))).doc(uid))) : [];
  const packs = versionPacks ?? { docs: ownPacks.filter((doc) => doc.exists), size: ownPacks.filter((doc) => doc.exists).length };
  if (packs.size > 500 || subjects.size > 500) throw fail('PTRP_FINALIZE_TOO_LARGE', 'O fechamento ultrapassa o limite de 500 pessoas.', 'DATA_INTEGRITY');
  const records = packs.docs.map((doc) => doc.data()! as ClosingPackageRecord);
  const sent = records.filter((record) => record.status === 'sent');
  const rejected = new Set<string>();
  for (let start = 0; start < sent.length; start += 50) {
    const requests = await deps.hrDb.getAll(...sent.slice(start, start + 50).map((record) => deps.hrDb.collection('hrSignatureRequests').doc(record.signatureRequestId)), { fieldMask: ['status'] });
    for (const request of requests) if (request.get('status') === 'rejected') rejected.add(request.id);
  }
  for (const record of records) if (record.status === 'sent' && rejected.has(record.signatureRequestId)) record.status = 'refused';
  const byUid = new Map(records.map((record) => [record.uid, record]));
  const expected = new Set(subjects.docs.map((doc) => doc.id));
  if (records.some((record) => !expected.has(record.uid))) throw fail('PTRP_FINALIZE_SUBJECT_MISMATCH', 'Há pacote fora da lista congelada do fechamento.', 'DATA_INTEGRITY');
  const people: ClosingSummaryPerson[] = subjects.docs.map((doc) => {
    const person = doc.data() as { uid?: string; name?: string | null };
    const uid = person.uid ?? doc.id;
    const record = byUid.get(uid);
    const overdue = record ? isOverdue(record, deps.now()) : false;
    return { uid, name: person.name ?? null, status: record?.status === 'signed' ? 'closed' as const : 'pending' as const,
      packageStatus: record?.status ?? 'not_sent', sentAt: record?.sentAt ?? null, closedAt: record?.signedAt ?? null, overdue,
      ...(!byOrganization ? {} : completedAt.has(uid) ? { closureVersion: completedAt.get(uid)! } : { awaitingOrganization: true as const }) };
  }).sort((left, right) => (left.name ?? '').localeCompare(right.name ?? '', 'pt-BR') || left.uid.localeCompare(right.uid));
  const closed = people.filter((person) => person.status === 'closed').length;
  const overdue = people.filter((person) => person.overdue).map((person) => ({ uid: person.uid, name: person.name, status: person.packageStatus, sentAt: person.sentAt }));
  return { closure: { status: closure.status, version: closure.version }, counts: { total: people.length, closed, pending: people.length - closed, overdue: overdue.length }, people, overdue,
    finalization: closure.finalization ?? null };
}

/**
 * Finaliza o fechamento geral: somente depois que cada pessoa da versão congelada concluiu seu fechamento individual
 * pela assinatura do pacote. Tratamento administrativo, recusa ou decurso de 24 horas não substituem a assinatura.
 */
export async function finalizeClosingMonth(context: ServerUserContext, input: { competence: string; expectedVersion: number; organizationKey?: string },
  injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertClosureAccess(context, 'close');
  const closure = await closedOrFail(deps, context.workspace_id, input.competence, input.expectedVersion, input.organizationKey);
  // Antes de devolver um fechamento geral já gravado: autor e contagens também são da equipe da organização.
  if (input.organizationKey && (closure as { organizationKey?: string }).organizationKey) {
    await assertOrganizationAccess(context, deps.mainDb, input.organizationKey as ClosureOrganizationKey, (closure as { unitIds?: string[] }).unitIds);
  }
  if (closure.finalization) return closure.finalization;
  const summary = await readClosingSummary(context, input.competence, deps, input.organizationKey);
  if (!summary.counts.total) throw fail('PTRP_FINALIZE_NO_PEOPLE', 'A versão do fechamento não tem colaboradores.');
  if (summary.counts.pending) throw fail('PTRP_FINALIZE_PENDING', `Há ${summary.counts.pending} ${summary.counts.pending === 1 ? 'fechamento individual pendente' : 'fechamentos individuais pendentes'}. O fechamento geral exige a assinatura de todos.`);
  const closureRef = deps.hrDb.collection(CLOSURES).doc(closureKey(context.workspace_id, input.competence));
  const finalization = { at: deps.now().toISOString(), by: context.decoded.uid, people: summary.counts.total, signed: summary.counts.closed };
  await deps.hrDb.runTransaction(async (tx) => {
    const current = await tx.get(closureRef);
    const stored = current.data() as StoredClosure | undefined;
    const organization = stored?.status !== 'closed' && usesOrganizations(stored) ? input.organizationKey : undefined;
    const team: TeamClosure | undefined = organization ? organizationClosureView<TeamClosure>(stored, organization) : stored;
    if (team?.status !== 'closed' || team.version !== input.expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou. Atualize e confira.');
    // Por organização, nenhuma conclusão conferida no resumo pode ter mudado.
    if (organization && summary.people.some((person) => stored?.completions?.[person.uid]?.version !== person.closureVersion
      || stored?.completions?.[person.uid]?.parts[organization] !== input.expectedVersion)) {
      throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou. Atualize e confira.');
    }
    if (!team.finalization) {
      const packages = organization
        ? { docs: (await tx.getAll(...summary.people.map((person) => closingPackages(closureRef.collection('versions').doc(String(person.closureVersion))).doc(person.uid)))).filter((doc) => doc.exists), size: summary.people.length }
        : await tx.get(closingPackages(closureRef.collection('versions').doc(String(input.expectedVersion))).limit(451));
      if (packages.size > 450) throw fail('PTRP_FINALIZE_TOO_LARGE', 'A versão excede o limite de conferência.');
      const guarded = packages.docs.filter((doc) => Boolean(doc.get('reconciliation')));
      const versionOf = new Map(summary.people.map((person) => [person.uid, person.closureVersion ?? input.expectedVersion]));
      const gate = reconciliationGate(deps);
      for (let offset = 0; offset < guarded.length; offset += 8) {
        await Promise.all(guarded.slice(offset, offset + 8).map(async (doc) => {
          const saved = doc.get('reconciliation') as PayslipReconciliationStamp;
          const latest = await gate.current(context, { competence: input.competence, employeeUid: doc.id, closureVersion: versionOf.get(doc.id) ?? input.expectedVersion }, tx);
          if (Object.entries(latest).some(([key, value]) => saved[key as keyof PayslipReconciliationStamp] !== value)) throw fail('PTRP_FINALIZE_RECONCILIATION_STALE', 'Uma conferência mudou após a assinatura. Reabra a competência para revisar o fechamento.');
        }));
      }
      if (organization) tx.update(closureRef, new FieldPath('organizations', organization, 'finalization'), finalization);
      else tx.update(closureRef, { finalization });
    }
  });
  await deps.notices.resolve(context.workspace_id, [closureNoticeKey(context.workspace_id, input.competence, input.expectedVersion)], true);
  return finalization;
}

export const closureNoticeKey = (workspaceId: string, competence: string, version: number) => `time-closing:${workspaceId}:${competence}:v${version}`;

/**
 * Rotina de hora em hora: para cada fechamento geral com pacote recusado ou sem assinatura há mais de 24 horas, mantém
 * aberto um aviso no sino dos responsáveis; o atraso nunca encerra o fechamento individual.
 */
export async function checkOverdueClosingPackages(workspaceId: string, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const now = deps.now();
  // Precisa de atenção: enviado (atraso de 24 h ou recusa vinda pela solicitação), recusado, com falha ou parado em envio.
  const packs = await deps.hrDb.collectionGroup('packages').where('status', 'in', ['sent', 'refused', 'failed', 'sending']).limit(1000).get();
  const overdueByClosure = new Map<string, { competence: string; version: number; count: number }>();
  for (const doc of packs.docs) {
    const closureRef = doc.ref.parent.parent?.parent.parent;
    if (!closureRef || closureRef.parent.id !== CLOSURES || !closureRef.id.startsWith(`${workspaceId}_`)) continue;
    // Cancelamento pedido por reabertura e ainda não confirmado: tenta de novo, e não conta como atraso de assinatura.
    if (doc.get('cancelRequestedAt')) {
      // Falha de um cancelamento não derruba a rodada nem os avisos dos demais.
      const outcome = await cancelRequestedPackage(doc.ref, { hrDb: deps.hrDb, now: deps.now, deleteDocument: deps.deleteDocument, hasProviderAct: deps.hasProviderAct })
        .catch(() => 'failed' as const);
      // Parado há mais de uma hora, entra no aviso do fechamento daquela versão.
      if (outcome === 'failed' && now.getTime() - Date.parse(String(doc.get('cancelRequestedAt'))) > 60 * 60_000) {
        const stale = doc.data() as ClosingPackageRecord;
        const key = closureNoticeKey(workspaceId, stale.competence, stale.closureVersion);
        const entry = overdueByClosure.get(key) ?? { competence: stale.competence, version: stale.closureVersion, count: 0 };
        entry.count += 1;
        overdueByClosure.set(key, entry);
      }
      continue;
    }
    const record = await withRefusal(deps, doc.data() as ClosingPackageRecord);
    const stuck = record.status === 'failed' || (record.status === 'sending' && now.getTime() - Date.parse(record.createdAt) > 10 * 60_000);
    if (!isOverdue(record, now) && !stuck) continue;
    const key = closureNoticeKey(workspaceId, record.competence, record.closureVersion);
    const entry = overdueByClosure.get(key) ?? { competence: record.competence, version: record.closureVersion, count: 0 };
    entry.count += 1;
    overdueByClosure.set(key, entry);
  }
  for (const [key, entry] of overdueByClosure) {
    await deps.notices.open({ workspaceId, category: 'dp.time-closing', dedupeKey: key, severity: 'warning', audience: 'dp.time-closure',
      title: `Fechamento de ${monthLabel(entry.competence)} não finalizado`,
      body: `${entry.count} ${entry.count === 1 ? 'fechamento individual está' : 'fechamentos individuais estão'} pendente${entry.count === 1 ? '' : 's'}: sem assinatura em 24 horas, recusado ou com falha no envio. O fechamento geral aguarda a assinatura de todos.`,
      path: '/dashboard/dp/fechamento' });
  }
  await deps.notices.resolve(workspaceId, [...overdueByClosure.keys()], false);
  return { checked: packs.size, overdueClosures: overdueByClosure.size };
}

export type ClosingPackageFileKind = 'sent' | 'signed' | 'company_signature';
/** Uma tentativa de envio de uma versão do fechamento, com os arquivos que podem ser entregues. */
export type ClosingPackageFileEntry = { version: number; attempt: number; current: boolean; status: string; sentAt: string | null;
  signedAt: string | null; files: ClosingPackageFileKind[] };
type StoredFile = ClosingPackageFileEntry & { paths: Partial<Record<ClosingPackageFileKind, { path: string; sha256: string | null }>> };

/** O pacote traz o contracheque: mesmo recorte de quem confere a folha (fechar, revisar e todas as unidades). */
export function assertPackageAudit(context: ServerUserContext) {
  assertClosureAccess(context, 'close');
  if (!canReadReconciliation(context)) {
    throw new AppError({ code: 'PTRP_PACKAGE_AUDIT_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para baixar os arquivos do pacote.' });
  }
}

async function storedPackageFiles(deps: Dependencies, workspaceId: string, competence: string, uid: string): Promise<StoredFile[]> {
  const versions = await deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence)).collection('versions').listDocuments();
  const records = await Promise.all(versions.map(async (version) => (await closingPackages(version).doc(uid).get()).data() as ClosingPackageRecord | undefined));
  const entry = (record: ClosingPackageRecord, attempt: number, current: boolean, status: string, sentAt: string | null, signedAt: string | null,
    sent: { storagePath: string; sha256: string } | null, company: string | null, signedPath?: string | null, signedHash?: string | null): StoredFile => {
    const paths: StoredFile['paths'] = {};
    if (sent) paths.sent = { path: sent.storagePath, sha256: sent.sha256 };
    if (signedPath) paths.signed = { path: signedPath, sha256: signedHash ?? null };
    if (company) paths.company_signature = { path: company, sha256: null };
    return { version: record.closureVersion, attempt, current, status, sentAt, signedAt, files: Object.keys(paths) as ClosingPackageFileKind[], paths };
  };
  return records.filter((record): record is ClosingPackageRecord => Boolean(record)).flatMap((record) => [
    entry(record, record.attempt ?? 1, true, record.status, record.sentAt, record.signedAt, record.bundle ?? null,
      record.employerSignature?.storagePath ?? null, record.signedStoragePath, record.signedSha256),
    ...(record.attempts ?? []).map((old) => entry(record, old.attempt, false, old.endedStatus, old.sentAt, old.signedAt ?? null, old.bundle,
      old.employerSignaturePath, old.signedStoragePath, old.signedSha256)),
  ]).sort((left, right) => right.version - left.version || right.attempt - left.attempt);
}

/** GET: pacotes enviados de todas as versões do mês, inclusive de antes de uma reabertura. */
export async function listClosingPackageFiles(context: ServerUserContext, query: { competence: string; employeeUid: string }, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertPackageAudit(context);
  const entries = await storedPackageFiles(deps, context.workspace_id, query.competence, query.employeeUid);
  return { entries: entries.map(({ paths: _paths, ...view }) => view) };
}

/** GET de um arquivo: confere o hash gravado e registra quem baixou antes de entregar. */
export async function readClosingPackageFile(context: ServerUserContext,
  query: { competence: string; employeeUid: string; version: number; attempt: number; file: ClosingPackageFileKind }, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertPackageAudit(context);
  const found = (await storedPackageFiles(deps, context.workspace_id, query.competence, query.employeeUid))
    .find((item) => item.version === query.version && item.attempt === query.attempt)?.paths[query.file];
  if (!found) throw fail('PTRP_PACKAGE_FILE_NOT_FOUND', 'Arquivo não encontrado neste pacote.', 'NOT_FOUND');
  const bytes = await deps.storage.download(found.path);
  if (found.sha256 && sha256(bytes) !== found.sha256) throw fail('PTRP_PACKAGE_FILE_INTEGRITY', 'O arquivo guardado falhou na conferência de integridade.', 'DATA_INTEGRITY');
  const at = deps.now();
  await deps.mainDb.collection('actionLogs').add({ workspace_id: context.workspace_id, user_id: context.decoded.uid, module: 'dp.timeClosure',
    action: 'closing_package_downloaded', metadata: { employeeUid: query.employeeUid, competence: query.competence, version: query.version,
      attempt: query.attempt, file: query.file, sha256: sha256(bytes) }, timestamp: at });
  const label = { sent: 'enviado', signed: 'assinado', company_signature: 'assinatura-da-empresa' }[query.file];
  const extension = query.file === 'company_signature' ? 'pdf.p7s' : 'pdf';
  return { bytes, contentType: query.file === 'company_signature' ? 'application/pkcs7-signature' : 'application/pdf',
    filename: `fechamento-${query.competence}-v${query.version}-envio${query.attempt}-${label}.${extension}` };
}
