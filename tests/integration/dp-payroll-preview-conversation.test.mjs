import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import test from 'node:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { payrollPreviewId } = await import('../../src/features/dp/payroll-cycle/payroll-preview.server.ts');
const { readPayrollReleaseReadiness, releasePayrollPreview, readOwnPayrollPreview } = await import('../../src/features/dp/payroll-cycle/payroll-preview.server.ts');
const { payrollCycleId } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
const { payrollRubricCatalogId } = await import('../../src/features/dp/payroll-cycle/statement.ts');
const { readPayrollPdfPages } = await import('../../src/features/dp/payroll-cycle/pdf-pages.server.ts');
const { PAYROLL_SIGNATURE_GEOMETRY } = await import('../../src/features/dp/time-adjustments/closing-package.ts');
const { processAutentiqueWebhookRequest } = await import('../../src/features/hr/documents/autentique-webhook.server.ts');
const { competenceDocument } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { deliverPayrollNotice } = await import('../../src/features/dp/payroll-cycle/payroll-notification.server.ts');
const { actOnOwnPayrollConversation, actOnStaffPayrollConversation, replyPayrollConversation, readOwnPayrollConversation,
  readStaffPayrollConversations, closeInactivePayrollConversations } = await import('../../src/features/dp/payroll-cycle/payroll-conversations.server.ts');
const { actOnOwnPayrollSignature, projectPayrollSignatureEvent } = await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts');
const { payrollSemanticHash } = await import('../../src/features/dp/payroll-cycle/semantic-hash.ts');
const { MIRROR_PREVIEW_SNAPSHOT, mirrorSnapshotHash } = await import('../../src/features/dp/time-adjustments/mirror-core.ts');
const { responsibilityCoverageId } = await import('../../src/features/dp/responsibility-coverage/service.server.ts');
const { currentPayrollPreview } = await import('../../src/features/dp/payroll-cycle/preview-head.server.ts');
const frozenFields = ['schemaVersion', 'workspaceId', 'uid', 'employeeId', 'competence', 'cycleId', 'receiptId',
  'receiptVersionId', 'receiptHash', 'visualHash', 'derivedDocumentId', 'derivedHash', 'statementVersionId',
  'statementHash', 'employerCnpj', 'closureVersion', 'closureParts', 'mirrorHash', 'mirrorSnapshot', 'printed',
  'rubricManifest', 'unitIds'];

async function seedActionableClosure(t, { workspaceId, competence, uid, cycleId, unitId }) {
  const closure = competenceDocument(hrDbAdmin, workspaceId, competence);
  const version = closure.collection('versions').doc('1'), person = version.collection('people').doc(uid);
  const cycle = hrDbAdmin.collection('dp_payrollCycles').doc(cycleId);
  const organizationKey = 'unit:' + unitId, manifestHash = 'a'.repeat(64);
  t.after(async () => Promise.all([person.delete(), version.delete(), closure.delete(), cycle.delete()]));
  await Promise.all([
    closure.set({ workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: 1,
      manifestHash, unitIds: [unitId], peopleCount: 1, frozenDays: { [uid]: '1'.repeat(30) } } },
      completions: { [uid]: { version: 1, parts: { [organizationKey]: 1 } } } }),
    version.set({ workspaceId, competence, organizationKey, manifestHash }), person.set({ uid }),
    cycle.set({ workspaceId, competence, organizationKey, closureVersion: 1, closureManifestHash: manifestHash,
      unitIds: [unitId], personCount: 1, subjectKeys: [`main.users:${uid}`] }),
  ]);
}

test('liberação regional U1+U2 fixa pessoa U1; atendimento só pelo nomeado U1', async (t) => {
  const { createHash } = await import('node:crypto');
  const sha = (value) => createHash('sha256').update(value).digest('hex');
  const workspaceId = `scope-${randomUUID().slice(0, 8)}`, competence = '2026-11', uid = `${workspaceId}-uid`;
  const employeeId = `${workspaceId}-employee`, otherUid = `${workspaceId}-other`, u1 = `${workspaceId}-u1`, u2 = `${workspaceId}-u2`;
  const managerUid = `${workspaceId}-manager`, hr1 = `${workspaceId}-hr1`, hr2 = `${workspaceId}-hr2`;
  const org = `${workspaceId}-org`, organizationKey = `org:${org}`;
  const cycleId = payrollCycleId(workspaceId, competence, organizationKey, 1), versionId = 'a'.repeat(64);
  const receiptId = sha(JSON.stringify([cycleId, uid])), otherReceiptId = sha(JSON.stringify([cycleId, otherUid]));
  const pageId = sha(`${versionId}:1`), statementId = `${workspaceId}-statement`;
  const bindingId = `${workspaceId}-binding`, artifactId = `${workspaceId}-artifact`, cnpj = '11222333000181';
  const statementHash = 'b'.repeat(64), receiptHash = 'c'.repeat(64), visualHash = 'd'.repeat(64), derivedHash = 'e'.repeat(64);
  const headId = sha(JSON.stringify([workspaceId, uid])), historyId = `${headId}_r1`;
  const rubricId = payrollRubricCatalogId(workspaceId, cnpj, 'R001');
  const printed = { employerCnpj: cnpj, registration: 'M-1', printedName: 'Pessoa demo', printedCompetence: competence,
    ambiguous: false, continuesOnNextPage: false, warnings: [],
    lines: [{ code: 'R001', description: 'Salário', side: 'earning', reference: '30 dias', amountCents: 10000, unreadable: false }],
    bases: [], totals: [{ label: 'Bruto', amountCents: 10000 }, { label: 'Descontos', amountCents: 0 }, { label: 'Líquido', amountCents: 10000 }] };
  const mirror = JSON.parse(JSON.stringify(MIRROR_PREVIEW_SNAPSHOT)
    .replaceAll('2026-01', '2026-11').replaceAll('2026-02-02', '2026-12-02'));
  mirror.workspaceId = workspaceId; mirror.competence = competence; mirror.closureVersion = 1;
  mirror.employee.uid = uid; mirror.employee.name = 'Pessoa da unidade U1'; mirror.employer.cnpj = cnpj;
  const manifestHash = 'f'.repeat(64), artifactPath = `hr/payroll-cycles/${workspaceId}/${cycleId}/people/${uid}/receipts/${versionId}/${derivedHash}.pdf`;
  const profileId = `${workspaceId}-profile`;
  const refs = []; const put = (ref, data) => { refs.push(ref); return ref.set(data); };
  t.after(async () => { await Promise.all(refs.reverse().map((ref) => ref.delete().catch(() => undefined))); });
  await Promise.all([
    put(dbAdmin.collection('dp_units').doc(u1), { workspaceId, organizationId: org, name: 'U1' }),
    put(dbAdmin.collection('dp_units').doc(u2), { workspaceId, organizationId: org, name: 'U2' }),
    put(dbAdmin.collection('profiles').doc(profileId), { permissions: { dp: { view: true, payslips: { respond: true } } } }),
    put(dbAdmin.collection('users').doc(uid), { hrEmployeeId: employeeId, isActive: true }),
    put(dbAdmin.collection('users').doc(hr1), { isActive: true, username: 'RH U1', profileId,
      unitAccessScope: 'selected', unitAccessUnitIds: [u1] }),
    put(dbAdmin.collection('users').doc(hr2), { isActive: true, username: 'RH U2', profileId,
      unitAccessScope: 'selected', unitAccessUnitIds: [u2] }),
    put(hrDbAdmin.collection('employees').doc(employeeId), { auth_uid: uid }),
    put(dbAdmin.collection('dp_employmentReferenceHeads').doc(headId), { historyId, revision: 1 }),
    put(dbAdmin.collection('dp_employmentReferenceHistories').doc(historyId), { workspaceId, userId: uid, historyId, revision: 1,
      periods: [{ validFrom: '2026-11-17', employmentRelationshipType: 'clt', employerUnitId: u1,
        unitId: u1, unitIds: [u1], jobFunctionIds: [], sourceDocumentId: 'published-demo', sourceReason: 'Demo',
        jobRoleName: null, jobFunctionNames: [], employer: { unitId: u1, unitName: 'Fiscal', address: 'Demo', cnpj,
          identityStatus: 'catalog_identifiers_consistent_unverified' } }] }),
    put(hrDbAdmin.collection('dp_payrollCycles').doc(cycleId), { workspaceId, competence, organizationKey,
      unitIds: [u1, u2], closureVersion: 1, closureManifestHash: manifestHash, personCount: 2,
      subjectKeys: [`main.users:${uid}`, `main.users:${otherUid}`], revision: 4,
      latestReceiptVersionId: versionId,
      approvedStatementVersionId: statementId, approvedStatementHash: statementHash }),
    put(hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId), { workspaceId, cycleId, uid, employeeId, competence,
      subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`], status: 'approved', versionId,
      receiptHash, pageId, analysisHash: 'analysis', derivedDocumentId: artifactId, derivedHash,
      attestedVisualHash: visualHash, approvedStatementVersionId: statementId, approvedStatementHash: statementHash,
      bindingId, bindingVersion: 1 }),
    put(hrDbAdmin.collection('dp_payrollReceiptPages').doc(pageId), { versionId, analysisHash: 'analysis',
      visualHash, suggestion: { people: [printed] } }),
    put(hrDbAdmin.collection('employeeDocuments').doc(artifactId), { workspaceId, status: 'stored', accessPolicyId: 'ADMIN_ONLY',
      contentHash: derivedHash, storagePath: artifactPath, sourceVisualHash: visualHash }),
    put(hrDbAdmin.collection('dp_payrollStatementVersions').doc(statementId), { workspaceId, cycleId, status: 'approved',
      statementHash, rubricManifest: [{ id: rubricId, version: 1, evidenceHash: 'rubric-evidence' }] }),
    put(hrDbAdmin.collection('dp_payrollIdentityBindings').doc(bindingId), { uid, employeeId, version: 1,
      employerCnpj: cnpj, employmentHistoryId: historyId, employmentRevision: 1 }),
    put(hrDbAdmin.collection('dp_payrollRubricEvents').doc(`${rubricId}_1`), { workspaceId, version: 1,
      evidenceHash: 'rubric-evidence', explanation: null }),
    put(dbAdmin.collection('dp_responsibilityCoverages').doc(responsibilityCoverageId(workspaceId, 'payslips', { kind: 'unit', id: u1 })),
      { workspaceId, activity: 'payslips', scope: { kind: 'unit', id: u1 }, state: 'active', version: 1,
        levels: [{ kind: 'people', personIds: [hr1] }], participantKeys: [`main.users:${hr1}`] }),
    put(dbAdmin.collection('dp_responsibilityCoverages').doc(responsibilityCoverageId(workspaceId, 'payslips', { kind: 'unit', id: u2 })),
      { workspaceId, activity: 'payslips', scope: { kind: 'unit', id: u2 }, state: 'active', version: 1,
        levels: [{ kind: 'people', personIds: [hr2] }], participantKeys: [`main.users:${hr2}`] }),
  ]);
  const closureRef = competenceDocument(hrDbAdmin, workspaceId, competence);
  await put(closureRef, { workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: 1,
    manifestHash, unitIds: [u1, u2], peopleCount: 2, frozenDays: { [uid]: '1'.repeat(30) + '0', [otherUid]: '1'.repeat(30) + '0' } } },
    completions: Object.fromEntries([uid, otherUid].map((id) => [id, { version: 1, parts: { [organizationKey]: 1 } }])) });
  await Promise.all([
    put(closureRef.collection('versions').doc('1'), { workspaceId, competence, organizationKey, manifestHash }),
    ...[uid, otherUid].map((id) => put(closureRef.collection('versions').doc('1').collection('people').doc(id), { uid: id })),
    put(closureRef.collection('versions').doc('1').collection('mirrors').doc(uid), { snapshot: mirror,
      snapshotHash: mirrorSnapshotHash(mirror) }),
  ]);
  const otherReceiptRef = hrDbAdmin.collection('dp_payrollReceipts').doc(otherReceiptId);
  refs.push(otherReceiptRef);
  await otherReceiptRef.set({ workspaceId, cycleId, uid: otherUid, competence, status: 'divergent', versionId });
  const correctedOtherVersion = '9'.repeat(64);
  await Promise.all([
    otherReceiptRef.update({ status: 'approved', versionId: correctedOtherVersion }),
    hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).update({ latestReceiptVersionId: correctedOtherVersion, revision: 5 }),
  ]);
  const manager = { workspace_id: workspaceId, decoded: { uid: managerUid }, viewAs: null,
    userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [u1, u2] }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true, releaseReceipts: true } } } };
  const ready = await readPayrollReleaseReadiness(manager, { cycleId, uid });
  assert.deepEqual(ready, { cycleId, uid, receiptVersionId: versionId, receiptHash, visualHash,
    closureVersion: 1, expectedCycleRevision: 5, expectedPreviewRevision: 0, replacesPreview: false,
    existingPreviewId: payrollPreviewId(workspaceId, competence, uid), existingStatus: null });
  const { existingPreviewId: _existingPreviewId, existingStatus: _existingStatus, replacesPreview: _replacesPreview, ...releaseInput } = ready;
  const releaseOperationId = randomUUID();
  const released = await releasePayrollPreview(manager, { ...releaseInput, operationId: releaseOperationId });
  const previewRef = hrDbAdmin.collection('dp_payrollPersonPreviews').doc(released.previewId);
  const releasedEventRef = hrDbAdmin.collection('dp_payrollPersonPreviewEvents').doc(`${released.previewId}_released`);
  const releaseNoticeRef = dbAdmin.collection('userNotifications').doc(payrollSemanticHash([releasedEventRef.path, uid]));
  refs.push(previewRef, releasedEventRef, releaseNoticeRef, (await currentPayrollPreview(hrDbAdmin, workspaceId, competence, uid)).head.ref);
  assert.deepEqual((await previewRef.get()).get('unitIds'), [u1]);
  assert.equal((await previewRef.get()).get('noticePending'), true);
  assert.equal((await readPayrollReleaseReadiness(manager, { cycleId, uid })).existingStatus, 'available');
  assert.equal((await releaseNoticeRef.get()).get('body'), 'Você tem uma atualização no Coala.');
  assert.equal((await releasePayrollPreview(manager, { ...releaseInput, operationId: releaseOperationId })).replayed, true);
  await releasedEventRef.update({ notificationStatus: 'pending', notificationId: null });
  let pushCalls = 0;
  await deliverPayrollNotice(releasedEventRef, workspaceId, uid, 'released', { push: async (input) => {
    pushCalls++; assert.equal(input.path, '/dashboard/collaborator'); assert.equal(input.recipientUid, uid);
    assert.match(input.eventId, /^[0-9a-f-]{36}$/); return { failed: 0 };
  } });
  assert.equal((await releasedEventRef.get()).get('notificationId'), releaseNoticeRef.id);
  assert.equal(pushCalls, 1);
  await releaseNoticeRef.update({ readAt: '2026-12-10T00:00:00Z' });
  assert.notEqual((await previewRef.get()).get('signatureStatus'), 'signed');
  const own = { workspace_id: workspaceId, decoded: { uid }, viewAs: null, permissions: {} };
  assert.deepEqual((await readOwnPayrollPreview(own, { view: 'notices', limit: 20 })).items.map((item) => item.competence), [competence]);
  await assert.rejects(actOnOwnPayrollSignature(own, { action: 'sign', competence,
    expectedPreviewHash: released.previewHash, operationId: randomUUID() }),
  { code: 'DP_PAYSLIP_SIGNER_EMAIL_MISSING' }); // A's source passed despite B's newer batch; no provider call.
  const opened = await actOnOwnPayrollConversation(own, { action: 'open', competence, expectedPreviewHash: released.previewHash,
    message: 'Gostaria de conferir uma rubrica.', operationId: randomUUID() });
  refs.push(hrDbAdmin.collection('dp_payrollConversations').doc(opened.conversationId));
  const staff1 = { workspace_id: workspaceId, decoded: { uid: hr1 }, viewAs: null,
    permissions: { dp: { view: true, payslips: { respond: true } } } };
  const staff2 = { ...staff1, decoded: { uid: hr2 } };
  assert.equal((await readStaffPayrollConversations(staff1, { limit: 10 })).items[0].displayName, 'Pessoa da unidade U1');
  await assert.rejects(readStaffPayrollConversations(staff2, { conversationId: opened.conversationId }),
    { code: 'DP_PAYSLIP_RESPOND_NOT_ASSIGNED' });
  const response = await replyPayrollConversation(staff1, { conversationId: opened.conversationId,
    expectedRevision: 1, message: 'Esta é a resposta do RH U1.', operationId: randomUUID() });
  assert.equal(response.revision, 2);
  assert.equal((await previewRef.get()).get('conversationStatus'), 'awaiting_employee');
  assert.equal((await previewRef.get()).get('noticePending'), true);
  const replyEventRef = hrDbAdmin.collection('dp_payrollConversationMessages').doc(response.messageId);
  const replyNoticeRef = dbAdmin.collection('userNotifications').doc(payrollSemanticHash([replyEventRef.path, uid]));
  refs.push(replyEventRef, replyNoticeRef);
  assert.equal((await replyNoticeRef.get()).get('ownerUid'), uid);
  assert.equal((await hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId).get()).get('versionId'), versionId);
  assert.equal((await otherReceiptRef.get()).get('versionId'), correctedOtherVersion);
  await hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId).update({ status: 'matched', versionId: correctedOtherVersion });
  await assert.rejects(readPayrollReleaseReadiness(manager, { cycleId, uid }),
    { code: 'DP_PAYROLL_PREVIEW_SOURCE_STALE' });
});

test('conversa pessoal pausa 12h enquanto RH deve responder; recusa e webhook preservam finalidade', async (t) => {
  const workspaceId = `preview-${randomUUID().slice(0, 8)}`, uid = `${workspaceId}-uid`;
  const hrUid = `${workspaceId}-hr`, employeeId = `${workspaceId}-employee`, unitId = `${workspaceId}-unit`;
  const competence = '2026-11', previewId = payrollPreviewId(workspaceId, competence, uid), cycleId = payrollSemanticHash([workspaceId, 'cycle']);
  await seedActionableClosure(t, { workspaceId, competence, uid, cycleId, unitId });
  const owner = { workspace_id: workspaceId, decoded: { uid }, viewAs: null, permissions: {} };
  const outsider = { ...owner, decoded: { uid: `${uid}-other` } };
  const staff = { workspace_id: workspaceId, decoded: { uid: hrUid }, viewAs: null,
    permissions: { dp: { view: true, payslips: { respond: true } } } };
  const refs = [dbAdmin.collection('users').doc(uid), dbAdmin.collection('users').doc(hrUid),
    hrDbAdmin.collection('employees').doc(employeeId), hrDbAdmin.collection('dp_payrollPersonPreviews').doc(previewId)];
  const freeze = { workspaceId, uid, employeeId, competence, cycleId, closureVersion: 1, unitIds: [unitId],
    mirrorSnapshot: { employee: { name: 'Pessoa demonstrativa' } } };
  const previewHash = payrollSemanticHash(Object.fromEntries(frozenFields.map((key) => [key, freeze[key]])));
  t.after(async () => { await Promise.all(refs.reverse().map((ref) => ref.delete().catch(() => undefined))); });
  await Promise.all([
    refs[0].set({ hrEmployeeId: employeeId, isActive: true }),
    refs[1].set({ username: 'Responsável RH', isActive: true }),
    refs[2].set({ auth_uid: uid }),
    refs[3].set({ ...freeze, status: 'available', previewHash,
      signatureStatus: 'not_started', unitIds: [unitId], subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`] }),
  ]);
  const at = (iso) => ({ mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(iso),
    coverage: async (_workspace, units, actor) => {
      assert.deepEqual(units, [unitId]);
      if (actor && actor.decoded.uid !== hrUid) throw Object.assign(new Error('not named'), { code: 'DP_PAYSLIP_RESPOND_NOT_ASSIGNED' });
    } });
  const opened = await actOnOwnPayrollConversation(owner, { action: 'open', competence,
    expectedPreviewHash: previewHash, message: 'Preciso revisar meu contracheque.', operationId: randomUUID() },
  at('2026-12-01T00:00:00Z'));
  const conversationRef = hrDbAdmin.collection('dp_payrollConversations').doc(opened.conversationId);
  refs.push(conversationRef);
  assert.equal((await closeInactivePayrollConversations(workspaceId, at('2026-12-10T00:00:00Z'))).closed, 0);
  await assert.rejects(readOwnPayrollConversation(outsider, { competence, conversationId: opened.conversationId }, at('2026-12-01T00:00:00Z')),
    { code: 'DP_PAYSLIP_CONVERSATION_OWNER_DENIED' });
  await assert.rejects(actOnOwnPayrollConversation({ ...owner, viewAs: { uid } }, { action: 'open', competence,
    expectedPreviewHash: previewHash, message: 'Tentativa proibida', operationId: randomUUID() }, at('2026-12-01T00:00:00Z')),
  { code: 'DP_PAYSLIP_OWNER_DENIED' });
  const reply = await replyPayrollConversation(staff, { conversationId: opened.conversationId, expectedRevision: 1,
    message: 'Conferimos a rubrica com o contador.', operationId: randomUUID() }, at('2026-12-01T01:00:00Z'));
  assert.equal(reply.revision, 2);
  refs.push(hrDbAdmin.collection('dp_payrollConversationMessages').doc(reply.messageId),
    dbAdmin.collection('userNotifications').doc(payrollSemanticHash([`dp_payrollConversationMessages/${reply.messageId}`, uid])));
  assert.equal((await conversationRef.get()).get('deadlineAt'), '2026-12-01T13:00:00.000Z');
  const ownerMonths = await readOwnPayrollPreview(owner, { view: 'list', year: 2026, limit: 20 }, at('2026-12-01T01:00:00Z'));
  assert.equal(ownerMonths.items.find((item) => item.competence === competence)?.conversationStatus, 'awaiting_employee');
  await assert.rejects(readOwnPayrollPreview(outsider, { view: 'list', year: 2026, limit: 20 }, at('2026-12-01T01:00:00Z')),
    { code: 'DP_PAYROLL_PREVIEW_OWNER_DENIED' });
  const detail = await readStaffPayrollConversations(staff, { conversationId: opened.conversationId }, at('2026-12-01T01:00:00Z'));
  assert.equal(detail.messages.items[1].authorName, 'Responsável RH');
  await assert.rejects(readStaffPayrollConversations({ ...staff, permissions: { dp: { view: true } } },
    { conversationId: opened.conversationId }, at('2026-12-01T01:00:00Z')), { code: 'DP_PAYSLIP_RESPOND_DENIED' });
  const message = await actOnOwnPayrollConversation(owner, { action: 'message', competence,
    conversationId: opened.conversationId, expectedRevision: 2, message: 'Ainda tenho uma dúvida.',
    operationId: randomUUID() }, at('2026-12-02T00:00:00Z'));
  assert.equal(message.revision, 3);
  assert.equal((await conversationRef.get()).get('deadlineAt'), null);
  assert.equal((await closeInactivePayrollConversations(workspaceId, at('2026-12-10T00:00:00Z'))).closed, 0);
  const secondReply = await replyPayrollConversation(staff, { conversationId: opened.conversationId, expectedRevision: 3,
    message: 'Enviei o detalhamento solicitado.', operationId: randomUUID() }, at('2026-12-10T01:00:00Z'));
  refs.push(hrDbAdmin.collection('dp_payrollConversationMessages').doc(secondReply.messageId),
    dbAdmin.collection('userNotifications').doc(payrollSemanticHash([`dp_payrollConversationMessages/${secondReply.messageId}`, uid])));
  assert.equal((await closeInactivePayrollConversations(workspaceId, at('2026-12-10T12:59:59Z'))).closed, 0);
  assert.equal((await closeInactivePayrollConversations(workspaceId, at('2026-12-10T13:00:00Z'))).closed, 1);
  assert.equal((await conversationRef.get()).get('closeKind'), 'inactivity');
  assert.equal((await refs[3].get()).get('signatureStatus'), 'not_started');
  const reopened = await actOnOwnPayrollConversation(owner, { action: 'open', competence,
    expectedPreviewHash: previewHash, message: 'Nova questão após encerramento.', operationId: randomUUID() },
  at('2026-12-13T00:00:00Z'));
  assert.notEqual(reopened.conversationId, opened.conversationId);
  refs.push(hrDbAdmin.collection('dp_payrollConversations').doc(reopened.conversationId));
  const newHrUid = `${workspaceId}-new-hr`, profileId = `${workspaceId}-profile`;
  const coverageRef = dbAdmin.collection('dp_responsibilityCoverages').doc(responsibilityCoverageId(workspaceId, 'payslips', { kind: 'unit', id: unitId }));
  refs.push(dbAdmin.collection('users').doc(newHrUid), dbAdmin.collection('profiles').doc(profileId),
    dbAdmin.collection('dp_units').doc(unitId), coverageRef);
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ workspaceId, name: 'Unidade demo' }),
    dbAdmin.collection('profiles').doc(profileId).set({ permissions: { dp: { view: true, payslips: { respond: true } } } }),
    dbAdmin.collection('users').doc(newHrUid).set({ username: 'Nova responsável', isActive: true, profileId,
      unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }),
    dbAdmin.collection('users').doc(hrUid).set({ profileId, unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }, { merge: true }),
    coverageRef.set({ workspaceId, activity: 'payslips', scope: { kind: 'unit', id: unitId }, state: 'active', version: 1,
      levels: [{ kind: 'people', personIds: [hrUid] }], participantKeys: [`main.users:${hrUid}`] }),
  ]);
  assert.equal((await readStaffPayrollConversations(staff, { limit: 10 })).items.some((item) => item.id === reopened.conversationId), true);
  await coverageRef.update({ version: 2, levels: [{ kind: 'people', personIds: [newHrUid] }],
    participantKeys: [`main.users:${newHrUid}`] });
  const newStaff = { ...staff, decoded: { uid: newHrUid } };
  assert.equal((await readStaffPayrollConversations(newStaff, { limit: 10 })).items.some((item) => item.id === reopened.conversationId), true);
  const foreignUid = `${workspaceId}-foreign`, foreignPreview = hrDbAdmin.collection('dp_payrollPersonPreviews').doc(payrollPreviewId(workspaceId, competence, foreignUid));
  const foreignConversation = hrDbAdmin.collection('dp_payrollConversations').doc('0'.repeat(64));
  const staleRef = hrDbAdmin.collection('dp_payrollConversations').doc(`${'0'.repeat(63)}1`);
  refs.push(staleRef, foreignConversation, foreignPreview);
  await Promise.all([
    foreignPreview.set({ workspaceId, uid: foreignUid, cycleId: '2'.repeat(64), unitIds: [unitId],
      previewHash: '3'.repeat(64), activeConversationId: foreignConversation.id,
      mirrorSnapshot: { employee: { name: 'Outra regional demonstrativa' } }, subjectKeys: [`main.users:${foreignUid}`] }),
    foreignConversation.set({ workspaceId, status: 'open', unitIds: [unitId], previewId: foreignPreview.id,
      previewHash: '3'.repeat(64), uid: foreignUid, competence, waitingFor: 'hr', revision: 1, openedAt: '2026-12-12T00:00:00Z' }),
    staleRef.set({ workspaceId, status: 'open', unitIds: [unitId], previewId, previewHash,
      uid, competence, waitingFor: 'hr', revision: 1, openedAt: '2026-12-12T00:00:00Z' }),
  ]);
  const empty = await readStaffPayrollConversations(newStaff, { limit: 1, cycleId });
  assert.equal(empty.items.length, 0, 'outra regional no mesmo mês não aparece, mesmo numa página inteira');
  assert.equal(empty.nextConversationCursor, foreignConversation.id);
  const stale = await readStaffPayrollConversations(newStaff, { limit: 1,
    cycleId, unitCursor: unitId, conversationCursor: empty.nextConversationCursor });
  assert.equal(stale.items.length, 0, 'conversa antiga sem vínculo ativo permanece filtrada');
  assert.equal(stale.nextConversationCursor, staleRef.id);
  const next = await readStaffPayrollConversations(newStaff, { limit: 1,
    cycleId, unitCursor: unitId, conversationCursor: stale.nextConversationCursor });
  assert.equal(next.items[0].id, reopened.conversationId);
  assert.equal(next.items[0].displayName, 'Pessoa demonstrativa');
  await assert.rejects(readStaffPayrollConversations(newStaff, { cycleId: '2'.repeat(64), conversationId: reopened.conversationId }),
    { code: 'DP_PAYSLIP_CONVERSATION_NOT_OPEN' });
  await assert.rejects(readStaffPayrollConversations(staff, { conversationId: reopened.conversationId }),
    { code: 'DP_PAYSLIP_RESPOND_NOT_ASSIGNED' });
  await assert.rejects(readStaffPayrollConversations({ ...staff, isDefaultAdmin: true }, { conversationId: reopened.conversationId }),
    { code: 'DP_PAYSLIP_RESPOND_NOT_ASSIGNED' });
  const transferredReply = await replyPayrollConversation(newStaff, { conversationId: reopened.conversationId,
    expectedRevision: 1, message: 'Assumi este atendimento após troca de cobertura.', operationId: randomUUID() });
  assert.equal(transferredReply.revision, 2);
  refs.push(hrDbAdmin.collection('dp_payrollConversationMessages').doc(transferredReply.messageId),
    dbAdmin.collection('userNotifications').doc(payrollSemanticHash([`dp_payrollConversationMessages/${transferredReply.messageId}`, uid])));
  assert.equal((await readStaffPayrollConversations(newStaff, { conversationId: reopened.conversationId })).messages.items.at(-1).authorName,
    'Nova responsável');
  assert.equal((await readStaffPayrollConversations(newStaff, { conversationId: reopened.conversationId })).conversation.displayName,
    'Pessoa demonstrativa');
  await actOnOwnPayrollConversation(owner, { action: 'close', competence, conversationId: reopened.conversationId,
    expectedRevision: 2, result: 'unresolved', reason: 'Aguardo nova revisão fora desta conversa.',
    operationId: randomUUID() }, at('2026-12-13T01:00:00Z'));
  const closedCase = hrDbAdmin.collection('dp_payrollCaseRecords').doc(payrollSemanticHash(['case-record', reopened.conversationId]));
  refs.push(closedCase);
  assert.equal((await closedCase.get()).get('outcome'), 'employee_unresolved');
  assert.equal((await closedCase.get()).get('closedAt'), '2026-12-13T01:00:00.000Z');
  // A recusa em si (documento com tarja, Storage e Acervo) tem teste próprio; aqui só importa o estado final.
  await hrDbAdmin.collection('dp_payrollPersonPreviews').doc(previewId).update({ signatureStatus: 'refused',
    refusedAt: '2026-12-13T02:00:00Z', refusalReason: 'Não concordo com este documento.' });
  refs.push(hrDbAdmin.collection('dp_payrollSignatureEvents').doc(`${previewId}_refused`));
  await assert.rejects(actOnOwnPayrollConversation(owner, { action: 'open', competence,
    expectedPreviewHash: previewHash, message: 'Tentativa de reviver documento recusado.', operationId: randomUUID() },
  at('2026-12-14T00:00:00Z')), { code: 'DP_PAYSLIP_CONVERSATION_FINAL' });
  await assert.rejects(projectPayrollSignatureEvent({ signatureRequestId: `payroll_${previewId}`,
    providerDocumentId: 'doc-falso', providerSignatureId: 'signer-falso', eventId: randomUUID(),
    eventType: 'document.finished', at: '2026-12-14T00:00:00Z', signedUrl: 'https://assina.ae/false' },
  { hrDb: hrDbAdmin }), { code: 'DP_PAYSLIP_WEBHOOK_SOURCE_INVALID' });
});

test('recusa gera documento com tarja, assinado pela empresa, no Acervo, e retoma o arquivamento sem nova decisão', async (t) => {
  const workspaceId = `refuse-${randomUUID().slice(0, 8)}`, uid = `${workspaceId}-uid`, employeeId = `${workspaceId}-employee`;
  const competence = '2026-11', cnpj = '11222333000181', cycleId = payrollSemanticHash([workspaceId, 'cycle']);
  await seedActionableClosure(t, { workspaceId, competence, uid, cycleId, unitId: `${workspaceId}-unit` });
  const previewId = payrollPreviewId(workspaceId, competence, uid), receiptPath = `hr/demo/${uid}/receipt.pdf`;
  const owner = { workspace_id: workspaceId, decoded: { uid }, viewAs: null, permissions: {} };
  const mirror = JSON.parse(JSON.stringify(MIRROR_PREVIEW_SNAPSHOT).replaceAll('2026-01', '2026-11').replaceAll('2026-02-02', '2026-12-02'));
  mirror.workspaceId = workspaceId; mirror.competence = competence; mirror.employee.uid = uid;
  mirror.employer.cnpj = cnpj; mirror.closureVersion = 1;
  const mirrorHash = mirrorSnapshotHash(mirror), statementHash = 'b'.repeat(64), receiptHash = 'c'.repeat(64);
  const pageVisualHash = 'd'.repeat(64), versionId = 'f'.repeat(64);
  const { createHash } = await import('node:crypto');
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const receiptPdf = await PDFDocument.create(), font = await receiptPdf.embedFont(StandardFonts.Helvetica);
  receiptPdf.addPage([595, 842]).drawText('RECIBO INDIVIDUAL FICTICIO', { x: 60, y: 760, font, size: 12 });
  const receiptBytes = Buffer.from(await receiptPdf.save());
  const proofDoc = await PDFDocument.create();
  proofDoc.addPage([595, 842]).drawText('Comprovante de pagamento Pix R$ 100,00', { x: 60, y: 700, size: 12 });
  const proofBytes = Buffer.from(await proofDoc.save());
  const frozen = { schemaVersion: 1, workspaceId, uid, employeeId, competence, cycleId, receiptId: `${workspaceId}-receipt`,
    receiptVersionId: versionId, receiptHash, visualHash: pageVisualHash, derivedDocumentId: `${workspaceId}-artifact`,
    derivedHash: sha(receiptBytes), statementVersionId: `${workspaceId}-statement`, statementHash, employerCnpj: cnpj,
    closureVersion: 1, closureParts: [{ key: 'whole', version: 1, hash: 'a'.repeat(64) }], mirrorHash, mirrorSnapshot: mirror,
    printed: { employerCnpj: cnpj, registration: 'M-1', printedCompetence: competence, lines: [], bases: [], totals: [] },
    rubricManifest: [], unitIds: [`${workspaceId}-unit`] };
  const previewHash = payrollSemanticHash(frozen), previewRef = hrDbAdmin.collection('dp_payrollPersonPreviews').doc(previewId);
  const userRef = dbAdmin.collection('users').doc(uid), employeeRef = hrDbAdmin.collection('employees').doc(employeeId);
  const documentRef = hrDbAdmin.collection('employeeDocuments').doc(`payroll-refusal-${previewId}`);
  const eventRef = hrDbAdmin.collection('dp_payrollSignatureEvents').doc(`${previewId}_refused`);
  t.after(async () => { await Promise.all([documentRef, eventRef, previewRef, employeeRef, userRef].map((ref) => ref.delete().catch(() => undefined))); });
  await Promise.all([userRef.set({ hrEmployeeId: employeeId, email: 'pessoa@example.test', isActive: true }),
    employeeRef.set({ auth_uid: uid }), previewRef.set({ ...frozen, previewHash, status: 'available', signatureStatus: 'not_started',
      subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`] })]);
  const storage = new Map([[receiptPath, receiptBytes]]); let interruptCompany = true, paid = false, signs = 0;
  const fake = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date('2026-12-10T15:30:00Z'),
    loadProof: async () => { if (!paid) { const { AppError } = await import('../../src/lib/observability/app-error.ts');
      throw new AppError({ code: 'DP_PAYSLIP_PAYMENT_PENDING', kind: 'CONFLICT', safeMessage: 'Pagamento pendente.' }); } return proofBytes; },
    loadSource: async () => ({ employeeId, receipt: { get: (key) => ({ receiptHash })[key] },
      page: { get: (key) => ({ visualHash: pageVisualHash })[key] },
      statement: { get: (key) => ({ statementHash, rubricManifest: [] })[key] },
      artifact: { id: frozen.derivedDocumentId, get: (key) => ({ storagePath: receiptPath })[key] },
      month: { mirrorHash, partManifest: frozen.closureParts } }),
    storage: { read: async (path) => { const value = storage.get(path); if (!value) throw new Error('missing fake object'); return value; },
      save: async (path, bytes) => { storage.set(path, Buffer.from(bytes));
        if (path.endsWith('.p7s') && interruptCompany) { interruptCompany = false; throw new Error('fake Storage interrupted'); } } },
    // Cada chamada devolve bytes diferentes, como uma assinatura CAdES real (horário de assinatura próprio).
    signCompany: async () => { signs += 1; return { certificateCnpj: cnpj, bytes: Buffer.from(`CAdES-demo-${signs}`) }; } };
  // Motivo no tamanho máximo aceito (2000): precisa aparecer inteiro no documento, até a última palavra.
  const reason = `Não concordo com os valores do contracheque deste mês. ${'Detalhe do motivo. '.repeat(105)}`.slice(0, 1985).trim() + ' FIM-DO-MOTIVO';
  assert.ok(reason.length <= 2000 && reason.length > 1900);
  const operationId = randomUUID();
  const refuse = (id = operationId) => actOnOwnPayrollSignature(owner, { action: 'refuse', competence,
    expectedPreviewHash: previewHash, reason, operationId: id }, fake);
  // Sem pagamento confirmado não há documento: a recusa espera e nada é decidido.
  await assert.rejects(refuse(), { code: 'DP_PAYSLIP_PAYMENT_PENDING' });
  assert.equal((await previewRef.get()).get('signatureStatus'), 'not_started');
  assert.equal((await documentRef.get()).exists, false);
  paid = true;
  // Storage cai depois da decisão: a recusa vale e o documento fica como intenção do Acervo, sem bytes validados.
  await assert.rejects(refuse(), /fake Storage interrupted/);
  const decided = await previewRef.get(), intent = await documentRef.get();
  assert.equal(decided.get('signatureStatus'), 'refused');
  assert.equal(decided.get('refusalDocumentId'), documentRef.id);
  assert.equal(decided.get('refusalReason'), reason);
  assert.equal(intent.get('status'), 'pending_storage');
  assert.equal(intent.get('accessPolicyId'), 'HR_FINANCE');
  assert.equal(intent.get('folderCode'), 'REMUNERATION');
  assert.equal(intent.get('systemTemplateId'), 'system-dp-person-payroll-refusal');
  assert.deepEqual(intent.get('subjectKeys'), [`main.users:${uid}`, `hr.employees:${employeeId}`]);
  assert.deepEqual(intent.get('signerKeys'), [`main.users:${uid}`]);
  await assert.rejects(actOnOwnPayrollSignature(owner, { action: 'refuse', competence, expectedPreviewHash: previewHash,
    reason, operationId: randomUUID() }, fake), { code: 'DP_PAYSLIP_SIGNATURE_FINAL' });
  await assert.rejects((await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts'))
    .readOwnPayrollSignature(owner, { competence, view: 'refusal' }, fake), { code: 'DP_PAYSLIP_REFUSAL_UNAVAILABLE' });
  // Mesma operação retoma o arquivamento, sem nova decisão nem novo evento.
  const resumed = await refuse();
  assert.deepEqual(resumed, { status: 'refused', replayed: true });
  const archived = await documentRef.get();
  assert.equal(archived.get('status'), 'validated');
  assert.equal((await previewRef.get()).get('refusedAt'), decided.get('refusedAt'));
  const read = await (await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts'))
    .readOwnPayrollSignature(owner, { competence, view: 'refusal' }, fake);
  assert.equal(sha(read.bytes), archived.get('contentHash'));
  assert.equal(sha(storage.get(archived.get('employerSignatureStoragePath'))), archived.get('employerSignatureHash'));
  const parsed = await PDFDocument.load(read.bytes);
  const pages = (await readPayrollPdfPages(read.bytes, { startPage: 1, limit: parsed.getPageCount() })).pages;
  const last = pages.map((page) => page.text.replace(/\s+/g, ' ')).join(' ');
  assert.match(last, /RECUSOU A ASSINAR/);
  assert.match(last, /10\/12\/2026, 12:30/);
  assert.match(last, /Não concordo com os valores do contracheque deste mês/);
  assert.match(last, /FIM-DO-MOTIVO/);
  assert.match(last, /Comprovante de pagamento Pix/);
  assert.doesNotMatch(last, /DE ACORDO DO COLABORADOR/);
  const before = signs;
  assert.deepEqual(await refuse(), { status: 'refused', replayed: true });
  assert.equal(signs, before + 0, 'repetir uma recusa já arquivada não assina nem grava de novo');
  const owned = await (await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts'))
    .readOwnPayrollSignature(owner, { competence }, fake);
  assert.equal(owned.status, 'refused');
});

test('conversa por rubrica: levantar, decidir, resumo, dúvida, confirmação, rubrica nova, 12h e histórico', async (t) => {
  const workspaceId = `rubric-${randomUUID().slice(0, 8)}`, uid = `${workspaceId}-uid`;
  const hrUid = `${workspaceId}-hr`, employeeId = `${workspaceId}-employee`, unitId = `${workspaceId}-unit`;
  const competence = '2026-11', previewId = payrollPreviewId(workspaceId, competence, uid), cycleId = payrollSemanticHash([workspaceId, 'cycle']);
  await seedActionableClosure(t, { workspaceId, competence, uid, cycleId, unitId });
  const owner = { workspace_id: workspaceId, decoded: { uid }, viewAs: null, permissions: {} };
  const staff = { workspace_id: workspaceId, decoded: { uid: hrUid }, viewAs: null,
    permissions: { dp: { view: true, payslips: { respond: true } } } };
  const mirror = JSON.parse(JSON.stringify(MIRROR_PREVIEW_SNAPSHOT));
  mirror.employee.name = 'Pessoa demonstrativa';
  const printed = { employerCnpj: '11222333000181', registration: 'M-1', printedCompetence: competence, bases: [], totals: [],
    lines: [{ code: 'R001', description: 'Salário', side: 'earning', reference: '30 dias', amountCents: 100000, unreadable: false },
      { code: 'R010', description: 'Horas extras 50%', side: 'earning', reference: '10h', amountCents: 20000, unreadable: false },
      { code: 'R020', description: 'Vale transporte', side: 'deduction', reference: '', amountCents: 8000, unreadable: false }] };
  const freeze = { workspaceId, uid, employeeId, competence, cycleId, closureVersion: 1, unitIds: [unitId], mirrorSnapshot: mirror, printed };
  const previewHash = payrollSemanticHash(Object.fromEntries(frozenFields.map((key) => [key, freeze[key]])));
  const refs = [dbAdmin.collection('users').doc(uid), dbAdmin.collection('users').doc(hrUid),
    hrDbAdmin.collection('employees').doc(employeeId), hrDbAdmin.collection('dp_payrollPersonPreviews').doc(previewId)];
  const created = [];
  t.after(async () => { await Promise.all([...refs, ...created].map((ref) => ref.delete().catch(() => undefined))); });
  await Promise.all([
    refs[0].set({ hrEmployeeId: employeeId, isActive: true, avatarUrl: 'https://example.test/foto-colaboradora.jpg' }),
    refs[1].set({ username: 'Isabela', isActive: true, avatarUrl: 'https://example.test/foto-isabela.jpg' }),
    refs[2].set({ auth_uid: uid }),
    refs[3].set({ ...freeze, status: 'available', previewHash, signatureStatus: 'not_started',
      subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`] }),
  ]);
  const emails = [];
  const at = (iso) => ({ mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(iso), coverage: async () => undefined,
    send: async (input) => { emails.push(input); return { id: `email-${emails.length}` }; } });
  const memberId = `${workspaceId}-contador`, officeId = `${workspaceId}-escritorio`;
  // Um pedido por rubrica e por documento (id fixo), independente do resumo e da conversa.
  const requestRef = (code) => hrDbAdmin.collection('dp_payrollRubricRequests').doc(payrollSemanticHash(['rubric-request', refs[3].id, code]));
  const requestState = async (code) => (await requestRef(code).get()).get('state');
  const lockOf = async () => (await refs[3].get()).get('rectificationPending') ?? null;
  created.push(dbAdmin.collection('providerMembers').doc(memberId));
  const track = (conversationId, ...messageIds) => {
    created.push(hrDbAdmin.collection('dp_payrollConversations').doc(conversationId));
    for (const id of messageIds) created.push(hrDbAdmin.collection('dp_payrollConversationMessages').doc(id),
      dbAdmin.collection('userNotifications').doc(payrollSemanticHash([`dp_payrollConversationMessages/${id}`, uid])));
  };
  const messageIds = (conversationId, count) => Array.from({ length: count }, (_, index) => payrollSemanticHash([conversationId, index + 1]));
  // Rubrica fora do recibo é recusada, e a conversa só nasce com a primeira mensagem (com a rubrica escolhida antes).
  await assert.rejects(actOnOwnPayrollConversation(owner, { action: 'open', competence, expectedPreviewHash: previewHash,
    message: 'Esta rubrica não existe aqui.', rubricCodes: ['R999'], operationId: randomUUID() }, at('2026-12-01T00:00:00Z')),
  { code: 'DP_PAYSLIP_RUBRIC_UNKNOWN' });
  const opened = await actOnOwnPayrollConversation(owner, { action: 'open', competence, expectedPreviewHash: previewHash,
    message: 'Minhas horas extras estão menores que as do espelho.', rubricCodes: ['R010', 'R010'], operationId: randomUUID() },
  at('2026-12-01T00:00:00Z'));
  const id = opened.conversationId; track(id, ...messageIds(id, 6));
  const conversationRef = hrDbAdmin.collection('dp_payrollConversations').doc(id);
  assert.equal((await conversationRef.get()).get('rubrics').length, 1);
  // Autoria: foto e nome de quem falou, nas duas pontas.
  let detail = await readStaffPayrollConversations(staff, { conversationId: id }, at('2026-12-01T00:30:00Z'));
  assert.equal(detail.messages.items[0].authorName, 'Pessoa demonstrativa');
  assert.equal(detail.messages.items[0].authorPhotoUrl, 'https://example.test/foto-colaboradora.jpg');
  assert.equal(detail.conversation.rubrics[0].review.status, 'analysis');
  assert.equal(detail.conversation.rubrics[0].suggestion.rule, 'overtime');
  assert.equal(detail.conversation.rubrics[0].suggestion.verdict, 'verify');
  assert.equal(detail.history.length, 0);
  let revision = opened.revision;
  const added = await actOnOwnPayrollConversation(owner, { action: 'addRubric', competence, conversationId: id,
    expectedRevision: revision, rubricCode: 'R020', operationId: randomUUID() }, at('2026-12-01T00:40:00Z'));
  revision = added.revision;
  await assert.rejects(actOnOwnPayrollConversation(owner, { action: 'addRubric', competence, conversationId: id,
    expectedRevision: revision, rubricCode: 'R020', operationId: randomUUID() }, at('2026-12-01T00:41:00Z')),
  { code: 'DP_PAYSLIP_RUBRIC_ALREADY_RAISED' });
  // Resumo só com tudo decidido.
  await assert.rejects(actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id, expectedRevision: revision,
    operationId: randomUUID() }, at('2026-12-01T01:00:00Z')), { code: 'DP_PAYSLIP_SUMMARY_INCOMPLETE' });
  const decide = async (code, status, conclusion, when) => {
    const result = await actOnStaffPayrollConversation(staff, { action: 'decide', conversationId: id, expectedRevision: revision,
      rubricCode: code, status, conclusion, operationId: randomUUID() }, at(when));
    revision = result.revision;
  };
  await decide('R010', 'rectify', 'As horas extras do espelho não estão no recibo.', '2026-12-01T01:00:00Z');
  await decide('R020', 'clarified', 'Vale transporte conforme o combinado.', '2026-12-01T01:01:00Z');
  // Rubrica a corrigir pede o Portal do Contador: sem portal habilitado nada é enviado.
  await assert.rejects(actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id, expectedRevision: revision,
    operationId: randomUUID() }, at('2026-12-01T01:30:00Z')), { code: 'DP_PAYSLIP_PORTAL_REQUIRED' });
  assert.equal(emails.length, 0);
  await Promise.all([
    hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).update({ portalEnableId: 'enable-1', portalMemberId: memberId, portalOfficeId: officeId }),
    dbAdmin.collection('providerMembers').doc(memberId).set({ workspaceId, officeId, active: true, profile: 'accounting', email: 'contador@example.test' }),
  ]);
  const sent = await actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id, expectedRevision: revision,
    operationId: randomUUID() }, at('2026-12-01T02:00:00Z'));
  revision = sent.revision;
  created.push(requestRef('R010'), requestRef('R020'));
  const firstRequest = (await requestRef('R010').get()).data();
  assert.equal(firstRequest.state, 'open');
  assert.equal((await requestRef('R020').get()).exists, false, 'só a rubrica a corrigir vai ao contador');
  assert.deepEqual([firstRequest.code, firstRequest.name, firstRequest.side, firstRequest.amountCents], ['R010', 'Horas extras 50%', 'earning', 20000]);
  assert.equal('conclusion' in firstRequest || 'items' in firstRequest, false, 'o texto livre do RH não vai para o pedido');
  assert.equal(JSON.stringify(firstRequest).includes('espelho'), false);
  assert.equal(firstRequest.recipientMemberId, memberId); assert.equal(firstRequest.recipientOfficeId, officeId);
  assert.deepEqual((await lockOf()).rubricCodes, ['R010'], 'o RH enviou o resumo: assinar e recusar travam sem esperar a colaboradora');
  assert.equal(firstRequest.noticeStatus, 'sent'); assert.equal(sent.accountantNotice, 'sent');
  assert.equal(emails.length, 1);
  // O aviso por e-mail não carrega nome, valor, rubrica nem identificador da pessoa.
  const notice = JSON.stringify(emails[0]);
  for (const forbidden of ['Pessoa demonstrativa', 'Horas extras', 'R010', uid, employeeId, '200,00', '20000', 'vale', 'Vale'])
    assert.equal(notice.includes(forbidden), false, `aviso não pode conter ${forbidden}`);
  assert.match(emails[0].text, /11\/2026/); assert.equal(emails[0].to, 'contador@example.test');
  assert.equal((await conversationRef.get()).get('deadlineAt'), '2026-12-01T14:00:00.000Z');
  detail = await readStaffPayrollConversations(staff, { conversationId: id }, at('2026-12-01T02:00:00Z'));
  const summaryMessage = detail.messages.items.find((item) => item.kind === 'summary');
  assert.equal(summaryMessage.state, 'pending');
  assert.equal(summaryMessage.authorName, 'Isabela');
  assert.equal(summaryMessage.authorPhotoUrl, 'https://example.test/foto-isabela.jpg');
  assert.deepEqual(summaryMessage.summary.items.map((item) => item.status), ['rectify', 'clarified']);
  // Dúvida: o resumo fecha, as rubricas voltam ao RH e a conversa continua.
  const doubt = await actOnOwnPayrollConversation(owner, { action: 'requestReview', competence, conversationId: id,
    expectedRevision: revision, summaryId: summaryMessage.id, message: 'Ainda tenho dúvida sobre as horas extras.',
    operationId: randomUUID() }, at('2026-12-01T03:00:00Z'));
  revision = doubt.revision;
  assert.equal((await hrDbAdmin.collection('dp_payrollConversationMessages').doc(summaryMessage.id).get()).get('state'), 'review_requested');
  assert.equal(await requestState('R010'), 'open', 'dúvida da colaboradora não desfaz o pedido ao contador');
  assert.deepEqual(Object.values((await conversationRef.get()).get('rubricReviews')).map((item) => item.status).sort(), ['analysis', 'rectify'],
    'o que o RH reconheceu como errado continua assim; só o esclarecido volta para análise');
  assert.equal((await conversationRef.get()).get('status'), 'open');
  assert.equal((await conversationRef.get()).get('deadlineAt'), null);
  await assert.rejects(actOnOwnPayrollConversation(owner, { action: 'confirmSummary', competence, conversationId: id,
    expectedRevision: revision, summaryId: summaryMessage.id, operationId: randomUUID() }, at('2026-12-01T03:01:00Z')),
  { code: 'DP_PAYSLIP_SUMMARY_NOT_PENDING' });
  // RH decide de novo e envia outro resumo; rubrica nova antes da resposta substitui o resumo pendente.
  await decide('R010', 'rectify', 'Conferido: ajustaremos as horas extras.', '2026-12-01T04:00:00Z');
  await decide('R020', 'clarified', 'Vale transporte conforme o combinado.', '2026-12-01T04:01:00Z');
  const second = await actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id, expectedRevision: revision,
    operationId: randomUUID() }, at('2026-12-01T04:30:00Z'));
  revision = second.revision;
  const secondId = second.summaryId;
  assert.equal(emails.length, 1, 'a rubrica já tinha pedido aberto: não há novo aviso');
  assert.equal(await requestState('R010'), 'open');
  const addedLate = await actOnOwnPayrollConversation(owner, { action: 'addRubric', competence, conversationId: id,
    expectedRevision: revision, rubricCode: 'R001', operationId: randomUUID() }, at('2026-12-01T05:00:00Z'));
  revision = addedLate.revision;
  assert.equal((await hrDbAdmin.collection('dp_payrollConversationMessages').doc(secondId).get()).get('state'), 'superseded');
  assert.equal(await requestState('R010'), 'open', 'rubrica nova substitui o resumo, não o pedido');
  await assert.rejects(actOnOwnPayrollConversation(owner, { action: 'confirmSummary', competence, conversationId: id,
    expectedRevision: revision, summaryId: secondId, operationId: randomUUID() }, at('2026-12-01T05:01:00Z')),
  { code: 'DP_PAYSLIP_SUMMARY_NOT_PENDING' });
  await decide('R001', 'clarified', 'Salário conforme o contrato.', '2026-12-01T06:00:00Z');
  const third = await actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id, expectedRevision: revision,
    operationId: randomUUID() }, at('2026-12-01T06:10:00Z'));
  revision = third.revision;
  assert.equal(await requestState('R010'), 'open');
  // Sem resposta em 12h: encerra por inatividade, resumo substituído, retificação não inicia sozinha.
  assert.equal((await closeInactivePayrollConversations(workspaceId, at('2026-12-01T18:09:59Z'))).closed, 0);
  assert.equal((await closeInactivePayrollConversations(workspaceId, at('2026-12-01T18:10:00Z'))).closed, 1);
  const inactive = await conversationRef.get();
  assert.equal(inactive.get('closeKind'), 'inactivity');
  assert.equal(inactive.get('rectifyRubricCodes') ?? null, null);
  const caseOf = (conversationId) => hrDbAdmin.collection('dp_payrollCaseRecords').doc(payrollSemanticHash(['case-record', conversationId]));
  created.push(caseOf(id));
  const inactivityCase = (await caseOf(id).get()).data();
  assert.equal(inactivityCase.outcome, 'inactivity');
  assert.equal(inactivityCase.daysToResolve, 0.76, 'de 01/12 00:00 a 18:10 são 18h10, ou 0,76 dia');
  assert.deepEqual(inactivityCase.items.map((item) => [item.code, item.ruleClass, item.hrDecision]), [['R010', 'overtime', 'rectify'], ['R020', 'advance', 'clarified'], ['R001', 'other', 'clarified']]);
  assert.equal(inactivityCase.rectifyCount, 1);
  assert.equal((await hrDbAdmin.collection('dp_payrollConversationMessages').doc(third.summaryId).get()).get('state'), 'superseded');
  assert.equal(await requestState('R010'), 'open', 'conversa encerrada por falta de resposta não cancela a retificação');
  assert.deepEqual((await lockOf()).rubricCodes, ['R010']);
  // Nova conversa, mesma pessoa: traz o histórico; confirmar o resumo encerra e registra o que retificar.
  const again = await actOnOwnPayrollConversation(owner, { action: 'open', competence, expectedPreviewHash: previewHash,
    message: 'Voltei porque as horas extras seguem erradas.', rubricCodes: ['R010'], operationId: randomUUID() },
  at('2026-12-02T00:00:00Z'));
  const id2 = again.conversationId; track(id2, ...messageIds(id2, 6));
  let rev2 = again.revision;
  const view2 = await readStaffPayrollConversations(staff, { conversationId: id2 }, at('2026-12-02T00:01:00Z'));
  assert.deepEqual(view2.history.map((item) => [item.id, item.closeKind]), [[id, 'inactivity']]);
  const d2 = await actOnStaffPayrollConversation(staff, { action: 'decide', conversationId: id2, expectedRevision: rev2,
    rubricCode: 'R010', status: 'rectify', conclusion: 'Retificar as horas extras.', operationId: randomUUID() }, at('2026-12-02T01:00:00Z'));
  rev2 = d2.revision;
  const s2 = await actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id2, expectedRevision: rev2,
    operationId: randomUUID() }, at('2026-12-02T01:10:00Z'));
  rev2 = s2.revision;
  assert.equal(emails.length, 1, 'o pedido da rubrica já estava aberto');
  // O RH muda de ideia: rubrica esclarecida retira o pedido e libera a trava; marcar de novo reabre, com novo aviso.
  const d3 = await actOnStaffPayrollConversation(staff, { action: 'decide', conversationId: id2, expectedRevision: rev2,
    rubricCode: 'R010', status: 'clarified', conclusion: 'Conferido: as horas extras estão certas.', operationId: randomUUID() }, at('2026-12-02T01:11:00Z'));
  assert.equal(await requestState('R010'), 'withdrawn'); assert.equal(await lockOf(), null);
  const d4 = await actOnStaffPayrollConversation(staff, { action: 'decide', conversationId: id2, expectedRevision: d3.revision,
    rubricCode: 'R010', status: 'rectify', conclusion: 'Retificar as horas extras.', operationId: randomUUID() }, at('2026-12-02T01:12:00Z'));
  const s3 = await actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id2, expectedRevision: d4.revision,
    operationId: randomUUID() }, at('2026-12-02T01:13:00Z'));
  rev2 = s3.revision; s2.summaryId = s3.summaryId;
  assert.equal(await requestState('R010'), 'open'); assert.equal(emails.length, 2); assert.equal(s3.accountantNotice, 'sent');
  assert.deepEqual((await lockOf()).rubricCodes, ['R010']);
  await assert.rejects(actOnOwnPayrollConversation({ ...owner, decoded: { uid: `${uid}-other` } }, { action: 'confirmSummary', competence,
    conversationId: id2, expectedRevision: rev2, summaryId: s2.summaryId, operationId: randomUUID() }, at('2026-12-02T01:20:00Z')),
  { code: 'DP_PAYSLIP_CONVERSATION_OWNER_DENIED' });
  const confirmation = { action: 'confirmSummary', competence, conversationId: id2, expectedRevision: rev2,
    summaryId: s2.summaryId, operationId: randomUUID() };
  const confirmed = await actOnOwnPayrollConversation(owner, confirmation, at('2026-12-02T02:00:00Z'));
  assert.deepEqual(confirmed.rectifyRubricCodes, ['R010']);
  assert.equal(await requestState('R010'), 'open', 'confirmar o resumo não muda o pedido: ele já valia desde o envio');
  created.push(caseOf(id2));
  const confirmedCase = (await caseOf(id2).get()).data();
  assert.equal(confirmedCase.outcome, 'summary_confirmed'); assert.equal(confirmedCase.rectifyCount, 1);
  assert.equal(confirmedCase.accountantReturn, null);
  assert.deepEqual(confirmedCase.subjectKeys, [`main.users:${uid}`, `hr.employees:${employeeId}`]);
  // Sem nome, texto livre nem valores: só categorias, estados e números.
  const flat = JSON.stringify(confirmedCase);
  for (const forbidden of ['Pessoa demonstrativa', 'Horas extras', 'Retificar as horas', 'Voltei porque', '20000', 'amountCents']) assert.equal(flat.includes(forbidden), false, forbidden);
  assert.equal(emails.length, 2, 'um aviso por lote de pedidos novos, nenhum por substituição, dúvida ou confirmação');
  const closed = await hrDbAdmin.collection('dp_payrollConversations').doc(id2).get();
  assert.equal(closed.get('status'), 'closed'); assert.equal(closed.get('closeKind'), 'summary_confirmed');
  assert.equal((await refs[3].get()).get('activeConversationId'), null);
  assert.equal((await refs[3].get()).get('signatureStatus'), 'not_started', 'confirmar o resumo não decide nem assina nada');
  // Com rubrica a retificar reconhecida, a decisão fica travada até o recibo corrigido (P6), para assinar e para recusar.
  assert.deepEqual((await refs[3].get()).get('rectificationPending').rubricCodes, ['R010']);
  for (const body of [{ action: 'sign' }, { action: 'refuse', reason: 'Não vou assinar este recibo.' }])
    await assert.rejects(actOnOwnPayrollSignature(owner, { ...body, competence, expectedPreviewHash: previewHash, operationId: randomUUID() },
      at('2026-12-02T03:00:00Z')), { code: 'DP_PAYSLIP_RECTIFICATION_PENDING' });
  assert.deepEqual((await actOnOwnPayrollConversation(owner, confirmation, at('2026-12-02T02:05:00Z'))).rectifyRubricCodes, ['R010']);
  assert.equal(await requestState('R010'), 'open'); assert.equal(emails.length, 2, 'repetir a confirmação não reenvia aviso');
  // "Manter como está": só quem atende com permissão; encerra o pedido com motivo e libera a decisão da colaboradora.
  const locked = await (await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts')).readOwnPayrollSignature(owner, { competence }, at('2026-12-02T03:30:00Z'));
  assert.equal(locked.rectificationPending, true);
  assert.deepEqual(locked.rectification.rubrics.map((item) => [item.code, item.name]), [['R010', 'Horas extras 50%']], 'ela vê o que trava a decisão');
  const keep = { action: 'keepAsIs', requestId: requestRef('R010').id, reason: 'Conferido com o contador: o recibo está certo.', operationId: randomUUID() };
  await assert.rejects(actOnStaffPayrollConversation({ ...staff, permissions: { dp: { view: true } } }, keep, at('2026-12-03T00:00:00Z')), { code: 'DP_PAYSLIP_RESPOND_DENIED' });
  assert.equal(await requestState('R010'), 'open');
  await actOnStaffPayrollConversation(staff, keep, at('2026-12-03T00:01:00Z'));
  const kept = (await requestRef('R010').get()).data();
  assert.equal(kept.state, 'accepted_as_is'); assert.equal(kept.acceptedReason, 'Conferido com o contador: o recibo está certo.');
  assert.equal(kept.acceptedByName, 'Isabela'); assert.equal(await lockOf(), null, 'sem pedido aberto, assinar e recusar são liberados');
  assert.equal((await actOnStaffPayrollConversation(staff, keep, at('2026-12-03T00:02:00Z'))).replayed, true, 'repetir a mesma operação não duplica');
  await assert.rejects(actOnStaffPayrollConversation(staff, { ...keep, operationId: randomUUID() }, at('2026-12-03T00:03:00Z')), { code: 'DP_PAYSLIP_RUBRIC_REQUEST_CLOSED' });
  // A colaboradora recebe a decisão e o motivo na própria conversa, com aviso.
  const texts = (await Promise.all(messageIds(id2, 6).map((messageId) => hrDbAdmin.collection('dp_payrollConversationMessages').doc(messageId).get())))
    .filter((doc) => doc.exists).map((doc) => doc.get('text'));
  assert.equal(texts.some((text) => /manter o recibo como foi pago\. Motivo: Conferido com o contador/.test(String(text))), true);
  assert.equal(texts.filter((text) => /manter o recibo como foi pago/.test(String(text))).length, 1, 'repetir não duplica a mensagem');
  // Reabrir depois de "manter como está": o RH muda de ideia numa nova conversa. A decisão anterior e o motivo ficam guardados.
  const fourth = await actOnOwnPayrollConversation(owner, { action: 'open', competence, expectedPreviewHash: previewHash,
    message: 'Ainda acho que as horas extras estão erradas.', rubricCodes: ['R010'], operationId: randomUUID() }, at('2026-12-04T00:00:00Z'));
  const id3 = fourth.conversationId; track(id3, ...messageIds(id3, 4));
  const d5 = await actOnStaffPayrollConversation(staff, { action: 'decide', conversationId: id3, expectedRevision: fourth.revision,
    rubricCode: 'R010', status: 'rectify', conclusion: 'Revisto: as horas extras serão corrigidas.', operationId: randomUUID() }, at('2026-12-04T01:00:00Z'));
  const s4 = await actOnStaffPayrollConversation(staff, { action: 'sendSummary', conversationId: id3, expectedRevision: d5.revision,
    operationId: randomUUID() }, at('2026-12-04T01:10:00Z'));
  const reopened = (await requestRef('R010').get()).data();
  assert.equal(reopened.state, 'open'); assert.equal(reopened.openedAt, '2026-12-04T01:10:00.000Z');
  assert.equal('acceptedReason' in reopened, false, 'o estado atual não carrega a decisão antiga');
  assert.deepEqual(reopened.history.map((item) => [item.state, item.acceptedReason]), [['withdrawn', undefined], ['accepted_as_is', 'Conferido com o contador: o recibo está certo.']],
    'a decisão anterior e o motivo continuam guardados');
  assert.equal(emails.length, 3); assert.equal(s4.accountantNotice, 'sent');
  assert.notEqual(emails[2].idempotencyKey, emails[1].idempotencyKey, 'cada envio de resumo tem a sua chave: o aviso da reabertura não é engolido');
  assert.deepEqual((await lockOf()).rubricCodes, ['R010']);
  // "Manter como está" com a conversa aberta e o resumo pendente: o resumo deixa de valer, a rubrica fica esclarecida e a decisão chega à conversa que ela vê.
  const summaryBeforeKeep = (await hrDbAdmin.collection('dp_payrollConversationMessages').doc(s4.summaryId).get()).get('state');
  assert.equal(summaryBeforeKeep, 'pending');
  // O pedido pode ter nascido em outra conversa: a decisão vai para a conversa que a colaboradora está vendo.
  await requestRef('R010').update({ conversationId: id2 });
  await actOnStaffPayrollConversation(staff, { action: 'keepAsIs', requestId: requestRef('R010').id, reason: 'Revisão final: o recibo está certo.', operationId: randomUUID() },
    at('2026-12-04T02:00:00Z'));
  assert.equal((await hrDbAdmin.collection('dp_payrollConversationMessages').doc(s4.summaryId).get()).get('state'), 'superseded');
  assert.deepEqual(Object.values((await hrDbAdmin.collection('dp_payrollConversations').doc(id3).get()).get('rubricReviews')).map((item) => item.status), ['clarified']);
  assert.equal((await hrDbAdmin.collection('dp_payrollConversations').doc(id3).get()).get('status'), 'open');
  const fourthTexts = (await Promise.all(messageIds(id3, 4).map((messageId) => hrDbAdmin.collection('dp_payrollConversationMessages').doc(messageId).get())))
    .filter((doc) => doc.exists).map((doc) => String(doc.get('text')));
  assert.equal(fourthTexts.some((text) => /Motivo: Revisão final/.test(text)), true, 'a decisão vai para a conversa ativa, não para a do pedido antigo');
  const oldTexts = (await Promise.all(messageIds(id2, 6).map((messageId) => hrDbAdmin.collection('dp_payrollConversationMessages').doc(messageId).get())))
    .filter((doc) => doc.exists).map((doc) => String(doc.get('text')));
  assert.equal(oldTexts.some((text) => /Revisão final/.test(text)), false);
  // A leitura da própria colaboradora mostra a decisão e o motivo, mesmo sem conversa aberta.
  const own = await (await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts')).readOwnPayrollSignature(owner, { competence }, at('2026-12-04T03:00:00Z'));
  assert.equal(own.rectificationPending, false);
  assert.deepEqual(own.decisions.map((item) => [item.code, item.reason]), [['R010', 'Revisão final: o recibo está certo.']]);
});

test('job de 12 horas escoa 101 conversas em lotes e respeita mensagem concorrente', async (t) => {
  const workspaceId = `inactivity-${randomUUID().slice(0, 8)}`;
  const conversationRefs = [], previewRefs = [], expired = '2026-12-01T00:00:00.000Z';
  const batch = hrDbAdmin.batch();
  for (let index = 0; index < 101; index++) {
    const conversation = hrDbAdmin.collection('dp_payrollConversations').doc(`${workspaceId}-${String(index).padStart(3, '0')}`);
    const preview = hrDbAdmin.collection('dp_payrollPersonPreviews').doc(`${workspaceId}-preview-${index}`);
    conversationRefs.push(conversation); previewRefs.push(preview);
    batch.set(conversation, { workspaceId, previewId: preview.id, status: 'open', waitingFor: 'employee',
      deadlineAt: expired, revision: 1 });
    batch.set(preview, { workspaceId, activeConversationId: conversation.id, signatureStatus: 'not_started' });
  }
  await batch.commit();
  t.after(async () => {
    for (const refs of [conversationRefs, previewRefs]) {
      const cleanup = hrDbAdmin.batch(); refs.forEach((ref) => cleanup.delete(ref)); await cleanup.commit();
    }
  });
  const deps = { hrDb: hrDbAdmin, now: () => new Date('2026-12-10T00:00:00Z') };
  assert.deepEqual(await closeInactivePayrollConversations(workspaceId, deps),
    { examined: 100, closed: 100, hasMore: true });
  assert.deepEqual(await closeInactivePayrollConversations(workspaceId, deps),
    { examined: 1, closed: 1, hasMore: false });
  assert.equal((await Promise.all(conversationRefs.map((ref) => ref.get())))
    .filter((doc) => doc.get('status') === 'closed').length, 101);
  const raceConversation = conversationRefs[0], racePreview = previewRefs[0];
  await Promise.all([raceConversation.update({ status: 'open', waitingFor: 'employee', deadlineAt: expired, revision: 3 }),
    racePreview.update({ activeConversationId: raceConversation.id, conversationStatus: 'awaiting_employee' })]);
  let movedToHr = false;
  const wrapQuery = (query) => new Proxy(query, { get(target, key) {
    if (key === 'get') return async () => {
      const page = await target.get();
      if (!movedToHr) { movedToHr = true;
        await raceConversation.update({ waitingFor: 'hr', deadlineAt: null, revision: 4 }); }
      return page;
    };
    const value = target[key];
    return typeof value === 'function' ? (...args) => {
      const next = value.apply(target, args);
      return ['where', 'orderBy', 'limit', 'startAfter'].includes(key) ? wrapQuery(next) : next;
    } : value;
  } });
  const raceDb = new Proxy(hrDbAdmin, { get(target, key) {
    if (key === 'collection') return (name) => name === 'dp_payrollConversations'
      ? wrapQuery(target.collection(name)) : target.collection(name);
    const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
  } });
  assert.deepEqual(await closeInactivePayrollConversations(workspaceId, { hrDb: raceDb, now: deps.now }),
    { examined: 1, closed: 0, hasMore: false });
  assert.equal((await raceConversation.get()).get('status'), 'open');
  assert.equal((await raceConversation.get()).get('waitingFor'), 'hr');
  assert.equal((await closeInactivePayrollConversations(workspaceId, deps)).closed, 0);
});

test('clique pessoal compõe PDF sintético único, cria só um envio fake e arquiva assinado do mesmo titular', async (t) => {
  const workspaceId = `sign-${randomUUID().slice(0, 8)}`, uid = `${workspaceId}-uid`, employeeId = `${workspaceId}-employee`;
  const competence = '2026-11', cnpj = '11222333000181', cycleId = payrollSemanticHash([workspaceId, 'cycle']);
  await seedActionableClosure(t, { workspaceId, competence, uid, cycleId, unitId: `${workspaceId}-unit` });
  const previewId = payrollPreviewId(workspaceId, competence, uid), receiptPath = `hr/demo/${uid}/receipt.pdf`;
  const owner = { workspace_id: workspaceId, decoded: { uid }, viewAs: null, permissions: {} };
  const mirror = JSON.parse(JSON.stringify(MIRROR_PREVIEW_SNAPSHOT)
    .replaceAll('2026-01', '2026-11').replaceAll('2026-02-02', '2026-12-02'));
  mirror.workspaceId = workspaceId; mirror.competence = competence; mirror.employee.uid = uid;
  mirror.employer.cnpj = cnpj; mirror.closureVersion = 1;
  const mirrorHash = mirrorSnapshotHash(mirror), statementHash = 'b'.repeat(64), receiptHash = 'c'.repeat(64);
  const pageVisualHash = 'd'.repeat(64), derivedHash = 'e'.repeat(64), versionId = 'f'.repeat(64);
  const receiptPdf = await PDFDocument.create(), font = await receiptPdf.embedFont(StandardFonts.Helvetica);
  const receiptPage = receiptPdf.addPage([595, 842]);
  ['RECIBO INDIVIDUAL FICTICIO', 'Competencia: 11/2026', 'Matricula: M-1',
    'CNPJ: 11.222.333/0001-81', 'R001 Salario | 30 dias | R$ 100,00',
    'Base INSS: R$ 100,00', 'Bruto: R$ 100,00', 'Descontos: R$ 0,00', 'Liquido: R$ 100,00']
    .forEach((line, index) => receiptPage.drawText(line, { x: 60, y: 760 - index * 32, font, size: 12 }));
  const receiptBytes = Buffer.from(await receiptPdf.save());
  const { createHash } = await import('node:crypto');
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const frozen = { schemaVersion: 1, workspaceId, uid, employeeId, competence, cycleId,
    receiptId: `${workspaceId}-receipt`, receiptVersionId: versionId, receiptHash, visualHash: pageVisualHash,
    derivedDocumentId: `${workspaceId}-artifact`, derivedHash: sha(receiptBytes),
    statementVersionId: `${workspaceId}-statement`, statementHash, employerCnpj: cnpj,
    closureVersion: 1, closureParts: [{ key: 'whole', version: 1, hash: 'a'.repeat(64) }],
    mirrorHash, mirrorSnapshot: mirror, printed: { employerCnpj: cnpj, registration: 'M-1',
      printedCompetence: competence, lines: [{ code: 'R001', description: 'Salário', side: 'earning',
        reference: '30 dias', amountCents: 10000, unreadable: false }],
      bases: [{ label: 'INSS', amountCents: 10000 }],
      totals: [{ label: 'Bruto', amountCents: 10000 }, { label: 'Descontos', amountCents: 0 },
        { label: 'Líquido', amountCents: 10000 }] },
    rubricManifest: [], unitIds: [`${workspaceId}-unit`] };
  const previewHash = payrollSemanticHash(frozen), previewRef = hrDbAdmin.collection('dp_payrollPersonPreviews').doc(previewId);
  const userRef = dbAdmin.collection('users').doc(uid), employeeRef = hrDbAdmin.collection('employees').doc(employeeId);
  const requestRef = hrDbAdmin.collection('hrSignatureRequests').doc(`payroll_${previewId}`);
  const artifactRef = hrDbAdmin.collection('employeeDocuments').doc(`payroll-bundle-${previewId}`);
  const signedRef = hrDbAdmin.collection('employeeDocuments').doc(`payroll-signed-${previewId}`);
  const eventRef = hrDbAdmin.collection('dp_payrollSignatureEvents').doc(`${previewId}_sent`);
  const signedEventRef = hrDbAdmin.collection('dp_payrollSignatureEvents').doc(`${previewId}_signed`);
  const webhookEventRef = hrDbAdmin.collection('hrAutentiqueWebhookEvents').doc(signedEventRef.id);
  const previousWebhookSecret = process.env.AUTENTIQUE_WEBHOOK_SECRET;
  process.env.AUTENTIQUE_WEBHOOK_SECRET = 'synthetic-payroll-webhook-secret';
  t.after(async () => { if (previousWebhookSecret === undefined) delete process.env.AUTENTIQUE_WEBHOOK_SECRET;
    else process.env.AUTENTIQUE_WEBHOOK_SECRET = previousWebhookSecret;
    await Promise.all([webhookEventRef, signedEventRef, eventRef, signedRef, artifactRef, requestRef,
    previewRef, employeeRef, userRef].map((ref) => ref.delete().catch(() => undefined))); });
  await Promise.all([userRef.set({ hrEmployeeId: employeeId, email: 'pessoa@example.test', isActive: true }),
    employeeRef.set({ auth_uid: uid }), previewRef.set({ ...frozen, previewHash, status: 'available',
      signatureStatus: 'not_started', noticePending: true,
      subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`] })]);
  const storage = new Map([[receiptPath, receiptBytes]]); let creates = 0, links = 0, signedDownloads = 0;
  let finalizedArchives = 0, interruptAfterFinalProjection = false;
  const originalUrl = 'https://api.autentique.com.br/demo/original.pdf';
  const signedUrl = 'https://api.autentique.com.br/demo/signed.pdf';
  let providerOriginal = null, signedBytes = null;
  let providerProofOverride = {};
  let interruptStorage = true, interruptSignedStorage = false;
  const pdfCheck = join(process.cwd(), '.ai-work/development-technology/2026-12-08-conferencia-organizacao/signature-pdf-check');
  await mkdir(pdfCheck, { recursive: true });
  await writeFile(join(pdfCheck, 'receipt-source.pdf'), receiptBytes);
  const proofDoc = await PDFDocument.create();
  proofDoc.addPage([595, 842]).drawText('Comprovante de pagamento Pix R$ 100,00', { x: 60, y: 700, size: 12 });
  const proofBytes = Buffer.from(await proofDoc.save());
  const fake = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date('2026-12-09T12:00:00Z'),
    loadProof: async () => proofBytes,
    loadSource: async () => ({ employeeId, receipt: { get: (key) => ({ receiptHash })[key] },
      page: { get: (key) => ({ visualHash: pageVisualHash })[key] },
      statement: { get: (key) => ({ statementHash, rubricManifest: [] })[key] },
      artifact: { id: frozen.derivedDocumentId, get: (key) => ({ storagePath: receiptPath })[key] },
      month: { mirrorHash, partManifest: frozen.closureParts } }),
    storage: { read: async (path) => { const value = storage.get(path); if (!value) throw new Error('missing fake object'); return value; },
      save: async (path, bytes) => { storage.set(path, Buffer.from(bytes));
        if (path.endsWith('.p7s') && interruptStorage) { interruptStorage = false; throw new Error('fake Storage interrupted after write'); }
        if (path.includes('/signed-') && interruptSignedStorage) { interruptSignedStorage = false; throw new Error('fake signed Storage interrupted after write'); } } },
    signCompany: async () => ({ certificateCnpj: cnpj, bytes: Buffer.from('CAdES-demo') }),
    createDocument: async (input) => { creates++; await writeFile(join(pdfCheck, 'bundle.pdf'), input.buffer);
      const parsed = await PDFDocument.load(input.buffer);
      assert.equal(parsed.getPageCount(), 5); assert.equal(input.signers.length, 1);
      const extracted = (await readPayrollPdfPages(input.buffer, { startPage: 1, limit: 5 })).pages;
      assert.match(extracted[0].text, /novembro de 2026/i);
      assert.match(extracted[0].text, /05\/11\/2026/);
      assert.doesNotMatch(extracted[0].text, /05\/01\/2026/);
      assert.match(extracted[2].text, /Competencia: 11\/2026/);
      assert.match(extracted[2].text, /Matricula: M-1/);
      assert.match(extracted[2].text, /R001 Salario/);
      assert.match(extracted[2].text, /Liquido: R\$ 100,00/);
      assert.match(extracted[3].text, /Comprovante de pagamento Pix/);
      assert.match(extracted[4].text, /Termo de recebimento e ciência/);
      assert.match(extracted[4].text, /comprovante\s+de\s+pagamento\s+do\s+sal[aá]rio/);
      assert.equal(input.signers[0].deliveryMethod, 'DELIVERY_METHOD_LINK');
      assert.deepEqual(input.signers[0].positions[0], {
        x: String(PAYROLL_SIGNATURE_GEOMETRY.position.x),
        y: String(PAYROLL_SIGNATURE_GEOMETRY.position.y), z: 5, element: 'SIGNATURE' });
      return { document: { id: `${workspaceId}-provider`, signatures: [{ email: 'pessoa@example.test', public_id: `${workspaceId}-signer` }] }, sandbox: true }; },
    link: async () => { links++; return 'https://assina.ae/demo-personal-link'; },
    inspectDocument: async () => ({ id: `${workspaceId}-provider`, signatures_count: 1, signed_count: 1,
      files: { original: originalUrl, signed: signedUrl }, signatures: [{ public_id: `${workspaceId}-signer`,
        email: 'pessoa@example.test', action: { name: 'SIGN' }, signed: { created_at: '2026-12-09T13:00:00Z' }, rejected: null }],
      ...providerProofOverride }),
    downloadSigned: async (url) => { signedDownloads++; return Buffer.from(url === originalUrl ? providerOriginal : signedBytes); } };
  const action = { action: 'sign', competence, expectedPreviewHash: previewHash, operationId: randomUUID() };
  await assert.rejects(actOnOwnPayrollSignature(owner, action, fake), /fake Storage interrupted after write/);
  assert.equal((await requestRef.get()).get('status'), 'storage_uncertain'); assert.equal(creates, 0);
  await assert.rejects(actOnOwnPayrollConversation(owner, { action: 'open', competence,
    expectedPreviewHash: previewHash, operationId: randomUUID(), message: 'Mensagem concorrente.' }, fake),
  { code: 'DP_PAYSLIP_CONVERSATION_FINAL' });
  const sent = await actOnOwnPayrollSignature(owner, action, fake);
  assert.equal(sent.status, 'sent'); assert.equal(creates, 1);
  assert.equal((await requestRef.get()).get('proofIncluded'), true); assert.equal((await requestRef.get()).get('proofSha256'), sha(proofBytes)); assert.equal(sent.link, 'https://assina.ae/demo-personal-link');
  assert.deepEqual((await readOwnPayrollPreview(owner, { view: 'notices', limit: 20 }, fake)).items.map((item) => item.competence), [competence]);
  assert.equal((await actOnOwnPayrollSignature(owner, action, fake)).replayed, true); assert.equal(creates, 1);
  await assert.rejects(actOnOwnPayrollSignature(owner, { action: 'refuse', competence,
    expectedPreviewHash: previewHash, reason: 'Recusa local tardia', operationId: randomUUID() }, fake),
  { code: 'DP_PAYSLIP_PROVIDER_REFUSAL_REQUIRED' });
  providerOriginal = Buffer.from(storage.get((await requestRef.get()).get('bundlePath')));
  const event = { signatureRequestId: requestRef.id,
    providerDocumentId: `${workspaceId}-provider`, providerSignatureId: `${workspaceId}-signer`,
    eventId: signedEventRef.id, eventType: 'document.finished', at: '2026-12-09T13:00:00Z',
    signedUrl };
  const webhookBody = JSON.stringify({ event: { id: signedEventRef.id, type: 'document.finished',
    created_at: event.at, data: { object: { id: event.providerDocumentId } } } });
  const webhookCall = (body = webhookBody, signature = createHmac('sha256', process.env.AUTENTIQUE_WEBHOOK_SECRET)
    .update(body).digest('hex')) => processAutentiqueWebhookRequest(new Request('http://localhost/api/webhooks/autentique', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-autentique-signature': signature }, body,
  }), { hrDb: hrDbAdmin, projectPayroll: async (input) => {
    const result = await projectPayrollSignatureEvent(input, fake);
    if (result.status === 'signed' && !result.replayed) finalizedArchives++;
    if (interruptAfterFinalProjection) {
      interruptAfterFinalProjection = false;
      throw new Error('fake interruption after final archive, before webhook event');
    }
    return result;
  } });
  const assertWebhookPending = async () => {
    assert.equal((await requestRef.get()).get('status'), 'sent');
    assert.equal((await previewRef.get()).get('signatureStatus'), 'sent');
    assert.equal((await webhookEventRef.get()).exists, false);
    assert.notEqual((await signedRef.get()).get('status'), 'validated');
  };
  assert.equal((await webhookCall(webhookBody, 'invalid')).status, 401);
  assert.equal((await webhookCall('{}')).status, 400);
  const unknownBody = JSON.stringify({ event: { id: `${signedEventRef.id}_unknown`, type: 'document.finished',
    created_at: event.at, data: { object: { id: `${workspaceId}-unknown-provider` } } } });
  assert.equal((await webhookCall(unknownBody)).status, 503);
  assert.equal((await hrDbAdmin.collection('hrAutentiqueWebhookEvents').doc(`${signedEventRef.id}_unknown`).get()).exists, false);
  providerProofOverride = { files: { original: originalUrl, signed: null } };
  assert.equal((await webhookCall()).status, 503);
  await assertWebhookPending();
  providerProofOverride = {};
  const { inspectDocument: _omittedInspection, ...withoutInspectionFake } = fake;
  await assert.rejects(projectPayrollSignatureEvent(event, withoutInspectionFake),
    { code: 'DP_PAYROLL_DEMO_PROVIDER_REQUIRED' });
  const blank = await PDFDocument.create(); blank.addPage([595, 842]);
  signedBytes = Buffer.from(await blank.save());
  await assert.rejects(projectPayrollSignatureEvent(event, fake), { code: 'DP_PAYSLIP_SIGNED_PAGE_COUNT_CHANGED' });
  assert.equal((await webhookCall()).status, 503);
  await assertWebhookPending();
  const replaced = await PDFDocument.load(providerOriginal);
  const replacedSize = replaced.getPage(1).getSize();
  replaced.removePage(1); replaced.insertPage(1, [replacedSize.width, replacedSize.height]);
  signedBytes = Buffer.from(await replaced.save());
  await assert.rejects(projectPayrollSignatureEvent(event, fake), { code: 'DP_PAYSLIP_SIGNED_VISIBLE_CONTENT_CHANGED' });
  const changed = await PDFDocument.load(providerOriginal);
  changed.getPage(2).drawText('VALOR ALTERADO R$ 999,99', { x: 90, y: 480, size: 16 });
  signedBytes = Buffer.from(await changed.save());
  await assert.rejects(projectPayrollSignatureEvent(event, fake), { code: 'DP_PAYSLIP_SIGNED_VISIBLE_CONTENT_CHANGED' });
  for (const [pageIndex, text, x, y] of [
    [4, 'RODAPE ALTERADO', 70, 85],
    [4, 'NOME ALTERADO', PAYROLL_SIGNATURE_GEOMETRY.field.x + 14, PAYROLL_SIGNATURE_GEOMETRY.anchor - 40],
    [4, 'CLAUSULA ALTERADA', 80, PAYROLL_SIGNATURE_GEOMETRY.anchor - 70],
    [4, 'LINHA ALTERADA', PAYROLL_SIGNATURE_GEOMETRY.field.x + 90, PAYROLL_SIGNATURE_GEOMETRY.anchor - 20],
    [0, 'PONTO ALTERADO', 90, 480],
    [3, 'COMPROVANTE ALTERADO', 90, 480],
  ]) {
    const altered = await PDFDocument.load(providerOriginal);
    altered.getPage(pageIndex).drawText(text, { x, y, size: 11 });
    signedBytes = Buffer.from(await altered.save());
    await assert.rejects(projectPayrollSignatureEvent(event, fake), { code: 'DP_PAYSLIP_SIGNED_VISIBLE_CONTENT_CHANGED' });
  }
  providerProofOverride = { id: `${workspaceId}-other-provider` };
  await assert.rejects(projectPayrollSignatureEvent(event, fake), { code: 'DP_PAYSLIP_PROVIDER_PROOF_INVALID' });
  providerProofOverride = { signatures: [{ public_id: 'other-signer', email: 'pessoa@example.test',
    action: { name: 'SIGN' }, signed: { created_at: '2026-12-09T13:00:00Z' }, rejected: null }] };
  await assert.rejects(projectPayrollSignatureEvent(event, fake), { code: 'DP_PAYSLIP_PROVIDER_PROOF_INVALID' });
  assert.equal((await webhookCall()).status, 503);
  await assertWebhookPending();
  providerProofOverride = {};
  providerOriginal = Buffer.from(signedBytes);
  await assert.rejects(projectPayrollSignatureEvent(event, fake), { code: 'DP_PAYSLIP_PROVIDER_ORIGINAL_CHANGED' });
  assert.equal((await webhookCall()).status, 503);
  await assertWebhookPending();
  providerOriginal = Buffer.from(storage.get((await requestRef.get()).get('bundlePath')));
  const visiblySigned = await PDFDocument.load(providerOriginal);
  visiblySigned.getPage(visiblySigned.getPageCount() - 1).drawText('ASSINATURA VISIVEL FICTICIA', {
    x: PAYROLL_SIGNATURE_GEOMETRY.ink.left + 8, y: PAYROLL_SIGNATURE_GEOMETRY.ink.bottom + 12, size: 10 });
  signedBytes = Buffer.from(await visiblySigned.save());
  assert.notEqual(sha(signedBytes), sha(providerOriginal));
  await writeFile(join(pdfCheck, 'signed-demo.pdf'), signedBytes);
  interruptSignedStorage = true;
  assert.equal((await webhookCall()).status, 503);
  await assertWebhookPending();
  assert.equal((await signedRef.get()).get('status'), 'pending_storage');
  interruptAfterFinalProjection = true;
  assert.equal((await webhookCall()).status, 503);
  const archivedBeforeRetry = await signedRef.get(), requestBeforeRetry = await requestRef.get();
  const previewBeforeRetry = await previewRef.get(), domainBeforeRetry = await signedEventRef.get();
  assert.equal(archivedBeforeRetry.get('status'), 'validated');
  assert.equal(archivedBeforeRetry.get('contentHash'), sha(signedBytes));
  assert.equal(sha(storage.get(archivedBeforeRetry.get('storagePath'))), sha(signedBytes));
  assert.equal(requestBeforeRetry.get('status'), 'signed');
  assert.equal(requestBeforeRetry.get('signedDocumentId'), signedRef.id);
  assert.equal(previewBeforeRetry.get('signatureStatus'), 'signed');
  assert.equal(previewBeforeRetry.get('signedDocumentId'), signedRef.id);
  assert.equal(domainBeforeRetry.get('action'), 'signed_archived');
  assert.equal(domainBeforeRetry.get('signedDocumentId'), signedRef.id);
  assert.equal(domainBeforeRetry.get('signedHash'), sha(signedBytes));
  assert.equal((await webhookEventRef.get()).exists, false);
  assert.equal(requestBeforeRetry.get('providerLastEventId') ?? null, null);
  assert.equal(finalizedArchives, 1);
  const projected = await webhookCall();
  assert.equal(projected.status, 200); assert.ok(signedDownloads >= 2);
  const archived = await signedRef.get(), signedRequest = await requestRef.get();
  const signedPreview = await previewRef.get(), domainEvent = await signedEventRef.get();
  const processedEvent = await webhookEventRef.get();
  assert.equal(archived.get('status'), 'validated');
  assert.equal(archived.get('contentHash'), sha(signedBytes));
  assert.equal(archived.get('storagePath'), archivedBeforeRetry.get('storagePath'));
  assert.equal(signedRequest.get('status'), 'signed');
  assert.equal(signedRequest.get('signedDocumentId'), signedRef.id);
  assert.equal(signedRequest.get('verifiedSignedHash'), sha(signedBytes));
  assert.equal(signedRequest.get('providerLastEvent'), 'document.finished');
  assert.equal(signedRequest.get('providerLastEventId'), signedEventRef.id);
  assert.equal(signedRequest.get('providerSignatureId'), null);
  assert.equal(signedRequest.get('signerPublicId'), event.providerSignatureId);
  assert.equal(signedRequest.get('providerEventAt'), event.at);
  assert.equal(signedPreview.get('signatureStatus'), 'signed');
  assert.equal(signedPreview.get('signedDocumentId'), signedRef.id);
  assert.equal(domainEvent.get('action'), 'signed_archived');
  assert.equal(domainEvent.get('signedDocumentId'), signedRef.id);
  assert.equal(domainEvent.get('signedHash'), sha(signedBytes));
  assert.equal(processedEvent.get('eventId'), signedEventRef.id);
  assert.equal(processedEvent.get('signatureRequestId'), requestRef.id);
  assert.deepEqual(processedEvent.get('subjectKeys'), [`main.users:${uid}`, `hr.employees:${employeeId}`]);
  assert.equal(finalizedArchives, 1);
  assert.equal((await readOwnPayrollPreview(owner, { view: 'notices', limit: 20 }, fake)).items.length, 0);
  const downloaded = await (await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts'))
    .readOwnPayrollSignature(owner, { competence, view: 'signed' }, fake);
  assert.equal(sha(downloaded.bytes), sha(signedBytes));
  assert.equal((await (await webhookCall()).json()).duplicate, true);
  assert.equal(creates, 1); assert.equal(finalizedArchives, 1); assert.ok(links >= 2);
});

test('avisos próprios atravessam anos, persistem até decisão final e paginam sem filtro anual', async (t) => {
  const workspaceId = `notice-${randomUUID().slice(0, 8)}`, uid = `${workspaceId}-uid`, employeeId = `${workspaceId}-employee`;
  const userRef = dbAdmin.collection('users').doc(uid), employeeRef = hrDbAdmin.collection('employees').doc(employeeId);
  const refs = [userRef, employeeRef];
  t.after(async () => { await Promise.all(refs.map((ref) => ref.delete().catch(() => undefined))); });
  await Promise.all([userRef.set({ hrEmployeeId: employeeId, isActive: true }), employeeRef.set({ auth_uid: uid })]);
  const owner = { decoded: { uid }, workspace_id: workspaceId, viewAs: false };
  const fixtures = [
    ['2025-12', 'sent', 'none', true],
    ['2026-01', 'uncertain', 'none', true],
    ['2026-02', 'preparing', 'none', true],
    ['2026-03', 'signed', 'none', false],
    ['2026-04', 'refused', 'none', false],
    ['2026-05', 'signed', 'awaiting_employee', true],
  ];
  for (const [competence, signatureStatus, conversationStatus, noticePending] of fixtures) {
    const ref = hrDbAdmin.collection('dp_payrollPersonPreviews').doc(payrollPreviewId(workspaceId, competence, uid));
    refs.push(ref);
    await ref.set({ workspaceId, uid, employeeId, competence, signatureStatus, conversationStatus,
      noticePending, status: 'available', previewHash: 'a'.repeat(64),
      subjectKeys: [`main.users:${uid}`, `hr.employees:${employeeId}`] });
  }
  const first = await readOwnPayrollPreview(owner, { view: 'notices', limit: 2 });
  assert.deepEqual(first.items.map((item) => item.competence), ['2026-05', '2026-02']);
  assert.equal(first.hasMore, true);
  const second = await readOwnPayrollPreview(owner, { view: 'notices', limit: 2, cursor: first.nextCursor });
  assert.deepEqual(second.items.map((item) => item.competence), ['2026-01', '2025-12']);
  assert.equal(second.hasMore, false);
  await assert.rejects(readOwnPayrollPreview({ ...owner, viewAs: true }, { view: 'notices' }),
    { code: 'DP_PAYROLL_PREVIEW_OWNER_DENIED' });
  await assert.rejects(readOwnPayrollPreview({ ...owner, decoded: { uid: `${uid}-other` } }, { view: 'notices' }),
    { code: 'DP_PAYROLL_PREVIEW_OWNER_DENIED' });
});
