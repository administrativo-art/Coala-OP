import { admissionRecordVisibility } from "@/lib/hr/admission-archive-lifecycle.server";
import 'server-only';

import { FieldValue, Timestamp, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

import type { ServerUserContext } from '@/lib/auth-server';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { isDocumentsDp, subjectFromPermissions } from '@/lib/hr/employee-document-access';
import { assertEmployeeDocumentStoredPolicy } from '@/features/hr/lib/employee-document-access-server';
import {
  canPublishManually, isPublishedToEmployee, resolvePublicationPolicy, shouldAutoPublish,
  type DocumentPublication, type DocumentPublicationPolicy, type DocumentPublicationTrigger,
} from '@/lib/hr/employee-document-publication';
import { AppError } from '@/lib/observability/app-error';
import { getDocumentTypeConfig, activeDocumentTypeCodes } from '@/lib/hr/employee-document-catalog';
import { EMPLOYEE_DOCUMENT_TYPE_CATALOG, isEmployeeDocumentCategory, normalizeEmployeeDocumentCategory } from '@/lib/hr/employee-document-options';
import { canAccessUserByUnit, resolveUnitAccess } from '@/lib/unit-access';
import { groupPublishedAdmissionReferences, signedAdmissionArchiveGroupKey } from '@/lib/documents/employee-archive';
import { readEmployeeDocumentFolderProfile } from '@/lib/hr/employee-document-folder-profile.server';
import { documentCategoryLabel, employeeDocumentDownloadName } from '@/lib/hr/employee-document-planning';
import { ownDocumentFolderPath } from '@/features/hr/documents/own-document-folders';

// Só os publicados da pessoa; o teto protege a leitura sem cortar o uso normal.
const OWN_LIMIT = 500;

type Storage = { download(path: string): Promise<Buffer> };
const bucketStorage: Storage = { async download(path) { return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; } };
type Dependencies = { hrDb: Firestore; mainDb: Firestore; storage: Storage; now: () => Date; overrides: () => Promise<Record<string, DocumentPublicationPolicy> | null> };
async function storedOverrides(): Promise<Record<string, DocumentPublicationPolicy> | null> {
  const snapshot = await hrDbAdmin.collection('schema').doc('document_publication').get();
  const value = snapshot.get('policies');
  return value && typeof value === 'object' ? value as Record<string, DocumentPublicationPolicy> : null;
}
const defaults: Dependencies = { hrDb: hrDbAdmin, mainDb: dbAdmin, storage: bucketStorage, now: () => new Date(), overrides: storedOverrides };

const employeeDocuments = (firestore: Firestore) => firestore.collection('employeeDocuments');
const employeeDocument = (firestore: Firestore, id: string) => employeeDocuments(firestore).doc(id);
const auditTrail = (ref: DocumentReference) => ref.collection('audit');

const notFound = () => new AppError({ code: 'EMPLOYEE_DOCUMENT_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Documento não encontrado.' });
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;

/** Identificadores do próprio titular: uid, cadastro do RH e matrícula Bizneo. */
function ownEmployeeIds(context: ServerUserContext) {
  const user = context.userDoc as { id?: string; hrEmployeeId?: string | null; registrationIdBizneo?: string | null };
  return [...new Set([context.decoded.uid, user.id, user.hrEmployeeId, user.registrationIdBizneo].map(text).filter((value): value is string => Boolean(value)))].slice(0, 10);
}
const publicView = (id: string, data: FirebaseFirestore.DocumentData) => ({
  id, displayName: text(data.archiveName) ?? text(data.displayName) ?? text(data.documentType) ?? 'Documento',
  archiveName: text(data.archiveName), documentType: text(data.documentType), documentTypeCode: text(data.documentTypeCode),
  category: text(data.category), mimeType: text(data.mimeType), size: typeof data.size === 'number' ? data.size : null,
  destinationTrail: Array.isArray(data.destinationTrail) ? data.destinationTrail.filter((entry: unknown): entry is string => typeof entry === 'string' && Boolean(entry.trim())) : [],
  archivePath: Array.isArray(data.archivePath) ? data.archivePath.filter((entry: unknown): entry is string => typeof entry === 'string' && Boolean(entry.trim())) : null,
  publishedAt: (data.publication as DocumentPublication | undefined)?.at ?? null,
});

/**
 * Macro 02, a própria pasta: só os documentos do titular que foram publicados para ele. Qualquer colaborador acessa a
 * sua; a consulta já filtra pelo titular (nunca lê a coleção inteira) e o resto é recusado como "não encontrado".
 */
export async function listOwnPublishedDocumentsPage(context: ServerUserContext, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  // A consulta já filtra titular e publicação (índice employeeId + publication.status), nunca a coleção inteira.
  const snapshot = await employeeDocuments(deps.hrDb).where('employeeId', 'in', ownEmployeeIds(context)).where('publication.status', '==', 'published').limit(OWN_LIMIT + 1).get();
  const visible = admissionRecordVisibility(deps.hrDb);
  const eligible = (await Promise.all(snapshot.docs.slice(0, OWN_LIMIT).map(async (doc) => await visible(doc.data()) ? doc : null))).filter((doc) => doc !== null);
  const documents = groupPublishedAdmissionReferences(eligible.filter((doc) => isPublishedToEmployee(doc.data() as Parameters<typeof isPublishedToEmployee>[0]))
    .map((doc) => ({ ...doc.data(), id: doc.id })))
    .map((doc) => publicView(doc.id, doc))
    .sort((left, right) => String(right.publishedAt).localeCompare(String(left.publishedAt)));
  return { documents, limitReached: snapshot.docs.length > OWN_LIMIT };
}

export async function listOwnPublishedDocuments(context: ServerUserContext, injected: Partial<Dependencies> = {}) {
  return (await listOwnPublishedDocumentsPage(context, injected)).documents;
}

export async function readOwnDocumentFolderProfile(context: ServerUserContext) {
  const profile = await readEmployeeDocumentFolderProfile(ownEmployeeIds(context));
  if (!profile) return null;
  return {
    templateId: profile.templateId ?? null,
    templateVersion: profile.templateVersion ?? null,
    templateLabel: profile.templateLabel ?? null,
    folders: Array.isArray(profile.folders) ? profile.folders : [],
  };
}

/** Abre um documento da própria pasta: titular e publicado, senão "não encontrado" (sem revelar que existe). */
export async function openOwnPublishedDocument(context: ServerUserContext, id: string, action: 'view' | 'download', injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const ref = employeeDocument(deps.hrDb, id);
  const snapshot = await ref.get();
  const data = snapshot.data();
  if (!data || !await admissionRecordVisibility(deps.hrDb)(data) || !ownEmployeeIds(context).includes(String(data.employeeId ?? '')) || !isPublishedToEmployee(data as Parameters<typeof isPublishedToEmployee>[0])) throw notFound();
  const path = text(data.storagePath);
  if (!path) throw notFound();
  const bytes = await deps.storage.download(path);
  await auditTrail(ref).add({ action: action === 'download' ? 'downloaded' : 'viewed', actorId: context.decoded.uid, channel: 'own_folder', at: Timestamp.fromDate(deps.now()) });
  const mimeType = text(data.mimeType) ?? 'application/pdf';
  return {
    bytes,
    mimeType,
    fileName: employeeDocumentDownloadName({
      storedName: text(data.storedName),
      originalName: text(data.originalName) ?? `${id}.pdf`,
      mimeType,
    }),
  };
}

export function assertDocumentsDp(context: ServerUserContext) {
  const subject = subjectFromPermissions(context.permissions, { isDefaultAdmin: context.isDefaultAdmin, isOwner: false });
  const canManage = context.isDefaultAdmin || context.permissions.settings?.manageUsers === true || context.permissions.dp?.collaborators?.edit === true;
  if (!isDocumentsDp(subject) || !canManage) throw new AppError({ code: 'EMPLOYEE_DOCUMENT_PUBLICATION_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Só o DP autorizado publica ou retira documentos.' });
}

function assertGlobalDocumentsDp(context: ServerUserContext) {
  assertDocumentsDp(context);
  if (!resolveUnitAccess(context.userDoc, { isDefaultAdmin: context.isDefaultAdmin }).allUnits) {
    throw new AppError({ code: 'EMPLOYEE_DOCUMENT_PUBLICATION_POLICY_GLOBAL_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'A política geral de documentos exige acesso a todas as unidades.' });
  }
}

async function assertDocumentUnitScope(context: ServerUserContext, employeeId: string | null, deps: Dependencies) {
  if (!employeeId) throw notFound();
  if (context.isDefaultAdmin || employeeId === context.decoded.uid) return;
  let target = await deps.mainDb.collection('users').doc(employeeId).get();
  if (!target.exists) {
    const byHr = await deps.mainDb.collection('users').where('hrEmployeeId', '==', employeeId).limit(2).get();
    if (byHr.size === 1) target = byHr.docs[0];
  }
  if (!target.exists) {
    const byBizneo = await deps.mainDb.collection('users').where('registrationIdBizneo', '==', employeeId).limit(2).get();
    if (byBizneo.size === 1) target = byBizneo.docs[0];
  }
  if (!target.exists || !canAccessUserByUnit(context.userDoc, target.data() ?? {}, { isDefaultAdmin: context.isDefaultAdmin })) {
    throw new AppError({ code: 'EMPLOYEE_DOCUMENT_UNIT_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem acesso à unidade deste colaborador.' });
  }
}

async function documentForDp(context: ServerUserContext, id: string, deps: Dependencies) {
  const snapshot = await employeeDocument(deps.hrDb, id).get();
  const data = snapshot.data();
  if (!data || data.deletedAt) throw notFound();
  await assertDocumentUnitScope(context, text(data.employeeId), deps);
  assertEmployeeDocumentStoredPolicy(context, data);
  return data;
}

/**
 * Publicar ou retirar um documento da pasta do colaborador (DP autorizado com edição de colaboradores). Marca o próprio
 * registro, sem copiar arquivo; retirar exige motivo e mantém o arquivo e o histórico.
 */
export async function changeDocumentPublication(context: ServerUserContext, input: { id: string; action: 'publish' | 'withdraw'; reason?: string },
  injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  assertDocumentsDp(context);
  const ref = employeeDocument(deps.hrDb, input.id);
  const scoped = await documentForDp(context, input.id, deps);
  const overrides = await deps.overrides();
  return deps.hrDb.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const data = snapshot.data();
    if (!data || data.deletedAt || text(data.employeeId) !== text(scoped.employeeId)) throw notFound();
    const current = data.publication as DocumentPublication | undefined;
    const at = deps.now().toISOString();
    if (input.action === 'publish') {
      if (data.accessPolicyId === 'ADMIN_ONLY') throw new AppError({ code: 'EMPLOYEE_DOCUMENT_NOT_PUBLISHABLE', kind: 'CONFLICT',
        safeMessage: 'Este pacote é restrito à administração. Use a trilha própria de documentos e assinatura.' });
      if (current?.status === 'published') return current;
      if (!canPublishManually(resolvePublicationPolicy(text(data.documentTypeCode), overrides), data)) {
        throw new AppError({ code: 'EMPLOYEE_DOCUMENT_NOT_PUBLISHABLE', kind: 'CONFLICT', safeMessage: 'Este documento não pode ser publicado: tipo restrito, não identificado ou assinatura pendente.' });
      }
      const publication: DocumentPublication = { status: 'published', at, by: context.decoded.uid, source: 'manual', reason: null };
      tx.update(ref, { publication, updatedAt: Timestamp.fromDate(deps.now()) });
      tx.create(auditTrail(ref).doc(), { action: 'DOCUMENT_PUBLISHED', actorId: context.decoded.uid, source: 'manual', at: Timestamp.fromDate(deps.now()) });
      return publication;
    }
    if (current?.status !== 'published') return current ?? null;
    const reason = text(input.reason);
    if (!reason || reason.length < 10) throw new AppError({ code: 'EMPLOYEE_DOCUMENT_WITHDRAW_REASON', kind: 'VALIDATION', safeMessage: 'Informe o motivo da retirada (mínimo de 10 caracteres).' });
    const publication: DocumentPublication = { status: 'withdrawn', at, by: context.decoded.uid, source: 'manual', reason };
    tx.update(ref, { publication, updatedAt: Timestamp.fromDate(deps.now()) });
    tx.create(auditTrail(ref).doc(), { action: 'DOCUMENT_WITHDRAWN', actorId: context.decoded.uid, reason, at: Timestamp.fromDate(deps.now()) });
    return publication;
  });
}

/**
 * Publicação automática pelos fluxos do sistema (documento validado ou assinado), conforme a política do tipo.
 * Idempotente; não publica de novo um documento retirado pelo DP.
 */
export async function autoPublishDocument(documentId: string, event: DocumentPublicationTrigger, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const ref = employeeDocument(deps.hrDb, documentId);
  const overrides = await deps.overrides();
  return deps.hrDb.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const data = snapshot.data();
    if (!data || data.deletedAt || data.publication || !text(data.employeeId)) return null;
    if (!shouldAutoPublish(resolvePublicationPolicy(text(data.documentTypeCode), overrides), event, data)) return null;
    const publication: DocumentPublication = { status: 'published', at: deps.now().toISOString(), by: 'system:publication-policy', source: 'policy', reason: null };
    tx.update(ref, { publication });
    tx.create(auditTrail(ref).doc(), { action: 'DOCUMENT_PUBLISHED', actorId: 'system:publication-policy', source: 'policy', event, at: Timestamp.fromDate(deps.now()) });
    return publication;
  });
}

const PUBLICATION_MODES = new Set(['automatic', 'manual', 'never']);
const PUBLICATION_TRIGGERS = new Set(['validated', 'signed']);

function normalizePolicy(code: string, value: unknown): DocumentPublicationPolicy {
  const raw = value && typeof value === 'object' ? value as Partial<DocumentPublicationPolicy> : {};
  if (!PUBLICATION_MODES.has(String(raw.mode)) || !PUBLICATION_TRIGGERS.has(String(raw.trigger))) {
    throw new AppError({ code: 'EMPLOYEE_DOCUMENT_PUBLICATION_POLICY_INVALID', kind: 'VALIDATION', safeMessage: `Política de ${code} inválida.` });
  }
  if (code === 'UNKNOWN_DOCUMENT' && raw.mode !== 'never') {
    throw new AppError({ code: 'EMPLOYEE_DOCUMENT_PUBLICATION_POLICY_UNKNOWN', kind: 'VALIDATION', safeMessage: 'Documento não identificado nunca pode ser publicado.' });
  }
  return { mode: raw.mode!, trigger: raw.trigger! };
}

/** Configuração efetiva da política, sempre cobrindo o catálogo atual e mantendo tipo novo fechado por padrão. */
export async function readDocumentPublicationPolicies(context: ServerUserContext, injected: Partial<Dependencies> = {}) {
  assertGlobalDocumentsDp(context);
  const deps = { ...defaults, ...injected };
  const overrides = await deps.overrides();
  return EMPLOYEE_DOCUMENT_TYPE_CATALOG.map((type) => ({
    code: type.code,
    label: type.label,
    category: type.category,
    policy: resolvePublicationPolicy(type.code, overrides),
    customized: Boolean(overrides?.[type.code]),
  }));
}

/** Salva a política completa por tipo conhecido e audita a alteração no mesmo batch. */
export async function saveDocumentPublicationPolicies(context: ServerUserContext, policies: Record<string, unknown>, injected: Partial<Dependencies> = {}) {
  assertGlobalDocumentsDp(context);
  const deps = { ...defaults, ...injected };
  const existing = await deps.overrides();
  const allowed = new Set(activeDocumentTypeCodes());
  const unknown = Object.keys(policies).filter((code) => !allowed.has(code));
  if (unknown.length) throw new AppError({ code: 'EMPLOYEE_DOCUMENT_PUBLICATION_POLICY_TYPE_INVALID', kind: 'VALIDATION', safeMessage: 'A política contém tipo documental inválido.' });
  const normalized = Object.fromEntries([...allowed].sort().map((code) => [code,
    normalizePolicy(code, policies[code] ?? existing?.[code] ?? resolvePublicationPolicy(code))]));
  const now = Timestamp.fromDate(deps.now());
  const ref = deps.hrDb.collection('schema').doc('document_publication');
  const batch = deps.hrDb.batch();
  batch.set(ref, { schemaVersion: 1, policies: normalized, updatedAt: now, updatedBy: context.decoded.uid }, { merge: true });
  batch.create(auditTrail(ref).doc(), { action: 'DOCUMENT_PUBLICATION_POLICY_UPDATED', actorId: context.decoded.uid, policies: normalized, at: now });
  await batch.commit();
  return readDocumentPublicationPolicies(context, { ...injected, overrides: async () => normalized });
}

/** Classifica documento legado ainda sem tipo; não publica por consequência. */
export async function classifyLegacyEmployeeDocument(context: ServerUserContext, input: { id: string; documentTypeCode: string }, injected: Partial<Dependencies> = {}) {
  assertDocumentsDp(context);
  const deps = { ...defaults, ...injected };
  const allowed = new Set(activeDocumentTypeCodes());
  if (!allowed.has(input.documentTypeCode) || input.documentTypeCode === 'UNKNOWN_DOCUMENT') {
    throw new AppError({ code: 'EMPLOYEE_DOCUMENT_CLASSIFICATION_INVALID', kind: 'VALIDATION', safeMessage: 'Escolha um tipo documental identificado.' });
  }
  const ref = employeeDocument(deps.hrDb, input.id);
  const config = getDocumentTypeConfig(input.documentTypeCode);
  const scoped = await documentForDp(context, input.id, deps);
  const result = await deps.hrDb.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const data = snapshot.data();
    if (!data || data.deletedAt || text(data.employeeId) !== text(scoped.employeeId)) throw notFound();
    const currentCode = text(data.documentTypeCode);
    if (currentCode && currentCode !== 'UNKNOWN_DOCUMENT') {
      throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ALREADY_CLASSIFIED', kind: 'CONFLICT', safeMessage: 'Este documento já possui classificação.' });
    }
    const at = deps.now();
    const update = {
      documentTypeCode: config.code, documentType: config.label, category: config.category,
      folderCode: config.folderCode, accessLevel: config.defaultAccessLevel, accessPolicyId: config.accessPolicyId,
      classification: { source: 'manual_legacy', at: at.toISOString(), by: context.decoded.uid },
      updatedAt: Timestamp.fromDate(at),
    };
    tx.update(ref, update);
    tx.create(auditTrail(ref).doc(), { action: 'DOCUMENT_CLASSIFIED', actorId: context.decoded.uid,
      previousDocumentTypeCode: currentCode, documentTypeCode: config.code, at: Timestamp.fromDate(at) });
    return { id: snapshot.id, ...update };
  });
  return result;
}

export type EmployeeArchiveOrganizationInput =
  | { ids: string[]; action: 'rename'; name: string; expectedName: string }
  | { ids: string[]; action: 'move'; path: string[]; expectedPath: string[] };

function archiveDocumentPath(id: string, data: FirebaseFirestore.DocumentData, useOverride = true) {
  return ownDocumentFolderPath({
    id,
    category: text(data.category),
    documentType: text(data.documentType),
    documentTypeCode: text(data.documentTypeCode),
    destinationTrail: Array.isArray(data.destinationTrail) ? data.destinationTrail.filter((part: unknown): part is string => typeof part === 'string') : [],
    publishedAt: null,
    archivePath: useOverride && Array.isArray(data.archivePath) ? data.archivePath : null,
  });
}

function archiveDocumentName(data: FirebaseFirestore.DocumentData) {
  return text(data.archiveName) ?? text(data.displayName) ?? text(data.documentType) ?? 'Documento';
}

function organizationGroupKey(data: FirebaseFirestore.DocumentData, id: string) {
  const publication = data.publication && typeof data.publication === 'object'
    ? { status: (data.publication as { status?: unknown }).status ?? null }
    : null;
  return signedAdmissionArchiveGroupKey({ ...data, id, publication });
}

function samePath(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((part, index) => part === right[index]);
}

/** Changes only the archive projection. Canonical metadata, publication and stored bytes remain untouched. */
export async function organizeEmployeeArchiveDocument(context: ServerUserContext, input: EmployeeArchiveOrganizationInput,
  injected: Partial<Dependencies> = {}) {
  assertDocumentsDp(context);
  const deps = { ...defaults, ...injected };
  let ids = [...new Set(input.ids)];
  if (!ids.length || ids.length > 50) throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_IDS_INVALID', kind: 'VALIDATION', safeMessage: 'Documento inválido.' });
  let refs = ids.map((id) => employeeDocument(deps.hrDb, id));
  let snapshots = await Promise.all(refs.map((ref) => ref.get()));
  let rows = snapshots.map((snapshot) => {
    const data = snapshot.data();
    if (!data || data.deletedAt) throw notFound();
    return { id: snapshot.id, data };
  });
  const submittedGroupKey = organizationGroupKey(rows[0].data, rows[0].id);
  if (submittedGroupKey) {
    const signatureRequestId = text(rows[0].data.signatureRequestId);
    const groupSnapshot = await employeeDocuments(deps.hrDb).where('signatureRequestId', '==', signatureRequestId).limit(51).get();
    if (groupSnapshot.size > 50) {
      throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_GROUP_LIMIT', kind: 'CONFLICT', safeMessage: 'Este grupo é grande demais para organizar por esta tela.' });
    }
    const members = groupSnapshot.docs.filter((snapshot) => {
      const data = snapshot.data();
      return !data.deletedAt && organizationGroupKey(data, snapshot.id) === submittedGroupKey;
    });
    const submitted = new Set(ids);
    if (rows.some((row) => organizationGroupKey(row.data, row.id) !== submittedGroupKey)) {
      throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_GROUP_INVALID', kind: 'CONFLICT', safeMessage: 'O grupo do documento mudou; atualize a pasta.' });
    }
    ids = [rows[0].id, ...members.map((member) => member.id).filter((id) => id !== rows[0].id)].filter((id, index, all) => all.indexOf(id) === index);
    if ([...submitted].some((id) => !ids.includes(id))) throw notFound();
    refs = ids.map((id) => employeeDocument(deps.hrDb, id));
    snapshots = await Promise.all(refs.map((ref) => ref.get()));
    rows = snapshots.map((snapshot) => {
      const data = snapshot.data();
      if (!data || data.deletedAt) throw notFound();
      return { id: snapshot.id, data };
    });
  }
  const employeeId = text(rows[0].data.employeeId);
  if (!employeeId || rows.some((row) => text(row.data.employeeId) !== employeeId)) throw notFound();
  await assertDocumentUnitScope(context, employeeId, deps);
  for (const row of rows) assertEmployeeDocumentStoredPolicy(context, row.data);
  if (rows.length > 1) {
    const groupKey = organizationGroupKey(rows[0].data, rows[0].id);
    if (!groupKey || rows.some((row) => organizationGroupKey(row.data, row.id) !== groupKey)) {
      throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_GROUP_INVALID', kind: 'CONFLICT', safeMessage: 'O grupo do documento mudou; atualize a pasta.' });
    }
  }
  const representative = rows[0];
  let nextName: string | null = null;
  let nextPath: string[] | null = null;
  if (input.action === 'rename') {
    nextName = input.name.trim().replace(/\s+/g, ' ');
    if (nextName.length < 2 || nextName.length > 160 || /[\u0000-\u001f\u007f]/.test(nextName)) {
      throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_NAME_INVALID', kind: 'VALIDATION', safeMessage: 'Informe um nome de 2 a 160 caracteres.' });
    }
  } else {
    nextPath = input.path.map((part) => part.trim().replace(/\s+/g, ' '));
    const category = text(representative.data.category);
    const archiveCategory = category && isEmployeeDocumentCategory(category) ? normalizeEmployeeDocumentCategory(category) : null;
    if (!category || !isEmployeeDocumentCategory(category) || category === 'pending_classification'
      || !archiveCategory || nextPath.length < 1 || nextPath.length > 8 || nextPath[0] !== documentCategoryLabel(archiveCategory)
      || (["personal", "admission", "benefits", "uniforms", "training", "warnings", "termination"].includes(archiveCategory) && nextPath.length !== 1)
      || nextPath.some((part) => !part || part.length > 120 || /[\u0000-\u001f\u007f]/.test(part) || part === '.' || part === '..')) {
      throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_PATH_INVALID', kind: 'VALIDATION', safeMessage: 'Escolha uma pasta válida dentro da categoria do documento.' });
    }
  }
  const now = deps.now();
  await deps.hrDb.runTransaction(async (tx) => {
    const currentSnapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
    const currentRows = currentSnapshots.map((snapshot) => {
      const data = snapshot.data();
      if (!data || data.deletedAt || text(data.employeeId) !== employeeId) throw notFound();
      return { id: snapshot.id, data };
    });
    if (currentRows.length > 1) {
      const currentGroupKey = organizationGroupKey(currentRows[0].data, currentRows[0].id);
      if (!currentGroupKey || currentRows.some((row) => organizationGroupKey(row.data, row.id) !== currentGroupKey)) {
        throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_GROUP_CHANGED', kind: 'CONFLICT', safeMessage: 'O grupo do documento mudou; atualize a pasta.' });
      }
    }
    const currentRepresentative = currentRows[0];
    if (input.action === 'rename') {
      if (archiveDocumentName(currentRepresentative.data) !== input.expectedName) {
        throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_NAME_CHANGED', kind: 'CONFLICT', safeMessage: 'O nome mudou; atualize a pasta antes de renomear.' });
      }
      for (const row of currentRows) {
        const canonicalName = text(row.data.displayName) ?? text(row.data.documentType) ?? 'Documento';
        const ref = employeeDocument(deps.hrDb, row.id);
        tx.update(ref, {
          archiveName: nextName === canonicalName ? FieldValue.delete() : nextName,
          updatedAt: Timestamp.fromDate(now),
        });
        tx.create(auditTrail(ref).doc(), {
          action: 'DOCUMENT_ARCHIVE_RENAMED', actorId: context.decoded.uid, from: archiveDocumentName(row.data), to: nextName, at: Timestamp.fromDate(now),
        });
      }
      return;
    }
    const currentPath = archiveDocumentPath(currentRepresentative.id, currentRepresentative.data);
    if (!samePath(currentPath, input.expectedPath)) {
      throw new AppError({ code: 'EMPLOYEE_DOCUMENT_ORGANIZATION_PATH_CHANGED', kind: 'CONFLICT', safeMessage: 'A pasta mudou; atualize antes de mover.' });
    }
    for (const row of currentRows) {
      const defaultPath = archiveDocumentPath(row.id, row.data, false);
      const ref = employeeDocument(deps.hrDb, row.id);
      tx.update(ref, {
        archivePath: samePath(nextPath!, defaultPath) ? FieldValue.delete() : nextPath,
        updatedAt: Timestamp.fromDate(now),
      });
      tx.create(auditTrail(ref).doc(), {
        action: 'DOCUMENT_ARCHIVE_MOVED', actorId: context.decoded.uid, from: archiveDocumentPath(row.id, row.data), to: nextPath, at: Timestamp.fromDate(now),
      });
    }
  });
  return input.action === 'rename'
    ? { ids, archiveName: nextName, archivePath: archiveDocumentPath(representative.id, representative.data) }
    : { ids, archiveName: archiveDocumentName(representative.data), archivePath: nextPath };
}

/** Validação manual passa pelo mesmo gatilho de publicação automática configurado para o tipo. */
export async function changeEmployeeDocumentStatus(context: ServerUserContext, input: { id: string; status: 'pending' | 'received' | 'validated' | 'rejected' }, injected: Partial<Dependencies> = {}) {
  assertDocumentsDp(context);
  const deps = { ...defaults, ...injected };
  const ref = employeeDocument(deps.hrDb, input.id);
  const scoped = await documentForDp(context, input.id, deps);
  await deps.hrDb.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const data = snapshot.data();
    if (!data || data.deletedAt || text(data.employeeId) !== text(scoped.employeeId)) throw notFound();
    const at = deps.now();
    tx.update(ref, { status: input.status, updatedAt: Timestamp.fromDate(at),
      ...(input.status === 'validated' ? { validatedBy: context.decoded.uid, validatedAt: Timestamp.fromDate(at) } : {}) });
    tx.create(auditTrail(ref).doc(), { action: `status_${input.status}`, actorId: context.decoded.uid, at: Timestamp.fromDate(at) });
  });
  const publication = input.status === 'validated' ? await autoPublishDocument(input.id, 'validated', deps) : null;
  return { status: input.status, publication };
}
