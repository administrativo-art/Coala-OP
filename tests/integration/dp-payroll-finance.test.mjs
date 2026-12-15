import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { financialDbAdmin } = await import('../../src/lib/firebase-financial-admin.ts');
const { competenceDocument, reopenOrganizationCompetence } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { repPCompetenceFenceRef } = await import('../../src/features/dp/rep-p/competence-fence.server.ts');
const { responsibilityCoverageId } = await import('../../src/features/dp/responsibility-coverage/service.server.ts');
const { payrollCycleId } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
const { handoffPayrollReceiptToFinance, readPayrollFinancePreview, readRegionalPayrollPaymentStatus, readRegionalPayrollSummary, releasePayrollPaymentsToBank } = await import('../../src/features/dp/payroll-cycle/finance.server.ts');
const { reconcileExpenseProvisionOnServer } = await import('../../src/features/financial/expense-provision-reconciliation.server.ts');
const { readOwnPayrollPayment } = await import('../../src/features/dp/payroll-cycle/owner-payment.server.ts');
const { readOwnPayrollPreview } = await import('../../src/features/dp/payroll-cycle/payroll-preview.server.ts');
const { payrollExpenseDocumentId, payrollSalaryProvisionSeriesKey } = await import('../../src/features/financial/lib/payroll-provisions.ts');
const { financialServiceApprovalRejection } = await import('../../src/features/financial/payment-requests/service-approval-policy.ts');
const { authorizePaymentRequest, completeSource, createPaymentRequest, submitPaymentRequest } = await import('../../src/features/financial/payment-requests/service.server.ts');
const { payrollSemanticHash } = await import('../../src/features/dp/payroll-cycle/semantic-hash.ts');
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('consulta regional de pagamentos nomeia cada titular da página autorizada', async (t) => {
  const workspaceId = 'coala', competence = '2026-11', suffix = randomUUID().slice(0, 8);
  const unitId = `payment-list-${suffix}`, organizationKey = `unit:${unitId}`;
  const cycleId = payrollCycleId(workspaceId, competence, organizationKey, 1);
  const uids = [`payment-${suffix}-ana`, `payment-${suffix}-bia`];
  const actor = { workspace_id: workspaceId, decoded: { uid: `payment-${suffix}-actor` }, viewAs: null,
    userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true } } } };
  const created = [], track = (ref) => { created.push(ref); return ref; };
  t.after(async () => { await Promise.all(created.reverse().map((ref) => ref.delete().catch(() => undefined))); });
  const closure = track(competenceDocument(hrDbAdmin, workspaceId, competence));
  const frozen = track(closure.collection('versions').doc('1'));
  const users = uids.map((uid) => track(dbAdmin.collection('users').doc(uid)));
  const receipts = uids.map((uid) => track(hrDbAdmin.collection('dp_payrollReceipts').doc(hash([cycleId, uid]))));
  await Promise.all([
    track(dbAdmin.collection('dp_units').doc(unitId)).set({ workspaceId, name: 'Regional Demo' }),
    closure.set({ workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: 1, manifestHash: 'manifest',
      unitIds: [unitId], peopleCount: 2, frozenDays: Object.fromEntries(uids.map((uid) => [uid, '1'.repeat(30)])) } },
      completions: Object.fromEntries(uids.map((uid) => [uid, { version: 1, parts: { [organizationKey]: 1 } }])) }),
    frozen.set({ workspaceId, competence, organizationKey, manifestHash: 'manifest' }),
    ...uids.map((uid) => track(frozen.collection('people').doc(uid)).set({ uid })),
    track(hrDbAdmin.collection('dp_payrollCycles').doc(cycleId)).set({ id: cycleId, workspaceId, competence, organizationKey,
      closureVersion: 1, closureManifestHash: 'manifest', unitIds: [unitId], personCount: 2,
      subjectKeys: uids.map((uid) => `main.users:${uid}`), status: 'receipt_review', revision: 1 }),
    ...users.map((ref, index) => ref.set({ workspaceId, username: index ? 'Bia Demo' : 'Ana Demo' })),
    ...receipts.map((ref, index) => ref.set({ workspaceId, cycleId, competence, uid: uids[index], status: 'approved',
      subjectKeys: [`main.users:${uids[index]}`] })),
  ]);
  const first = await readRegionalPayrollPaymentStatus(actor, { cycleId, limit: 1 });
  assert.equal(first.people.length, 1); assert.ok(first.nextCursor);
  assert.equal(first.people[0].tracking.phase, 'awaiting_release', 'sem ordem nem documento, a pessoa aguarda a liberação');
  assert.equal(first.people[0].tracking.previewId, null);
  const second = await readRegionalPayrollPaymentStatus(actor, { cycleId, limit: 1, cursor: first.nextCursor });
  assert.equal(second.people.length, 1); assert.equal(second.nextCursor, null);
  assert.deepEqual(new Map([...first.people, ...second.people].map((item) => [item.uid, item.displayName])),
    new Map([[uids[0], 'Ana Demo'], [uids[1], 'Bia Demo']]));
  await users[1].update({ workspaceId: 'foreign' });
  const scoped = await readRegionalPayrollPaymentStatus(actor, { cycleId, limit: 2 });
  assert.equal(scoped.people.find((item) => item.uid === uids[1])?.displayName, 'Pessoa da equipe');
  // Resumo do mês: só o documento vigente de quem é da equipe do ciclo; o motivo da recusa vem da prévia, nunca de um agregado.
  const empty = await readRegionalPayrollSummary(actor, { cycleId, view: 'summary' });
  assert.equal(empty.documents, 0); assert.equal(empty.receipts, 2); assert.equal(empty.complete, true);
  assert.deepEqual(empty.pendingRequests, []);
  assert.deepEqual(empty.cases, { total: 0, byOutcome: {}, rectifyRubrics: 0, byRuleClass: {} });
  const preview = (id, fields) => track(hrDbAdmin.collection('dp_payrollPersonPreviews').doc(`summary-${suffix}-${id}`))
    .set({ workspaceId, cycleId, competence, ...fields });
  const caseRef = (id, fields) => track(hrDbAdmin.collection('dp_payrollCaseRecords').doc(`summary-${suffix}-${id}`))
    .set({ workspaceId, cycleId, ...fields });
  await Promise.all([
    preview('ana', { uid: uids[0], signatureStatus: 'refused', conversationStatus: 'none', refusedAt: '2026-12-10T12:00:00.000Z',
      refusalReason: 'Não concordo com o desconto de faltas.\nJá apresentei o atestado.' }),
    preview('ana-old', { uid: uids[0], signatureStatus: 'signed', conversationStatus: 'none', supersededBy: 'next' }),
    preview('bia', { uid: uids[1], signatureStatus: 'not_started', conversationStatus: 'awaiting_hr' }),
    preview('outsider', { uid: `outsider-${suffix}`, signatureStatus: 'signed', conversationStatus: 'none' }),
    preview('foreign', { uid: uids[1], signatureStatus: 'signed', conversationStatus: 'none', workspaceId: 'foreign' }),
    caseRef('one', { outcome: 'inactivity', items: [{ code: 'R010', ruleClass: 'overtime', hrDecision: 'rectify' }, { code: 'R020', ruleClass: 'advance', hrDecision: 'clarified' }] }),
    caseRef('foreign', { outcome: 'summary_confirmed', items: [], workspaceId: 'foreign' }),
    ...[['open', { state: 'open' }], ['kept', { state: 'accepted_as_is' }], ['foreign-open', { state: 'open', workspaceId: 'foreign' }],
      ['outsider', { state: 'open', uid: `outsider-${suffix}` }]].map(([id, fields]) =>
      track(hrDbAdmin.collection('dp_payrollRubricRequests').doc(`summary-${suffix}-${id}`)).set({ workspaceId, cycleId, uid: uids[0],
        code: 'R010', name: 'Horas extras', openedAt: '2026-12-05T12:00:00.000Z', ...fields })),
  ]);
  const summary = await readRegionalPayrollSummary(actor, { cycleId, view: 'summary' });
  assert.equal(summary.documents, 2, 'só o documento vigente de quem é da equipe do ciclo');
  assert.equal(summary.phases.refused, 1); assert.equal(summary.phases.conversation_open, 1); assert.equal(summary.phases.signed, 0);
  assert.deepEqual(summary.refused.map((item) => [item.uid, item.displayName, item.reason]),
    [[uids[0], 'Ana Demo', 'Não concordo com o desconto de faltas.\nJá apresentei o atestado.']]);
  assert.deepEqual(summary.pendingRequests.map((item) => [item.id, item.uid, item.displayName, item.code, item.openedAt]),
    [[`summary-${suffix}-open`, uids[0], 'Ana Demo', 'R010', '2026-12-05T12:00:00.000Z']], 'só pedido aberto, deste workspace e de quem é da equipe do ciclo');
  assert.deepEqual(summary.cases, { total: 1, byOutcome: { inactivity: 1 }, rectifyRubrics: 1, byRuleClass: { overtime: 1 } });
  await assert.rejects(readRegionalPayrollSummary({ ...actor, permissions: { dp: { view: true } } }, { cycleId, view: 'summary' }), /./);
  await receipts[1].update({ subjectKeys: [] });
  await assert.rejects(readRegionalPayrollPaymentStatus(actor, { cycleId, limit: 2 }),
    { code: 'DP_PAYROLL_FINANCE_SCOPE_INVALID' });
});

test('handoff salarial reconcilia provisão única, retoma falha parcial e deixa ordem para autorização humana', async (t) => {
  const workspaceId = 'coala', competence = '2026-11', suffix = randomUUID().slice(0, 8);
  const uid = `salary-${suffix}-uid`, employeeId = `salary-${suffix}-employee`, unitId = `salary-${suffix}-unit`;
  const actorUid = `salary-${suffix}-actor`, organizationKey = `unit:${unitId}`;
  const otherUnitId = unitId + '-other', otherPartKey = `unit:${otherUnitId}`;
  const cycleId = payrollCycleId(workspaceId, competence, organizationKey, 2), receiptVersionId = 'a'.repeat(64);
  const receiptHash = 'b'.repeat(64), statementHash = 'c'.repeat(64), derivedHash = 'd'.repeat(64);
  const statementId = hash([cycleId, 'statement']), bindingId = hash([cycleId, 'binding']);
  const receiptId = hash([cycleId, uid]), headId = hash([workspaceId, uid]), historyId = `${headId}_r1`;
  const handoffId = hash([cycleId, uid, receiptVersionId]);
  const provisionId = `salary-${suffix}-forecast`, expenseId = payrollExpenseDocumentId(employeeId, competence, 'salary');
  const artifactId = `payroll-receipt-${suffix}-document`;
  const orderId = `salary-${suffix}-request`, employerCnpj = '12345678000190';
  const secondCycleId = hash([cycleId, 'second-region']), otherUid = `salary-${suffix}-other`;
  const oldReceiptId = hash([secondCycleId, uid]);
  const originalRef = hrDbAdmin.collection('dp_payrollReceipts').doc(oldReceiptId);
  const original = { id: oldReceiptId, workspaceId, cycleId: secondCycleId, competence, uid, employeeId,
    subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`], status: 'approved',
    versionId: hash([secondCycleId, 'receipt-version']), receiptHash: hash([secondCycleId, 'receipt-hash']) };
  const exposureId = hash([cycleId, 'rectification-exposure']);
  const manifest = { workspaceId, competence, cycleId, closureVersion: 2, closureManifestHash: 'manifest', channel: 'email',
    recipient: ['contabilidade@example.test'], rows: [{ uid, employerUnitId: unitId, employerCnpj, proofHash: hash(uid),
      antecedent: { cycleId: secondCycleId, closureVersion: 1, revision: 4, exposureId: hash(secondCycleId), hash: hash([secondCycleId]) },
      copyOf: null, confirmation: { launched: true, reference: 'Lançamento conferido', reason: 'Retificação sintética' } }] };
  const cycleRef = hrDbAdmin.collection('dp_payrollCycles').doc(cycleId);
  const receiptRef = hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId);
  const provisionRef = financialDbAdmin.collection('expenses').doc(provisionId);
  const expenseRef = financialDbAdmin.collection('expenses').doc(expenseId);
  const requestRef = financialDbAdmin.collection('bankPaymentRequests').doc(orderId);
  const closureRef = competenceDocument(hrDbAdmin, workspaceId, competence);
  const created = [], track = (ref) => { created.push(ref); return ref; };
  t.after(async () => { await Promise.all(created.reverse().map((ref) => ref.delete().catch(() => undefined))); });
  const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, viewAs: null,
    userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [unitId], email: 'operator@example.test' }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true, handoffFinance: true } } } };
  const fakeNow = () => new Date('2026-12-09T12:00:00Z');
  const frozen = track(closureRef.collection('versions').doc('2'));
  const part = track(closureRef.collection('versions').doc('1'));
  await Promise.all([
    track(dbAdmin.collection('dp_units').doc(unitId)).set({ workspaceId, name: 'Demo' }),
    track(dbAdmin.collection('dp_units').doc(otherUnitId)).set({ workspaceId, name: 'Parte anterior' }),
    track(dbAdmin.collection('users').doc(uid)).set({ hrEmployeeId: employeeId }),
    track(dbAdmin.collection('users').doc(otherUid)).set({ hrEmployeeId: `other-${employeeId}` }),
    track(hrDbAdmin.collection('employees').doc(employeeId)).set({ auth_uid: uid }),
    track(hrDbAdmin.collection('employees').doc(`other-${employeeId}`)).set({ auth_uid: otherUid }),
    track(originalRef).set(original),
    track(hrDbAdmin.collection('dp_payrollCycleEvents').doc(exposureId)).set({ workspaceId, competence, cycleId, revision: 3,
      action: 'accountant_exposure', deliveryManifest: manifest, deliveryManifestHash: payrollSemanticHash(manifest) }),
    track(hrDbAdmin.collection('dp_payrollReceipts').doc(hash([secondCycleId, otherUid]))).set({ workspaceId, cycleId: secondCycleId,
      competence, uid: otherUid, employeeId: `other-${employeeId}`,
      subjectKeys: [`main.users:${otherUid}`, `hr.employees:other-${employeeId}`], status: 'approved' }),
    track(hrDbAdmin.collection('dp_payrollReceipts').doc(hash([secondCycleId, uid, 'foreign']))).set({ workspaceId: 'foreign', cycleId: secondCycleId,
      competence, uid, employeeId, subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`], status: 'approved' }),
    track(hrDbAdmin.collection('dp_payrollReceipts').doc(hash([secondCycleId, uid, 'old-employee']))).set({ workspaceId, cycleId: secondCycleId,
      competence, uid, employeeId: `old-${employeeId}`, subjectKeys: [`main.users:${uid}`, `hr.employees:old-${employeeId}`], status: 'approved' }),
    track(dbAdmin.collection('dp_employmentReferenceHeads').doc(headId)).set({ historyId, revision: 1 }),
    track(closureRef).set({ workspaceId, competence, status: 'open', organizationVersion: 2,
      organizations: { [organizationKey]: { status: 'closed', version: 2, manifestHash: 'manifest', unitIds: [unitId],
        peopleCount: 1, frozenDays: { [uid]: '0'.repeat(15) + '1'.repeat(15) + '0' }, lockedDays: {}, reopenings: [],
        counts: { adjustments: 0, absences: 0, shiftSwaps: 0 }, changes: null },
        [otherPartKey]: { status: 'closed', version: 1, manifestHash: 'other-manifest', unitIds: [otherUnitId], peopleCount: 1,
          frozenDays: { [uid]: '1'.repeat(15) + '0'.repeat(16) }, lockedDays: {}, reopenings: [] } },
      completions: { [uid]: { version: 2, parts: { [organizationKey]: 2, [otherPartKey]: 1 } } } }),
    frozen.set({ workspaceId, competence, organizationKey, manifestHash: 'manifest',
      composed: { [uid]: { hash: hash(uid), parts: { [organizationKey]: 2, [otherPartKey]: 1 } } } }),
    track(frozen.collection('people').doc(uid)).set({ uid, completes: true }),
    part.set({ workspaceId, competence, organizationKey: otherPartKey, manifestHash: 'other-manifest' }),
    track(part.collection('people').doc(uid)).set({ uid, partial: true }),
    track(cycleRef).set({ id: cycleId, workspaceId, competence, organizationKey, closureVersion: 2,
      closureManifestHash: 'manifest', unitIds: [unitId], subjectKeys: [`main.users:${uid}`], personCount: 1,
      status: 'receipt_review', revision: 5, sendState: { exposureId, providerId: 'email-demo', }, approvedStatementVersionId: statementId, approvedStatementHash: statementHash }),
    track(hrDbAdmin.collection('dp_payrollStatementVersions').doc(statementId)).set({ workspaceId, cycleId,
      statementHash, status: 'approved' }),
    track(hrDbAdmin.collection('dp_payrollIdentityBindings').doc(bindingId)).set({ workspaceId, competence,
      uid, employeeId, version: 1, employerCnpj, fiscalEmployerUnitId: unitId,
      employmentHistoryId: historyId, employmentRevision: 1 }),
    track(hrDbAdmin.collection('employeeDocuments').doc(artifactId)).set({ workspaceId, payrollCycleId: cycleId,
      payrollReceiptVersionId: receiptVersionId, status: 'stored', accessPolicyId: 'ADMIN_ONLY', contentHash: derivedHash }),
    track(receiptRef).set({ id: receiptId, workspaceId, cycleId, competence, uid, employeeId, status: 'approved',
      receiptHash, versionId: receiptVersionId, approvedStatementVersionId: statementId,
      approvedStatementHash: statementHash, bindingId, bindingVersion: 1,
      netCents: 180000, derivedHash, derivedDocumentId: artifactId,
      supersedesReceipt: { id: oldReceiptId, cycleId: secondCycleId, versionId: original.versionId, receiptHash: original.receiptHash },
      subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`] }),
    track(provisionRef).set({ workspaceId, employeeId: uid,
      payrollEarningType: 'salary', provisionType: 'forecast', status: 'provisioned',
      provisionSeriesKey: payrollSalaryProvisionSeriesKey(uid), provisionCompetence: competence,
      totalValue: 1900, description: `Salário ${competence} ${employeeId}`, dueDate: '2026-12-10',
      resultCenter: unitId, accountId: 'salaries', plannedPaymentMethodType: 'pix' }),
  ]);
  const input = { cycleId, uid, employeeId, receiptVersionId, receiptHash, approvedStatementHash: statementHash,
    provisionId, scheduledFor: '2026-12-09', scheduledForConfirmed: true, expectedCycleRevision: 5, operationId: randomUUID() };
  const collisionRef = track(hrDbAdmin.collection('employees').doc(uid));
  await collisionRef.set({ auth_uid: 'another-person' });
  await assert.rejects(readPayrollFinancePreview(actor, { cycleId, view: 'preview', uid },
    { now: fakeNow }), { code: 'DP_PAYROLL_FINANCE_ALIAS_COLLISION' });
  await collisionRef.delete();
  const duplicateRef = track(financialDbAdmin.collection('expenses').doc(`salary-${suffix}-duplicate`));
  await duplicateRef.set({ workspaceId, employeeId, payrollEarningType: 'salary', provisionType: 'forecast',
    status: 'provisioned', provisionSeriesKey: payrollSalaryProvisionSeriesKey(employeeId),
    provisionCompetence: competence, totalValue: 1900 });
  await assert.rejects(readPayrollFinancePreview(actor, { cycleId, view: 'preview', uid },
    { now: fakeNow }), { code: 'DP_PAYROLL_FINANCE_PROVISION_UNPROVEN' });
  await duplicateRef.delete();
  const preview = await readPayrollFinancePreview(actor, { cycleId, view: 'preview', uid }, { now: fakeNow });
  assert.equal(preview.provision.id, provisionId);
  assert.equal(preview.provision.identitySource, 'main.users');
  // Competência 2026-11 vence no sábado 2026-12-05 (sábado conta); em 09/12 o prazo já passou e a data vira hoje.
  assert.equal(preview.paymentDeadline, '2026-12-05');
  assert.equal(preview.paymentLate, true);
  assert.equal(preview.suggestedScheduledFor, input.scheduledFor);
  const early = await readPayrollFinancePreview(actor, { cycleId, view: 'preview', uid }, { now: () => new Date('2026-12-01T12:00:00Z') });
  assert.equal(early.paymentLate, false);
  assert.equal(early.suggestedScheduledFor, '2026-12-05');
  assert.equal(preview.receiptVersionId, input.receiptVersionId);
  assert.equal(preview.expectedCycleRevision, input.expectedCycleRevision);
  assert.deepEqual({ uid: preview.uid, employeeId: preview.employeeId, receiptHash: preview.receiptHash,
    approvedStatementHash: preview.approvedStatementHash },
  { uid: input.uid, employeeId: input.employeeId, receiptHash: input.receiptHash,
    approvedStatementHash: input.approvedStatementHash });
  let calls = 0;
  const createOrder = async (request, paymentActor) => {
    calls += 1;
    assert.ok([actorUid, `${actorUid}-second`].includes(paymentActor.uid), 'ator financeiro continua humano autenticado');
    assert.equal(request.sourceType, 'salary'); assert.equal(request.amount, 1800);
    if (calls === 1) throw new Error('Demo provider interruption before order');
    const found = await createPaymentRequest(request, paymentActor);
    assert.equal(found.id, orderId);
    throw new Error('Demo provider interruption after order');
  };
  const deps = { createOrder, reconcile: reconcileExpenseProvisionOnServer, now: fakeNow };
  await closureRef.update({ [`completions.${uid}`]: null });
  await assert.rejects(handoffPayrollReceiptToFinance(actor, input, deps),
    { code: 'DP_PAYROLL_CLOSURE_STALE' });
  assert.equal((await provisionRef.get()).get('status'), 'provisioned');
  await closureRef.update({ [`completions.${uid}`]: { version: 2,
    parts: { [organizationKey]: 2, [otherPartKey]: 1 } } });
  await assert.rejects(handoffPayrollReceiptToFinance(actor, { ...input, scheduledFor: '2026-12-08' }, deps),
    { code: 'DP_PAYROLL_FINANCE_DATE_PAST' });
  await assert.rejects(handoffPayrollReceiptToFinance(actor, { ...input, scheduledFor: '2026-12-10' }, deps),
    { code: 'DP_PAYROLL_FINANCE_DATE_DEADLINE' });
  assert.equal((await provisionRef.get()).get('status'), 'provisioned');
  assert.equal((await hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(handoffId).get()).exists, false);
  await assert.rejects(handoffPayrollReceiptToFinance({ ...actor,
    permissions: { dp: { view: true, payroll: { view: true, handoffFinance: false } } } }, input,
  deps), { code: 'DP_PAYROLL_PERMISSION_DENIED' });
  await originalRef.update({ paymentRequestId: 'ordem-do-antecedente' });
  await assert.rejects(handoffPayrollReceiptToFinance(actor, input, deps), { code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT' });
  assert.equal((await originalRef.get()).get('paymentRequestId'), 'ordem-do-antecedente');
  await originalRef.set(original);
  // The canonical source can already have an order even without an expense pointer.
  const intentRef = hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(handoffId);
  await requestRef.create({ workspaceId, sourceType: 'salary', sourceId: expenseId, expenseId,
    beneficiaryReference: { sourceType: 'employee', sourceId: employeeId }, amount: 1800.01,
    scheduledFor: input.scheduledFor, status: 'awaiting_financial_authorization' });
  const discoveryRefs = [intentRef, receiptRef, provisionRef, expenseRef, requestRef];
  const untouched = await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data())));
  await assert.rejects(handoffPayrollReceiptToFinance(actor, input, deps), { code: 'DP_PAYROLL_FINANCE_ORDER_INCONSISTENT' });
  assert.deepEqual(await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data()))), untouched);
  assert.equal(calls, 0);
  await requestRef.delete();
  await assert.rejects(handoffPayrollReceiptToFinance(actor, input, deps), /Demo provider interruption/);
  assert.equal((await expenseRef.get()).get('totalValue'), 1800);
  assert.equal((await provisionRef.get()).get('status'), 'reconciled');
  assert.equal((await hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(handoffId).get()).get('status'), 'expense_ready');
  const partial = await expenseRef.get();
  const operation = partial.get('payrollFinanceOperation');
  assert.equal(operation.operationId, input.operationId);
  assert.equal((await requestRef.get()).exists, false);
  await assert.rejects(handoffPayrollReceiptToFinance(actor, { ...input, operationId: randomUUID() }, deps),
    { code: 'DP_PAYROLL_FINANCE_HANDOFF_CONFLICT' });
  await expenseRef.update({ 'payrollFinanceOperation.operationHash': hash(['divergent']) });
  await assert.rejects(handoffPayrollReceiptToFinance(actor, input, deps), { code: 'DP_PAYROLL_FINANCE_HANDOFF_CONFLICT' });
  await expenseRef.update({ payrollFinanceOperation: operation });
  const existingOrder = { workspaceId, sourceType: 'salary', sourceId: expenseId, expenseId, paymentRail: 'pix',
    beneficiaryReference: { sourceType: 'employee', sourceId: employeeId }, amount: 1800.01,
    description: partial.get('description'), scheduledFor: input.scheduledFor, payrollFinanceOperation: operation,
    status: 'awaiting_financial_authorization', proofStoragePath: null, idempotencyKey: 'demo-existing-order' };
  await requestRef.create(existingOrder);
  await intentRef.update({ status: 'prepared' });
  const beforeDivergent = await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data())));
  await assert.rejects(handoffPayrollReceiptToFinance(actor, input, deps), { code: 'DP_PAYROLL_FINANCE_ORDER_INCONSISTENT' });
  assert.deepEqual(await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data()))), beforeDivergent,
    'o handoff recusa 1 centavo antes de alterar intencao, recibo, provisao, despesa ou ordem');
  // Also exercise the final financial transaction if an order appears after
  // the HR preflight, retaining the strict-cent guard before linking the expense.
  await intentRef.update({ status: 'expense_ready' });
  const beforeLateOrder = await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data())));
  await assert.rejects(createPaymentRequest({ sourceType: 'salary', sourceId: expenseId, expenseId,
    beneficiaryReference: existingOrder.beneficiaryReference, amount: 1800, description: existingOrder.description,
    scheduledFor: input.scheduledFor }, { uid: actorUid, email: null }), /existente diverge/i);
  assert.deepEqual(await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data()))), beforeLateOrder);
  await intentRef.update({ status: 'prepared' });
  // The next phase explicitly corrects the same fixture to exercise valid replay.
  await requestRef.update({ amount: 1800 });
  await cycleRef.update({ revision: 6 }); // outra pessoa mudou o ciclo, sem alterar este recibo
  const pending = await readPayrollFinancePreview(actor, { cycleId, view: 'preview', uid }, { now: fakeNow });
  assert.equal(pending.pendingHandoff.operationId, input.operationId);
  assert.equal(pending.pendingHandoff.expectedCycleRevision, input.expectedCycleRevision);
  const secondActor = { ...actor, decoded: { uid: `${actorUid}-second` } };
  const resumedInput = { ...input, expectedCycleRevision: pending.pendingHandoff.expectedCycleRevision,
    operationId: pending.pendingHandoff.operationId };
  await assert.rejects(handoffPayrollReceiptToFinance(secondActor, resumedInput, deps), /Demo provider interruption after order/);
  assert.equal((await requestRef.get()).get('status'), 'awaiting_financial_authorization');
  const result = await handoffPayrollReceiptToFinance(secondActor, resumedInput, deps);
  assert.deepEqual({ request: result.paymentRequestId, status: result.paymentRequestStatus },
    { request: orderId, status: 'awaiting_financial_authorization' });
  assert.equal(calls, 2);
  assert.equal((await handoffPayrollReceiptToFinance(actor, input, deps)).replayed, true);
  // Liberação de uma vez: cria (ou retoma), autoriza e envia; o Inter é simulado e nada sai para o banco.
  const releaser = { ...actor, permissions: { dp: { view: true, payroll: { view: true, handoffFinance: true } },
    financial: { view: true, paymentRequests: { view: true, authorize: true, submit: true } } } };
  const sent = [], releaseDeps = { ...deps, interConfigured: () => true,
    authorize: async (id, who) => { sent.push(['authorize', id, who.uid]); return { status: 'ready_to_submit' }; },
    submit: async (id, who) => { sent.push(['submit', id, who.uid]); return { status: 'awaiting_bank_approval' }; } };
  await assert.rejects(releasePayrollPaymentsToBank(actor, { cycleId, expectedCycleRevision: 6 }, releaseDeps), { code: 'DP_PAYROLL_RELEASE_FORBIDDEN' });
  await assert.rejects(releasePayrollPaymentsToBank(releaser, { cycleId, expectedCycleRevision: 5 }, releaseDeps), { code: 'DP_PAYROLL_RELEASE_STALE' });
  await receiptRef.update({ status: 'divergent' });
  await assert.rejects(releasePayrollPaymentsToBank(releaser, { cycleId, expectedCycleRevision: 6 }, releaseDeps), { code: 'DP_PAYROLL_RELEASE_INCOMPLETE' });
  await receiptRef.update({ status: 'approved' });
  assert.deepEqual(sent, [], 'nada é autorizado nem enviado quando a liberação é recusada');
  const released = await releasePayrollPaymentsToBank(releaser, { cycleId, expectedCycleRevision: 6 }, releaseDeps);
  assert.deepEqual(released.results, [{ uid, status: 'submitted', paymentRequestId: orderId }]);
  assert.deepEqual(sent, [['authorize', orderId, actorUid], ['submit', orderId, actorUid]]);
  sent.length = 0;
  const offline = await releasePayrollPaymentsToBank(releaser, { cycleId, expectedCycleRevision: 6 }, { ...releaseDeps, interConfigured: () => false });
  assert.deepEqual(offline.results, [{ uid, status: 'authorized_not_submitted', paymentRequestId: orderId }]);
  assert.deepEqual(sent, [['authorize', orderId, actorUid]], 'sem Inter configurado só autoriza, não envia');
  assert.equal(calls, 2, 'liberar não cria segunda ordem');
  const actualCount = await financialDbAdmin.collection('expenses').where('payrollReceiptId', '==', receiptId).limit(2).get();
  const orderCount = await financialDbAdmin.collection('bankPaymentRequests').where('expenseId', '==', expenseId).limit(2).get();
  assert.deepEqual(actualCount.docs.map((doc) => doc.id), [expenseId]);
  assert.equal(actualCount.docs[0].createTime.isEqual(partial.createTime), true);
  assert.deepEqual(orderCount.docs.map((doc) => doc.id), [orderId]);
  assert.deepEqual((await originalRef.get()).data(), original);
  await requestRef.update({ 'payrollFinanceOperation.operationId': randomUUID() });
  const beforeWrongOperation = await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data())));
  await assert.rejects(handoffPayrollReceiptToFinance(actor, input, deps), { code: 'DP_PAYROLL_FINANCE_ORDER_INCONSISTENT' });
  assert.deepEqual(await Promise.all(discoveryRefs.map((ref) => ref.get().then((doc) => doc.data()))), beforeWrongOperation);
  await requestRef.update({ payrollFinanceOperation: operation });
  assert.equal(calls, 2, 'retry não emite segunda ordem');
  const status = await readRegionalPayrollPaymentStatus(actor, { cycleId });
  assert.equal(status.people[0].paymentStatus, 'awaiting_financial_authorization');
  assert.equal(status.people[0].tracking.phase, 'payment_requested');
  assert.equal(status.people[0].tracking.steps.find((step) => step.key === 'paid').at, null, 'sem horário gravado, nada é inventado');
  const request = { id: orderId, workspaceId, sourceType: 'salary', sourceId: expenseId,
    expenseId, paymentRail: 'pix', beneficiaryReference: { sourceType: 'employee', sourceId: employeeId },
    amount: 1800, status: 'awaiting_financial_authorization', idempotencyKey: 'demo' };
  assert.equal(financialServiceApprovalRejection({ request, inboxMessageId: '', inboxMessage: null,
    allowedSourceIds: new Set([expenseId]), workspaceId, today: '2026-12-09' }), 'origem não autorizada');
  const salaryRequestInput = { sourceType: 'salary', sourceId: expenseId, expenseId,
    beneficiaryReference: { sourceType: 'employee', sourceId: employeeId }, amount: 1800,
    description: (await expenseRef.get()).get('description'), scheduledFor: input.scheduledFor };
  await assert.rejects(createPaymentRequest(salaryRequestInput, { uid: actorUid, email: null },
    async () => { await expenseRef.update({ totalValue: 1700 }); }), /valor do Pix diverge/i);
  await expenseRef.update({ totalValue: 1800 });
  let bankCalls = 0;
  const forbiddenBank = async () => { bankCalls += 1; throw new Error('Banco real proibido no ensaio demo'); };
  const timeCoverageId = responsibilityCoverageId(workspaceId, 'time', { kind: 'unit', id: otherUnitId });
  const timeProfileId = `${actorUid}-time-profile`;
  await Promise.all([
    track(dbAdmin.collection('profiles').doc(timeProfileId)).set({ permissions: { dp: { view: true,
      timeClosure: { reopen: true } } } }),
    track(dbAdmin.collection('dp_responsibilityCoverages').doc(timeCoverageId)).set({ workspaceId,
      activity: 'time', scope: { kind: 'unit', id: otherUnitId }, state: 'active', version: 1,
      levels: [{ kind: 'people', personIds: [actorUid] }], participantKeys: [`main.users:${actorUid}`] }),
    track(dbAdmin.collection('users').doc(actorUid)).set({ isActive: true, profileId: timeProfileId,
      unitAccessScope: 'selected', unitAccessUnitIds: [unitId, otherUnitId] }),
  ]);
  track(repPCompetenceFenceRef(hrDbAdmin, workspaceId, competence));
  const reopened = await reopenOrganizationCompetence({ ...actor,
    userDoc: { ...actor.userDoc, unitAccessUnitIds: [unitId, otherUnitId] }, permissions: { dp: { view: true, timeClosure: { reopen: true } } } },
  { competence, organizationKey: otherPartKey, expectedVersion: 1, reason: 'Revisão do ponto antes de autorizar salário' },
  { hrDb: hrDbAdmin, repDb: hrDbAdmin, mainDb: dbAdmin,
    clock: { read: async () => ({ instant: fakeNow() }) },
    deleteDocument: async () => { throw new Error('Provider não deve ser chamado'); },
    hasProviderAct: async () => { throw new Error('Provider não deve ser chamado'); } });
  assert.equal(reopened.status, 'open');
  assert.equal((await closureRef.get()).get('organizations')[organizationKey].manifestHash, 'manifest');
  await assert.rejects(authorizePaymentRequest(orderId, { uid: actorUid, email: 'operator@example.test' }, forbiddenBank),
    /fonte aprovada da folha mudou/i);
  await requestRef.update({ status: 'ready_to_submit' });
  await assert.rejects(submitPaymentRequest(orderId, { uid: actorUid, email: 'operator@example.test' },
    undefined, forbiddenBank), /fonte aprovada da folha mudou/i);
  assert.equal(bankCalls, 0);
  assert.equal((await hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(handoffId).get()).get('status'),
    'needs_financial_treatment');
  await requestRef.update({ status: 'awaiting_financial_authorization' });
  await closureRef.update({ [`organizations.${otherPartKey}.status`]: 'closed',
    [`completions.${uid}`]: { version: 2, parts: { [organizationKey]: 2, [otherPartKey]: 1 } } });
  await closureRef.update({ [`organizations.${otherPartKey}.manifestHash`]: 'changed-manifest' });
  await assert.rejects(authorizePaymentRequest(orderId, { uid: actorUid, email: 'operator@example.test' }, forbiddenBank),
    /fonte aprovada da folha mudou/i);
  await closureRef.update({ [`organizations.${otherPartKey}.manifestHash`]: 'other-manifest' });
  await receiptRef.update({ receiptHash: 'e'.repeat(64) });
  await assert.rejects(authorizePaymentRequest(orderId, { uid: actorUid, email: 'operator@example.test' }, forbiddenBank),
    /fonte aprovada da folha mudou/i);
  await requestRef.update({ status: 'ready_to_submit' });
  await assert.rejects(submitPaymentRequest(orderId, { uid: actorUid, email: 'operator@example.test' },
    undefined, forbiddenBank),
    /fonte aprovada da folha mudou/i);
  assert.equal(bankCalls, 0, 'nenhum transporte bancário deve ser chamado');
  assert.equal((await hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(handoffId).get()).get('status'),
    'needs_financial_treatment');
  assert.equal((await receiptRef.get()).get('financialStatus'), 'needs_financial_treatment');
  await requestRef.update({ status: 'awaiting_financial_authorization' });
  await receiptRef.update({ receiptHash });
  const owner = { ...actor, decoded: { uid }, viewAs: null, permissions: {} };
  assert.deepEqual(await readOwnPayrollPreview(owner, { competence, view: 'detail' }), { status: 'not_available' });
  const ownedCycles = await readOwnPayrollPayment(owner, { competence, view: 'list' });
  assert.equal(ownedCycles.items.length, 2);
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, view: 'status' })).status, 'awaiting_financial_authorization');
  assert.deepEqual(await readOwnPayrollPayment(owner, { competence, cycleId: secondCycleId, view: 'status' }), { status: 'not_available' });
  assert.deepEqual(await readOwnPayrollPayment({ ...owner, decoded: { uid: otherUid } },
    { competence, cycleId, view: 'status' }), { status: 'not_available' });
  await dbAdmin.collection('users').doc(otherUid).update({ workspaceId: 'foreign' });
  await assert.rejects(readOwnPayrollPayment({ ...owner, decoded: { uid: otherUid } },
    { competence, cycleId: secondCycleId, view: 'status' }), { code: 'DP_PAYROLL_OWNER_LINK_MISSING' });
  await assert.rejects(readOwnPayrollPayment({ ...owner, viewAs: { uid: actorUid } }, { competence, cycleId, view: 'status' }),
    { code: 'DP_PAYROLL_OWNER_CONTEXT_DENIED' });
  await assert.rejects(readOwnPayrollPayment(owner, { competence, cycleId, view: 'proof' }), { code: 'DP_PAYROLL_OWNER_PROOF_NOT_PAID' });
  const proofPath = `financial/payment-proofs/${orderId}/comprovante-pagamento.pdf`;
  const proofBytes = Buffer.from('%PDF-1.4\n%%EOF');
  const proofHash = createHash('sha256').update(proofBytes).digest('hex');
  const proofGeneration = '101';
  track(financialDbAdmin.collection('payments').doc(`inter_${orderId}`));
  track(financialDbAdmin.collection('transactions').doc(`inter_${orderId}`));
  await requestRef.update({ status: 'paid', proofStoragePath: proofPath, proofSha256: proofHash, proofGeneration,
    paidAt: '2026-12-10T12:00:00' });
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, view: 'status' })).paidAt, '2026-12-10');
  assert.equal((await requestRef.get()).get('paidAt'), '2026-12-10T12:00:00');
  await requestRef.update({ paidAt: '2026-12-10T12:00:00.000Z' });
  await closureRef.update({ [`organizations.${organizationKey}.status`]: 'open', [`completions.${uid}`]: null });
  const paidRequest = { id: orderId, ...(await requestRef.get()).data() };
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, view: 'status' })).proofAvailable, false,
    'pedido pinado antes da projeção financeira não libera bytes');
  await completeSource(paidRequest);
  await completeSource(paidRequest);
  const paymentRef = financialDbAdmin.collection('payments').doc(`inter_${orderId}`);
  const transactionRef = financialDbAdmin.collection('transactions').doc(`inter_${orderId}`);
  assert.equal((await paymentRef.get()).get('paymentRequestId'), orderId);
  assert.equal((await transactionRef.get()).get('paymentRequestId'), orderId);
  for (const [ref, field, altered] of [
    [paymentRef, 'proofStoragePath', 'financial/payment-proofs/other/comprovante-pagamento.pdf'],
    [paymentRef, 'paidAt', '2026-12-11T12:00:00.000Z'],
    [paymentRef, 'proofSha256', '0'.repeat(64)],
    [transactionRef, 'proofStoragePath', 'financial/payment-proofs/other/comprovante-pagamento.pdf'],
    [transactionRef, 'date', '2026-12-11T12:00:00.000Z'],
    [transactionRef, 'proofGeneration', '102'],
    [expenseRef, 'paymentProofStoragePath', 'financial/payment-proofs/other/comprovante-pagamento.pdf'],
    [expenseRef, 'paidAt', '2026-12-11T12:00:00.000Z'],
    [expenseRef, 'paymentProofGeneration', '102'],
  ]) {
    const original = (await ref.get()).get(field);
    await ref.update({ [field]: altered });
    await assert.rejects(completeSource(paidRequest), /Projeção salarial anterior incompleta ou divergente/,
      `${ref.path}.${field} divergente deve falhar`);
    await ref.update({ [field]: original });
  }
  for (const patch of [
    { proofStoragePath: 'financial/payment-proofs/other/comprovante-pagamento.pdf' },
    { paidAt: '2026-12-11T12:00:00.000Z' },
    { proofSha256: '0'.repeat(64) },
  ]) await assert.rejects(completeSource({ ...paidRequest, ...patch }));
  for (const patch of [
    { sourceId: 'other-expense' },
    { beneficiaryReference: { ...paidRequest.beneficiaryReference, sourceType: 'supplier' } },
    { beneficiaryReference: undefined },
  ]) await assert.rejects(completeSource({ ...paidRequest, ...patch }),
    /Origem salarial não corresponde à despesa e ao empregado/);
  await completeSource(paidRequest);
  assert.equal((await paymentRef.get()).get('paymentRequestId'), orderId);
  assert.equal((await transactionRef.get()).get('paymentRequestId'), orderId);
  const proof = await readOwnPayrollPayment(owner, { competence, cycleId, view: 'proof' }, {
    readProof: async () => ({ bytes: proofBytes, generation: proofGeneration }) });
  assert.equal(proof.status, 'paid'); assert.ok(proof.bytes.subarray(0, 5).equals(Buffer.from('%PDF-')));
  await receiptRef.update({ previousFinancialIntentId: handoffId });
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, source: 'previous', view: 'status' })).proofAvailable, true);
  // Interruption after request pin and before expense projection must expose no personal proof;
  // restoring the exact source pin models the idempotent same-DB projection retry.
  await expenseRef.update({ paymentProofSha256: null, paymentProofGeneration: null });
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, view: 'status' })).proofAvailable, false);
  await expenseRef.update({ paymentProofSha256: proofHash, paymentProofGeneration: proofGeneration });
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, view: 'status' })).proofAvailable, true);
  await assert.rejects(readOwnPayrollPayment(owner, { competence, cycleId, view: 'proof' }, {
    readProof: async () => ({ bytes: Buffer.from('%PDF-1.4\nOTHER\n%%EOF'), generation: proofGeneration }),
  }), { code: 'DP_PAYROLL_OWNER_PROOF_INVALID' });
  await assert.rejects(readOwnPayrollPayment(owner, { competence, cycleId, view: 'proof' }, {
    readProof: async () => ({ bytes: proofBytes, generation: '102' }),
  }), { code: 'DP_PAYROLL_OWNER_PROOF_INVALID' });
  await expenseRef.update({ paymentProofGeneration: '102' });
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, view: 'status' })).proofAvailable, false);
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, source: 'previous', view: 'status' })).proofAvailable, false);
  await expenseRef.update({ paymentProofGeneration: proofGeneration });
  const oldOrderId = `${orderId}-historical`, oldIntentId = `${handoffId}-historical`;
  track(financialDbAdmin.collection('bankPaymentRequests').doc(oldOrderId));
  track(hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(oldIntentId));
  await financialDbAdmin.collection('bankPaymentRequests').doc(oldOrderId).set({ workspaceId, status: 'paid',
    sourceType: 'salary', sourceId: expenseId, expenseId, amount: 1800,
    beneficiaryReference: { sourceType: 'employee', sourceId: employeeId },
    proofStoragePath: `financial/payment-proofs/${oldOrderId}/comprovante-pagamento.pdf`,
    proofSha256: proofHash, proofGeneration: '100' });
  await hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(oldIntentId).set({ workspaceId, uid, employeeId,
    cycleId, expenseId, paymentRequestId: oldOrderId, receiptHash });
  await receiptRef.update({ previousFinancialIntentId: oldIntentId });
  await assert.rejects(readOwnPayrollPayment(owner, { competence, cycleId, source: 'previous', view: 'proof' }, {
    readProof: async () => { throw new Error('Storage não deve ser lido com request histórico incompatível'); },
  }), { code: 'DP_PAYROLL_OWNER_PROOF_MISMATCH' });
  await requestRef.update({ proofStoragePath: `financial/payment-proofs/other/comprovante-pagamento.pdf` });
  assert.equal((await readOwnPayrollPayment(owner, { competence, cycleId, view: 'status' })).proofAvailable, false);
  await assert.rejects(readOwnPayrollPayment(owner, { competence, cycleId, view: 'proof' },
    { readProof: async () => ({ bytes: proofBytes, generation: proofGeneration }) }), { code: 'DP_PAYROLL_OWNER_PROOF_NOT_PAID' });
  track(expenseRef); track(requestRef); track(hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(handoffId));
  track(hrDbAdmin.collection('dp_payrollFinanceHandoffEvents').doc(`${handoffId}_prepared`));
  track(hrDbAdmin.collection('dp_payrollFinanceHandoffEvents').doc(`${handoffId}_order`));
});
