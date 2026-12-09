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
const { payrollCycleId, prepareRegionalPayrollCycle } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
const { savePayrollContact } = await import('../../src/features/dp/payroll-cycle/contact.server.ts');
const { sendRegionalPayrollCycle } = await import('../../src/features/dp/payroll-cycle/send.server.ts');
const { ingestPayrollInbound, payrollInboundRecipient } = await import('../../src/features/dp/payroll-cycle/inbound.server.ts');
const { analyzeStatementPageForReview, approveRegionalStatement, bindStatementIdentity,
  readStatementAnalysis, recordStatementPersonReview } = await import('../../src/features/dp/payroll-cycle/review.server.ts');
const { confirmPayrollRubric, readPayrollRubric } = await import('../../src/features/dp/payroll-cycle/rubrics.server.ts');
const { readPayrollPdfPages } = await import('../../src/features/dp/payroll-cycle/pdf-pages.server.ts');

const sha = (value) => createHash('sha256').update(value).digest('hex');
test('aprovação monetária humana exige achados atuais, confirmação contábil, rubrica e aritmética íntegra', async () => {
  const workspaceId = `manual-${randomUUID().slice(0, 8)}`, competence = '2026-11';
  const unitId = `${workspaceId}-unit`, organizationKey = `unit:${unitId}`, uid = `${workspaceId}-uid`;
  const employeeId = `${workspaceId}-hr`, actorUid = `${workspaceId}-dp`, entityId = `${workspaceId}-contador`;
  const cnpj = '12345678000190', registration = 'M-17', cycleId = payrollCycleId(workspaceId, competence, organizationKey, 1);
  const closureRef = competenceDocument(hrDbAdmin, workspaceId, competence), closureVersionRef = closureRef.collection('versions').doc('1');
  const headId = sha(JSON.stringify([workspaceId, uid])), historyId = `${headId}_r1`;
  const oldInbound = process.env.PAYROLL_INBOUND_ADDRESS;
  process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
  try {
    await Promise.all([
      dbAdmin.collection('dp_units').doc(unitId).set({ workspaceId, name: 'Demo' }),
      dbAdmin.collection('entities').doc(entityId).set({ type: 'company', cnpj, status: 'active', departmentEmailPurposes: ['payroll'],
        contact: { emails: [{ email: 'contador@example.test', department: 'Contabilidade', purposes: ['payroll'] }] } }),
      closureRef.set({ workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: 1,
        manifestHash: 'manual-manifest', unitIds: [unitId], peopleCount: 1 } } }),
      closureVersionRef.set({ workspaceId, competence, organizationKey, status: 'closed', manifestHash: 'manual-manifest' }),
      closureVersionRef.collection('people').doc(uid).set({ uid }),
      dbAdmin.collection('users').doc(uid).set({ workspaceId, hrEmployeeId: employeeId, username: 'Demo' }),
      hrDbAdmin.collection('employees').doc(employeeId).set({ auth_uid: uid, bizneo_employee_id: 'not-registration' }),
      dbAdmin.collection('dp_employmentReferenceHeads').doc(headId).set({ revision: 1, historyId }),
      dbAdmin.collection('dp_employmentReferenceHistories').doc(historyId).set({ workspaceId, userId: uid, revision: 1, historyId,
        periods: [{ validFrom: '2026-01-01', employmentRelationshipType: 'clt', employerUnitId: unitId, unitId,
          unitIds: [unitId], jobFunctionIds: [], sourceDocumentId: 'published-demo', sourceReason: 'Ensaiado',
          jobRoleName: null, jobFunctionNames: [], employer: { unitId, unitName: 'Demo', cnpj, address: 'Demo',
            identityStatus: 'catalog_identifiers_consistent_unverified' } }] }),
    ]);
    const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, viewAs: null,
      userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }, isDefaultAdmin: false,
      permissions: { dp: { view: true, payroll: { view: true, manageContacts: true, sendToAccountant: true,
        bindIdentity: true, approveStatement: true, confirmRubrics: true } } } };
    await savePayrollContact(actor, { organizationKey, accountantEntityId: entityId, expectedVersion: 0, operationId: randomUUID() });
    await prepareRegionalPayrollCycle(actor, { action: 'prepare', competence, organizationKey, closureVersion: 1, operationId: randomUUID() });
    const fakeFiles = new Map(), sent = [];
    await sendRegionalPayrollCycle(actor, { cycleId, expectedRevision: 1, operationId: randomUUID() }, {
      randomToken: () => 'A'.repeat(43), renderPdf: async () => ({ bytes: Buffer.from('%PDF-1.4\n%%EOF'),
        filename: 'demo.pdf', includedUids: [uid], reviewUids: [] }),
      saveFile: async (path, bytes) => { fakeFiles.set(path, bytes); }, readFile: async (path) => fakeFiles.get(path),
      send: async (message) => { sent.push(message); return { id: 'resend-demo' }; },
    });
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage().drawText(`Competencia 11/2026 Matricula ${registration} R001 100,00`, { x: 40, y: 700, font, size: 12 });
    const bytes = Buffer.from(await pdf.save()), statementHash = sha(bytes), path = `hr/payroll/${cycleId}-statement.pdf`;
    fakeFiles.set(path, bytes);
    const inbound = payrollInboundRecipient([sent[0].replyTo]);
    const received = { from: 'Contador <contador@example.test>', subject: 'Extrato', message_id: '<manual-demo@example.test>',
      authentication: { dmarc: 'pass' }, headers: { 'in-reply-to': '<sent-manual@example.test>' },
      attachments: [{ id: 'manual-pdf', filename: 'extrato.pdf', content_type: 'application/pdf', size: bytes.length }] };
    const ingested = await ingestPayrollInbound({ eventId: 'svix-manual', emailId: `email-${cycleId}`, eventAt: new Date().toISOString(),
      apiKey: 'demo', recipient: inbound, received }, { archive: async ({ beforeStorageWrite }) => {
      await beforeStorageWrite(path, statementHash);
      return { archiveStatus: 'stored', sha256: statementHash, storagePath: path, size: bytes.length, pageCount: 1 };
    }, sentMessageId: async () => '<sent-manual@example.test>' });
    assert.equal(ingested.status, 'awaiting_review');
    const printed = { employerCnpj: cnpj, registration, printedName: 'Demo', printedCompetence: '2026-11', ambiguous: false, continuesOnNextPage: false,
      lines: [{ code: 'R001', description: 'Rubrica do contador', side: 'earning', reference: '1', amountCents: 10000, unreadable: false }],
      totals: [{ label: 'Total de proventos', amountCents: 10000 }, { label: 'Total de descontos', amountCents: 0 },
        { label: 'Líquido', amountCents: 10000 }], bases: [], warnings: [] };
    const page = (await readPayrollPdfPages(bytes, { startPage: 1, limit: 1 })).pages[0];
    const analyzed = await analyzeStatementPageForReview(actor, { cycleId, version: 1, page: 1 }, {
      readFile: async () => bytes, suggest: async () => ({ schemaVersion: 2, pageNumber: 1, people: [printed], warnings: [] }),
    });
    const entryId = analyzed.entryIds[0];
    await bindStatementIdentity(actor, { cycleId, statementVersion: 1, statementHash, employerCnpj: cnpj,
      accountantRegistration: registration, uid, employeeId, sourcePage: 1, sourcePageTextHash: page.textHash,
      expectedVersion: 0, explanation: 'Matrícula e empregador conferidos na origem publicada.', operationId: randomUUID() },
    { readFile: async () => bytes });
    const rubricInput = { cycleId, version: 1, statementHash, entryId, lineIndex: 0, expectedVersion: 0,
      explanation: 'Rubrica de demonstração confirmada pelo contador para o app.', accountantConfirmed: true,
      channel: 'email', confirmedAt: new Date().toISOString(), confirmationReference: 'email manual-demo', operationId: randomUUID() };
    await assert.rejects(confirmPayrollRubric({ ...actor, permissions: { dp: { view: true, payroll: { view: true } } } }, rubricInput),
      { code: 'DP_PAYROLL_PERMISSION_DENIED' });
    assert.equal((await confirmPayrollRubric(actor, rubricInput)).version, 1);
    assert.equal((await readPayrollRubric(actor, { cycleId, version: 1, statementHash, entryId, lineIndex: 0 })).status, 'confirmed');
    const analysis = await readStatementAnalysis(actor, { cycleId, version: 1, page: 1 });
    const findingIds = analysis.entries[0].findingsWithIds.map((finding) => finding.id);
    assert.equal(findingIds.length, 1);
    const review = { cycleId, version: 1, entryId, identityBindingVersion: 1, statementHash,
      acknowledged: true, explanation: 'Conferido com contador.', operationId: randomUUID() };
    assert.equal((await recordStatementPersonReview(actor, review)).reviewVersion, 1);
    assert.equal((await readStatementAnalysis(actor, { cycleId, version: 1, page: 1 })).entries[0].review.status, 'needs_rule');
    const beforeEvidence = await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get();
    await assert.rejects(approveRegionalStatement(actor, { cycleId, version: 1, statementHash,
      expectedRevision: beforeEvidence.get('revision'), operationId: randomUUID() }),
    { code: 'DP_PAYROLL_STATEMENT_INCOMPLETE' });
    await assert.rejects(recordStatementPersonReview(actor, { ...review, expectedReviewVersion: 1,
      operationId: randomUUID(), manualEvidence: {
      findingIds: ['0'.repeat(64)], justification: 'Conferi os valores com o contador e aceito a fonte.', accountantConfirmed: true,
      channel: 'email', confirmedAt: new Date().toISOString(), confirmationReference: 'email manual-demo' } }),
    { code: 'DP_PAYROLL_MANUAL_SCOPE_DENIED' });
    const evidence = { findingIds, justification: 'Conferi os valores com o contador e aceito a fonte documentada.',
      accountantConfirmed: true, channel: 'email', confirmedAt: new Date().toISOString(), confirmationReference: 'email manual-demo',
      sourceId: ingested.sourceIds[0], sourceHash: statementHash };
    const acceptedInput = { ...review, expectedReviewVersion: 1, operationId: randomUUID(), manualEvidence: evidence };
    await assert.rejects(recordStatementPersonReview(actor, { ...acceptedInput, expectedReviewVersion: 0 }),
      { code: 'DP_PAYROLL_PERSON_REVIEW_CAS' });
    const approvedReview = await recordStatementPersonReview(actor, acceptedInput);
    assert.equal(approvedReview.replayed, false);
    assert.equal(approvedReview.reviewVersion, 2);
    assert.equal((await recordStatementPersonReview(actor, acceptedInput)).replayed, true);
    assert.equal((await readStatementAnalysis(actor, { cycleId, version: 1, page: 1 })).entries[0].review.version, 2);
    const reviewEvents = await hrDbAdmin.collection('dp_payrollStatementReviewEvents').where('cycleId', '==', cycleId).get();
    assert.equal(reviewEvents.size, 2);
    const cycle = await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get();
    const approved = await approveRegionalStatement(actor, { cycleId, version: 1, statementHash,
      expectedRevision: cycle.get('revision'), operationId: randomUUID() });
    assert.equal(approved.approved, true);
    assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('status'), 'awaiting_receipts');
    assert.equal((await readPayrollRubric(actor, { cycleId, version: 1, statementHash, entryId, lineIndex: 0 })).version, 1,
      'leitura aprovada usa evento de rubrica congelado');
    await assert.rejects(ingestPayrollInbound({ eventId: 'svix-no-fake', emailId: `receipt-${cycleId}`,
      eventAt: new Date().toISOString(), apiKey: 'demo', recipient: inbound, received: {
        ...received, message_id: '<receipt-demo@example.test>', attachments: [{ id: 'receipt-demo', filename: 'receipt.pdf',
          content_type: 'application/pdf', size: bytes.length }] } }), { code: 'DP_PAYROLL_DEMO_PROVIDER_REQUIRED' });
  } finally {
    if (oldInbound === undefined) delete process.env.PAYROLL_INBOUND_ADDRESS;
    else process.env.PAYROLL_INBOUND_ADDRESS = oldInbound;
  }
});
