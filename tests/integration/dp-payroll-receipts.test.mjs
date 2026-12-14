import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { competenceDocument } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { payrollCycleId } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
const { payrollContactId } = await import('../../src/features/dp/payroll-cycle/contact.server.ts');
const { ingestPayrollInbound, payrollInboundRecipient } = await import('../../src/features/dp/payroll-cycle/inbound.server.ts');
const trustedInbound = (input, deps = {}) => ingestPayrollInbound(input,
  { sentMessageId: async (id) => {
    if (id === 'resend-demo') return '<regional-root@example.test>';
    if (id === 'receipt-correction-demo') return '<receipt-correction@example.test>';
    throw new Error(`Provider ID não pertence ao ensaio: ${id}`);
  }, ...deps });
const { analyzeReceiptPage, listRegionalReceipts, readReceiptReview, readReceiptVisualPage, reviewReceipt } = await import('../../src/features/dp/payroll-cycle/receipts.server.ts');
const { previewReceiptCorrections, sendReceiptCorrections } = await import('../../src/features/dp/payroll-cycle/receipt-corrections.server.ts');

const digest = (value) => createHash('sha256').update(value).digest('hex');
const printed = (cnpj, registration) => ({ employerCnpj: cnpj, registration, printedName: 'Pessoa de teste', printedCompetence: '2026-11', ambiguous: false,
  continuesOnNextPage: false, lines: [{ code: '001', description: 'Salário', side: 'earning', reference: '30 dias', amountCents: 180000, unreadable: false }],
  bases: [{ label: 'INSS', amountCents: 180000 }], totals: [
    { label: 'Bruto', amountCents: 180000 }, { label: 'Descontos', amountCents: 0 }, { label: 'Líquido', amountCents: 180000 },
  ], warnings: [] });

test('webhook recebe recibo no ciclo aprovado, vincula titular exato, isola e bloqueia página compartilhada', async (t) => {
  const workspaceId = `receipt-${randomUUID().slice(0, 8)}`, competence = '2026-11', unitId = `${workspaceId}-unit`;
  const organizationKey = `unit:${unitId}`, cycleId = payrollCycleId(workspaceId, competence, organizationKey, 1);
  const uid = `${workspaceId}-uid`, employeeId = `${workspaceId}-employee`, actorUid = `${workspaceId}-operator`;
  const cnpj = '12345678000190', registration = `${workspaceId}-cont`, accountantId = `${workspaceId}-accountant`;
  const statementId = digest(`${cycleId}:statement`), statementHash = 'b'.repeat(64);
  const bindingId = digest(JSON.stringify([workspaceId, competence, cnpj, registration]));
  const headId = digest(JSON.stringify([workspaceId, uid])), historyId = `${headId}_r1`;
  const reviewId = digest(`${statementId}:${uid}`), statementEntryId = digest(`${statementId}:entry`);
  const receiptId = digest(JSON.stringify([cycleId, uid]));
  const address = `folha+${'A'.repeat(43)}@example.test`, tokenHash = digest('A'.repeat(43));
  const cycleRef = hrDbAdmin.collection('dp_payrollCycles').doc(cycleId);
  const closureRef = competenceDocument(hrDbAdmin, workspaceId, competence);
  const storage = new Map(), created = [];
  const track = (ref) => { created.push(ref); return ref; };
  const oldInbound = process.env.PAYROLL_INBOUND_ADDRESS;
  process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
  t.after(async () => {
    await Promise.all(created.reverse().map((ref) => ref.delete().catch(() => undefined)));
    if (oldInbound === undefined) delete process.env.PAYROLL_INBOUND_ADDRESS; else process.env.PAYROLL_INBOUND_ADDRESS = oldInbound;
  });
  const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, viewAs: null,
    userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true, reviewReceipts: true, sendCorrections: true } } } };
  await Promise.all([
    track(dbAdmin.collection('dp_units').doc(unitId)).set({ workspaceId, name: 'Demo' }),
    track(dbAdmin.collection('users').doc(uid)).set({ workspaceId, hrEmployeeId: employeeId, username: 'Pessoa demonstrativa' }),
    track(hrDbAdmin.collection('employees').doc(employeeId)).set({ auth_uid: uid }),
    track(dbAdmin.collection('dp_employmentReferenceHeads').doc(headId)).set({ historyId, revision: 1 }),
    track(dbAdmin.collection('dp_employmentReferenceHistories').doc(historyId)).set({ workspaceId, userId: uid, historyId, revision: 1,
      periods: [{ validFrom: '2026-11-17', employmentRelationshipType: 'clt', employerUnitId: unitId,
        unitId, unitIds: [unitId], jobFunctionIds: [], sourceDocumentId: 'source', sourceReason: 'Demo historical source',
        jobRoleName: null, jobFunctionNames: [], employer: { unitId, unitName: 'Fiscal', address: 'Address', cnpj,
          identityStatus: 'catalog_identifiers_consistent_unverified' } }] }),
    track(closureRef).set({ workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: 1,
      manifestHash: 'manifest', unitIds: [unitId], peopleCount: 1, frozenDays: { [uid]: '1'.repeat(30) } } },
      completions: { [uid]: { version: 1, parts: { [organizationKey]: 1 } } } }),
    track(closureRef.collection('versions').doc('1')).set({ workspaceId, competence, organizationKey, status: 'closed', manifestHash: 'manifest' }),
    track(closureRef.collection('versions').doc('1').collection('people').doc(uid)).set({ uid }),
    track(cycleRef).set({ id: cycleId, workspaceId, competence, organizationKey, closureVersion: 1, closureManifestHash: 'manifest',
      unitIds: [unitId], personCount: 1, subjectKeys: [`main.users:${uid}`], status: 'awaiting_receipts', micro: 'awaiting_receipts',
      revision: 4, approvedStatementVersionId: statementId, approvedStatementHash: statementHash,
      latestStatementVersionId: statementId,
      sendState: { inboundTokenHash: tokenHash, inboundRecipient: address.toLowerCase(), recipientHash: digest('contador@example.test'),
        providerId: 'resend-demo', sentAt: '2026-12-01T12:00:00.000Z' } }),
    track(hrDbAdmin.collection('dp_payrollStatementVersions').doc(statementId)).set({ workspaceId, cycleId,
      statementHash, status: 'approved' }),
    track(hrDbAdmin.collection('dp_payrollIdentityBindings').doc(bindingId)).set({ workspaceId, competence, employerCnpj: cnpj,
      accountantRegistration: registration, uid, employeeId, version: 1, statementVersionId: statementId, statementHash,
      employmentHistoryId: historyId, employmentRevision: 1 }),
    track(hrDbAdmin.collection('dp_payrollStatementEntries').doc(statementEntryId)).set({ versionId: statementId,
      analysisHash: 'analysis', printed: printed(cnpj, registration) }),
    track(hrDbAdmin.collection('dp_payrollStatementPeople').doc(reviewId)).set({ workspaceId, versionId: statementId,
      uid, employeeId, entryId: statementEntryId, bindingId, bindingVersion: 1, statementHash,
      analysisHash: 'analysis', status: 'confirmed' }),
    track(hrDbAdmin.collection('dp_payrollContacts').doc(payrollContactId(workspaceId, organizationKey))).set({ workspaceId, version: 1,
      accountantEntityId: accountantId }),
  ]);
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText(`Competencia 11/2026 Matricula ${registration} Salario 1.800,00`, { x: 40, y: 700, font, size: 12 });
  const bytes = Buffer.from(await pdf.save()), receiptHash = digest(bytes);
  const inbound = payrollInboundRecipient([address]); assert.ok(inbound);
  const incoming = { eventId: 'event-1', emailId: `${workspaceId}-email-1`, eventAt: new Date().toISOString(), apiKey: 'demo',
    recipient: inbound, received: { from: 'Contador <contador@example.test>', subject: 'Re: Fechamento',
      message_id: '<receipt-v1@example.test>', authentication: { dmarc: 'pass' },
      headers: { 'in-reply-to': '<regional-root@example.test>' },
      attachments: [{ id: 'attachment-1', content_type: 'application/pdf', size: bytes.length }] } };
  const archive = async ({ beforeStorageWrite }) => {
    const path = `hr/payroll/demo/${workspaceId}.pdf`;
    await beforeStorageWrite(path, receiptHash);
    storage.set(path, bytes);
    return { archiveStatus: 'stored', sha256: receiptHash, storagePath: path, size: bytes.length, pageCount: 1 };
  };
  const received = await trustedInbound(incoming, { archive, resolveContact: async () => ({ email: 'contador@example.test' }) });
  assert.equal(received.kind, 'receipt'); assert.equal(received.version, 1);
  assert.equal((await trustedInbound(incoming, { resolveContact: async () => ({ email: 'contador@example.test' }) })).duplicate, true);
  const versionId = String((await cycleRef.get()).get('latestReceiptVersionId'));
  const sourceRef = track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${versionId}`));
  const versionRef = track(hrDbAdmin.collection('dp_payrollReceiptVersions').doc(versionId));
  assert.deepEqual((await sourceRef.get()).get('subjectKeys'), [], 'origem sem titular fica restrita');
  let storageAttempts = 0;
  const { createCanvas } = await import('@napi-rs/canvas');
  const visualPng = createCanvas(20, 20).toBuffer('image/png');
  const reviewDeps = { readFile: async (path) => storage.get(path), suggest: async () => ({ schemaVersion: 2, pageNumber: 1,
    people: [printed(cnpj, registration)], warnings: [] }),
    renderImage: async () => visualPng,
    saveFile: async (path, content) => {
      const doc = await hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${receiptId}-${versionId}`).get();
      assert.equal(doc.get('status'), 'pending_storage'); assert.equal(doc.get('accessPolicyId'), 'ADMIN_ONLY');
      storageAttempts += 1;
      if (storageAttempts === 1) throw new Error('Demo Storage interruption');
      storage.set(path, content);
    } };
  await assert.rejects(analyzeReceiptPage(actor, { cycleId, version: 1, page: 1 }, { ...reviewDeps,
    suggest: async () => ({ schemaVersion: 2, pageNumber: 1,
      people: [{ ...printed(cnpj, registration), printedCompetence: '2026-10' }], warnings: [] }) }),
  { code: 'DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN' });
  const analyzed = await analyzeReceiptPage(actor, { cycleId, version: 1, page: 1 }, reviewDeps);
  assert.equal(analyzed.status, 'matched');
  const pageRef = track(hrDbAdmin.collection('dp_payrollReceiptPages').doc(analyzed.pageId));
  const ownerRef = track(hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId));
  const derivativeRef = track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${receiptId}-${versionId}`));
  const info = await readReceiptReview(actor, { cycleId, version: 1, page: 1 });
  const visual = await readReceiptVisualPage(actor, { cycleId, version: 1, page: 1 }, reviewDeps);
  assert.equal(visual.visualHash, info.visualHash);
  const review = { cycleId, version: 1, page: 1, receiptHash, pageTextHash: info.pageTextHash,
    visualHash: visual.visualHash, analysisHash: info.analysisHash, uid, employeeId,
    attestedSinglePersonPage: true, attestedPrintedValues: true, attestedPrintedCompetence: competence, operationId: randomUUID() };
  await assert.rejects(reviewReceipt(actor, { ...review, attestedPrintedValues: false }, reviewDeps),
    /attestedPrintedValues/);
  await assert.rejects(reviewReceipt(actor, { ...review, attestedPrintedCompetence: '2026-10' }, reviewDeps),
    { code: 'DP_PAYROLL_VISUAL_COMPETENCE_MISMATCH' });
  await assert.rejects(reviewReceipt(actor, { ...review, visualHash: '0'.repeat(64) }, reviewDeps),
    { code: 'DP_PAYROLL_RECEIPT_VISUAL_CHANGED' });
  await assert.rejects(reviewReceipt({ ...actor, permissions: { dp: { view: true, payroll: { view: true, reviewReceipts: false } } } }, review, reviewDeps),
    { code: 'DP_PAYROLL_PERMISSION_DENIED' });
  await assert.rejects(reviewReceipt(actor, { ...review, uid: `${uid}-other` }, reviewDeps), { code: 'DP_PAYROLL_RECEIPT_STALE' });
  await assert.rejects(reviewReceipt(actor, review, reviewDeps), /Demo Storage interruption/);
  assert.equal((await ownerRef.get()).get('status'), 'isolating');
  assert.equal((await reviewReceipt(actor, review, reviewDeps)).status, 'approved');
  assert.equal((await reviewReceipt(actor, review, reviewDeps)).replayed, true);
  assert.equal(storageAttempts, 2, 'replay após Storage não regrava');
  assert.equal((await ownerRef.get()).get('status'), 'approved');
  assert.equal((await ownerRef.get()).get('fiscalEmployerUnitId'), null,
    'vínculo legado não inventa unidade fiscal ausente');
  assert.equal((await derivativeRef.get()).get('status'), 'stored');
  track(hrDbAdmin.collection('dp_payrollReceiptEvents').doc(`${receiptId}_${versionId}`));
  // Divergent v2 gets a human correction in the RFC receipt thread; v3 can be reviewed without reopening the statement.
  const divergentIncoming = { ...incoming, eventId: 'event-divergent', emailId: `${workspaceId}-email-divergent`,
    received: { ...incoming.received, message_id: '<receipt-v2@example.test>' } };
  await trustedInbound(divergentIncoming, { archive, resolveContact: async () => ({ email: 'contador@example.test' }) });
  const divergentVersionId = String((await cycleRef.get()).get('latestReceiptVersionId'));
  track(hrDbAdmin.collection('dp_payrollReceiptVersions').doc(divergentVersionId));
  track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${divergentVersionId}`));
  const divergentPrinted = printed(cnpj, registration);
  divergentPrinted.lines[0].amountCents = 170000;
  divergentPrinted.totals[0].amountCents = 170000;
  divergentPrinted.totals[2].amountCents = 170000;
  const divergent = await analyzeReceiptPage(actor, { cycleId, version: 2, page: 1 }, { ...reviewDeps,
    suggest: async () => ({ schemaVersion: 2, pageNumber: 1, people: [divergentPrinted], warnings: [] }) });
  assert.equal(divergent.status, 'divergent');
  track(hrDbAdmin.collection('dp_payrollReceiptPages').doc(divergent.pageId));
  const preview = await previewReceiptCorrections(actor, { cycleId, version: 2, receiptHash, pageIds: [divergent.pageId] },
    { resolveContact: async () => ({ email: 'contador@example.test' }) });
  assert.equal(preview.items[0].uid, uid);
  assert.equal(preview.items[0].status, 'divergent');
  assert.ok(preview.items[0].differences.length > 0);
  const correction = { cycleId, version: 2, receiptHash, pageIds: [divergent.pageId],
    expectedRevision: preview.expectedRevision, confirmed: true,
    message: 'Favor corrigir a rubrica salarial deste recibo individual e reenviar o arquivo.', operationId: randomUUID() };
  const sentCorrections = [];
  const correctionDeps = { resolveContact: async () => ({ email: 'contador@example.test' }),
    send: async (message) => { sentCorrections.push(message); return { id: 'receipt-correction-demo' }; } };
  await assert.rejects(sendReceiptCorrections({ ...actor, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['other'] } },
    correction, correctionDeps));
  await assert.rejects(sendReceiptCorrections(actor, { ...correction, receiptHash: '0'.repeat(64) }, correctionDeps),
    { code: 'DP_PAYROLL_RECEIPT_CORRECTION_SOURCE' });
  await assert.rejects(sendReceiptCorrections(actor, { ...correction, pageIds: ['0'.repeat(64)] }, correctionDeps),
    { code: 'DP_PAYROLL_RECEIPT_CORRECTION_PAGE' });
  await assert.rejects(sendReceiptCorrections(actor, { ...correction, expectedRevision: preview.expectedRevision - 1 }, correctionDeps),
    { code: 'DP_PAYROLL_RECEIPT_CORRECTION_CAS' });
  assert.equal((await sendReceiptCorrections(actor, correction, correctionDeps)).status, 'sent');
  assert.equal((await sendReceiptCorrections(actor, correction, correctionDeps)).replayed, true);
  assert.equal(sentCorrections.length, 1);
  assert.equal(sentCorrections[0].thread.inReplyTo, '<receipt-v2@example.test>');
  assert.deepEqual(sentCorrections[0].thread.references, ['<regional-root@example.test>']);
  const correctionOutboxRef = track(hrDbAdmin.collection('dp_payrollReceiptCorrectionOutbox').doc(`${cycleId}_2`));
  track(hrDbAdmin.collection('dp_payrollReceiptCorrectionEvents').doc(`${cycleId}_2_sent`));
  const correctedIncoming = { ...incoming, eventId: 'event-corrected', emailId: `${workspaceId}-email-corrected`,
    received: { ...incoming.received, message_id: '<receipt-v3@example.test>',
      headers: { 'in-reply-to': '<receipt-correction@example.test>' } } };
  const foreignReceiptThread = await trustedInbound({ ...correctedIncoming, eventId: 'event-foreign-thread',
    emailId: `${workspaceId}-email-foreign-thread`, received: { ...correctedIncoming.received,
      headers: { 'in-reply-to': '<other-cycle-correction@example.test>' } } },
  { resolveContact: async () => ({ email: 'contador@example.test' }) });
  assert.equal(foreignReceiptThread.reason, 'thread_unlinked');
  track(hrDbAdmin.collection('dp_payrollInboundTriage').doc(foreignReceiptThread.triageId));
  await trustedInbound(correctedIncoming, { archive, resolveContact: async () => ({ email: 'contador@example.test' }) });
  const correctedVersionId = String((await cycleRef.get()).get('latestReceiptVersionId'));
  assert.equal((await correctionOutboxRef.get()).get('responseVersionId'), correctedVersionId);
  track(hrDbAdmin.collection('dp_payrollReceiptVersions').doc(correctedVersionId));
  track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${correctedVersionId}`));
  const corrected = await analyzeReceiptPage(actor, { cycleId, version: 3, page: 1 }, reviewDeps);
  assert.equal(corrected.status, 'matched');
  track(hrDbAdmin.collection('dp_payrollReceiptPages').doc(corrected.pageId));
  const correctedInfo = await readReceiptReview(actor, { cycleId, version: 3, page: 1 });
  assert.equal((await reviewReceipt(actor, { ...review, version: 3, receiptHash,
    pageTextHash: correctedInfo.pageTextHash, visualHash: correctedInfo.visualHash,
    analysisHash: correctedInfo.analysisHash,
    operationId: randomUUID() }, { ...reviewDeps,
    saveFile: async (path, content) => { storage.set(path, content); } })).status, 'approved');
  track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${receiptId}-${correctedVersionId}`));
  track(hrDbAdmin.collection('dp_payrollReceiptEvents').doc(`${receiptId}_${correctedVersionId}`));
  const peopleList = await listRegionalReceipts(actor, { cycleId, view: 'people', limit: 1 });
  assert.equal(peopleList.items[0].status, 'approved');
  assert.equal(peopleList.items[0].current, true);
  assert.equal(peopleList.items[0].receiptHash, receiptHash);
  assert.equal(peopleList.items[0].displayName, 'Pessoa demonstrativa');
  const pagesList = await listRegionalReceipts(actor, { cycleId, view: 'pages', version: 3, limit: 1 });
  assert.equal(pagesList.items[0].ownerStatus, 'approved');
  assert.equal(pagesList.items[0].pageId, corrected.pageId);
  assert.equal(pagesList.items[0].displayName, 'Pessoa demonstrativa');
  const versionsList = await listRegionalReceipts(actor, { cycleId, view: 'versions', limit: 1 });
  assert.ok(versionsList.nextCursor);
  assert.equal((await listRegionalReceipts(actor, { cycleId, view: 'versions', limit: 1,
    cursor: versionsList.nextCursor })).items.length, 1);
  // A paid/ordered v3 remains an anchor through two subsequent accountant versions.
  await ownerRef.update({ financialIntentId: 'intent-demo', paymentRequestId: 'payment-demo', expenseId: 'expense-demo' });
  const second = { ...incoming, eventId: 'event-2', emailId: `${workspaceId}-email-2` };
  const received2 = await trustedInbound(second, { archive, resolveContact: async () => ({ email: 'contador@example.test' }) });
  assert.equal(received2.kind, 'receipt');
  await assert.rejects(reviewReceipt(actor, review, reviewDeps), { code: 'DP_PAYROLL_RECEIPT_STALE' });
  const versionId2 = String((await cycleRef.get()).get('latestReceiptVersionId'));
  track(hrDbAdmin.collection('dp_payrollReceiptVersions').doc(versionId2));
  track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${versionId2}`));
  const analyzed2 = await analyzeReceiptPage(actor, { cycleId, version: 4, page: 1 }, reviewDeps);
  track(hrDbAdmin.collection('dp_payrollReceiptPages').doc(analyzed2.pageId));
  const historicalPages = await listRegionalReceipts(actor, { cycleId, view: 'pages', version: 3, limit: 1 });
  assert.equal(historicalPages.items[0].current, false);
  assert.equal(historicalPages.items[0].pageId, corrected.pageId);
  assert.equal((await readReceiptReview(actor, { cycleId, version: 3, page: 1 })).analysisHash, correctedInfo.analysisHash);
  assert.equal((await ownerRef.get()).get('status'), 'needs_financial_treatment');
  assert.equal((await ownerRef.get()).get('previousPaymentRequestId'), 'payment-demo');
  const third = { ...incoming, eventId: 'event-3', emailId: `${workspaceId}-email-3` };
  await trustedInbound(third, { archive, resolveContact: async () => ({ email: 'contador@example.test' }) });
  const versionId3 = String((await cycleRef.get()).get('latestReceiptVersionId'));
  track(hrDbAdmin.collection('dp_payrollReceiptVersions').doc(versionId3));
  track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${versionId3}`));
  const analyzed3 = await analyzeReceiptPage(actor, { cycleId, version: 5, page: 1 }, reviewDeps);
  track(hrDbAdmin.collection('dp_payrollReceiptPages').doc(analyzed3.pageId));
  assert.equal((await ownerRef.get()).get('previousPaymentRequestId'), 'payment-demo');
  assert.equal((await ownerRef.get()).get('previousFinancialIntentId'), 'intent-demo');
  assert.equal((await ownerRef.get()).get('status'), 'needs_financial_treatment');
  // A shared page remains triage only and cannot replace the person's current pointer.
  const fourth = { ...incoming, eventId: 'event-4', emailId: `${workspaceId}-email-4` };
  await trustedInbound(fourth, { archive, resolveContact: async () => ({ email: 'contador@example.test' }) });
  const versionId4 = String((await cycleRef.get()).get('latestReceiptVersionId'));
  track(hrDbAdmin.collection('dp_payrollReceiptVersions').doc(versionId4));
  track(hrDbAdmin.collection('employeeDocuments').doc(`payroll-receipt-${versionId4}`));
  const shared = await analyzeReceiptPage(actor, { cycleId, version: 6, page: 1 }, { ...reviewDeps,
    suggest: async () => ({ schemaVersion: 2, pageNumber: 1, people: [printed(cnpj, registration), printed(cnpj, 'OTHER')], warnings: [] }) });
  track(hrDbAdmin.collection('dp_payrollReceiptPages').doc(shared.pageId));
  assert.equal(shared.status, 'segregation_required');
  assert.equal((await ownerRef.get()).get('previousFinancialIntentId'), 'intent-demo');
});
