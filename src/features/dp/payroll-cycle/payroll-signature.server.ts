import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { PDFDocument } from 'pdf-lib';

import type { ServerUserContext } from '@/lib/auth-server';
import { createAutentiqueDocument, createAutentiqueSignatureLink, getAutentiquePayrollDocumentProof } from '@/lib/autentique.server';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { signPtrpDetached } from '@/features/dp/rep-p/service.server';
import { composeClosingPackage, PAYROLL_SIGNATURE_GEOMETRY } from '@/features/dp/time-adjustments/closing-package';
import { renderMirrorPdf } from '@/features/dp/time-adjustments/mirror-pdf';
import { mirrorSnapshotHash, type MirrorSnapshot } from '@/features/dp/time-adjustments/mirror-core';

import { ownPayrollSignatureActionSchema, ownPayrollSignatureQuerySchema } from './model';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { readOwnPayrollPayment } from './owner-payment.server';
import { loadPayrollPreviewSource } from './payroll-preview.server';
import { assertActionablePayrollPreview, currentPayrollPreview } from './preview-head.server';
import { payrollSemanticHash } from './semantic-hash';
import { allowedPayrollSignedUrl, downloadPayrollSignedBytes } from './signed-download';
import { assertSignedPayrollContent } from './signed-content.server';

const bytesHash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const fail = (code: string, safeMessage: string, kind: 'CONFLICT' | 'AUTHORIZATION' | 'TRANSIENT_EXTERNAL' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage });
const frozenFields = ['schemaVersion', 'workspaceId', 'uid', 'employeeId', 'competence', 'cycleId', 'receiptId',
  'receiptVersionId', 'receiptHash', 'visualHash', 'derivedDocumentId', 'derivedHash', 'statementVersionId',
  'statementHash', 'employerCnpj', 'closureVersion', 'closureParts', 'mirrorHash', 'mirrorSnapshot', 'printed',
  'rubricManifest', 'unitIds'] as const;
const previewHashOf = (doc: FirebaseFirestore.DocumentSnapshot) => payrollSemanticHash(Object.fromEntries(
  frozenFields.map((key) => [key, doc.get(key)])));
const signatureRequestId = (previewId: string) => `payroll_${previewId}`;
const allowedLink = (value: string) => {
  try { const url = new URL(value); return url.protocol === 'https:'
    && ['assina.ae', 'painel.autentique.com.br'].includes(url.hostname) ? value : null; } catch { return null; }
};
type Storage = { read(path: string): Promise<Buffer>; save(path: string, bytes: Buffer, mime: string): Promise<void> };
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date; storage: Storage;
  loadSource: typeof loadPayrollPreviewSource;
  loadProof: (actor: ServerUserContext, cycleId: string, competence: string) => Promise<Buffer | null>;
  signCompany: typeof signPtrpDetached; createDocument: typeof createAutentiqueDocument;
  link: typeof createAutentiqueSignatureLink; inspectDocument: typeof getAutentiquePayrollDocumentProof;
  downloadSigned: (url: string) => Promise<Buffer> };
/**
 * Comprovante do Pix do salário. Sem ordem salarial no sistema (competência paga por fora) o pacote segue sem ele;
 * com ordem ainda não paga, ou paga sem comprovante gravado, a assinatura espera: assinar antes deixaria o documento
 * definitivo sem a prova do pagamento.
 */
export async function ownProofBytes(actor: ServerUserContext, cycleId: string, competence: string,
  read: typeof readOwnPayrollPayment = readOwnPayrollPayment) {
  const query = { cycleId, competence, source: 'current' as const };
  const status = await read(actor, { ...query, view: 'status' });
  if (status.status === 'not_available') return null;
  if (status.status === 'paid' && 'proofAvailable' in status && !status.proofAvailable)
    throw fail('DP_PAYSLIP_PROOF_UNVERIFIED', 'O pagamento foi confirmado, mas o comprovante ainda não pôde ser verificado. O RH precisa conferir o pagamento.');
  if (status.status !== 'paid' || !('proofAvailable' in status) || !status.proofAvailable)
    throw fail('DP_PAYSLIP_PAYMENT_PENDING', 'O pagamento do salário ainda não foi confirmado. Assine depois da confirmação.');
  const proof = await read(actor, { ...query, view: 'proof' });
  if (!('bytes' in proof) || !proof.bytes) throw fail('DP_PAYSLIP_PAYMENT_PENDING', 'O comprovante do pagamento ainda não está disponível.');
  return proof.bytes;
}
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  loadSource: loadPayrollPreviewSource, loadProof: ownProofBytes,
  storage: {
    async read(path) { assertPayrollExternalProvider('storage'); return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; },
    async save(path, bytes, mime) { assertPayrollExternalProvider('storage'); await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path)
      .save(bytes, { resumable: false, metadata: { contentType: mime, cacheControl: 'private, no-store' } }); },
  },
  signCompany: async (bytes) => { assertPayrollExternalProvider('certificate'); return signPtrpDetached(bytes); },
  createDocument: async (input) => { assertPayrollExternalProvider('autentique'); return createAutentiqueDocument(input); },
  inspectDocument: async (id) => { assertPayrollExternalProvider('autentique'); return getAutentiquePayrollDocumentProof(id); },
  link: async (publicId) => { assertPayrollExternalProvider('autentique'); return createAutentiqueSignatureLink(publicId); },
  downloadSigned: async (url) => {
    assertPayrollExternalProvider('autentique');
    return downloadPayrollSignedBytes(url, fetch);
  } };

async function owner(actor: ServerUserContext, competence: string, deps: Dependencies, previewId?: string) {
  if (actor.viewAs || !/^[A-Za-z0-9_-]{1,180}$/.test(actor.decoded.uid))
    throw fail('DP_PAYSLIP_SIGNATURE_OWNER_DENIED', 'Somente o titular pode decidir este documento.', 'AUTHORIZATION');
  const user = await deps.mainDb.collection('users').doc(actor.decoded.uid).get();
  const employeeId = String(user.get('hrEmployeeId') ?? '');
  const employee = employeeId ? await deps.hrDb.collection('employees').doc(employeeId).get() : null;
  const preview = previewId ? await deps.hrDb.collection('dp_payrollPersonPreviews').doc(previewId).get()
    : (await currentPayrollPreview(deps.hrDb, actor.workspace_id, competence, actor.decoded.uid)).preview;
  const ref = preview.ref;
  if (!user.exists || user.get('workspaceId') && user.get('workspaceId') !== actor.workspace_id
    || !employee?.exists || employee.get('auth_uid') !== actor.decoded.uid
    || !preview.exists || preview.get('workspaceId') !== actor.workspace_id || preview.get('uid') !== actor.decoded.uid
    || preview.get('employeeId') !== employeeId || preview.get('competence') !== competence
    || !(preview.get('subjectKeys') as string[] | undefined)?.includes(`main.users:${actor.decoded.uid}`)
    || !(preview.get('subjectKeys') as string[] | undefined)?.includes(`hr.employees:${employeeId}`)
    || preview.get('previewHash') !== previewHashOf(preview))
    throw fail('DP_PAYSLIP_SIGNATURE_OWNER_DENIED', 'Origem congelada não pertence ao titular.', 'AUTHORIZATION');
  return { user, employee, ref, preview, employeeId };
}

async function signerLink(deps: Dependencies, request: FirebaseFirestore.DocumentSnapshot) {
  const publicId = String(request.get('signerPublicId') ?? '');
  if (!request.exists || !request.get('providerDocumentId') || !publicId)
    throw fail('DP_PAYSLIP_SIGNATURE_UNCERTAIN', 'Envio à assinatura ainda exige reconciliação.');
  const link = await deps.link(publicId);
  const safe = allowedLink(link);
  if (!safe) throw fail('DP_PAYSLIP_SIGNATURE_LINK_INVALID', 'Link pessoal retornado fora do domínio permitido.');
  return safe;
}

async function dispatchStoredPayrollBundle(deps: Dependencies, actor: ServerUserContext,
  ref: FirebaseFirestore.DocumentReference, preview: FirebaseFirestore.DocumentSnapshot,
  requestRef: FirebaseFirestore.DocumentReference, operationHash: string, bundleBytes: Buffer,
  competence: string, email: string, signerName: string) {
  const pdf = await PDFDocument.load(bundleBytes, { updateMetadata: false });
  if (pdf.getPageCount() < 3 || pdf.getPageCount() > 50) throw fail('DP_PAYSLIP_BUNDLE_INVALID', 'Documento individual composto inválido.');
  let created: Awaited<ReturnType<typeof createAutentiqueDocument>>;
  try {
    created = await deps.createDocument({ buffer: bundleBytes, fileName: `contracheque-${competence}.pdf`,
      documentName: `Espelho e contracheque ${competence}`, signers: [{ email, name: signerName,
        deliveryMethod: 'DELIVERY_METHOD_LINK', action: 'SIGN', positions: [{
          x: String(PAYROLL_SIGNATURE_GEOMETRY.position.x), y: String(PAYROLL_SIGNATURE_GEOMETRY.position.y), z: pdf.getPageCount(),
          element: 'SIGNATURE' }] }] });
  } catch {
    await requestRef.update({ status: 'uncertain', updatedAt: deps.now().toISOString() });
    await ref.update({ signatureStatus: 'uncertain', updatedAt: deps.now().toISOString() });
    throw fail('DP_PAYSLIP_SIGNATURE_UNCERTAIN', 'Autentique não confirmou a criação; reconcilie sem duplicar o documento.', 'TRANSIENT_EXTERNAL');
  }
  const signatures = created.document.signatures.filter((item) => item.email?.toLowerCase() === email && item.public_id);
  if (!created.document.id || signatures.length !== 1) {
    await requestRef.update({ status: 'uncertain', updatedAt: deps.now().toISOString() });
    await ref.update({ signatureStatus: 'uncertain', updatedAt: deps.now().toISOString() });
    throw fail('DP_PAYSLIP_SIGNER_PROOF_INVALID', 'Documento criado sem signatário pessoal único; reconcilie o envio.');
  }
  const signerPublicId = signatures[0].public_id;
  await deps.hrDb.runTransaction(async (tx) => {
    const [fresh, request] = await Promise.all([tx.get(ref), tx.get(requestRef)]);
    if (request.get('operationHash') !== operationHash || request.get('providerDocumentId')
      || fresh.get('signatureStatus') !== 'creating') throw fail('DP_PAYSLIP_SIGNATURE_RACE', 'Intenção mudou durante o envio.');
    const at = deps.now().toISOString();
    tx.update(requestRef, { status: 'sent', providerDocumentId: created.document.id, signerPublicId, signerEmail: email,
      sandbox: created.sandbox, sentAt: at, updatedAt: at });
    tx.update(ref, { signatureStatus: 'sent', sentAt: at, updatedAt: at });
    tx.create(deps.hrDb.collection('dp_payrollSignatureEvents').doc(`${ref.id}_sent`), {
      workspaceId: actor.workspace_id, previewId: ref.id, action: 'sent', at, providerDocumentId: created.document.id,
      subjectKeys: preview.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`],
      signerKeys: [`main.users:${actor.decoded.uid}`] });
  });
  return { status: 'sent' as const, link: await signerLink(deps, await requestRef.get()), replayed: false };
}


/** Recarrega as fontes e confirma que ainda são as congeladas na prévia; qualquer divergência impede o documento. */
async function verifiedPayrollSource(deps: Dependencies, actor: ServerUserContext, preview: FirebaseFirestore.DocumentSnapshot) {
  const source = await deps.loadSource(actor, String(preview.get('cycleId')), actor.decoded.uid,
    Number(preview.get('closureVersion')), { mainDb: deps.mainDb, hrDb: deps.hrDb, now: deps.now });
  if (source.receipt.get('receiptHash') !== preview.get('receiptHash')
    || source.page.get('visualHash') !== preview.get('visualHash')
    || source.month.mirrorHash !== preview.get('mirrorHash')
    || payrollSemanticHash(source.month.partManifest) !== payrollSemanticHash(preview.get('closureParts'))
    || source.statement.get('statementHash') !== preview.get('statementHash')
    || payrollSemanticHash(((source.statement.get('rubricManifest') ?? []) as Array<{ id: string }>).filter((item) =>
      ((preview.get('rubricManifest') ?? []) as Array<{ id: string }>).some((pinned) => pinned.id === item.id)))
      !== payrollSemanticHash(preview.get('rubricManifest') ?? []))
    throw fail('DP_PAYSLIP_SIGNATURE_SOURCE_STALE', 'Fonte congelada mudou; não envie documento diferente para assinatura.');
  return source;
}


/** Espelho + contracheque + comprovante (+ termo ou registro de recusa), sempre da mesma fonte conferida. */
async function composePayrollBundle(deps: Dependencies, actor: ServerUserContext, preview: FirebaseFirestore.DocumentSnapshot,
  source: Awaited<ReturnType<typeof verifiedPayrollSource>>, competence: string, refusal?: { at: string; reason: string }) {
  const receiptPath = String(source.artifact.get('storagePath'));
  const receiptBytes = await deps.storage.read(receiptPath);
  if (bytesHash(receiptBytes) !== preview.get('derivedHash') || receiptBytes.length > 20 * 1024 * 1024)
    throw fail('DP_PAYSLIP_RECEIPT_BYTES_INVALID', 'Derivado do recibo mudou ou excede o limite.');
  const mirror = preview.get('mirrorSnapshot') as MirrorSnapshot;
  if (mirrorSnapshotHash(mirror) !== preview.get('mirrorHash') || mirror.employer.cnpj !== preview.get('employerCnpj'))
    throw fail('DP_PAYSLIP_MIRROR_SOURCE_INVALID', 'Espelho ou empregador fiscal não corresponde ao recibo.');
  const mirrorBytes = await renderMirrorPdf(mirror, String(preview.get('mirrorHash')), null);
  const proofBytes = await deps.loadProof(actor, String(preview.get('cycleId')), competence);
  const bundle = await composeClosingPackage({ mirror: mirrorBytes, payslip: receiptBytes, proof: proofBytes ?? undefined,
    title: `${refusal ? 'Recusa de assinatura' : 'Espelho e contracheque'} ${competence}`, name: mirror.employee.name,
    month: competence, refusal });
  return { bundle, proofBytes, mirror };
}

const refusalPaths = (workspaceId: string, uid: string, competence: string, previewId: string, sha256: string) => {
  const base = `hr/payroll/${workspaceId}/${uid}/${competence}/${previewId}/refusal-${sha256}.pdf`;
  return { path: base, companyPath: `${base}.p7s` };
};

/**
 * Recusa pessoal antes do provedor: gera o documento com a tarja, assina com o e-CNPJ, guarda no Storage e registra no
 * Acervo. A decisão e a intenção do Acervo entram juntas numa transação; se o Storage falhar, repetir a mesma operação
 * retoma o arquivamento sem nova decisão.
 */
async function refuseOwnPayroll(deps: Dependencies, actor: ServerUserContext,
  input: Extract<ReturnType<typeof ownPayrollSignatureActionSchema.parse>, { action: 'refuse' }>,
  ref: FirebaseFirestore.DocumentReference, preview: FirebaseFirestore.DocumentSnapshot,
  requestRef: FirebaseFirestore.DocumentReference) {
  const documentRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-refusal-${ref.id}`);
  const [current, request, existing] = await Promise.all([ref.get(), requestRef.get(), documentRef.get()]);
  const resuming = current.get('signatureStatus') === 'refused' && current.get('refusalOperationId') === input.operationId;
  if (resuming && (!current.get('refusalDocumentId') || existing.get('status') === 'validated'))
    return { status: 'refused' as const, replayed: true };
  if (!resuming) {
    if (current.get('previewHash') !== input.expectedPreviewHash || ['signed', 'refused'].includes(String(current.get('signatureStatus'))))
      throw fail('DP_PAYSLIP_SIGNATURE_FINAL', 'Este documento já teve decisão final.');
    if (request.exists || current.get('signatureStatus') && current.get('signatureStatus') !== 'not_started')
      throw fail('DP_PAYSLIP_PROVIDER_REFUSAL_REQUIRED', 'Há envio ao provedor; recuse no link pessoal ou reconcilie o estado antes de concluir.');
    if (current.get('activeConversationId')) throw fail('DP_PAYSLIP_CONVERSATION_OPEN', 'Encerre a conversa antes da decisão.');
    if (current.get('rectificationPending')) throw fail('DP_PAYSLIP_RECTIFICATION_PENDING', 'Há uma correção em andamento neste recibo. Aguarde o recibo corrigido ou a decisão do RH de manter o recibo como está.');
  }
  const at = resuming ? String(current.get('refusedAt')) : deps.now().toISOString();
  const reason = resuming ? String(current.get('refusalReason')) : input.reason;
  const source = await verifiedPayrollSource(deps, actor, preview);
  const { bundle } = await composePayrollBundle(deps, actor, preview, source, input.competence, { at, reason });
  if (bundle.bytes.length > 20 * 1024 * 1024) throw fail('DP_PAYSLIP_BUNDLE_LIMIT', 'Documento da recusa excede o limite.');
  const company = await deps.signCompany(bundle.bytes);
  if (company.certificateCnpj !== preview.get('employerCnpj'))
    throw fail('DP_PAYSLIP_CERTIFICATE_EMPLOYER_MISMATCH', 'Certificado e-CNPJ não corresponde ao empregador fiscal histórico.');
  const companyBytes = Buffer.from(company.bytes);
  const { path, companyPath } = refusalPaths(actor.workspace_id, actor.decoded.uid, input.competence, ref.id, bundle.sha256);
  await deps.hrDb.runTransaction(async (tx) => {
    const [fresh, freshRequest, document] = await Promise.all([tx.get(ref), tx.get(requestRef), tx.get(documentRef)]);
    if (resuming) {
      if (fresh.get('signatureStatus') !== 'refused' || fresh.get('refusalOperationId') !== input.operationId
        || document.get('status') !== 'pending_storage') throw fail('DP_PAYSLIP_SIGNATURE_RACE', 'Recusa mudou antes da retomada.');
      // Ainda sem bytes guardados: o intento pode apontar para os bytes recompostos.
      // Cada assinatura CAdES leva o seu próprio horário: mesmo com o PDF idêntico, o .p7s recomposto tem hash novo.
      if (document.get('contentHash') !== bundle.sha256 || document.get('employerSignatureHash') !== bytesHash(companyBytes))
        tx.update(documentRef, { contentHash: bundle.sha256, size: bundle.bytes.length, storagePath: path,
          employerSignatureStoragePath: companyPath, employerSignatureHash: bytesHash(companyBytes) });
      return;
    }
    if (fresh.get('previewHash') !== input.expectedPreviewHash || ['signed', 'refused'].includes(String(fresh.get('signatureStatus')))
      || freshRequest.exists || document.exists || fresh.get('activeConversationId') || fresh.get('rectificationPending')
      || fresh.get('signatureStatus') && fresh.get('signatureStatus') !== 'not_started')
      throw fail('DP_PAYSLIP_SIGNATURE_RACE', 'Documento ou decisão mudou durante a preparação da recusa.');
    await assertActionablePayrollPreview(deps.hrDb, tx, fresh);
    tx.update(ref, { signatureStatus: 'refused', noticePending: fresh.get('conversationStatus') === 'awaiting_employee', refusedAt: at,
      refusedBy: actor.decoded.uid, refusalReason: reason, refusalOperationId: input.operationId, refusalDocumentId: documentRef.id, updatedAt: at });
    tx.create(deps.hrDb.collection('dp_payrollSignatureEvents').doc(`${ref.id}_refused`), {
      workspaceId: actor.workspace_id, previewId: ref.id, action: 'refused_before_provider', at, refusalDocumentId: documentRef.id,
      subjectKeys: preview.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`],
      signerKeys: [`main.users:${actor.decoded.uid}`] });
    tx.create(documentRef, { workspaceId: actor.workspace_id, employeeId: preview.get('employeeId'),
      payrollPreviewId: ref.id, payrollPreviewHash: input.expectedPreviewHash, documentKind: 'payroll_refusal',
      systemTemplateId: 'system-dp-person-payroll-refusal', systemTemplateVersion: 1,
      documentTypeCode: 'TIME_CLOSING_PACKAGE', category: 'remuneration', accessLevel: 'confidential',
      accessPolicyId: 'HR_FINANCE', folderCode: 'REMUNERATION', caseId: `month-${input.competence}`,
      destinationTrail: [input.competence.slice(0, 4), input.competence.slice(5, 7)],
      status: 'pending_storage', mimeType: 'application/pdf', size: bundle.bytes.length, contentHash: bundle.sha256,
      storagePath: path, employerSignatureStoragePath: companyPath, employerSignatureHash: bytesHash(companyBytes),
      certificateCnpj: company.certificateCnpj, refusedAt: at, subjectKeys: preview.get('subjectKeys'),
      signerKeys: [`main.users:${actor.decoded.uid}`], actorKeys: [`main.users:${actor.decoded.uid}`], createdAt: at });
  });
  await deps.storage.save(path, bundle.bytes, 'application/pdf');
  await deps.storage.save(companyPath, companyBytes, 'application/pkcs7-signature');
  // Só valida depois de reler os dois objetos gravados: o Acervo nunca aponta para bytes que não conferem.
  const [storedPdf, storedCompany] = await Promise.all([deps.storage.read(path), deps.storage.read(companyPath)]);
  if (bytesHash(storedPdf) !== bundle.sha256 || bytesHash(storedCompany) !== bytesHash(companyBytes))
    throw fail('DP_PAYSLIP_SIGNATURE_STORAGE_INVALID', 'Arquivos da recusa no Storage não conferem; repita a operação para retomar.');
  await deps.hrDb.runTransaction(async (tx) => {
    const document = await tx.get(documentRef);
    if (document.get('contentHash') !== bundle.sha256 || document.get('storagePath') !== path
      || document.get('employerSignatureHash') !== bytesHash(companyBytes))
      throw fail('DP_PAYSLIP_SIGNATURE_RACE', 'Documento da recusa mudou durante o arquivamento.');
    if (document.get('status') === 'pending_storage') tx.update(documentRef, { status: 'validated', validatedAt: deps.now().toISOString() });
  });
  return { status: 'refused' as const, replayed: resuming };
}

/** One click: recheck frozen source, create restricted Acervo intent, then one provider document. */
export async function actOnOwnPayrollSignature(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = ownPayrollSignatureActionSchema.parse(raw), deps = { ...defaults, ...injected };
  const { user, ref, preview } = await owner(actor, input.competence, deps);
  if (input.expectedPreviewHash !== preview.get('previewHash'))
    throw fail('DP_PAYSLIP_SIGNATURE_SOURCE_STALE', 'Prévia mudou. Atualize antes de decidir.');
  const requestRef = deps.hrDb.collection('hrSignatureRequests').doc(signatureRequestId(ref.id));
  const existingRequest = await requestRef.get();
  if (input.action === 'refuse') return refuseOwnPayroll(deps, actor, input, ref, preview, requestRef);
  if (preview.get('signatureStatus') === 'refused' || preview.get('signatureStatus') === 'signed')
    throw fail('DP_PAYSLIP_SIGNATURE_FINAL', 'Este documento já teve decisão final.');
  if (preview.get('activeConversationId')) throw fail('DP_PAYSLIP_CONVERSATION_OPEN', 'Encerre a conversa antes de assinar.');
  if (preview.get('rectificationPending')) throw fail('DP_PAYSLIP_RECTIFICATION_PENDING', 'Há uma correção em andamento neste recibo. Aguarde o recibo corrigido ou a decisão do RH de manter o recibo como está.');
  if (existingRequest.exists) {
    if (existingRequest.get('workspaceId') !== actor.workspace_id || existingRequest.get('previewHash') !== input.expectedPreviewHash
      || existingRequest.get('previewId') !== ref.id
      || existingRequest.get('signerUid') !== actor.decoded.uid)
      throw fail('DP_PAYSLIP_SIGNATURE_REQUEST_CONFLICT', 'Solicitação de assinatura não corresponde à prévia.');
    if (existingRequest.get('providerDocumentId')) return { status: 'sent' as const,
      link: await signerLink(deps, existingRequest), replayed: true };
  }
  const source = await verifiedPayrollSource(deps, actor, preview);
  const email = String(user.get('email') ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('DP_PAYSLIP_SIGNER_EMAIL_MISSING', 'Cadastre o e-mail pessoal do titular antes de assinar.');
  if (existingRequest.exists) {
    if (!['preparing', 'storage_uncertain'].includes(String(existingRequest.get('status')))
      || existingRequest.get('operationId') !== input.operationId)
      throw fail('DP_PAYSLIP_SIGNATURE_UNCERTAIN', 'A criação do provedor pode ter ocorrido; reconcilie sem novo envio.');
    const base = `hr/payroll/${actor.workspace_id}/${actor.decoded.uid}/${input.competence}/${ref.id}`;
    const bundlePath = String(existingRequest.get('bundlePath') ?? '');
    const companyPath = String(existingRequest.get('companySignaturePath') ?? '');
    if (!bundlePath.startsWith(`${base}/bundle-`) || companyPath !== `${bundlePath}.p7s`)
      throw fail('DP_PAYSLIP_SIGNATURE_STORAGE_INVALID', 'Caminho do documento mudou; reconcilie o Storage.');
    let bundleBytes: Buffer, companyBytes: Buffer;
    try { [bundleBytes, companyBytes] = await Promise.all([deps.storage.read(bundlePath), deps.storage.read(companyPath)]); }
    catch { throw fail('DP_PAYSLIP_SIGNATURE_STORAGE_INCOMPLETE', 'Um arquivo da intenção não está no Storage; reconcilie sem novo envio.'); }
    if (bundleBytes.length > 20 * 1024 * 1024 || bytesHash(bundleBytes) !== existingRequest.get('bundleSha256')
      || bytesHash(companyBytes) !== existingRequest.get('companySignatureHash')
      || existingRequest.get('certificateCnpj') !== preview.get('employerCnpj'))
      throw fail('DP_PAYSLIP_SIGNATURE_STORAGE_INVALID', 'Bytes da intenção mudaram; reconcilie sem novo envio.');
    const artifactRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-bundle-${ref.id}`);
    await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, request, artifact] = await Promise.all([tx.get(ref), tx.get(requestRef), tx.get(artifactRef)]);
      await assertActionablePayrollPreview(deps.hrDb, tx, fresh);
      if (fresh.get('previewHash') !== input.expectedPreviewHash || fresh.get('signatureStatus') !== 'preparing'
        || request.get('operationId') !== input.operationId || request.get('operationHash') !== existingRequest.get('operationHash')
        || !['preparing', 'storage_uncertain'].includes(String(request.get('status'))) || request.get('providerDocumentId')
        || artifact.get('contentHash') !== existingRequest.get('bundleSha256') || artifact.get('storagePath') !== bundlePath)
        throw fail('DP_PAYSLIP_SIGNATURE_RACE', 'Intenção mudou antes da retomada.');
      const at = deps.now().toISOString();
      tx.update(artifactRef, { status: 'stored', storedAt: at });
      tx.update(requestRef, { status: 'creating', recoveredStorageAt: at, updatedAt: at });
      tx.update(ref, { signatureStatus: 'creating', updatedAt: at });
    });
    return dispatchStoredPayrollBundle(deps, actor, ref, preview, requestRef,
      String(existingRequest.get('operationHash')), bundleBytes, input.competence, email,
      (preview.get('mirrorSnapshot') as MirrorSnapshot).employee.name);
  }
  const { bundle, proofBytes, mirror } = await composePayrollBundle(deps, actor, preview, source, input.competence);
  if (bundle.bytes.length > 20 * 1024 * 1024) throw fail('DP_PAYSLIP_BUNDLE_LIMIT', 'Documento único excede o limite da assinatura.');
  const company = await deps.signCompany(bundle.bytes);
  if (company.certificateCnpj !== preview.get('employerCnpj'))
    throw fail('DP_PAYSLIP_CERTIFICATE_EMPLOYER_MISMATCH', 'Certificado e-CNPJ não corresponde ao empregador fiscal histórico.');
  const base = `hr/payroll/${actor.workspace_id}/${actor.decoded.uid}/${input.competence}/${ref.id}`;
  const bundlePath = `${base}/bundle-${bundle.sha256}.pdf`, companyPath = `${base}/bundle-${bundle.sha256}.pdf.p7s`;
  const artifactRef = deps.hrDb.collection('employeeDocuments').doc(`payroll-bundle-${ref.id}`);
  const operationHash = payrollSemanticHash({ input, bundleHash: bundle.sha256, companyHash: bytesHash(Buffer.from(company.bytes)) });
  await deps.hrDb.runTransaction(async (tx) => {
    const [fresh, request, artifact] = await Promise.all([tx.get(ref), tx.get(requestRef), tx.get(artifactRef)]);
    await assertActionablePayrollPreview(deps.hrDb, tx, fresh);
    if (fresh.get('previewHash') !== input.expectedPreviewHash || fresh.get('signatureStatus') === 'refused'
      || fresh.get('signatureStatus') === 'signed' || fresh.get('activeConversationId') || fresh.get('rectificationPending') || request.exists || artifact.exists)
      throw fail('DP_PAYSLIP_SIGNATURE_RACE', 'Documento ou decisão mudou durante a preparação.');
    const at = deps.now().toISOString();
    tx.create(artifactRef, { workspaceId: actor.workspace_id, employeeId: source.employeeId,
      sourceDocumentId: source.artifact.id, payrollPreviewId: ref.id, payrollPreviewHash: input.expectedPreviewHash,
      systemTemplateId: 'system-dp-person-payroll-bundle', systemTemplateVersion: 1,
      documentTypeCode: 'TIME_CLOSING_PACKAGE', category: 'remuneration', accessPolicyId: 'ADMIN_ONLY',
      signatureRequired: true, signatureStatus: 'not_started',
      folderCode: 'REMUNERATION', caseId: `month-${input.competence}`, status: 'pending_storage',
      mimeType: 'application/pdf', size: bundle.bytes.length, contentHash: bundle.sha256,
      storagePath: bundlePath, employerSignatureStoragePath: companyPath,
      subjectKeys: preview.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`],
      signerKeys: [`main.users:${actor.decoded.uid}`], createdAt: at });
    tx.create(requestRef, { workspaceId: actor.workspace_id, purpose: 'payroll_person_package',
      previewId: ref.id, previewHash: input.expectedPreviewHash, employeeUid: actor.decoded.uid,
      employeeId: source.employeeId, competence: input.competence, signerUid: actor.decoded.uid,
      bundleSha256: bundle.sha256, bundlePath, companySignaturePath: companyPath,
      proofIncluded: Boolean(proofBytes), proofSha256: proofBytes ? bytesHash(proofBytes) : null,
      companySignatureHash: bytesHash(Buffer.from(company.bytes)), certificateCnpj: company.certificateCnpj,
      status: 'preparing', providerDocumentId: null, signerPublicId: null,
      operationId: input.operationId, operationHash, createdAt: at,
      subjectKeys: preview.get('subjectKeys'), actorKeys: [`main.users:${actor.decoded.uid}`],
      signerKeys: [`main.users:${actor.decoded.uid}`] });
    tx.update(ref, { signatureStatus: 'preparing', signatureRequestId: requestRef.id, updatedAt: at });
  });
  try {
    await deps.storage.save(bundlePath, bundle.bytes, 'application/pdf');
    await deps.storage.save(companyPath, Buffer.from(company.bytes), 'application/pkcs7-signature');
  } catch (cause) {
    await requestRef.update({ status: 'storage_uncertain', updatedAt: deps.now().toISOString() });
    throw cause;
  }
  await deps.hrDb.runTransaction(async (tx) => {
    const [fresh, request, artifact] = await Promise.all([tx.get(ref), tx.get(requestRef), tx.get(artifactRef)]);
    await assertActionablePayrollPreview(deps.hrDb, tx, fresh);
    if (fresh.get('signatureStatus') !== 'preparing' || request.get('operationHash') !== operationHash
      || artifact.get('contentHash') !== bundle.sha256) throw fail('DP_PAYSLIP_SIGNATURE_RACE', 'Intenção mudou após Storage.');
    tx.update(artifactRef, { status: 'stored', storedAt: deps.now().toISOString() });
    tx.update(requestRef, { status: 'creating', updatedAt: deps.now().toISOString() });
    tx.update(ref, { signatureStatus: 'creating', updatedAt: deps.now().toISOString() });
  });
  return dispatchStoredPayrollBundle(deps, actor, ref, preview, requestRef, operationHash,
    bundle.bytes, input.competence, email, mirror.employee.name);

}

export async function readOwnPayrollSignature(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = ownPayrollSignatureQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { ref, preview } = await owner(actor, input.competence, deps, input.previewId);
  const request = await deps.hrDb.collection('hrSignatureRequests').doc(signatureRequestId(ref.id)).get();
  const status = String(preview.get('signatureStatus') ?? 'not_started');
  const requestMatches = request.exists && request.get('previewId') === ref.id && request.get('workspaceId') === actor.workspace_id
    && request.get('signerUid') === actor.decoded.uid && request.get('previewHash') === preview.get('previewHash');
  if (input.view === 'status') {
    const locked = Boolean(preview.get('rectificationPending'));
    // Quais rubricas travam a decisão e desde quando: só código, nome e data, para ela saber o que esperar (uma consulta, só com a trava ligada).
    const open = locked ? await deps.hrDb.collection('dp_payrollRubricRequests').where('previewId', '==', ref.id).where('state', '==', 'open').limit(50).get() : null;
    const rubrics = (open?.docs ?? []).filter((doc) => doc.get('workspaceId') === actor.workspace_id && doc.get('uid') === actor.decoded.uid)
      .map((doc) => ({ code: String(doc.get('code')), name: String(doc.get('name')), since: String(doc.get('openedAt')) }))
      .sort((a, b) => a.since.localeCompare(b.since));
    // Rubricas que o RH conferiu e decidiu manter como estão, com o motivo que ele escreveu: ela precisa ver a decisão, não só ser liberada.
    const kept = preview.get('keptAsIsAt')
      ? await deps.hrDb.collection('dp_payrollRubricRequests').where('previewId', '==', ref.id).where('state', '==', 'accepted_as_is').limit(50).get() : null;
    const decisions = (kept?.docs ?? []).filter((doc) => doc.get('workspaceId') === actor.workspace_id && doc.get('uid') === actor.decoded.uid)
      .map((doc) => ({ code: String(doc.get('code')), name: String(doc.get('name')), reason: String(doc.get('acceptedReason') ?? ''), at: String(doc.get('acceptedAt')) }))
      .sort((a, b) => a.at.localeCompare(b.at));
    return { status, previewId: ref.id, version: preview.get('version') ?? 1, previewHash: preview.get('previewHash'),
      providerState: requestMatches ? request.get('status') : null, signedAvailable: requestMatches && Boolean(preview.get('signedDocumentId')),
      // Booleano mantido: o aplicativo já publicado lê só ele.
      rectificationPending: locked, rectification: locked ? { rubrics } : null, decisions };
  }
  if (input.view === 'refusal') {
    const refusalId = String(preview.get('refusalDocumentId') ?? '');
    const refusal = refusalId ? await deps.hrDb.collection('employeeDocuments').doc(refusalId).get() : null;
    const refusalFile = refusal?.exists ? refusalPaths(actor.workspace_id, actor.decoded.uid, input.competence, ref.id, String(refusal.get('contentHash'))) : null;
    if (status !== 'refused' || !refusal?.exists || !refusalFile || refusal.get('workspaceId') !== actor.workspace_id
      || refusal.get('accessPolicyId') !== 'HR_FINANCE' || refusal.get('payrollPreviewId') !== ref.id
      || refusal.get('payrollPreviewHash') !== preview.get('previewHash') || refusal.get('status') !== 'validated'
      || refusal.get('employeeId') !== preview.get('employeeId') || refusal.get('storagePath') !== refusalFile.path)
      throw fail('DP_PAYSLIP_REFUSAL_UNAVAILABLE', 'Documento da recusa ainda não está disponível.');
    const bytes = await deps.storage.read(refusalFile.path);
    if (bytes.length > 30 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-' || bytesHash(bytes) !== refusal.get('contentHash'))
      throw fail('DP_PAYSLIP_REFUSAL_HASH_CHANGED', 'Documento da recusa mudou.');
    return { status: 'refused' as const, bytes, sha256: refusal.get('contentHash') };
  }
  if (input.view === 'link') {
    if (status !== 'sent' || !requestMatches)
      throw fail('DP_PAYSLIP_SIGNATURE_LINK_UNAVAILABLE', 'Link pessoal ainda não está disponível.');
    return { status, link: await signerLink(deps, request) };
  }
  const documentId = String(preview.get('signedDocumentId') ?? '');
  const signed = documentId ? await deps.hrDb.collection('employeeDocuments').doc(documentId).get() : null;
  if (status !== 'signed' || !requestMatches || !signed?.exists || signed.get('workspaceId') !== actor.workspace_id
    || signed.get('accessPolicyId') !== 'HR_FINANCE' || signed.get('payrollPreviewId') !== ref.id
    || signed.get('payrollPreviewHash') !== preview.get('previewHash')
    || signed.get('signatureRequestId') !== request.id || signed.get('status') !== 'validated'
    || signed.get('employeeId') !== preview.get('employeeId')
    || !String(signed.get('storagePath') ?? '').startsWith(`hr/payroll/${actor.workspace_id}/${actor.decoded.uid}/${input.competence}/${ref.id}/signed-`))
    throw fail('DP_PAYSLIP_SIGNED_UNAVAILABLE', 'Documento assinado ainda não está disponível.');
  const bytes = await deps.storage.read(String(signed.get('storagePath')));
  if (bytes.length > 30 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-'
    || bytesHash(bytes) !== signed.get('contentHash')) throw fail('DP_PAYSLIP_SIGNED_HASH_CHANGED', 'Arquivo assinado mudou.');
  return { status: 'signed' as const, bytes, sha256: signed.get('contentHash') };
}

/** Called only after the signed webhook has matched its exact provider request and public signer ID. */
export async function projectPayrollSignatureEvent(input: { signatureRequestId: string; providerDocumentId: string;
  providerSignatureId: string | null; eventId: string; eventType: string; at: string; signedUrl?: string | null },
  injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const requestRef = deps.hrDb.collection('hrSignatureRequests').doc(input.signatureRequestId), request = await requestRef.get();
  if (!request.exists || request.get('purpose') !== 'payroll_person_package'
    || request.get('providerDocumentId') !== input.providerDocumentId
    || input.providerSignatureId && request.get('signerPublicId') !== input.providerSignatureId
    || !input.providerSignatureId && input.eventType !== 'document.finished')
    throw fail('DP_PAYSLIP_WEBHOOK_SOURCE_INVALID', 'Evento de assinatura não corresponde ao signatário do documento.');
  const previewRef = deps.hrDb.collection('dp_payrollPersonPreviews').doc(String(request.get('previewId')));
  const preview = await previewRef.get();
  if (!preview.exists || preview.get('previewHash') !== request.get('previewHash')
    || preview.get('uid') !== request.get('signerUid') || preview.get('signatureRequestId') !== request.id)
    throw fail('DP_PAYSLIP_WEBHOOK_SOURCE_INVALID', 'Prévia assinada mudou.');
  if (input.eventType === 'signature.rejected') {
    await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, event] = await Promise.all([tx.get(previewRef), tx.get(deps.hrDb.collection('dp_payrollSignatureEvents').doc(input.eventId))]);
      if (event.exists || ['refused', 'signed'].includes(String(fresh.get('signatureStatus')))) return;
      tx.update(previewRef, { signatureStatus: 'refused', noticePending: !fresh.get('supersededBy') && fresh.get('conversationStatus') === 'awaiting_employee',
        refusedAt: input.at, refusalSource: 'autentique', updatedAt: input.at });
      tx.create(deps.hrDb.collection('dp_payrollSignatureEvents').doc(input.eventId), { workspaceId: preview.get('workspaceId'),
        previewId: preview.id, action: 'provider_refused', at: input.at, providerDocumentId: input.providerDocumentId,
        subjectKeys: preview.get('subjectKeys'), signerKeys: [`main.users:${request.get('signerUid')}`], actorKeys: [] });
    });
    return { status: 'refused' as const };
  }
  if (input.eventType !== 'document.finished') return { status: 'unchanged' as const };
  if (preview.get('signatureStatus') === 'refused')
    throw fail('DP_PAYSLIP_SIGNATURE_PROVIDER_CONFLICT', 'Documento recusado recebeu assinatura posterior; reconcilie no provedor.');
  if (preview.get('signatureStatus') === 'signed') return { status: 'signed' as const, replayed: true };
  if (input.signedUrl && !allowedPayrollSignedUrl(input.signedUrl))
    throw fail('DP_PAYSLIP_SIGNED_URL_INVALID', 'Origem assinada não autorizada.');
  let bytes: Buffer;
  try {
    const proof = await deps.inspectDocument(input.providerDocumentId);
    const signer = proof.signatures?.filter((item) => item.public_id === request.get('signerPublicId')) ?? [];
    if (proof.id !== request.get('providerDocumentId') || proof.signatures?.length !== 1
      || signer.length !== 1 || input.providerSignatureId && signer[0].public_id !== input.providerSignatureId
      || signer[0].email?.toLowerCase() !== String(request.get('signerEmail') ?? '').toLowerCase()
      || signer[0].action?.name !== 'SIGN' || !signer[0].signed?.created_at || signer[0].rejected
      || proof.signatures_count !== 1 || proof.signed_count !== 1
      || !proof.files?.original || !proof.files.signed
      || !allowedPayrollSignedUrl(proof.files.original) || !allowedPayrollSignedUrl(proof.files.signed)
      || input.signedUrl && proof.files.signed !== input.signedUrl)
      throw fail('DP_PAYSLIP_PROVIDER_PROOF_INVALID', 'Autentique não comprovou documento e signatário exatos.');
    const [original, stored, downloaded] = await Promise.all([
      deps.downloadSigned(proof.files.original), deps.storage.read(String(request.get('bundlePath') ?? '')),
      deps.downloadSigned(proof.files.signed),
    ]);
    if (bytesHash(original) !== request.get('bundleSha256') || bytesHash(stored) !== request.get('bundleSha256'))
      throw fail('DP_PAYSLIP_PROVIDER_ORIGINAL_CHANGED', 'Original do provedor diverge da intenção imutável.');
    await assertSignedPayrollContent(original, downloaded);
    bytes = downloaded;
  } catch (cause) {
    await requestRef.update({ verificationStatus: 'needs_reconciliation',
      verificationCode: cause instanceof AppError ? cause.code : 'DP_PAYSLIP_PROVIDER_PROOF_UNAVAILABLE',
      verificationAt: deps.now().toISOString() });
    if (cause instanceof AppError) throw cause;
    throw fail('DP_PAYSLIP_PROVIDER_PROOF_UNAVAILABLE', 'Não foi possível comprovar o arquivo assinado; reconcilie.','TRANSIENT_EXTERNAL');
  }
  const sha256 = bytesHash(bytes), documentId = `payroll-signed-${preview.id}`;
  const documentRef = deps.hrDb.collection('employeeDocuments').doc(documentId);
  const path = `hr/payroll/${preview.get('workspaceId')}/${preview.get('uid')}/${preview.get('competence')}/${preview.id}/signed-${sha256}.pdf`;
  await deps.hrDb.runTransaction(async (tx) => {
    const [fresh, document, currentRequest] = await Promise.all([tx.get(previewRef), tx.get(documentRef), tx.get(requestRef)]);
    if (fresh.get('signatureStatus') !== 'sent' || fresh.get('previewHash') !== request.get('previewHash')
      || currentRequest.get('providerDocumentId') !== input.providerDocumentId
      || currentRequest.get('signerPublicId') !== request.get('signerPublicId')
      || currentRequest.get('signerUid') !== preview.get('uid')
      || currentRequest.get('bundleSha256') !== request.get('bundleSha256'))
      throw fail('DP_PAYSLIP_SIGNATURE_PROVIDER_CONFLICT', 'Decisão final mudou.');
    if (document.exists && (document.get('contentHash') !== sha256 || document.get('storagePath') !== path))
      throw fail('DP_PAYSLIP_SIGNED_DOCUMENT_CONFLICT', 'Arquivo assinado diverge da intenção anterior.');
    if (!document.exists) tx.create(documentRef, { workspaceId: preview.get('workspaceId'), employeeId: preview.get('employeeId'),
      payrollPreviewId: preview.id, payrollPreviewHash: preview.get('previewHash'),
      signatureRequestId: request.id, providerDocumentId: input.providerDocumentId,
      systemTemplateId: 'system-dp-person-payroll-bundle', systemTemplateVersion: 1,
      documentTypeCode: 'TIME_CLOSING_PACKAGE', category: 'remuneration', accessLevel: 'confidential',
      accessPolicyId: 'HR_FINANCE', folderCode: 'REMUNERATION', caseId: `month-${preview.get('competence')}`,
      destinationTrail: [String(preview.get('competence')).slice(0, 4), String(preview.get('competence')).slice(5, 7)],
      status: 'pending_storage', mimeType: 'application/pdf', size: bytes.length, contentHash: sha256,
      storagePath: path, signedAt: input.at, subjectKeys: preview.get('subjectKeys'),
      signerKeys: [`main.users:${request.get('signerUid')}`], actorKeys: [], createdAt: input.at });
  });
  await deps.storage.save(path, bytes, 'application/pdf');
  await deps.hrDb.runTransaction(async (tx) => {
    const [fresh, document, currentRequest, event] = await Promise.all([tx.get(previewRef), tx.get(documentRef),
      tx.get(requestRef),
      tx.get(deps.hrDb.collection('dp_payrollSignatureEvents').doc(input.eventId))]);
    if (fresh.get('signatureStatus') !== 'sent' || currentRequest.get('providerDocumentId') !== input.providerDocumentId
      || currentRequest.get('signerPublicId') !== request.get('signerPublicId')
      || currentRequest.get('bundleSha256') !== request.get('bundleSha256')
      || document.get('contentHash') !== sha256
      || document.get('storagePath') !== path) throw fail('DP_PAYSLIP_SIGNATURE_PROVIDER_CONFLICT', 'Arquivo mudou durante o arquivamento.');
    if (event.exists && fresh.get('signatureStatus') === 'signed') return;
    tx.update(documentRef, { status: 'validated', validatedAt: input.at });
    tx.update(requestRef, { status: 'signed', signedAt: input.at, signedDocumentId: documentId,
      verificationStatus: 'verified', verifiedOriginalHash: request.get('bundleSha256'),
      verifiedSignedHash: sha256, updatedAt: input.at });
    tx.update(previewRef, { signatureStatus: 'signed', noticePending: !fresh.get('supersededBy') && fresh.get('conversationStatus') === 'awaiting_employee',
      signedAt: input.at, signedDocumentId: documentId, updatedAt: input.at });
    if (!event.exists) tx.create(deps.hrDb.collection('dp_payrollSignatureEvents').doc(input.eventId), {
      workspaceId: preview.get('workspaceId'), previewId: preview.id, action: 'signed_archived', at: input.at,
      providerDocumentId: input.providerDocumentId, signedDocumentId: documentId, signedHash: sha256,
      subjectKeys: preview.get('subjectKeys'), signerKeys: [`main.users:${request.get('signerUid')}`], actorKeys: [] });
  });
  return { status: 'signed' as const, documentId };
}
