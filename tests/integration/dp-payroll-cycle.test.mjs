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
const { composeRegionalStatement, listStatementSources, readStatementSourcePage } = await import('../../src/features/dp/payroll-cycle/statement-sources.server.ts');
const { competenceDocument } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { listRegionalPayrollContext, payrollCycleId, prepareRegionalPayrollCycle, readRegionalPayrollCycle } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
const { payrollContactId, savePayrollContact, readPayrollContact } = await import('../../src/features/dp/payroll-cycle/contact.server.ts');
const { listPayrollContactOptions } = await import('../../src/features/dp/payroll-cycle/contact.server.ts');
const { sendRegionalPayrollCycle } = await import('../../src/features/dp/payroll-cycle/send.server.ts');
const { sendStatementCorrections } = await import('../../src/features/dp/payroll-cycle/corrections.server.ts');
const { ingestPayrollInbound, payrollInboundRecipient } = await import('../../src/features/dp/payroll-cycle/inbound.server.ts');
const { resendThreadHeaders } = await import('../../src/lib/email/resend.ts');
const { readPayrollPdfPages } = await import('../../src/features/dp/payroll-cycle/pdf-pages.server.ts');
const { MIRROR_PREVIEW_SNAPSHOT, mirrorSnapshotHash } = await import('../../src/features/dp/time-adjustments/mirror-core.ts');
const { analyzeStatementPageForReview, bindStatementIdentity, listStatementIdentityCandidates,
  recordStatementPersonReview, approveRegionalStatement, readStatementAnalysis, readStatementPage } = await import('../../src/features/dp/payroll-cycle/review.server.ts');

test('ciclo regional congela versão, separa ator/titular e recusa escopo/replay divergente', async (t) => {
  const workspaceId = `payroll-${randomUUID().slice(0, 8)}`, competence = '2026-11', unitId = `${workspaceId}-unit`;
  const organizationKey = `unit:${unitId}`, closureVersion = 2, uid = `${workspaceId}-employee`, actorUid = `${workspaceId}-operator`;
  const closureRef = competenceDocument(hrDbAdmin, workspaceId, competence);
  const versionRef = closureRef.collection('versions').doc(String(closureVersion));
  const cycleId = payrollCycleId(workspaceId, competence, organizationKey, closureVersion);
  const entityId = `${workspaceId}-accountant`, contactId = payrollContactId(workspaceId, organizationKey);
  const employeeId = `${workspaceId}-hr`, registration = `${workspaceId}-reg`, employerCnpj = '12345678000190';
  const employmentHeadId = createHash('sha256').update(JSON.stringify([workspaceId, uid])).digest('hex');
  const employmentHistoryId = `${employmentHeadId}_r1`;
  const identityBindingId = createHash('sha256').update(JSON.stringify([workspaceId, competence, employerCnpj, registration])).digest('hex');
  const eventRef = hrDbAdmin.collection('dp_payrollCycleEvents').doc(`${cycleId}_1`);
  const deliveryEvents = [];
  const mirrorRef = versionRef.collection('mirrors').doc(uid);
  const artifactRef = hrDbAdmin.collection('employeeDocuments').doc(`payroll-${cycleId}-accountant-v${closureVersion}`);
  const oldInbound = process.env.PAYROLL_INBOUND_ADDRESS;
  process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
  t.after(async () => { await Promise.all([closureRef.delete(), versionRef.delete(), versionRef.collection('people').doc(uid).delete(),
    hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).delete(), eventRef.delete(), mirrorRef.delete(), artifactRef.delete(), dbAdmin.collection('dp_units').doc(unitId).delete(),
    ...deliveryEvents.map((ref) => ref.delete()),
    dbAdmin.collection('entities').doc(entityId).delete(), hrDbAdmin.collection('dp_payrollContacts').doc(contactId).delete(),
    hrDbAdmin.collection('dp_payrollContactEvents').doc(`${contactId}_1`).delete(),
    dbAdmin.collection('users').doc(uid).delete(), hrDbAdmin.collection('employees').doc(employeeId).delete(),
    hrDbAdmin.collection('employees').doc(employeeId).collection('field_values').doc('employee.employer_cnpj').delete(),
    hrDbAdmin.collection('dp_payrollCycleEvents').doc(`${cycleId}_4`).delete()]);
    await Promise.all([dbAdmin.collection('dp_employmentReferenceHeads').doc(employmentHeadId).delete(),
      dbAdmin.collection('dp_employmentReferenceHistories').doc(employmentHistoryId).delete(),
      hrDbAdmin.collection('dp_payrollIdentityBindings').doc(identityBindingId).delete(),
      hrDbAdmin.collection('dp_payrollIdentityBindingEvents').doc(`${identityBindingId}_1`).delete()]);
    if (oldInbound === undefined) delete process.env.PAYROLL_INBOUND_ADDRESS; else process.env.PAYROLL_INBOUND_ADDRESS = oldInbound; });
  const snapshot = { ...MIRROR_PREVIEW_SNAPSHOT, workspaceId, competence, closureVersion, manifestHash: 'manifest-demo', truncated: false,
    employee: { ...MIRROR_PREVIEW_SNAPSHOT.employee, uid }, employer: { legalName: 'Empregador da competência', cnpj: employerCnpj } };
  await Promise.all([
    mirrorRef.set({ snapshot, snapshotHash: mirrorSnapshotHash(snapshot) }),
    dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Demo', workspaceId }),
    dbAdmin.collection('entities').doc(entityId).set({ type: 'company', cnpj: '12345678000190', status: 'active', departmentEmailPurposes: ['payroll'],
      contact: { emails: [{ email: 'contador@example.test', department: 'Contabilidade', purposes: ['payroll'] }] } }),
    closureRef.set({ workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: closureVersion,
      manifestHash: 'manifest-demo', unitIds: [unitId], peopleCount: 1, frozenDays: { [uid]: '1'.repeat(30) } } },
      completions: { [uid]: { version: closureVersion, parts: { [organizationKey]: closureVersion } } } }),
    versionRef.set({ workspaceId, competence, organizationKey, status: 'closed', manifestHash: 'manifest-demo' }),
    versionRef.collection('people').doc(uid).set({ uid }),
    dbAdmin.collection('users').doc(uid).set({ workspaceId, hrEmployeeId: employeeId, employerCnpj: '99999999000199',
      username: 'Colaborador', jobRoleName: 'Atendente' }),
    hrDbAdmin.collection('employees').doc(employeeId).set({ auth_uid: uid, bizneo_employee_id: 'bizneo-different', cpf: '12345678909' }),
    dbAdmin.collection('dp_employmentReferenceHeads').doc(employmentHeadId).set({ revision: 1, historyId: employmentHistoryId }),
    dbAdmin.collection('dp_employmentReferenceHistories').doc(employmentHistoryId).set({ workspaceId, userId: uid, revision: 1,
      historyId: employmentHistoryId, periods: [{ validFrom: '2026-01-01', employmentRelationshipType: 'clt',
        employerUnitId: unitId, unitId, unitIds: [unitId], jobFunctionIds: [], sourceDocumentId: 'source-demo',
        sourceReason: 'Referência publicada para ensaio da competência', jobRoleName: null, jobFunctionNames: [],
        employer: { unitId, unitName: 'Empregador da competência', cnpj: employerCnpj, address: 'Endereço demo',
          identityStatus: 'catalog_identifiers_consistent_unverified' } }] }),
  ]);
  const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, viewAs: null,
    userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true, manageContacts: true, sendToAccountant: true,
      bindIdentity: true, approveStatement: true, sendCorrections: true } } } };
  assert.deepEqual((await listRegionalPayrollContext(actor, { competence, limit: 1 })).regions,
    [{ organizationKey, name: 'Demo', status: 'closed', closureVersion, personCount: 1, cycleId }]);
  const input = { action: 'prepare', competence, organizationKey, closureVersion, operationId: randomUUID() };
  const contactInput = { organizationKey, accountantEntityId: entityId, expectedVersion: 0, operationId: randomUUID() };
  const options = await listPayrollContactOptions(actor, { organizationKey, limit: 1 });
  assert.deepEqual(options.options, [{ id: entityId, companyName: 'Empresa', department: 'Contabilidade', email: 'contador@example.test' }]);
  await assert.rejects(savePayrollContact({ ...actor, permissions: { dp: { view: true, payroll: { view: true, manageContacts: false } } } }, contactInput),
    { code: 'DP_PAYROLL_PERMISSION_DENIED' });
  const savedContact = await savePayrollContact(actor, contactInput);
  assert.equal(savedContact.version, 1);
  assert.deepEqual(await readPayrollContact(actor, { organizationKey }), { ...savedContact,
    recipient: { companyName: 'Empresa', department: 'Contabilidade', email: 'contador@example.test' } });
  assert.deepEqual(await savePayrollContact(actor, contactInput), savedContact);
  await assert.rejects(savePayrollContact(actor, { ...contactInput, operationId: randomUUID() }), { code: 'DP_PAYROLL_CONTACT_VERSION_CONFLICT' });
  assert.deepEqual((await hrDbAdmin.collection('dp_payrollContacts').doc(contactId).get()).get('actorKeys'), [`main.users:${actorUid}`]);
  await assert.rejects(prepareRegionalPayrollCycle({ ...actor, permissions: { dp: { view: true, payroll: { view: true, sendToAccountant: false } } } }, input),
    { code: 'DP_PAYROLL_PERMISSION_DENIED' });
  await assert.rejects(prepareRegionalPayrollCycle({ ...actor, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [] } }, input),
    { code: 'PTRP_CLOSURE_ORGANIZATION_FORBIDDEN' });
  const created = await prepareRegionalPayrollCycle(actor, input);
  assert.equal(created.status, 'prepared'); assert.equal(created.micro, 'ready_to_send');
  assert.deepEqual(created.subjectKeys, [`main.users:${uid}`]);
  assert.deepEqual(created.actorKeys, [`main.users:${actorUid}`]);
  assert.deepEqual((await listStatementIdentityCandidates(actor, { cycleId, limit: 1 })).candidates,
    [{ id: uid, username: 'Colaborador', employeeId, jobRoleName: 'Atendente', cpfLastFour: '8909' }]);
  await assert.rejects(listStatementIdentityCandidates({ ...actor, permissions: { dp: { view: true, payroll: { view: true, bindIdentity: false } } } },
    { cycleId, limit: 1 }), { code: 'DP_PAYROLL_PERMISSION_DENIED' });
  assert.equal((await eventRef.get()).get('actorUid'), actorUid);
  assert.deepEqual(await prepareRegionalPayrollCycle(actor, input), created);
  await assert.rejects(prepareRegionalPayrollCycle(actor, { ...input, operationId: randomUUID() }), { code: 'DP_PAYROLL_CYCLE_EXISTS' });
  const sentEmails = [], storedFiles = new Map();
  const sendInput = { cycleId, expectedRevision: 1, operationId: randomUUID() };
  const sendDeps = { randomToken: () => 'A'.repeat(43), renderPdf: async () => ({ bytes: Buffer.from('%PDF-1.4\n%%EOF'), filename: 'fechamento-demo.pdf', includedUids: [uid], reviewUids: [] }),
    async saveFile(path, bytes) { const document = await artifactRef.get(); assert.equal(document.get('accessPolicyId'), 'ADMIN_ONLY');
      assert.equal(document.get('documentTypeCode'), 'UNKNOWN_DOCUMENT'); storedFiles.set(path, bytes); },
    async readFile(path) { return storedFiles.get(path); },
    async send(message) { sentEmails.push(message); return { id: 'resend-demo-id' }; } };
  const sent = await sendRegionalPayrollCycle(actor, sendInput, sendDeps);
  assert.deepEqual(sent, { status: 'awaiting_statement', providerId: 'resend-demo-id' });
  assert.equal(sentEmails.length, 1); assert.equal(sentEmails[0].to, 'contador@example.test');
  assert.equal(sentEmails[0].replyTo, `folha+${'a'.repeat(43)}@example.test`);
  assert.deepEqual(await sendRegionalPayrollCycle(actor, sendInput, sendDeps), sent);
  assert.equal(sentEmails.length, 1, 'replay não chama provedor novamente');
  const state = (await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('sendState');
  const exposureRef = hrDbAdmin.collection('dp_payrollCycleEvents').doc(state.exposureId);
  const sentEventRef = hrDbAdmin.collection('dp_payrollCycleEvents').doc(`${state.exposureId}_accepted`);
  deliveryEvents.push(exposureRef, sentEventRef, hrDbAdmin.collection('dp_payrollCycleEvents').doc(`${state.exposureId}_dispatch`));
  assert.equal((await sentEventRef.get()).get('action'), 'sent_to_accountant');
  assert.equal((await exposureRef.get()).get('deliveryManifest.rows')[0].uid, uid);
  const inbound = payrollInboundRecipient([sentEmails[0].replyTo]);
  assert.ok(inbound);
  assert.equal(payrollInboundRecipient(['financeiro@example.test']), null);
  const received = { from: 'Contador <contador@example.test>', subject: 'Re: Fechamento regional', message_id: '<accountant-demo@example.test>',
    authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
    headers: { 'in-reply-to': '<sent-demo@example.test>' },
    attachments: [{ id: 'attachment-demo', filename: 'extrato.pdf', content_type: 'application/pdf', size: 100 }] };
  const inboundArgs = { eventId: 'svix-demo', emailId: 'email-demo', eventAt: new Date().toISOString(),
    apiKey: 'demo', recipient: inbound, received };
  const trustedInbound = (args, deps = {}) => ingestPayrollInbound(args,
    { sentMessageId: async (providerId) => {
      if (providerId === 'resend-demo-id') return '<sent-demo@example.test>';
      if (providerId === 'correction-demo-id') return '<correction-demo@example.test>';
      throw new Error(`Provider ID não pertence ao ensaio: ${providerId}`);
    }, ...deps });
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText('Competencia 11/2026 Matricula ' + registration + ' valor 100,00', { x: 40, y: 700, font, size: 12 });
  const statementBytes = Buffer.from(await pdf.save());
  const statementHash = createHash('sha256').update(statementBytes).digest('hex');
  let archiveCount = 0;
  const receivedResult = await trustedInbound(inboundArgs, { archive: async ({ beforeStorageWrite }) => {
    archiveCount += 1;
    const version = await hrDbAdmin.collection('dp_payrollStatementVersions').where('providerEmailId', '==', 'email-demo').limit(1).get();
    assert.equal(version.docs[0].get('status'), 'receiving');
    await beforeStorageWrite('hr/payroll/demo-extrato.pdf', statementHash);
    const pending = await hrDbAdmin.collection('employeeDocuments').doc(`payroll-statement-${version.docs[0].id}`).get();
    assert.equal(pending.get('accessPolicyId'), 'ADMIN_ONLY'); assert.equal(pending.get('status'), 'pending_storage');
    assert.deepEqual(pending.get('subjectKeys'), []);
    return { archiveStatus: 'stored', sha256: statementHash, storagePath: 'hr/payroll/demo-extrato.pdf', size: statementBytes.length, pageCount: 1 };
  } });
  assert.equal(receivedResult.status, 'awaiting_review');
  assert.equal((await trustedInbound(inboundArgs)).duplicate, true);
  assert.equal(archiveCount, 1);
  const version = await hrDbAdmin.collection('dp_payrollStatementVersions').where('providerEmailId', '==', 'email-demo').limit(1).get();
  assert.equal(version.docs[0].get('statementHash'), statementHash);
  t.after(async () => { await Promise.all([version.docs[0].ref.delete(),
    hrDbAdmin.collection('employeeDocuments').doc(`payroll-statement-${version.docs[0].id}`).delete()]); });
  const spoof = await trustedInbound({ ...inboundArgs, emailId: 'email-spoof', received: { ...received, from: 'Other <other@example.test>' } });
  assert.equal(spoof.status, 'needs_origin_review'); assert.equal(spoof.reason, 'sender_mismatch');
  t.after(() => hrDbAdmin.collection('dp_payrollInboundTriage').doc(spoof.triageId).delete());
  const unauthenticated = await trustedInbound({ ...inboundArgs, emailId: 'email-unauthenticated',
    received: { ...received, authentication: { spf: 'pass', dkim: 'fail', dmarc: 'fail' },
      headers: { ...received.headers, 'authentication-results': 'dmarc=pass' } } });
  assert.equal(unauthenticated.reason, 'sender_authentication_unproven');
  const laterVerifiedSameEmail = await trustedInbound({ ...inboundArgs, emailId: 'email-unauthenticated', received });
  assert.equal(laterVerifiedSameEmail.status, 'needs_origin_review');
  assert.equal(laterVerifiedSameEmail.duplicate, true, 'e-mail triado não vira fonte automaticamente em retry');
  const wrongThread = await trustedInbound({ ...inboundArgs, emailId: 'email-wrong-thread',
    received: { ...received, headers: { 'in-reply-to': '<other@example.test>', references: '<other@example.test>' } } });
  assert.equal(wrongThread.reason, 'thread_unlinked');
  t.after(async () => { await Promise.all([unauthenticated, wrongThread].map((item) =>
    hrDbAdmin.collection('dp_payrollInboundTriage').doc(item.triageId).delete())); });
  assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('latestStatementVersionId'), version.docs[0].id);
  assert.equal((await listStatementSources(actor, { cycleId })).triage.length, 3);
  const reviewDeps = { readFile: async () => statementBytes };
  const page = (await readPayrollPdfPages(statementBytes, { startPage: 1, limit: 1 })).pages[0];
  assert.equal((await readStatementPage(actor, { cycleId, version: 1, page: 1 }, reviewDeps)).page.textHash, page.textHash);
  const approveInput = { cycleId, version: 1, statementHash, expectedRevision: 3, operationId: randomUUID() };
  await assert.rejects(approveRegionalStatement(actor, approveInput, reviewDeps), { code: 'DP_PAYROLL_STATEMENT_INCOMPLETE' });
  const printed = { employerCnpj, registration, printedName: 'Titular de demonstração', printedCompetence: '2026-11', ambiguous: false, continuesOnNextPage: false,
    lines: [{ code: 'R001', description: 'Rubrica registrada', side: 'earning', reference: 'como impresso', amountCents: 10000, unreadable: false }],
    totals: [{ label: 'Total de proventos', amountCents: 10000 }, { label: 'Total de descontos', amountCents: 0 },
      { label: 'Líquido', amountCents: 10000 }], bases: [], warnings: [] };
  const analyzeInput = { cycleId, version: 1, page: 1 };
  await assert.rejects(analyzeStatementPageForReview(actor, analyzeInput, { ...reviewDeps,
    suggest: async () => ({ schemaVersion: 2, pageNumber: 1, people: [], warnings: [] }) }), { code: 'DP_PAYROLL_PAGE_EMPTY' });
  const analyzed = await analyzeStatementPageForReview(actor, analyzeInput, { ...reviewDeps,
    suggest: async () => ({ schemaVersion: 2, pageNumber: 1, people: [printed], warnings: [] }) });
  assert.equal(analyzed.replayed, false);
  const entryRef = hrDbAdmin.collection('dp_payrollStatementEntries').doc(analyzed.entryIds[0]);
  assert.equal((await entryRef.get()).get('printed.registration'), registration);
  assert.equal((await entryRef.get()).get('analysis.status'), 'needs_rule');
  t.after(async () => { await Promise.all([entryRef.delete(), hrDbAdmin.collection('dp_payrollStatementPages').doc(analyzed.pageId).delete()]); });
  const reviewInput = { cycleId, version: 1, entryId: analyzed.entryIds[0], identityBindingVersion: 1, statementHash,
    acknowledged: true, explanation: 'Conferida contra a página; rubrica sem regra monetária permanece pendente.', operationId: randomUUID() };
  await assert.rejects(recordStatementPersonReview(actor, { ...reviewInput, status: 'confirmed', reviewedLineCount: 0, printed: { ...printed, lines: [] } }, reviewDeps));
  await assert.rejects(recordStatementPersonReview(actor, reviewInput, reviewDeps), { code: 'DP_PAYROLL_PERSON_UNBOUND' });
  const bindInput = { cycleId, statementVersion: 1, statementHash, employerCnpj,
    accountantRegistration: registration, uid, employeeId, sourcePage: 1, sourcePageTextHash: page.textHash,
    expectedVersion: 0, explanation: 'Matrícula do contador conferida na página e no cadastro histórico.', operationId: randomUUID() };
  await assert.rejects(bindStatementIdentity(actor, { ...bindInput, employerCnpj: '00000000000000' }, reviewDeps),
    { code: 'DP_PAYROLL_EMPLOYER_HISTORY_MISMATCH' });
  const bound = await bindStatementIdentity(actor, bindInput, reviewDeps);
  assert.equal(bound.version, 1);
  const reloaded = await readStatementAnalysis(actor, analyzeInput, reviewDeps);
  assert.deepEqual(reloaded.entries[0].binding, { status: 'current', expectedVersion: 1, uid, employeeId });
  assert.equal((await bindStatementIdentity(actor, bindInput, reviewDeps)).replayed, true);
  const reviewed = await recordStatementPersonReview(actor, reviewInput, reviewDeps);
  assert.equal(reviewed.replayed, false);
  assert.equal((await recordStatementPersonReview(actor, reviewInput, reviewDeps)).replayed, true);
  t.after(async () => { await hrDbAdmin.collection('dp_payrollStatementPeople').doc(reviewed.id).delete(); });
  assert.equal((await hrDbAdmin.collection('dp_payrollStatementPeople').doc(reviewed.id).get()).get('status'), 'needs_rule');
  await assert.rejects(approveRegionalStatement(actor, approveInput, reviewDeps), { code: 'DP_PAYROLL_STATEMENT_INCOMPLETE' });
  assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('status'), 'statement_review');
  const correctionEmails = [];
  const correctionInput = { cycleId, version: 1, statementHash, expectedRevision: 3,
    entryIds: analyzed.entryIds, message: 'Favor conferir a rubrica e esclarecer a regra monetária para esta competência.',
    operationId: randomUUID() };
  await assert.rejects(sendStatementCorrections({ ...actor, permissions: { dp: { view: true,
    payroll: { view: true, sendCorrections: false } } } }, correctionInput), { code: 'DP_PAYROLL_PERMISSION_DENIED' });
  const correctionDeps = { async send(message) { correctionEmails.push(message); return { id: 'correction-demo-id' }; } };
  assert.equal((await sendStatementCorrections(actor, correctionInput, correctionDeps)).status, 'awaiting_statement');
  assert.equal(correctionEmails.length, 1);
  assert.equal(correctionEmails[0].thread.inReplyTo, '<accountant-demo@example.test>');
  assert.equal(resendThreadHeaders(correctionEmails[0].thread).References,
    '<sent-demo@example.test> <accountant-demo@example.test>');
  assert.equal((await sendStatementCorrections(actor, correctionInput, correctionDeps)).replayed, true);
  assert.equal(correctionEmails.length, 1);
  t.after(async () => { await Promise.all([hrDbAdmin.collection('dp_payrollCorrectionOutbox').doc(`${cycleId}_1`).delete(),
    hrDbAdmin.collection('dp_payrollCycleEvents').doc(`${cycleId}_5`).delete()]); });
  const pdf2 = await PDFDocument.create(), font2 = await pdf2.embedFont(StandardFonts.Helvetica);
  pdf2.addPage().drawText('Competencia 11/2026 Matricula ' + registration + ' valor 120,00', { x: 40, y: 700, font: font2, size: 12 });
  const bytes2 = Buffer.from(await pdf2.save()), hash2 = createHash('sha256').update(bytes2).digest('hex');
  const received2 = { ...received, message_id: '<accountant-demo-v2@example.test>',
    headers: { 'in-reply-to': '<correction-demo@example.test>' } };
  const currentOutboxRef = hrDbAdmin.collection('dp_payrollCorrectionOutbox').doc(`${cycleId}_1`);
  await currentOutboxRef.update({ status: 'reserved' });
  const unsentCorrection = await trustedInbound({ ...inboundArgs, eventId: 'svix-unsent-correction',
    emailId: 'email-unsent-correction', received: received2 });
  assert.equal(unsentCorrection.reason, 'thread_unlinked');
  t.after(() => hrDbAdmin.collection('dp_payrollInboundTriage').doc(unsentCorrection.triageId).delete());
  await currentOutboxRef.update({ status: 'sent' });
  const foreignCycleId = createHash('sha256').update(`${cycleId}:foreign`).digest('hex');
  const foreignOutboxRef = hrDbAdmin.collection('dp_payrollCorrectionOutbox').doc(`${foreignCycleId}_1`);
  await foreignOutboxRef.set({ workspaceId, cycleId: foreignCycleId, versionId: version.docs[0].id,
    recipientHash: createHash('sha256').update('contador@example.test').digest('hex'),
    status: 'sent', providerId: 'foreign-correction-demo', sentAt: new Date().toISOString() });
  t.after(() => foreignOutboxRef.delete());
  const foreignCorrection = await trustedInbound({ ...inboundArgs, eventId: 'svix-foreign-correction',
    emailId: 'email-foreign-correction', received: { ...received2,
      headers: { 'in-reply-to': '<other-cycle-correction@example.test>' } } });
  assert.equal(foreignCorrection.reason, 'thread_unlinked');
  t.after(() => hrDbAdmin.collection('dp_payrollInboundTriage').doc(foreignCorrection.triageId).delete());
  const v2 = await trustedInbound({ ...inboundArgs, eventId: 'svix-demo-v2', emailId: 'email-demo-v2', received: received2 },
    { archive: async ({ beforeStorageWrite }) => { await beforeStorageWrite('hr/payroll/demo-extrato-v2.pdf', hash2);
      return { archiveStatus: 'stored', sha256: hash2, storagePath: 'hr/payroll/demo-extrato-v2.pdf', size: bytes2.length, pageCount: 1 }; } });
  assert.equal(v2.version, 2);
  const receivedV2Doc = await hrDbAdmin.collection('dp_payrollStatementVersions').where('providerEmailId', '==', 'email-demo-v2').limit(1).get();
  assert.equal(receivedV2Doc.docs[0].get('verifiedReplyToMessageId'), '<correction-demo@example.test>');
  const analyzed2 = await analyzeStatementPageForReview(actor, { cycleId, version: 2, page: 1 }, {
    readFile: async () => bytes2,
    suggest: async () => ({ schemaVersion: 2, pageNumber: 1,
      people: [{ ...printed, lines: [{ ...printed.lines[0], amountCents: 12000 }], totals: [
        { label: 'Total de proventos', amountCents: 12000 }, { label: 'Total de descontos', amountCents: 0 },
        { label: 'Líquido', amountCents: 12000 }] }], warnings: [] }) });
  const historical = await readStatementAnalysis(actor, { cycleId, version: 1, page: 1 });
  const current = await readStatementAnalysis(actor, { cycleId, version: 2, page: 1 });
  assert.equal(historical.entries[0].printed.lines[0].amountCents, 10000);
  assert.equal(current.entries[0].printed.lines[0].amountCents, 12000);
  assert.ok(current.entries[0].comparison.resolved.length > 0);
  assert.ok(current.entries[0].comparison.fresh.length > 0);
  await assert.rejects(approveRegionalStatement(actor, approveInput, reviewDeps), { code: 'DP_PAYROLL_STATEMENT_CHANGED' });
  const extraPdf = await PDFDocument.create();
  const extraFont = await extraPdf.embedFont(StandardFonts.Helvetica);
  extraPdf.addPage().drawText('CNPJ complementar 22222222000122', { x: 40, y: 700, font: extraFont, size: 12 });
  const extraBytes = Buffer.from(await extraPdf.save());
  const sourceBytes = new Map([['hr/payroll/extra-a.pdf', bytes2], ['hr/payroll/extra-b.pdf', extraBytes],
    ['hr/payroll/demo-extrato.pdf', statementBytes]]);
  const v3 = await trustedInbound({ ...inboundArgs, eventId: 'svix-demo-v3', emailId: 'email-demo-v3',
    eventAt: new Date(Date.parse(inboundArgs.eventAt) + 1000).toISOString(),
    received: { ...received, message_id: '<accountant-demo-v3@example.test>',
      headers: { references: '<sent-demo@example.test> <accountant-demo-v2@example.test>' }, attachments: [
      { id: 'extra-a', filename: 'cnpj-a.pdf', content_type: 'application/pdf', size: bytes2.length },
      { id: 'extra-b', filename: 'cnpj-b.pdf', content_type: 'application/pdf', size: extraBytes.length }] } }, {
    archive: async ({ attachment, beforeStorageWrite }) => {
      const path = `hr/payroll/${attachment.id}.pdf`, bytes = sourceBytes.get(path), sha256 = createHash('sha256').update(bytes).digest('hex');
      await beforeStorageWrite(path, sha256);
      return { archiveStatus: 'stored', sha256, storagePath: path, size: bytes.length, pageCount: 1 };
    }, readFile: async (path) => sourceBytes.get(path), saveFile: async (path, bytes) => { sourceBytes.set(path, bytes); },
  });
  assert.equal(v3.status, 'awaiting_selection');
  assert.equal(v3.sourceIds.length, 2);
  const selectedAfterSupplement = (await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('latestStatementVersionId');
  assert.equal(selectedAfterSupplement, (await hrDbAdmin.collection('dp_payrollStatementVersions')
    .where('providerEmailId', '==', 'email-demo-v2').limit(1).get()).docs[0].id);
  const listed = await listStatementSources(actor, { cycleId, limit: 25 });
  assert.ok(listed.sources.some((source) => source.sourceId === v3.sourceIds[1]));
  assert.equal(listed.sources.find((source) => source.sourceId === v3.sourceIds[1]).filename, 'cnpj-b.pdf');
  assert.ok(listed.sources.find((source) => source.sourceId === v3.sourceIds[1]).emailSubject);
  const sourcePreview = await readStatementSourcePage(actor, { cycleId, view: 'page', sourceId: v3.sourceIds[1], page: 1 },
    { readFile: async (path) => sourceBytes.get(path) });
  assert.match(sourcePreview.page.text, /CNPJ complementar/);
  await assert.rejects(readStatementSourcePage(actor, { cycleId, view: 'page', sourceId: v3.sourceIds[1], page: 2 },
    { readFile: async (path) => sourceBytes.get(path) }), { code: 'DP_PAYROLL_SOURCE_INVALID' });
  const firstVersionPage = await listStatementSources(actor, { cycleId, limit: 1 });
  assert.ok(firstVersionPage.nextVersionCursor);
  const secondVersionPage = await listStatementSources(actor, { cycleId, limit: 1,
    versionCursor: firstVersionPage.nextVersionCursor });
  assert.notEqual(firstVersionPage.versions[0].versionId, secondVersionPage.versions[0].versionId);
  const beforeCompose = await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get();
  const composedInput = { cycleId, sourceIds: [version.docs[0].get('sourceIds')[0], v3.sourceIds[1]],
    expectedRevision: beforeCompose.get('revision'), operationId: randomUUID() };
  await assert.rejects(composeRegionalStatement(actor, { ...composedInput, sourceIds: [v3.sourceIds[1], v3.sourceIds[1]] }));
  await assert.rejects(composeRegionalStatement(actor, composedInput, { readFile: async (path) => sourceBytes.get(path),
    saveFile: async () => { throw new Error('Storage demo temporariamente indisponível'); },
    now: () => new Date('2026-12-09T01:00:00Z') }), /Storage demo/);
  const pendingBeforeMore = (await listStatementSources(actor, { cycleId })).pendingComposition;
  assert.equal(pendingBeforeMore.operationId, composedInput.operationId);
  assert.equal(pendingBeforeMore.expectedRevision, composedInput.expectedRevision);
  const v5 = await trustedInbound({ ...inboundArgs, eventId: 'svix-demo-v5', emailId: 'email-demo-v5',
    received: { ...received, message_id: '<accountant-demo-v5@example.test>', attachments: [
      { id: 'extra-a', filename: 'novo-complemento.pdf', content_type: 'application/pdf', size: bytes2.length }] } }, {
    archive: async ({ beforeStorageWrite }) => {
      const path = 'hr/payroll/extra-a.pdf', bytes = sourceBytes.get(path), sha256 = createHash('sha256').update(bytes).digest('hex');
      await beforeStorageWrite(path, sha256);
      return { archiveStatus: 'stored', sha256, storagePath: path, size: bytes.length, pageCount: 1 };
    }, readFile: async (path) => sourceBytes.get(path), saveFile: async (path, bytes) => { sourceBytes.set(path, bytes); },
  });
  assert.equal(v5.status, 'awaiting_selection');
  const pendingAfterReload = (await listStatementSources(actor, { cycleId })).pendingComposition;
  const reconstructedInput = { cycleId, sourceIds: pendingAfterReload.sourceIds,
    expectedRevision: pendingAfterReload.expectedRevision, operationId: pendingAfterReload.operationId };
  const pendingCycle = await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get();
  await assert.rejects(composeRegionalStatement(actor, { ...composedInput, expectedRevision: pendingCycle.get('revision'),
    operationId: randomUUID() }, { readFile: async (path) => sourceBytes.get(path), saveFile: async () => {} }),
  { code: 'DP_PAYROLL_COMPOSE_PENDING' });
  const composed = await composeRegionalStatement(actor, reconstructedInput, { readFile: async (path) => sourceBytes.get(path),
    saveFile: async (path, bytes) => { sourceBytes.set(path, bytes); }, now: () => new Date('2026-12-10T02:00:00Z') });
  assert.equal(composed.version, 4);
  assert.equal((await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get()).get('statementSourcesPending'), true);
  assert.equal((await PDFDocument.load(sourceBytes.get(`hr/payroll-cycles/${workspaceId}/${cycleId}/statements/composed/${createHash('sha256').update(`${cycleId}:compose:${composedInput.operationId}`).digest('hex')}/${composed.statementHash}.pdf`))).getPageCount(), 2);
  const composedVersion = await hrDbAdmin.collection('dp_payrollStatementVersions')
    .where('cycleId', '==', cycleId).where('version', '==', 4).limit(2).get();
  assert.equal(composedVersion.docs[0].get('threadMessageId'), '<accountant-demo-v3@example.test>');
  const composedAnalysis = await analyzeStatementPageForReview(actor, { cycleId, version: 4, page: 1 }, {
    readFile: async (path) => sourceBytes.get(path),
    suggest: async () => ({ schemaVersion: 2, pageNumber: 1, people: [printed], warnings: [] }),
  });
  const composedCycle = await hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get();
  const composedCorrections = [];
  await sendStatementCorrections(actor, { cycleId, version: 4, statementHash: composed.statementHash,
    expectedRevision: composedCycle.get('revision'), entryIds: composedAnalysis.entryIds,
    message: 'Por favor, confirme a rubrica deste conjunto regional com os dois CNPJs.', operationId: randomUUID() }, {
    async send(message) { composedCorrections.push(message); return { id: 'correction-composed-demo' }; },
  });
  assert.equal(composedCorrections[0].thread.inReplyTo, '<accountant-demo-v3@example.test>');
  assert.deepEqual(composedCorrections[0].thread.references,
    ['<sent-demo@example.test>', '<accountant-demo-v2@example.test>']);
  await assert.rejects(composeRegionalStatement(actor, { ...composedInput, operationId: randomUUID() },
    { readFile: async (path) => sourceBytes.get(path), saveFile: async () => {} }), { code: 'DP_PAYROLL_COMPOSE_CAS' });
  const v2Doc = await hrDbAdmin.collection('dp_payrollStatementVersions').where('providerEmailId', '==', 'email-demo-v2').limit(1).get();
  t.after(async () => { await Promise.all([v2Doc.docs[0].ref.delete(),
    hrDbAdmin.collection('employeeDocuments').doc(`payroll-statement-${v2Doc.docs[0].id}`).delete(),
    hrDbAdmin.collection('dp_payrollStatementPages').doc(analyzed2.pageId).delete(),
    hrDbAdmin.collection('dp_payrollStatementEntries').doc(analyzed2.entryIds[0]).delete()]); });
  assert.equal((await readRegionalPayrollCycle(actor, { competence, organizationKey, closureVersion }))?.stale, false);
  await closureRef.update(`organizations.${organizationKey}.status`, 'open');
  assert.equal((await readRegionalPayrollCycle(actor, { competence, organizationKey, closureVersion }))?.stale, true);
  await assert.rejects(prepareRegionalPayrollCycle(actor, input), { code: 'DP_PAYROLL_CLOSURE_CHANGED' });
});
