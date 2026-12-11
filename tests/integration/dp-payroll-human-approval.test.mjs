import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Timestamp } from 'firebase-admin/firestore';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { competenceDocument } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { MIRROR_PREVIEW_SNAPSHOT, mirrorSnapshotHash } = await import('../../src/features/dp/time-adjustments/mirror-core.ts');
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
  const operatingUnitId = `${workspaceId}-operating`, kioskId = `${workspaceId}-kiosk`;
  const secondUnitId = `${workspaceId}-second-operating`, secondKioskId = `${workspaceId}-second-kiosk`;
  const employeeId = `${workspaceId}-hr`, actorUid = `${workspaceId}-dp`, entityId = `${workspaceId}-contador`;
  const cnpj = '12345678000190', registration = 'M-17', cycleId = payrollCycleId(workspaceId, competence, organizationKey, 1);
  const closureRef = competenceDocument(hrDbAdmin, workspaceId, competence), closureVersionRef = closureRef.collection('versions').doc('1');
  const headId = sha(JSON.stringify([workspaceId, uid])), historyId = `${headId}_r1`;
  const goalRefs = [];
  const goalRef = (suffix) => {
    const ref = dbAdmin.collection('goalPeriods').doc(`${workspaceId}-${suffix}`);
    goalRefs.push(ref);
    return ref;
  };
  const writeGoal = async (ref, { amount, status = 'closed', eventWorkspace = workspaceId, source = 'closure', day = 1, executionKiosk = kioskId }) => {
    const stamp = Timestamp.now(), eventRef = dbAdmin.collection('actionLogs').doc();
    goalRefs.push(eventRef);
    const batch = dbAdmin.batch();
    const closure = status === 'closed' ? { closureSnapshot: { capturedAt: stamp,
      bonus: { version: 1, source, capturedAt: stamp, methodId: 'bonus-demo',
        participants: [{ employeeId: uid, bonusAmount: amount }, { employeeId: 'colleague-opaque', bonusAmount: 987654 }] } } } : {};
    batch.set(ref, {
      kioskId: executionKiosk, status, startDate: Timestamp.fromDate(new Date(Date.UTC(2026, 10, day, 3))),
      endDate: Timestamp.fromDate(new Date('2026-11-21T02:59:00Z')),
      updatedAt: stamp,
      ...(status !== 'active' ? { closedBy: actorUid, closedAt: stamp } : {}),
      ...closure,
    });
    const action = status === 'closed' ? 'goal_period_closed' : status === 'cancelled' ? 'goal_period_cancelled' : 'goal_period_reopened';
    batch.create(eventRef, { module: 'goals', action,
      workspace_id: eventWorkspace, user_id: actorUid, metadata: { period_id: ref.id, kiosk_id: executionKiosk },
      timestamp: stamp, ttl: Timestamp.fromMillis(stamp.toMillis() + 86_400_000) });
    await batch.commit();
  };
  const oldInbound = process.env.PAYROLL_INBOUND_ADDRESS;
  process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
  try {
    await Promise.all([
      dbAdmin.collection('dp_units').doc(unitId).set({ workspaceId, name: 'Demo' }),
      dbAdmin.collection('dp_units').doc(operatingUnitId).set({ name: 'Execução demo', externalSource: 'kiosk', externalId: kioskId }),
      dbAdmin.collection('kiosks').doc(kioskId).set({ pdvLinkManagedByUnitId: operatingUnitId }),
      dbAdmin.collection('dp_units').doc(secondUnitId).set({ name: 'Segunda execução', externalSource: 'kiosk', externalId: secondKioskId }),
      dbAdmin.collection('kiosks').doc(secondKioskId).set({ pdvLinkManagedByUnitId: secondUnitId }),
      dbAdmin.collection('entities').doc(entityId).set({ type: 'company', cnpj, status: 'active', departmentEmailPurposes: ['payroll'],
        contact: { emails: [{ email: 'contador@example.test', department: 'Contabilidade', purposes: ['payroll'] }] } }),
      closureRef.set({ workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: 1,
        manifestHash: 'manual-manifest', unitIds: [unitId], peopleCount: 1, frozenDays: { [uid]: '1'.repeat(30) } } },
      completions: { [uid]: { version: 1, parts: { [organizationKey]: 1 } } } }),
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
    const fiscalSnapshot = { ...MIRROR_PREVIEW_SNAPSHOT, workspaceId, competence, closureVersion: 1,
      manifestHash: 'manual-manifest', truncated: false,
      employee: { ...MIRROR_PREVIEW_SNAPSHOT.employee, uid, name: 'Demo' },
      employer: { legalName: 'Empregador demonstrativo', cnpj } };
    await closureVersionRef.collection('mirrors').doc(uid).set({ snapshot: fiscalSnapshot,
      snapshotHash: mirrorSnapshotHash(fiscalSnapshot) });
    const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, viewAs: null,
      userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [unitId, operatingUnitId, secondUnitId] }, isDefaultAdmin: false,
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
    assert.equal((await readStatementAnalysis(actor, { cycleId, version: 1, page: 1 })).entries[0].goalBonus, null);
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
    const approveInput = { cycleId, version: 1, statementHash, expectedRevision: cycle.get('revision'), operationId: randomUUID() };
    const readEntry = async (context = actor) => (await readStatementAnalysis(context, { cycleId, version: 1, page: 1 })).entries[0];
    const oldReference = (await readEntry()).goalBonus.reference;
    assert.equal(oldReference.reason, 'no_reference');
    assert.equal(oldReference.totalCents, null);
    const mainGoal = goalRef('goal'), emptyGoal = goalRef('goal-zero');
    await writeGoal(mainGoal, { amount: 75.24 });
    await writeGoal(emptyGoal, { amount: 0, day: 2, executionKiosk: secondKioskId });
    await assert.rejects(approveRegionalStatement(actor, approveInput), { code: 'DP_PAYROLL_GOAL_SOURCE_CHANGED' });
    const goal = (await readEntry()).goalBonus;
    assert.equal(goal.needsReview, true);
    assert.equal(goal.reference.totalCents, 7524);
    assert.deepEqual(goal.reference.periods.map((period) => period.amountCents).sort(), [0, 7524]);
    assert.deepEqual(new Set(goal.reference.periods.map((period) => period.unitId)), new Set([operatingUnitId, secondUnitId]));
    assert.ok(goal.reference.periods.every((period) => period.status === 'verified' && period.startDate.startsWith(competence)));
    assert.doesNotMatch(JSON.stringify(goal), /colleague-opaque|987654/);
    // Closing several periods at the same millisecond must not hide this person's event.
    const sameStamp = (await mainGoal.get()).get('closedAt');
    const parallelEvents = dbAdmin.batch();
    for (let index = 0; index < 12; index++) {
      const event = dbAdmin.collection('actionLogs').doc();
      goalRefs.push(event);
      parallelEvents.create(event, { workspace_id: index % 2 ? `${workspaceId}-other` : workspaceId,
        module: 'goals', action: 'goal_period_closed', timestamp: sameStamp,
        user_id: actorUid, metadata: { period_id: `unrelated-${index}`, kiosk_id: kioskId },
        ttl: Timestamp.fromMillis(sameStamp.toMillis() + 86_400_000) });
    }
    await parallelEvents.commit();
    assert.equal((await readEntry()).goalBonus.reference.hash, goal.reference.hash);
    const withoutUnit = await readEntry({ ...actor, userDoc: { ...actor.userDoc, unitAccessUnitIds: [unitId] } });
    assert.equal(withoutUnit.goalBonus.reference.reason, 'scope_unproven');
    assert.deepEqual(withoutUnit.goalBonus.reference.periods, []);
    const foreignGoal = goalRef('foreign');
    await writeGoal(foreignGoal, { amount: 500, eventWorkspace: 'foreign-tenant' });
    const mixed = (await readEntry()).goalBonus.reference;
    assert.equal(mixed.totalCents, null);
    assert.equal(mixed.reason, 'scope_unproven');
    assert.ok(!mixed.periods.some((period) => period.periodId === foreignGoal.id));
    await foreignGoal.delete();
    const backfill = goalRef('backfill');
    await writeGoal(backfill, { amount: 800, source: 'backfill' });
    assert.equal((await readEntry()).goalBonus.reference.reason, 'unconfirmed_period');
    await backfill.delete();
    const cancelled = goalRef('cancelled');
    const assignment = dbAdmin.collection('employeeGoals').doc(`${workspaceId}-assignment`);
    goalRefs.push(assignment);
    await assignment.set({ periodId: cancelled.id, employeeId: uid, kioskId });
    await writeGoal(cancelled, { status: 'cancelled' });
    const cancelledSource = (await readEntry()).goalBonus.reference;
    assert.equal(cancelledSource.totalCents, null);
    assert.equal(cancelledSource.periods.find((period) => period.periodId === cancelled.id).status, 'cancelled');
    await cancelled.delete();

    const overflow = dbAdmin.batch(), overflowCleanup = dbAdmin.batch();
    for (let index = 0; index < 60; index += 1) {
      const ref = goalRef(`overflow-${index}`);
      overflow.set(ref, { status: 'active', kioskId, startDate: Timestamp.fromDate(new Date('2026-11-15T03:00:00Z')) });
      overflowCleanup.delete(ref);
    }
    await overflow.commit();
    assert.equal((await readEntry()).goalBonus.reference.reason, 'period_limit');
    await overflowCleanup.commit();

    const rereview = { ...review, expectedReviewVersion: 2, operationId: randomUUID() };
    await assert.rejects(recordStatementPersonReview(actor, { ...rereview, goalBonus: { referenceHash: oldReference.hash, lineIndices: [] } }),
      { code: 'DP_PAYROLL_GOAL_SOURCE_CHANGED' });
    const selection = { referenceHash: goal.reference.hash, lineIndices: [0] };
    await assert.rejects(recordStatementPersonReview(actor, { ...rereview, goalBonus: { ...selection, lineIndices: [1] } }),
      { code: 'DP_PAYROLL_GOAL_LINES_INVALID' });
    await assert.rejects(recordStatementPersonReview(actor, { ...rereview, goalBonus: selection }),
      { code: 'DP_PAYROLL_GOAL_DIFFERENCE_UNEXPLAINED' });
    const compareInput = { ...rereview, goalBonus: { ...selection, justification: 'Contador confirmou prêmio complementar, com documento de origem.' } };
    const comparisonReview = await recordStatementPersonReview(actor, compareInput);
    assert.equal(comparisonReview.reviewVersion, 3);
    assert.equal((await recordStatementPersonReview(actor, acceptedInput)).reviewVersion, 2, 'evento imutável preserva replay de revisão anterior');
    assert.equal((await recordStatementPersonReview(actor, compareInput)).replayed, true);
    const event = await hrDbAdmin.collection('dp_payrollStatementReviewEvents').doc(`${comparisonReview.id}_3`).get();
    assert.equal(event.get('action'), 're_reviewed');
    assert.deepEqual(event.get('subjectKeys'), [`main.users:${uid}`, `hr.employees:${employeeId}`]);
    assert.deepEqual(event.get('actorKeys'), [`main.users:${actorUid}`]);
    assert.equal(event.get('goalBonusComparison.differenceCents'), 2476);
    assert.equal(event.get('manualEvidenceHash'), reviewEvents.docs.find((doc) => doc.get('reviewVersion') === 2).get('manualEvidenceHash'));
    assert.equal(event.get('analysisHash'), analysis.entries[0].analysisHash);
    assert.deepEqual((await readEntry()).findingsWithIds, analysis.entries[0].findingsWithIds);

    await assignment.update({ periodId: mainGoal.id });
    await writeGoal(mainGoal, { status: 'active' });
    const reopened = (await readEntry()).goalBonus.reference;
    assert.equal(reopened.totalCents, null);
    assert.equal(reopened.periods.find((period) => period.periodId === mainGoal.id).status, 'reopened');
    await assert.rejects(approveRegionalStatement(actor, approveInput), { code: 'DP_PAYROLL_GOAL_SOURCE_CHANGED' });
    await writeGoal(mainGoal, { amount: 75.24 });
    await assert.rejects(approveRegionalStatement(actor, approveInput), { code: 'DP_PAYROLL_GOAL_SOURCE_CHANGED' });
    await emptyGoal.delete();
    const updated = (await readEntry()).goalBonus.reference;
    assert.equal(updated.periods.length, 1);
    const newReview = { ...compareInput, expectedReviewVersion: 3, operationId: randomUUID(),
      goalBonus: { ...compareInput.goalBonus, referenceHash: updated.hash } };
    const concurrent = await Promise.allSettled([recordStatementPersonReview(actor, newReview),
      recordStatementPersonReview(actor, { ...newReview, operationId: randomUUID() })]);
    assert.equal(concurrent.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(concurrent.find((result) => result.status === 'rejected').reason.code, 'DP_PAYROLL_PERSON_REVIEW_CAS');
    const approved = await approveRegionalStatement(actor, approveInput);
    assert.equal(approved.approved, true);
    await writeGoal(mainGoal, { status: 'active' });
    assert.deepEqual(await approveRegionalStatement(actor, approveInput), { ...approved, replayed: true });
    await assert.rejects(approveRegionalStatement(actor, { ...approveInput, operationId: randomUUID() }), { code: 'DP_PAYROLL_APPROVAL_CONFLICT' });
    assert.equal((await recordStatementPersonReview(actor, compareInput)).replayed, true);
    const bindingId = sha(JSON.stringify([workspaceId, competence, cnpj, registration]));
    await hrDbAdmin.collection('dp_payrollIdentityBindings').doc(bindingId).delete();
    const historical = (await readEntry()).goalBonus;
    assert.equal(historical.reference.hash, updated.hash);
    assert.equal(historical.comparison.differenceCents, 2476);
    assert.equal(historical.needsReview, false);
    assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('status'), 'awaiting_receipts');
    assert.equal((await readPayrollRubric(actor, { cycleId, version: 1, statementHash, entryId, lineIndex: 0 })).version, 1,
      'leitura aprovada usa evento de rubrica congelado');
    await assert.rejects(ingestPayrollInbound({ eventId: 'svix-no-fake', emailId: `receipt-${cycleId}`,
      eventAt: new Date().toISOString(), apiKey: 'demo', recipient: inbound, received: {
        ...received, message_id: '<receipt-demo@example.test>', attachments: [{ id: 'receipt-demo', filename: 'receipt.pdf',
          content_type: 'application/pdf', size: bytes.length }] } }), { code: 'DP_PAYROLL_DEMO_PROVIDER_REQUIRED' });
  } finally {
    await Promise.all(goalRefs.map((ref) => ref.delete()));
    if (oldInbound === undefined) delete process.env.PAYROLL_INBOUND_ADDRESS;
    else process.env.PAYROLL_INBOUND_ADDRESS = oldInbound;
  }
});
