import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { adminApp, authAdmin, dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { createInitialVacationWorkflow } = await import('../../src/lib/dp-vacation-workflow.ts');
const route = await import('../../src/app/api/dp/vacations/[vacationId]/route.ts');
const receiptRoute = await import('../../src/app/api/dp/vacations/[vacationId]/receipt-documents/route.ts');
const receiptAssetRoute = await import('../../src/app/api/dp/vacations/[vacationId]/receipt-documents/[documentId]/route.ts');
const portalRoute = await import('../../src/app/api/hr/vacation-accountant/[token]/route.ts');
const { requireUser } = await import('../../src/lib/auth-server.ts');
const { sendEmail } = await import('../../src/lib/email/resend.ts');
const { uploadDpVacationReceipt } = await import('../../src/features/hr/vacations/server.ts');
const prefix = 'vacation-documents-security';
const password = 'synthetic-vacation-password';
const people = ['allowed', 'denied', 'outside'];
const documentId = `receipt_${'a'.repeat(32)}`;

async function token(person) {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  assert.match(host ?? '', /^(127\.0\.0\.1|localhost):\d+$/);
  const response = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${prefix}-${person}@example.test`, password, returnSecureToken: true }),
  });
  assert.equal(response.ok, true);
  return (await response.json()).idToken;
}
function request(method, id, bearer, body) {
  return new NextRequest(`http://localhost/api/dp/vacations/${id}`, {
    method, headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const context = (id) => ({ params: Promise.resolve({ vacationId: id }) });

test('API de férias preserva histórico e bloqueia gravações sem permissão ou unidade', async (t) => {
  const vacationId = `${prefix}-review`;
  const deleteId = `${prefix}-delete`;
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const targetId = `${prefix}-employee`;
  t.after(async () => {
    await Promise.all(people.map((person) => authAdmin.deleteUser(`${prefix}-${person}`).catch(() => undefined)));
    const events = await dbAdmin.collection('dp_vacationEvents').where('vacationId', 'in', [vacationId, deleteId]).limit(30).get();
    await Promise.all(events.docs.map((doc) => doc.ref.delete()));
    await Promise.all([vacationRef.collection('receiptVersions').doc(documentId).delete(), vacationRef.delete(),
      dbAdmin.collection('dp_vacations').doc(deleteId).delete(), dbAdmin.collection('users').doc(targetId).delete(),
      ...people.flatMap((person) => [dbAdmin.collection('users').doc(`${prefix}-${person}`).delete(), dbAdmin.collection('profiles').doc(`${prefix}-${person}`).delete()])]);
  });
  for (const person of people) {
    const uid = `${prefix}-${person}`;
    await authAdmin.createUser({ uid, email: `${uid}@example.test`, password });
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await dbAdmin.collection('profiles').doc(uid).set({ permissions: { dp: { vacation: { approve: person !== 'denied', request: true } } } });
    await dbAdmin.collection('users').doc(uid).set({ username: person, email: `${uid}@example.test`, profileId: uid,
      isActive: true, sessionVersion: 0, profileCompliance: { status: 'complete', policyVersion: 1 },
      unitAccessScope: 'selected', unitAccessUnitIds: [person === 'outside' ? `${prefix}-other` : `${prefix}-unit`] });
  }
  await dbAdmin.collection('users').doc(targetId).set({ username: 'Synthetic employee', unitId: `${prefix}-unit` });
  const workflow = createInitialVacationWorkflow({ status: 'APPROVED', startDate: '2026-11-01', endDate: '2026-11-15',
    asOfDate: '2026-09-01', now: '2026-09-01T12:00:00Z', actorId: `${prefix}-allowed` });
  workflow.receipt = { ...workflow.receipt, status: 'review_pending', documents: [{ id: documentId,
    fileName: 'support.pdf', mimeType: 'application/pdf', storagePath: 'synthetic/immutable.pdf', hashSha256: 'a'.repeat(64),
    size: 100, uploadedAt: '2026-09-01T12:00:00Z', uploadedBy: 'external:accountant', correctionRound: 0, status: 'review_pending' }] };
  const record = { userId: targetId, cycleId: '2025-2026', recordType: 'gozo', status: 'PLANNED', workflow };
  await vacationRef.set(record);
  await dbAdmin.collection('dp_vacations').doc(deleteId).set(record);
  const [allowed, denied, outside] = await Promise.all(people.map(token));
  const command = { action: 'discard_receipt_document', documentId, reason: 'Documento de outra pessoa', discardedBy: 'forged-client' };
  for (const [bearer, status] of [[null, 401], [denied, 403], [outside, 403]]) {
    assert.equal((await route.PATCH(request('PATCH', vacationId, bearer, command), context(vacationId))).status, status);
    assert.equal((await route.DELETE(request('DELETE', deleteId, bearer), context(deleteId))).status, status);
    assert.deepEqual((await vacationRef.get()).data(), record);
    assert.equal((await vacationRef.collection('receiptVersions').doc(documentId).get()).exists, false);
    assert.equal((await dbAdmin.collection('dp_vacations').doc(deleteId).get()).exists, true);
  }
  async function upload(bearer, name, content = '%PDF-1.4 synthetic test', field = 'file') {
    const data = new FormData();
    data.append(field, new File([content], name, { type: 'application/pdf' }));
    return receiptRoute.POST(new NextRequest(`http://localhost/api/dp/vacations/${vacationId}/receipt-documents`, {
      method: 'POST', headers: bearer ? { Authorization: `Bearer ${bearer}` } : {}, body: data,
    }), context(vacationId));
  }
  for (const [bearer, status] of [[null, 401], [denied, 403], [outside, 403]]) {
    assert.equal((await upload(bearer, 'recibo.pdf')).status, status);
  }
  assert.equal((await upload(allowed, 'recibo.pdf')).status, 409);
  assert.equal((await upload(allowed, 'recibo.pdf', 'arquivo inválido')).status, 400);
  assert.equal((await upload(allowed, 'recibo.pdf', '%PDF-1.4', 'actorId')).status, 400);
  assert.deepEqual((await vacationRef.get()).data(), record);

  const invalid = await route.PATCH(request('PATCH', vacationId, allowed, { ...command, reason: ' ' }), context(vacationId));
  assert.equal(invalid.status, 400);
  assert.deepEqual((await vacationRef.get()).data(), record);
  const response = await route.PATCH(request('PATCH', vacationId, allowed, command), context(vacationId));
  assert.equal(response.status, 200, await response.text());
  const stored = (await vacationRef.get()).get('workflow.receipt.documents')[0];
  const version = (await vacationRef.collection('receiptVersions').doc(documentId).get()).data();
  assert.equal(stored.status, 'discarded');
  assert.equal(stored.discardReason, command.reason);
  assert.equal(stored.discardedBy, `${prefix}-allowed`);
  assert.equal(stored.storagePath, 'synthetic/immutable.pdf');
  assert.equal(stored.hashSha256, 'a'.repeat(64));
  assert.deepEqual(version, { status: 'discarded', discardReason: stored.discardReason, discardedAt: stored.discardedAt, discardedBy: stored.discardedBy });
  const events = await dbAdmin.collection('dp_vacationEvents').where('vacationId', '==', vacationId).limit(10).get();
  assert.equal(events.size, 1);
  assert.equal(events.docs[0].get('data.reason'), command.reason);
  assert.equal(events.docs[0].get('actorId'), `${prefix}-allowed`);
  assert.equal((await route.PATCH(request('PATCH', vacationId, allowed, command), context(vacationId))).status, 409);
  assert.equal((await dbAdmin.collection('dp_vacationEvents').where('vacationId', '==', vacationId).limit(10).get()).size, 1);
  assert.equal((await route.DELETE(request('DELETE', deleteId, allowed), context(deleteId))).status, 204);
  assert.equal((await dbAdmin.collection('dp_vacations').doc(deleteId).get()).exists, false);

  const storageEmulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? process.env.STORAGE_EMULATOR_HOST;
  await t.test('anexo autenticado e portal preservam versões e autoria', { skip: !storageEmulator }, async () => {
    assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? process.env.STORAGE_EMULATOR_HOST ?? '', /^(?:http:\/\/)?(?:127\.0\.0\.1|localhost):\d+$/);
    assert.equal(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET, 'demo-coala-repository.appspot.com');
    assert.ok(!process.env.OPENAI_API_KEY, 'A triagem do teste não deve acessar um provedor externo.');
    const bucket = getStorage(adminApp).bucket('demo-coala-repository.appspot.com');
    const dpPdf = '%PDF-1.4 synthetic receipt';
    const secondDpPdf = '%PDF-1.4 independent synthetic receipt';
    const portalPdf = '%PDF-1.4 second synthetic receipt';
    const digest = (data) => createHash('sha256').update(data).digest('hex');
    const dpId = `receipt_${digest(`dp_operator:${digest(dpPdf)}`).slice(0, 32)}`;
    const secondDpId = `receipt_${digest(`dp_operator:${digest(secondDpPdf)}`).slice(0, 32)}`;
    const portalId = `receipt_${digest(portalPdf).slice(0, 32)}`;
    const sameBytesPortalId = `receipt_${digest(dpPdf).slice(0, 32)}`;
    const prefixPath = `hr/vacations/${vacationId}/receipt/original/`;
    t.after(async () => {
      const [files] = await bucket.getFiles({ prefix: prefixPath });
      await Promise.all([
        ...[dpId, secondDpId, portalId, sameBytesPortalId].map((id) => vacationRef.collection('receiptVersions').doc(id).delete()),
        ...files.map((file) => file.delete({ ignoreNotFound: true })),
      ]);
    });
    const unlinkedPath = `${prefixPath}${dpId}.pdf`;
    await bucket.file(unlinkedPath).save(dpPdf, { resumable: false });
    const portalToken = 'synthetic-accountant-token-for-emulator';
    const signedWorkflow = {
      ...createInitialVacationWorkflow({ status: 'APPROVED', startDate: '2026-11-01', endDate: '2026-11-15',
        asOfDate: '2026-09-01', now: '2026-09-01T12:00:00Z', actorId: `${prefix}-allowed` }),
      currentStage: 'accountant',
      notice: { ...workflow.notice, status: 'signed', signedStoragePath: 'synthetic/signed.pdf', signedHashSha256: 'b'.repeat(64) },
      accountant: { ...workflow.accountant, status: 'failed', tokenHash: digest(portalToken),
        tokenExpiresAt: new Date(Date.now() + 60_000).toISOString() },
    };
    const { recordType: _legacyMissingType, ...legacyRecord } = record;
    await vacationRef.set({ ...legacyRecord, status: 'APPROVED', workflow: signedWorkflow });
    const actor = await requireUser(request('GET', vacationId, allowed));
    const actorRef = dbAdmin.collection('users').doc(`${prefix}-allowed`);
    await actorRef.update({ unitAccessScope: FieldValue.delete(), unitAccessUnitIds: FieldValue.delete() });
    await assert.rejects(uploadDpVacationReceipt(actor, vacationId, new File([dpPdf], 'recibo.pdf', {
      type: 'application/pdf',
    })), (error) => error.httpStatus === 403);
    await actorRef.update({ unitAccessScope: 'selected', unitAccessUnitIds: [`${prefix}-unit`] });
    const results = await Promise.all([
      upload(allowed, 'recibo.pdf', dpPdf), upload(allowed, 'recibo.pdf', dpPdf), upload(allowed, 'recibo-adicional.pdf', secondDpPdf),
    ]);
    assert.deepEqual(results.map((response) => response.status).sort(), [201, 201, 409]);
    const afterUpload = (await vacationRef.get()).get('workflow');
    assert.equal(afterUpload.receipt.status, 'review_pending');
    assert.equal(afterUpload.receipt.documents.length, 2);
    assert.ok(afterUpload.receipt.documents.every((document) => document.uploadedBy === `${prefix}-allowed`
      && document.status === 'review_pending' && !document.analysis));
    assert.equal(afterUpload.accountant.status, 'failed');
    assert.equal(afterUpload.accountant.tokenHash, digest(portalToken));
    assert.equal(afterUpload.accountant.sentAt ?? null, null);
    assert.equal(afterUpload.payment.status, 'not_started');
    assert.equal(afterUpload.receipt.selectedDocumentId, null);
    assert.equal((await vacationRef.collection('receiptVersions').doc(dpId).get()).get('source'), 'dp_operator');
    const storedPath = afterUpload.receipt.documents.find((document) => document.id === dpId).storagePath;
    assert.notEqual(storedPath, unlinkedPath);
    const [originalPdf] = await bucket.file(storedPath).download();
    assert.equal(originalPdf.toString(), dpPdf);
    const readReceipt = (bearer) => receiptAssetRoute.GET(new NextRequest(`http://localhost/api/dp/vacations/${vacationId}/receipt-documents/${dpId}`, {
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
    }), { params: Promise.resolve({ vacationId, documentId: dpId }) });
    assert.equal((await readReceipt(null)).status, 401);
    assert.equal((await readReceipt(outside)).status, 403);
    const authorizedRead = await readReceipt(allowed);
    assert.equal(authorizedRead.status, 200, await authorizedRead.clone().text());
    assert.equal(authorizedRead.headers.get('X-Content-SHA256'), digest(dpPdf));
    assert.equal(await authorizedRead.text(), dpPdf);
    await vacationRef.update({ workspaceId: 'second-workspace-demo' });
    assert.equal((await readReceipt(allowed)).status, 404);
    await vacationRef.update({ workspaceId: FieldValue.delete() });
    const dpEvents = await dbAdmin.collection('dp_vacationEvents').where('vacationId', '==', vacationId).limit(20).get();
    const uploadEvents = dpEvents.docs.filter(doc => doc.get('type') === 'VACATION_RECEIPT_FILES_UPLOADED');
    assert.equal(uploadEvents.length, 2);
    assert.equal(uploadEvents[0].get('actorId'), `${prefix}-allowed`);
    assert.equal(uploadEvents[0].get('data.source'), 'dp_operator');

    const postPortal = (contents = portalPdf, name = 'recibo-contabilidade.pdf') => {
      const portalForm = new FormData();
      portalForm.append('file', new File([contents], name, { type: 'application/pdf' }));
      return portalRoute.POST(new NextRequest(`http://localhost/api/hr/vacation-accountant/${portalToken}`, {
        method: 'POST', body: portalForm,
      }), { params: Promise.resolve({ token: portalToken }) });
    };
    const getPortal = () => portalRoute.GET(new NextRequest(`http://localhost/api/hr/vacation-accountant/${portalToken}`), {
      params: Promise.resolve({ token: portalToken }),
    });
    assert.equal((await getPortal()).status, 404);
    assert.equal((await postPortal()).status, 404);
    await vacationRef.update({ 'workflow.accountant.status': 'sending' });
    assert.equal((await getPortal()).status, 404);
    await vacationRef.update({ 'workflow.accountant.status': 'correction_requested' });
    assert.equal((await getPortal()).status, 404);
    assert.equal((await postPortal()).status, 404);
    await vacationRef.update({ 'workflow.accountant': { ...signedWorkflow.accountant, status: 'sent' } });
    const fromPortal = await postPortal();
    assert.equal(fromPortal.status, 201, await fromPortal.text());
    assert.equal((await vacationRef.collection('receiptVersions').doc(portalId).get()).get('uploadedBy'), 'external:accountant');
    assert.equal((await vacationRef.get()).get('workflow.receipt.documents').length, 3);
    const portal = await getPortal();
    assert.equal(portal.status, 200);
    const { process: portalProcess } = await portal.json();
    assert.equal(portalProcess.uploadedCount, 1);
    assert.deepEqual(portalProcess.uploadedFiles.map((file) => file.fileName), ['recibo-contabilidade.pdf']);
    const independentPortalUpload = await postPortal(dpPdf, 'recibo-tambem-recebido-pelo-dp.pdf');
    assert.equal(independentPortalUpload.status, 201, await independentPortalUpload.text());
    assert.equal((await postPortal(dpPdf)).status, 409);

    await vacationRef.update({ 'workflow.accountant': signedWorkflow.accountant });
    for (const document of [dpId, secondDpId, portalId, sameBytesPortalId]) {
      const discarded = await route.PATCH(request('PATCH', vacationId, allowed, {
        action: 'discard_receipt_document', documentId: document, reason: 'Arquivo sintético descartado.',
      }), context(vacationId));
      assert.equal(discarded.status, 200, await discarded.text());
    }
    const afterDiscard = (await vacationRef.get()).get('workflow');
    assert.equal(afterDiscard.accountant.status, 'failed');
    assert.ok(afterDiscard.receipt.documents.every((document) => document.status === 'discarded'));

    const communicationId = `vacation_accountant_${vacationId}_1`;
    const communication = hrDbAdmin.collection('emailCommunications').doc(communicationId);
    t.after(() => communication.delete());
    const acceptedAt = '2026-10-28T12:00:00Z';
    const recipient = 'accounting@example.test';
    const sendAccountant = () => route.PATCH(request('PATCH', vacationId, allowed, { action: 'send_accountant' }), context(vacationId));
    await vacationRef.update({
      'workflow.accountant': { ...signedWorkflow.accountant, status: 'sending', correctionRound: 1, communicationId,
        recipientEmail: recipient, emailStatus: 'pending' },
      'workflow.receipt.status': 'correction_requested',
      'workflow.receipt.correctionReason': 'Razão sintética.',
    });
    await communication.set({ status: 'pending' });
    assert.equal((await sendAccountant()).status, 409);
    assert.equal((await vacationRef.get()).get('workflow.accountant.status'), 'sending');
    const accepted = { vacationId, recipient, status: 'accepted', providerId: 'synthetic-provider-id', acceptedAt };
    await communication.set({ ...accepted, attemptHash: digest('other-attempt') });
    assert.equal((await sendAccountant()).status, 409);
    assert.equal((await vacationRef.get()).get('workflow.accountant.status'), 'sending');
    await communication.set({ ...accepted, recipient: null, attemptHash: digest(portalToken) });
    await vacationRef.update({ 'workflow.accountant.recipientEmail': null });
    assert.equal((await sendAccountant()).status, 409);
    await vacationRef.update({ 'workflow.accountant.recipientEmail': recipient });
    await communication.set({ ...accepted, attemptHash: digest(portalToken) });
    const recovered = await sendAccountant();
    assert.equal(recovered.status, 200, await recovered.clone().text());
    assert.equal((await recovered.json()).vacation.idempotent, true);
    const restored = (await vacationRef.get()).get('workflow');
    assert.equal(restored.accountant.status, 'sent');
    assert.equal(restored.accountant.correctionRound, 1);
    assert.equal(restored.accountant.sentAt, acceptedAt);
    assert.equal(restored.accountant.tokenHash, digest(portalToken));
    assert.equal(restored.receipt.status, 'correction_requested');
    assert.deepEqual(restored.receipt.documents, afterDiscard.receipt.documents);
    const again = await sendAccountant();
    assert.equal(again.status, 200);
    const sentEvents = await dbAdmin.collection('dp_vacationEvents').where('vacationId', '==', vacationId).get();
    assert.equal(sentEvents.docs.filter((event) => event.get('type') === 'VACATION_RECEIPT_CORRECTION_SENT').length, 1);

    await vacationRef.update({ 'workflow.accountant.status': 'sending' });
    await communication.set({ vacationId, recipient, status: 'failed', definitivelyFailed: true, attemptHash: digest(portalToken) });
    const confirmedFailure = await sendAccountant();
    assert.equal(confirmedFailure.status, 200);
    assert.equal((await confirmedFailure.json()).vacation.sent, false);
    assert.equal((await vacationRef.get()).get('workflow.accountant.status'), 'failed');

    assert.equal(process.env.RESEND_API_KEY, undefined);
    let started = false;
    await assert.rejects(sendEmail({ to: recipient, subject: 'Teste de configuração', html: '<p>Teste</p>',
      onRequestStart: () => { started = true; } }), /RESEND_API_KEY/);
    assert.equal(started, false);
    process.env.RESEND_API_KEY = 'synthetic\nmalformed';
    try {
      await assert.rejects(sendEmail({ to: recipient, subject: 'Teste de configuração', html: '<p>Teste</p>',
        onRequestStart: () => { started = true; } }), TypeError);
      assert.equal(started, false);
    } finally {
      delete process.env.RESEND_API_KEY;
    }
  });
});
