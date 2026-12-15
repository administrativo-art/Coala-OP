import { FieldValue, Firestore, Query, Transaction } from 'firebase-admin/firestore';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { NextRequest } from 'next/server.js';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');

const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { defaultAdminPermissions } = await import('../../src/types/index.ts');
const { monthTotals, TIME_BANK_ALGORITHM_VERSION } = await import('../../src/features/dp/time-bank/core.ts');
const { competenceDocument, closeOrganizationCompetence, reopenOrganizationCompetence } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { sha256 } = await import('../../src/features/dp/time-adjustments/closure-core.ts');
const { mirrorSnapshotHash, MIRROR_RENDERER_VERSION } = await import('../../src/features/dp/time-adjustments/mirror-core.ts');
const { payrollCycleId, prepareRegionalPayrollCycle, readRegionalPayrollCycle, listRegionalPayrollContext } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
const { listReleasedClosures, previewClosureRelease, readReleasedClosure, readReleasedPayslip, recordClosureAccess, releaseClosureToProvider } = await import('../../src/features/service-portal/closure-server.ts');
const { readPortalPayroll, readOperatorPayrollPortal, enablePayrollPortal, postOperatorPayrollMessage, postPortalPayrollMessage } =
  await import('../../src/features/service-portal/payroll-portal.server.ts');
const { authorizePortalPayrollUpload: authorizeAuthenticatedPayrollUpload } = await import('../../src/features/service-portal/payroll-portal-upload.server.ts');
const { ingestPayrollInbound, payrollInboundRecipient, payrollPortalInboundId } = await import('../../src/features/dp/payroll-cycle/inbound.server.ts');
const { composeRegionalStatement } = await import('../../src/features/dp/payroll-cycle/statement-sources.server.ts');
const { analyzeStatementPageForReview, approveRegionalStatement, bindStatementIdentity, readStatementAnalysis, recordStatementPersonReview } =
  await import('../../src/features/dp/payroll-cycle/review.server.ts');
const { confirmPayrollRubric } = await import('../../src/features/dp/payroll-cycle/rubrics.server.ts');
const { readPayrollPdfPages } = await import('../../src/features/dp/payroll-cycle/pdf-pages.server.ts');
const { payrollContactId } = await import('../../src/features/dp/payroll-cycle/contact.server.ts');
const { contextArchivePage } = await import('../../src/features/documents/central/context-archive.server.ts');
const { collectPersonSource } = await import('../../src/features/privacy/person-inventory.server.ts');
const { GET: portalReadRoute } = await import('../../src/app/api/service-portal/payroll/route.ts');
const { POST: uploadRoute } = await import('../../src/app/api/service-portal/payroll/upload/route.ts');
const { GET: operatorRoute } = await import('../../src/app/api/dp/payroll-cycles/portal/route.ts');
const { PORTAL_COOKIE } = await import('../../src/features/service-portal/route-security.server.ts');
const { authenticatePortalSession, revokePortalSession, portalHash } = await import('../../src/features/service-portal/auth.server.ts');
// Trusted in-process calls use an explicit identity checker; the route and
// revocation tests below use the concrete session authenticator.
const authorizePortalPayrollUpload = (principal, input, injected) =>
  authorizeAuthenticatedPayrollUpload(principal, input, injected, async () => principal);

const { readRegionalPayrollSendPreview, sendRegionalPayrollCycle } = await import('../../src/features/dp/payroll-cycle/send.server.ts');
const { analyzeReceiptPage, readReceiptReview, reviewReceipt } = await import('../../src/features/dp/payroll-cycle/receipts.server.ts');
const { readOwnPayrollPreview, readPayrollReleaseReadiness, releasePayrollPreview } = await import('../../src/features/dp/payroll-cycle/payroll-preview.server.ts');
const { actOnOwnPayrollConversation, closeInactivePayrollConversations, readOwnPayrollConversation,
  replyPayrollConversation } = await import('../../src/features/dp/payroll-cycle/payroll-conversations.server.ts');
const { readOwnPayrollSignature } = await import('../../src/features/dp/payroll-cycle/payroll-signature.server.ts');
const { currentPayrollPreview, payrollPreviewId } = await import('../../src/features/dp/payroll-cycle/preview-head.server.ts');
const { readAccountantList, renderAccountantListForPayroll } = await import('../../src/features/dp/time-adjustments/closing-accountant.server.ts');
const { readPayrollReadiness } = await import('../../src/features/dp/time-bank/service.server.ts');
const { handoffPayrollReceiptToFinance } = await import('../../src/features/dp/payroll-cycle/finance.server.ts');
const { responsibilityCoverageId } = await import('../../src/features/dp/responsibility-coverage/service.server.ts');

const sha = (value) => createHash('sha256').update(value).digest('hex');
const competence = '2026-02';
const manifestHash = sha('manifesto regional sintético');
const now = () => new Date('2026-03-04T12:00:00.000Z');
const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, now };
const main = (collection, id) => dbAdmin.collection(collection).doc(id);
const rh = (collection, id) => hrDbAdmin.collection(collection).doc(id);
const expired = '2026-03-01T12:00:00.000Z';
const live = '2099-04-01T12:00:00.000Z';

async function fixture({ multiregional = false, peopleCount = 2 } = {}) {
  const workspaceId = 'portal-' + randomUUID().slice(0, 8), officeId = workspaceId + '-office';
  const otherOffice = workspaceId + '-other-office', organizationId = workspaceId + '-org', organizationKey = 'org:' + organizationId;
  const principal = { workspaceId, officeId, memberId: workspaceId + '-member', accountType: 'service_provider',
    profile: 'accounting', name: 'Contador sintético', email: 'contador@example.test' };
  const colleague = { ...principal, memberId: workspaceId + '-colleague', name: 'Colega sintético' };
  const outsider = { ...principal, officeId: otherOffice, memberId: workspaceId + '-outsider' };
  for (const id of [officeId, otherOffice]) await main('providerOffices', id).set({ id, workspaceId, active: true, sessionVersion: 0 });
  for (const member of [principal, colleague, outsider]) await main('providerMembers', member.memberId).set({
    ...member, id: member.memberId, active: true, status: 'active', sessionVersion: 0,
  });
  const actorUid = workspaceId + '-rh';
  const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, authenticatedActor: { uid: actorUid },
    userDoc: { id: actorUid, username: 'RH sintético' }, viewAs: null, isDefaultAdmin: true,
    permissions: structuredClone(defaultAdminPermissions) };
  const otherOrganizationKey = 'org:' + organizationId + '-b';
  const cycleId = payrollCycleId(workspaceId, competence, organizationKey, 1);
  const closure = competenceDocument(hrDbAdmin, workspaceId, competence), frozen = closure.collection('versions').doc('1');
  const people = Array.from({ length: peopleCount }, (_, i) => ({ cnpj: ['11222333000181', '12345678000195'][i % 2], uid: workspaceId + '-person-' + i,
    unit: workspaceId + '-unit-' + i, employee: workspaceId + '-emp-' + i, registration: 'MAT-' + i, name: 'Pessoa ' + i }));
  if (!multiregional) {
    await closure.set({ workspaceId, competence, status: 'open',
      organizations: { [organizationKey]: { status: 'closed', version: 1, manifestHash, peopleCount: people.length,
        unitIds: people.map((p) => p.unit), frozenDays: Object.fromEntries(people.map((p) => [p.uid, '1'.repeat(28)])) } },
      completions: Object.fromEntries(people.map((p) => [p.uid, { version: 1, parts: { [organizationKey]: 1 } }])) });
    await frozen.set({ workspaceId, competence, organizationKey, status: 'closed', manifestHash });
  }
  const storeOutputs = new Map();
  for (const p of people) {
    const policyId = p.uid + '-policy';
    const days = Array.from({ length: 28 }, (_, index) => ({
      date: competence + '-' + String(index + 1).padStart(2, '0'), kind: index === 0 ? 'workday' : 'no_schedule',
      holiday: false, sunday: false, referenceMinutes: index === 0 ? 480 : null, plannedMinutes: index === 0 ? 480 : null,
      workedMinutes: index === 0 ? 540 : 0, consideredMinutes: index === 0 ? 540 : null, deltaMinutes: index === 0 ? 60 : null,
      toleranceApplied: false, abonoMinutes: 0, nightMinutes: 0, absences: [], unjustifiedAbsence: false,
      policy: { id: policyId, version: 1 }, issues: [],
      lines: index === 0 ? [{ nature: 'payroll_overtime', minutes: 60, reason: 'worked_more', ratePercent: 50 }] : [],
    }));
    const output = async (version, hash) => {
      const versionRef = closure.collection('versions').doc(String(version));
      const snapshot = { schemaVersion: 1, title: 'Espelho sintético', workspaceId, competence, closureVersion: version, manifestHash: hash,
        employee: { uid: p.uid, name: p.name, cpf: '12345678901' }, employer: { legalName: p.name, cnpj: p.cnpj },
        generatedAt: now().toISOString(), clockSource: 'server',
        days: days.map((d, index) => ({ date: d.date, shift: index === 0 ? '08–18' : null,
          pairedMinutes: index === 0 ? 540 : 0, absences: [], punches: [] })),
        adjustments: [], absences: [], shiftSwaps: [], actors: {}, truncated: false,
        arpReading: { count: 0, maxNsr: 0, readAt: now().toISOString() } };
      await Promise.all([
        versionRef.collection('mirrors').doc(p.uid).set({ snapshot, snapshotHash: mirrorSnapshotHash(snapshot), rendererVersion: MIRROR_RENDERER_VERSION }),
        versionRef.collection('timeBank').doc(p.uid).set({ schemaVersion: 1, algorithmVersion: TIME_BANK_ALGORITHM_VERSION, uid: p.uid,
          competence, closureVersion: version, days, totals: monthTotals(days), inputHash: sha(p.uid), generatedAt: now().toISOString(),
          createdBy: actorUid, policies: [{ id: policyId, version: 1 }] }),
      ]);
    };
    storeOutputs.set(p.uid, output);
    const headId = sha(JSON.stringify([workspaceId, p.uid])), historyId = headId + '_r1';
    const writes = [
      main('users', p.uid).set({ workspaceId, username: p.name, hrEmployeeId: p.employee, unitId: p.unit, unitIds: [p.unit], isActive: true }),
      main('dp_units', p.unit).set({ workspaceId,
        organizationId: multiregional && p === people[1] ? organizationId + '-b' : organizationId, name: p.name, cnpj: p.cnpj }),
      main('dp_employmentReferenceHeads', headId).set({ revision: 1, historyId }),
      main('dp_employmentReferenceHistories', historyId).set({ workspaceId, userId: p.uid, revision: 1, historyId, periods: [{
        validFrom: '2026-02-01', employmentRelationshipType: 'clt', employerUnitId: p.unit, unitId: p.unit, unitIds: [p.unit],
        jobFunctionIds: [], jobRoleName: null, jobFunctionNames: [], sourceDocumentId: 'demo-contract', sourceReason: 'Comprovação sintética',
        employer: { unitId: p.unit, unitName: p.name, cnpj: p.cnpj, address: 'Demo', identityStatus: 'catalog_identifiers_consistent_unverified' },
      }] }),
      main('dp_overtimePolicies', policyId).set({ id: policyId, name: 'Política teste', lineageId: policyId, version: 1,
        status: 'published', validFrom: '2026-02-01', applicability: { scope: { kind: 'company' }, collaboratorIds: [p.uid] },
        categories: [], timeBank: { enabled: true, allowNegativeBalance: true,
          cycle: { unit: 'month', length: 1, anchorDate: '2026-02-01', residualDestination: 'carry' } } }),
      rh('employees', p.employee).set({ workspaceId, auth_uid: p.uid, source_user_id: p.uid }),
    ];
    if (!multiregional) writes.push(
      frozen.collection('people').doc(p.uid).set({ uid: p.uid, name: p.name, adjustments: [], absences: [], shiftSwaps: [] }),
      output(1, manifestHash),
    );
    await Promise.all(writes);
  }

  if (multiregional) {
    // Publish the dated unit split in the canonical employment history. The
    // fiscal employer stays the same throughout the month.
    const [exclusive, shared] = people;
    const history = main('dp_employmentReferenceHistories', sha(JSON.stringify([workspaceId, shared.uid])) + '_r1');
    const [period] = (await history.get()).get('periods');
    await history.update({ periods: [
      { ...period, validTo: '2026-02-14', unitId: exclusive.unit, unitIds: [exclusive.unit] },
      { ...period, validFrom: '2026-02-15' },
    ] });
  }
  const closureDeps = { ...deps, repDb: hrDbAdmin, clock: { read: async () => ({ instant: now() }) },
    readRoster: async () => people.map(({ uid, name }) => ({ uid, name, rosterReason: 'registered' })) };
  const close = (key, expectedVersion) => closeOrganizationCompetence(actor,
    { competence, organizationKey: key, expectedVersion }, closureDeps);
  const reopen = (key, expectedVersion) => reopenOrganizationCompetence(actor,
    { competence, organizationKey: key, expectedVersion, reason: 'Reabrir parte para ensaio no emulador' }, closureDeps);
  if (multiregional) {
    const [exclusive, shared] = people;
    await Promise.all([
      main('users', shared.uid).update({ contractualDataPeriods: [{ validFrom: competence + '-15', changeId: 'c1', fields: { unitId: shared.unit } }] }),
      main('users', shared.uid).collection('contractualChanges').doc('c1').set({ effectiveDate: competence + '-15',
        status: 'applied', createdAt: new Date(competence + '-10T12:00:00Z'), changes: { unitId: { before: exclusive.unit, after: shared.unit } } }),
      main('users', actorUid).set({ workspaceId, username: 'RH sintético', isActive: true,
        profileId: actorUid + '-profile', unitAccessScope: 'all' }),
      main('profiles', actorUid + '-profile').set({ isDefaultAdmin: true, permissions: structuredClone(defaultAdminPermissions) }),
      ...people.map(({ unit }) => main('dp_responsibilityCoverages', responsibilityCoverageId(workspaceId, 'time', { kind: 'unit', id: unit }))
        .set({ workspaceId, activity: 'time', scope: { kind: 'unit', id: unit }, levels: [{ kind: 'people', personIds: [actorUid] }],
          state: 'active', version: 1 })),
      ...people.map(({ unit }) => main('dp_responsibilityCoverages', responsibilityCoverageId(workspaceId, 'payslips', { kind: 'unit', id: unit }))
        .set({ workspaceId, activity: 'payslips', scope: { kind: 'unit', id: unit }, levels: [{ kind: 'people', personIds: [actorUid] }],
          state: 'active', version: 1 })),
    ]);
  } else await prepareRegionalPayrollCycle(actor, { action: 'prepare', competence, organizationKey, closureVersion: 1, operationId: randomUUID() }, deps);
  async function release(p, recipient = principal, version = 1) {
    const grantId = `${recipient.memberId}-${p.registration}`;
    await main('providerPortalGrants', grantId).set({ id: grantId, workspaceId, officeId: recipient.officeId, memberId: recipient.memberId,
      employerUnitId: p.unit, competence, revokedAt: null, expiresAt: live, createdAt: '2026-03-01T00:00:00.000Z' });
    const releaseDeps = { ...deps, readReadiness: async () => ({ version, people: people.map(({ uid }) => ({ uid, status: 'ready' })) }) };
    const selection = { grantId, employeeUid: p.uid, includePayslip: false };
    const proof = await previewClosureRelease(actor, selection, releaseDeps);
    const result = await releaseClosureToProvider(actor, { ...selection, requestId: randomUUID(),
      expectedSourceHash: proof.sourceHash, expectedEmploymentProofHash: proof.employmentProofHash }, releaseDeps);
    return { release: rh('providerClosureReleases', result.releaseId), grantId, grant: main('providerPortalGrants', grantId) };
  }
  const preview = (member = principal) => readOperatorPayrollPortal(actor, { view: 'preview', cycleId, memberId: member.memberId }, deps);
  async function enable(member = principal) {
    const { expectedRevision, previewHash } = await preview(member);
    const input = { action: 'enable', cycleId, memberId: member.memberId, operationId: randomUUID(), expectedRevision, previewHash };
    assert.equal((await enablePayrollPortal(actor, input, deps)).replayed, false);
    assert.equal((await enablePayrollPortal(actor, input, deps)).replayed, true);
    return input;
  }
  return { workspaceId, organizationKey, cycleId, actor, principal, colleague, outsider, people, closure, frozen, release, enable, preview,
    cycle: rh('dp_payrollCycles', cycleId), otherOrganizationKey, close, reopen, storeOutputs };
}

function uploadInput(cycleId, kind) { return { cycleId, kind, operationId: randomUUID(), filename: kind + '.pdf' }; }
function pdfBody(bytes) { return new Request('http://localhost/upload', { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: bytes }); }
async function makePdf(text) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const line of Array.isArray(text) ? text : [text]) pdf.addPage().drawText(line, { x: 40, y: 700, font, size: 12 });
  return Buffer.from(await pdf.save());
}

test('portal separa concessões, titulares, destinatários e histórico, com prova fresca e paginação', async () => {
  const f = await fixture(), [a, b] = f.people;
  const own = await f.release(a);
  const freshCycle = (await f.cycle.get()).data();
  await f.cycle.update({ status: 'send_uncertain', sendState: { operationId: randomUUID() } });
  await assert.rejects(f.preview(), { code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT' });
  await f.cycle.set(freshCycle);
  await f.release(b, f.colleague);
  await f.release(b, f.outsider);
  const options = await readOperatorPayrollPortal(f.actor, { view: 'options', cycleId: f.cycleId, limit: 1 }, deps);
  assert.equal(options.options.length, 1);
  assert.ok(options.nextCursor);
  assert.equal((await f.preview()).people, 1);
  assert.equal((await f.preview()).canUpload, false);
  await f.enable();
  for (const principal of [f.colleague, f.outsider, { ...f.principal, workspaceId: f.workspaceId + '-cross' }])
    await assert.rejects(readPortalPayroll(principal, { view: 'person', cycleId: f.cycleId, uid: a.uid }, deps));
  await assert.rejects(readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: b.uid }, deps));
  await assert.rejects(authorizePortalPayrollUpload(f.principal, uploadInput(f.cycleId, 'statement'), deps), { code: 'DP_PAYROLL_PORTAL_UPLOAD_SCOPE' });
  const person = await readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: a.uid }, deps);
  assert.ok(person.launch.payroll.rubrics.length);
  assert.doesNotMatch(JSON.stringify(person), /12345678901|storagePath|hrEmployeeId/);
  // Pedidos de correção do RH: o contador habilitado vê os da pessoa; outro contador, outra pessoa ou outro ciclo não aparecem.
  assert.deepEqual(person.rubricRequests, []);
  const requestBase = { workspaceId: f.workspaceId, cycleId: f.cycleId, uid: a.uid, state: 'open', openedAt: '2026-12-01T12:00:00.000Z',
    openedByName: 'RH sintético', code: 'R010', name: 'Horas extras', side: 'earning', amountCents: 20000,
    conclusion: 'Texto livre do RH que nunca pode chegar ao contador.',
    recipientMemberId: f.principal.memberId, recipientOfficeId: f.principal.officeId, previewId: 'p', summaryId: 's', conversationId: 'c' };
  const requestIds = [`${f.workspaceId}-req-own`, `${f.workspaceId}-req-colleague`, `${f.workspaceId}-req-other-person`, `${f.workspaceId}-req-withdrawn`];
  await Promise.all([rh('dp_payrollRubricRequests', requestIds[0]).set(requestBase),
    rh('dp_payrollRubricRequests', requestIds[1]).set({ ...requestBase, recipientMemberId: f.colleague.memberId }),
    rh('dp_payrollRubricRequests', requestIds[2]).set({ ...requestBase, uid: b.uid }),
    rh('dp_payrollRubricRequests', requestIds[3]).set({ ...requestBase, state: 'withdrawn', code: 'R020' })]);
  try {
    const withRequests = await readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: a.uid }, deps);
    assert.deepEqual(withRequests.rubricRequests.map((row) => [row.id, row.state, row.item.code, row.item.amountCents]), [[requestIds[0], 'open', 'R010', 20000]],
      'só os pedidos desta pessoa e desta caixa; o retirado não aparece');
    // O pedido vale desde o envio do resumo e a conclusão em texto livre do RH nunca chega ao contador.
    assert.equal(JSON.stringify(withRequests.rubricRequests).includes('Texto livre'), false);
    await rh('dp_payrollRubricRequests', requestIds[0]).update({ state: 'accepted_as_is', acceptedAt: '2026-12-03T12:00:00.000Z' });
    const kept = (await readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: a.uid }, deps)).rubricRequests[0];
    assert.equal(kept.state, 'accepted_as_is'); assert.equal(kept.resolvedAt, '2026-12-03T12:00:00.000Z');
  } finally { await Promise.all(requestIds.map((id) => rh('dp_payrollRubricRequests', id).delete())); }
  const write = { cycleId: f.cycleId, uid: a.uid, operationId: randomUUID(), text: 'Complementar informação de lançamento.' };
  await assert.rejects(postOperatorPayrollMessage({ ...f.actor, viewAs: { uid: b.uid } }, { ...write, action: 'message', memberId: f.principal.memberId }, deps));
  const staff = await postOperatorPayrollMessage(f.actor, { ...write, action: 'message', memberId: f.principal.memberId }, deps);
  const reply = { ...write, operationId: randomUUID(), text: 'Conferido no sistema contábil.', replyToMessageId: staff.message.id };
  const results = await Promise.all([postPortalPayrollMessage(f.principal, reply, deps), postPortalPayrollMessage(f.principal, reply, deps)]);
  assert.deepEqual(results.map((row) => row.replayed).sort(), [false, true]);
  assert.equal(results[0].message.replyTo.id, staff.message.id);
  assert.equal(results[0].message.replyTo.text, write.text);
  const replyHistory = await readPortalPayroll(f.principal, { view: 'messages', cycleId: f.cycleId, uid: a.uid, limit: 25 }, deps);
  assert.equal(replyHistory.messages.find((row) => row.id === results[0].message.id).replyTo.text, write.text);
  await assert.rejects(postPortalPayrollMessage(f.principal, { ...reply, text: 'Mudança no replay' }, deps), { code: 'DP_PAYROLL_PORTAL_REPLAY' });
  const other = await f.release(b);
  await assert.rejects(postPortalPayrollMessage(f.principal, { ...reply, uid: b.uid, operationId: randomUUID() }, deps),
    { code: 'DP_PAYROLL_PORTAL_SCOPE' });
  await assert.rejects(readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: b.uid }, deps),
    { code: 'DP_PAYROLL_PORTAL_SCOPE' });
  await f.enable();
  await assert.rejects(postPortalPayrollMessage(f.principal, { ...reply, uid: b.uid, operationId: randomUUID() }, deps),
    { code: 'DP_PAYROLL_PORTAL_REPLY' });
  const page = await readPortalPayroll(f.principal, { view: 'messages', cycleId: f.cycleId, uid: a.uid, limit: 1 }, deps);
  assert.equal(page.messages.length, 1);
  assert.ok(page.nextCursor);
  await assert.rejects(readPortalPayroll(f.principal, { view: 'messages', cycleId: f.cycleId, uid: b.uid, limit: 1, cursor: page.nextCursor }, deps));
  assert.equal((await readPortalPayroll(f.principal, { view: 'messages', cycleId: f.cycleId, uid: a.uid, limit: 1, cursor: page.nextCursor }, deps)).messages.length, 1);
  const message = await rh('dp_payrollPortalMessages', results[0].message.id).get();
  assert.deepEqual(message.get('subjectKeys'), ['main.users:' + a.uid]);
  assert.deepEqual(message.get('actorKeys'), ['main.providerMembers:' + f.principal.memberId]);
  for (const [sourceId, namespace, id, role] of [
    ['payroll-portal-messages-subjects', 'main.users', a.uid, 'subject'],
    ['payroll-portal-messages-actors', 'main.providerMembers', f.principal.memberId, 'actor'],
  ]) {
    const inventory = await collectPersonSource({ actor: f.actor, sourceId, ref: { namespace, id }, limit: 10 });
    assert.ok(inventory.items.some((item) => item.id === message.id && item.role === role));
  }
  await own.grant.update({ revokedAt: now().toISOString() });
  await assert.rejects(readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: a.uid }, deps));
  await own.grant.update({ revokedAt: null, expiresAt: expired });
  assert.equal((await f.preview()).people, 1);
  await own.grant.update({ expiresAt: live });
  await other.release.update({ contentHash: sha('mudou') });
  await assert.rejects(authorizePortalPayrollUpload(f.principal, uploadInput(f.cycleId, 'statement'), deps));
  await f.frozen.collection('mirrors').doc(a.uid).update({ snapshotHash: sha('fonte mudou') });
  await assert.rejects(readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: a.uid }, deps));
  await f.closure.update({ ['organizations.' + f.organizationKey + '.status']: 'open' });
  await assert.rejects(readPortalPayroll(f.principal, { view: 'person', cycleId: f.cycleId, uid: a.uid }, deps), { code: 'DP_PAYROLL_PORTAL_CLOSURE_CHANGED' });
});

test('upload disputa versões com e-mail, retoma Storage e só recebe recibos após aprovação humana', async (t) => {
  const f = await fixture(), [a, b] = f.people;
  await f.release(a);
  await f.release(b);
  const full = await f.preview();
  assert.deepEqual(full.employers, f.people.map((p) => p.cnpj).sort());
  assert.equal(full.canUpload, true);
  await f.enable();
  const old = process.env.PAYROLL_INBOUND_ADDRESS;
  process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
  t.after(() => { if (old == null) delete process.env.PAYROLL_INBOUND_ADDRESS; else process.env.PAYROLL_INBOUND_ADDRESS = old; });
  const address = 'folha+' + 'p'.repeat(43) + '@example.test', recipient = payrollInboundRecipient([address]);
  assert.ok(recipient);
  const accountantEntityId = f.workspaceId + '-contact';
  const files = new Map();
  await rh('dp_payrollContacts', payrollContactId(f.workspaceId, f.organizationKey)).set({ workspaceId: f.workspaceId,
    organizationKey: f.organizationKey, accountantEntityId, version: 1 });
  const sendDeps = { ...deps, randomToken: () => 'p'.repeat(43),
    resolveContact: async () => ({ entityId: accountantEntityId, email: f.principal.email,
      companyName: 'Escritório sintético', department: 'Contabilidade' }),
    renderPdf: async () => ({ bytes: await makePdf('Lista sintética da competência 02/2026'), filename: 'lista.pdf',
      includedUids: f.people.map((person) => person.uid), reviewUids: [] }),
    saveFile: async (path, bytes) => { files.set(path, bytes); }, readFile: async (path) => files.get(path),
    send: async () => ({ id: 'email-sent' }) };
  const sendPreview = await readRegionalPayrollSendPreview(f.actor, { cycleId: f.cycleId }, sendDeps);
  await sendRegionalPayrollCycle(f.actor, { cycleId: f.cycleId, expectedRevision: sendPreview.expectedRevision,
    previewHash: sendPreview.previewHash, confirmations: [], operationId: randomUUID() }, sendDeps);
  assert.match((await f.cycle.get()).get('sendState.exposureId'), /^[a-f0-9]{64}$/);
  const stored = { ...deps, saveFile: async (path, bytes) => { if (files.has(path)) assert.deepEqual(files.get(path), bytes); files.set(path, bytes); } };
  const upload = async (input, bytes, injections = stored) => (await authorizePortalPayrollUpload(f.principal, input, injections)).receive(pdfBody(bytes));
  const portalBytes = await makePdf('Competencia 02/2026 Matricula ' + a.registration + ' R001 100,00');
  const emailBytes = await makePdf('Competencia 02/2026 Matricula ' + b.registration + ' R001 100,00');
  const statement = uploadInput(f.cycleId, 'statement'), receipt = uploadInput(f.cycleId, 'receipt');
  await assert.rejects(authorizePortalPayrollUpload(f.principal, receipt, deps), { code: 'DP_PAYROLL_PORTAL_UPLOAD_STATE' });
  await assert.rejects(upload(statement, Buffer.from('%PDF-invalido')), { code: 'DP_PAYROLL_PORTAL_PDF_INVALID' });
  const oversize = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(8 * 1024 * 1024));
    controller.enqueue(new Uint8Array(8 * 1024 * 1024));
    controller.close();
  } });
  const preflight = await authorizePortalPayrollUpload(f.principal, statement, deps);
  await assert.rejects(preflight.receive(new Response(oversize, { headers: { 'content-type': 'application/pdf' } })),
    { code: 'DP_PAYROLL_PORTAL_UPLOAD_LENGTH' });
  const protocol = payrollPortalInboundId(f.cycleId, 'statement', f.principal.memberId, f.principal.officeId, statement.operationId);
  assert.equal((await rh('dp_payrollStatementVersions', protocol).get()).exists, false);
  const archiveId = 'payroll-statement-' + protocol;
  await assert.rejects(upload(statement, portalBytes, { ...stored, saveFile: async (path, bytes) => {
    const doc = await rh('employeeDocuments', archiveId).get();
    assert.equal(doc.get('status'), 'pending_storage');
    assert.deepEqual(doc.get('subjectKeys'), []);
    assert.equal(doc.get('participantKeys').length, 2);
    assert.equal(doc.get('accessPolicyId'), 'ADMIN_ONLY');
    assert.equal(doc.get('archiveContext'), 'regionalPayroll');
    assert.equal(doc.get('workspaceId'), f.workspaceId);
    assert.equal(doc.get('payrollCycleId'), f.cycleId);
    const matches = await hrDbAdmin.collection('employeeDocuments').where('workspaceId', '==', f.workspaceId)
      .where('payrollCycleId', '==', f.cycleId).orderBy('__name__').limit(26).get();
    assert.ok(matches.docs.some((item) => item.id === archiveId), 'a consulta contextual inclui a reserva');
    const archive = await contextArchivePage('regionalPayroll', f.actor, 25, undefined, false, f.cycleId);
    const pending = archive.items.find((item) => item.id === archiveId);
    assert.ok(pending, 'a pasta contextual apresenta a reserva');
    assert.equal(pending.available, false);
    await stored.saveFile(path, bytes);
    throw new Error('Storage confirmou o objeto e a conexão caiu');
  } }), /conexão caiu/);
  assert.equal((await rh('dp_payrollStatementVersions', protocol).get()).get('status'), 'archive_failed');
  assert.equal((await f.cycle.get()).get('latestStatementVersionId'), undefined);

  const reservationRef = rh('dp_payrollStatementVersions', protocol);
  const reservedBefore = (await reservationRef.get()).data();
  await reservationRef.update({ 'origin.coverageHash': sha('liberacao anterior substituida') });
  const staleReservation = (await reservationRef.get()).data();
  const filesBeforeConflict = files.size;
  await assert.rejects(authorizePortalPayrollUpload(f.principal, statement, deps),
    { code: 'DP_PAYROLL_PORTAL_UPLOAD_RESERVATION_CHANGED' });
  assert.deepEqual((await reservationRef.get()).data(), staleReservation, 'a negativa nao apaga nem altera a reserva antiga');
  assert.equal(files.size, filesBeforeConflict, 'o conflito e recusado antes do armazenamento');
  await reservationRef.update({ 'origin.coverageHash': reservedBefore.origin.coverageHash });


  const email = { eventId: 'event-mail', emailId: f.workspaceId + '-email', eventAt: now().toISOString(), apiKey: 'demo', recipient,
    received: { from: f.principal.email, authentication: { dmarc: 'pass' }, subject: 'Extrato sintético',
      message_id: '<reply@example.test>', headers: { 'in-reply-to': '<sent@example.test>' },
      attachments: [{ id: 'mail-pdf', filename: 'email.pdf', content_type: 'application/pdf', size: emailBytes.length }] } };
  const [portal, mail] = await Promise.all([upload(statement, portalBytes), ingestPayrollInbound(email, {
    ...deps, resolveContact: async () => ({ entityId: accountantEntityId, email: f.principal.email }),
    sentMessageId: async () => '<sent@example.test>',
    archive: async ({ basePath, beforeStorageWrite }) => {
      const path = basePath + '/attachments/' + sha('mail-pdf') + '.pdf';
      await beforeStorageWrite(path, sha(emailBytes));
      await stored.saveFile(path, emailBytes);
      return { archiveStatus: 'stored', sha256: sha(emailBytes), storagePath: path, pageCount: 1, size: emailBytes.length };
    },
  })]);
  assert.equal(portal.protocol, protocol);
  assert.equal(mail.kind, 'statement');
  assert.notEqual(mail.version, portal.version);
  assert.equal((await upload(statement, portalBytes)).replayed, true);
  await assert.rejects(upload(statement, emailBytes), { code: 'DP_PAYROLL_INBOUND_CONFLICT' });
  const version = await rh('dp_payrollStatementVersions', protocol).get();
  assert.equal(version.get('origin.kind'), 'portal');
  for (const field of ['providerEmailId', 'threadMessageId', 'sourceRecipientHash', 'senderAuthentication']) assert.equal(version.get(field), undefined);
  const ownHistory = await readPortalPayroll(f.principal, { view: 'files', kind: 'statement', cycleId: f.cycleId, limit: 10 }, deps);
  assert.deepEqual(ownHistory.files.map((row) => row.protocol), [protocol]);
  assert.doesNotMatch(JSON.stringify(ownHistory), /storagePath|email-sent|reply@example/);

  const portalSource = version.get('sourceIds')[0];
  const io = { ...stored, readFile: async (path) => files.get(path) };
  const portalOnly = await composeRegionalStatement(f.actor, { cycleId: f.cycleId, sourceIds: [portalSource],
    expectedRevision: (await f.cycle.get()).get('revision'), operationId: randomUUID() }, io);
  const soloVersion = await rh('dp_payrollStatementVersions', (await f.cycle.get()).get('latestStatementVersionId')).get();
  assert.equal(soloVersion.get('statementHash'), portalOnly.statementHash);
  assert.equal(soloVersion.get('threadMessageId'), undefined);
  const composed = await composeRegionalStatement(f.actor, { cycleId: f.cycleId, sourceIds: [portalSource, ...mail.sourceIds],
    expectedRevision: (await f.cycle.get()).get('revision'), operationId: randomUUID() }, io);
  const selectedId = (await f.cycle.get()).get('latestStatementVersionId');
  const selected = await rh('dp_payrollStatementVersions', selectedId).get();
  assert.equal(selected.get('threadMessageId'), '<reply@example.test>');
  assert.deepEqual(selected.get('origin.channels'), ['portal', 'email']);
  const document = await rh('employeeDocuments', selected.get('documentId')).get();
  const bytes = files.get(document.get('storagePath'));
  const pages = (await readPayrollPdfPages(bytes, { startPage: 1, limit: 2 })).pages;
  let firstFinding;
  for (const [index, p] of f.people.entries()) {
    const page = index + 1, dto = { employerCnpj: p.cnpj, registration: p.registration, printedName: p.name,
      printedCompetence: competence, ambiguous: false, continuesOnNextPage: false,
      lines: [{ code: 'R001', description: 'Rubrica sintética', side: 'earning', reference: '1', amountCents: 10000, unreadable: false }],
      totals: [{ label: 'Total de proventos', amountCents: 10000 }, { label: 'Total de descontos', amountCents: 0 },
        { label: 'Líquido', amountCents: 10000 }], bases: [], warnings: [] };
    const query = { view: 'person', cycleId: f.cycleId, uid: p.uid };
    const analysis = await analyzeStatementPageForReview(f.actor, { cycleId: f.cycleId, version: composed.version, page },
      { ...io, suggest: async () => ({ schemaVersion: 2, pageNumber: page, people: [dto], warnings: [] }) });
    assert.equal((await readPortalPayroll(f.principal, query, deps)).statement, null);
    const entryId = analysis.entryIds[0], statementHash = composed.statementHash;
    await bindStatementIdentity(f.actor, { cycleId: f.cycleId, statementVersion: composed.version, statementHash, employerCnpj: p.cnpj,
      accountantRegistration: p.registration, uid: p.uid, employeeId: p.employee, sourcePage: page, sourcePageTextHash: pages[index].textHash,
      expectedVersion: 0, explanation: 'Matrícula sintética conferida na origem.', operationId: randomUUID() }, io);
    const view = (await readPortalPayroll(f.principal, query, deps)).statement;
    assert.equal(view.entryId, entryId);
    const [finding] = view.findings;
    const attachment = { versionId: view.versionId, entryId, analysisHash: view.analysisHash, statementHash, findingId: finding.id };
    if (index === 0) firstFinding = attachment;
    const message = { cycleId: f.cycleId, uid: p.uid, action: 'message', memberId: f.principal.memberId, text: 'Confira esta referência.',
      operationId: randomUUID(), finding: attachment };
    await postOperatorPayrollMessage(f.actor, message, deps);
    if (index === 1) await assert.rejects(postOperatorPayrollMessage(f.actor, { ...message, operationId: randomUUID(), finding: firstFinding }, deps),
      { code: 'DP_PAYROLL_PORTAL_FINDING' });
    // An ambiguous duplicate never reaches the portal, even if a registration was bound earlier.
    const original = (await rh('dp_payrollStatementEntries', entryId).get()).data();
    const duplicate = rh('dp_payrollStatementEntries', sha(entryId + '-duplicate'));
    await duplicate.set(original);
    assert.equal((await readPortalPayroll(f.principal, query, deps)).statement, null);
    await duplicate.delete();
    const common = { cycleId: f.cycleId, version: composed.version, statementHash, entryId };
    const evidence = { accountantConfirmed: true, channel: 'email', confirmedAt: now().toISOString(), confirmationReference: 'resposta sintética' };
    await confirmPayrollRubric(f.actor, { ...common, ...evidence, lineIndex: 0, expectedVersion: 0,
      explanation: 'Rubrica sintética conferida.', operationId: randomUUID() }, io);
    const sourceId = index === 0 ? portalSource : mail.sourceIds[0];
    await recordStatementPersonReview(f.actor, { ...common, identityBindingVersion: 1, acknowledged: true,
      explanation: 'Conferido com contador.', operationId: randomUUID(), manualEvidence: { ...evidence, findingIds: [finding.id],
        justification: 'Valor sintético conferido na fonte selecionada.', sourceId, sourceHash: index === 0 ? sha(portalBytes) : sha(emailBytes) } }, io);
  }
  await approveRegionalStatement(f.actor, { cycleId: f.cycleId, version: composed.version, statementHash: composed.statementHash,
    expectedRevision: (await f.cycle.get()).get('revision'), operationId: randomUUID() }, io);
  await assert.rejects(authorizePortalPayrollUpload(f.principal, uploadInput(f.cycleId, 'statement'), deps), { code: 'DP_PAYROLL_PORTAL_UPLOAD_STATE' });
  const accepted = await upload(receipt, portalBytes);
  const receiptVersion = await rh('dp_payrollReceiptVersions', accepted.protocol).get();
  assert.equal(receiptVersion.get('approvedStatementVersionId'), selectedId);
  assert.equal(receiptVersion.get('approvedStatementHash'), composed.statementHash);
  assert.deepEqual(receiptVersion.get('actorKeys'), ['main.providerMembers:' + f.principal.memberId]);
  for (const [sourceId, namespace, id, storedId] of [
    ['payroll-receipt-version-actors', 'main.providerMembers', f.principal.memberId, accepted.protocol],
    ['payroll-regional-original-actors', 'main.providerMembers', f.principal.memberId, archiveId],
    ['payroll-regional-original-participants', 'main.users', a.uid, archiveId],
  ]) {
    const inventory = await collectPersonSource({ actor: f.actor, sourceId, ref: { namespace, id }, limit: 25 });
    assert.ok(inventory.items.some((item) => item.id === storedId));
  }
  assert.equal((await contextArchivePage('regionalPayroll', f.actor, 25, undefined, false, f.cycleId)).items
    .find((item) => item.id === archiveId)?.available, true);
  const replacement = await f.release(a, f.colleague);
  assert.ok(replacement);
  await f.enable(f.colleague);
  assert.deepEqual((await readPortalPayroll(f.colleague, { view: 'messages', cycleId: f.cycleId, uid: a.uid, limit: 5 }, deps)).messages, []);
  await assert.rejects(readPortalPayroll(f.colleague, { view: 'files', kind: 'statement', cycleId: f.cycleId, limit: 5 }, deps),
    { code: 'DP_PAYROLL_PORTAL_ACCESS' }, 'cobertura parcial não acessa o lote regional');
  await f.release(b, f.colleague);
  await f.enable(f.colleague);
  assert.deepEqual((await readPortalPayroll(f.colleague, { view: 'files', kind: 'statement', cycleId: f.cycleId, limit: 5 }, deps)).files, []);
  assert.ok((await readOperatorPayrollPortal(f.actor, { view: 'messages', cycleId: f.cycleId, uid: a.uid, limit: 5 }, deps)).messages.length);
});

test('rotas rejeitam origem estranha, sessão ausente e sessão externa no acesso RH sem usar o corpo', async () => {
  const url = 'http://localhost/api/service-portal/payroll/upload';
  // A requisição usa um fluxo cancelável. A autenticação e a prova inicial precisam ocorrer antes da leitura.
  const request = (origin) => new NextRequest(url, { method: 'POST', headers: { origin, host: 'localhost', 'content-type': 'application/pdf' },
    body: 'conteúdo sintético' });
  const foreign = request('https://outro.example.test');
  assert.equal((await uploadRoute(foreign, { params: Promise.resolve({}) })).status, 403);
  assert.equal(foreign.bodyUsed, false);
  const anonymous = request('http://localhost');
  assert.equal((await uploadRoute(anonymous, { params: Promise.resolve({}) })).status, 401);
  assert.equal(anonymous.bodyUsed, false);
  const rhRequest = new NextRequest('http://localhost/api/dp/payroll-cycles/portal?view=options&cycleId=' + sha('test'),
    { headers: { cookie: PORTAL_COOKIE + '=' + 'S'.repeat(43) } });
  assert.equal((await operatorRoute(rhRequest, { params: Promise.resolve({}) })).status, 401);

  const f = await fixture(), [person] = f.people;
  await f.release(person);
  await f.enable();
  const token = 'S'.repeat(43);
  await main('providerPortalSessions', sha(token)).set({ memberId: f.principal.memberId, officeId: f.principal.officeId,
    workspaceId: f.workspaceId, revokedAt: null, sessionVersion: 0, officeSessionVersion: 0, expiresAt: live });
  const cookie = PORTAL_COOKIE + '=' + token;
  const external = new NextRequest('http://localhost/api/service-portal/payroll?view=person&cycleId=' + f.cycleId + '&uid=' + person.uid, { headers: { cookie } });
  const response = await portalReadRoute(external, { params: Promise.resolve({}) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal((await response.json()).employee.uid, person.uid);
  const input = uploadInput(f.cycleId, 'statement');
  const partial = new NextRequest(url + '?' + new URLSearchParams(input), { method: 'POST', body: 'sintético',
    headers: { cookie, host: 'localhost', origin: 'http://localhost', 'content-type': 'application/pdf' } });
  assert.equal((await uploadRoute(partial, { params: Promise.resolve({}) })).status, 403);
  assert.equal(partial.bodyUsed, false);
});

test('folha multirregional usa o mês completo e perde a vigência ao reabrir uma parte', async (t) => {
  const previousFlag = process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED;
  const previousAddress = process.env.PAYROLL_INBOUND_ADDRESS;
  process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED = 'true';
  process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
  t.after(() => {
    if (previousFlag === undefined) delete process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED;
    else process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED = previousFlag;
    if (previousAddress === undefined) delete process.env.PAYROLL_INBOUND_ADDRESS;
    else process.env.PAYROLL_INBOUND_ADDRESS = previousAddress;
  });
  const f = await fixture({ multiregional: true }), [exclusive, shared] = f.people;
  const a = f.organizationKey, b = f.otherOrganizationKey;
  const prepare = (organizationKey, closureVersion) => prepareRegionalPayrollCycle(f.actor, {
    action: 'prepare', competence, organizationKey, closureVersion, operationId: randomUUID(),
  }, deps);
  const read = (organizationKey, closureVersion) => readRegionalPayrollCycle(f.actor, { competence, organizationKey, closureVersion }, deps);
  const preview = (cycleId) => readOperatorPayrollPortal(f.actor, { view: 'preview', cycleId, memberId: f.principal.memberId }, deps);
  const aClosed = await f.close(a, 0);
  assert.equal(aClosed.peopleCount, 2);
  assert.equal((await f.frozen.collection('people').doc(shared.uid).get()).get('partial'), true);
  const cycleA = await prepare(a, 1);
  assert.deepEqual(cycleA.subjectKeys, ['main.users:' + exclusive.uid]);
  const bClosed = await f.close(b, 1);
  assert.equal(bClosed.version, 2);
  const bVersion = await f.closure.collection('versions').doc('2').get();
  assert.deepEqual(bVersion.get('composed')[shared.uid].parts, { [a]: 1, [b]: 2 });
  const cycleB = await prepare(b, 2);
  assert.deepEqual(cycleB.subjectKeys, ['main.users:' + shared.uid]);
  assert.deepEqual((await listRegionalPayrollContext(f.actor, { competence, limit: 10 }, deps)).regions
    .map(({ organizationKey, personCount }) => [organizationKey, personCount]), [[a, 1], [b, 1]]);
  await Promise.all([f.storeOutputs.get(exclusive.uid)(1, aClosed.manifestHash), f.storeOutputs.get(shared.uid)(2, bClosed.manifestHash)]);

  // Emulate an existing cycle frozen with all of A's point parts.
  await f.cycle.update({ personCount: 2, subjectKeys: [...cycleA.subjectKeys, 'main.users:' + shared.uid].sort() });
  assert.equal((await read(a, 1)).stale, true);
  await assert.rejects(preview(cycleA.id), { code: 'DP_PAYROLL_PORTAL_CLOSURE_CHANGED' });
  await f.cycle.update({ personCount: cycleA.personCount, subjectKeys: cycleA.subjectKeys });

  const files = new Map(), sent = [];
  const listDeps = { ...deps, markings: async () => ({ identity: null, marks: [] }) };
  const sendDeps = { ...deps, renderPdf: (actor, input) => renderAccountantListForPayroll(actor, input, listDeps),
    resolveContact: async (_purpose, { entityId }) => ({ entityId, email: 'contador@example.test' }),
    saveFile: async (path, bytes) => { files.set(path, bytes); },
    send: async (message) => { sent.push(message); return { id: 'email-demo-' + sent.length }; } };
  const { createCanvas } = await import('@napi-rs/canvas');
  const visualPng = createCanvas(20, 20).toBuffer('image/png');
  const io = { ...sendDeps, readFile: async (path) => files.get(path), renderImage: async () => visualPng };
  async function returnReceipts(cycle, people) {
    const printed = people.map((person) => ({
      employerCnpj: person.cnpj, registration: person.registration, printedName: person.name,
      printedCompetence: competence, ambiguous: false, continuesOnNextPage: false,
      lines: [{ code: 'R00' + cycle.closureVersion, description: 'Rubrica sintética', side: 'earning',
        reference: '1', amountCents: 10000, unreadable: false }],
      totals: [{ label: 'Total de proventos', amountCents: 10000 }, { label: 'Total de descontos', amountCents: 0 },
        { label: 'Líquido', amountCents: 10000 }], bases: [], warnings: [],
    }));
    const bytes = await makePdf(printed.map((person) =>
      'Competencia 02/2026 Matricula ' + person.registration + ' ' + person.lines[0].code + ' 100,00'));
    const upload = await authorizePortalPayrollUpload(f.principal, uploadInput(cycle.id, 'statement'), sendDeps);
    const received = await upload.receive(pdfBody(bytes));
    const version = await rh('dp_payrollStatementVersions', received.protocol).get();
    assert.equal(received.status, 'awaiting_review');
    assert.deepEqual(version.get('subjectKeys'), cycle.subjectKeys);
    const pages = (await readPayrollPdfPages(bytes, { startPage: 1, limit: people.length })).pages;
    const suggest = async ({ pageNumber }) => ({ schemaVersion: 2, pageNumber, people: [printed[pageNumber - 1]], warnings: [] });
    for (const [index, person] of people.entries()) {
      const pageNumber = index + 1;
      const result = await analyzeStatementPageForReview(f.actor, { cycleId: cycle.id, version: received.version, page: pageNumber },
        { ...io, suggest: async () => suggest({ pageNumber }) });
      const statementHash = version.get('statementHash'), entryId = result.entryIds[0];
      const analysis = await readStatementAnalysis(f.actor, { cycleId: cycle.id, version: received.version, page: pageNumber }, io);
      const expectedBindingVersion = analysis.entries.find((entry) => entry.id === entryId).binding.expectedVersion;
      const binding = await bindStatementIdentity(f.actor, { cycleId: cycle.id, statementVersion: received.version, statementHash,
        employerCnpj: person.cnpj, accountantRegistration: person.registration, uid: person.uid, employeeId: person.employee,
        sourcePage: pageNumber, sourcePageTextHash: pages[index].textHash, expectedVersion: expectedBindingVersion,
        explanation: 'Matrícula sintética conferida na origem.', operationId: randomUUID() }, io);
      const verified = await readPortalPayroll(f.principal, { view: 'person', cycleId: cycle.id, uid: person.uid }, deps);
      assert.equal(verified.selectedStatementVersionId, verified.statement.versionId);
      assert.equal(verified.statement.approved, false, 'a leitura individual ainda nao comprova aprovacao global');
      const common = { cycleId: cycle.id, version: received.version, statementHash, entryId };
      const evidence = { accountantConfirmed: true, channel: 'other', confirmedAt: now().toISOString(), confirmationReference: 'resposta sintética' };
      await confirmPayrollRubric(f.actor, { ...common, ...evidence, lineIndex: 0, expectedVersion: 0,
        explanation: 'Rubrica sintética conferida.', operationId: randomUUID() }, io);
      await recordStatementPersonReview(f.actor, { ...common, identityBindingVersion: binding.version, acknowledged: true,
        explanation: 'Conferido com contador.', operationId: randomUUID(), manualEvidence: { ...evidence,
          findingIds: verified.statement.findings.map(({ id }) => id), justification: 'Valor sintético conferido na fonte selecionada.',
          sourceId: version.get('sourceIds')[0], sourceHash: sha(bytes) } }, io);
    }
    const cycleRef = rh('dp_payrollCycles', cycle.id);
    const statementHash = version.get('statementHash');
    await approveRegionalStatement(f.actor, { cycleId: cycle.id, version: received.version, statementHash,
      expectedRevision: (await cycleRef.get()).get('revision'), operationId: randomUUID() }, io);
    const approvedDetail = await readPortalPayroll(f.principal, { view: 'person', cycleId: cycle.id, uid: people[0].uid }, deps);
    assert.equal(approvedDetail.selectedStatementVersionId, approvedDetail.statement.versionId);
    assert.equal(approvedDetail.statement.approved, true);
    assert.equal(approvedDetail.statement.versionId, received.protocol);
    assert.equal(approvedDetail.statement.statementHash, statementHash);
    const receipt = await (await authorizePortalPayrollUpload(f.principal, uploadInput(cycle.id, 'receipt'), sendDeps)).receive(pdfBody(bytes));
    const stored = await rh('dp_payrollReceiptVersions', receipt.protocol).get();
    assert.equal(stored.get('approvedStatementVersionId'), received.protocol);
    assert.equal(stored.get('approvedStatementHash'), statementHash);
    assert.deepEqual(stored.get('subjectKeys'), cycle.subjectKeys);
    const ids = [];
    for (const [index, person] of people.entries()) {
      const selection = { cycleId: cycle.id, version: receipt.version, page: index + 1 };
      const analyzed = await analyzeReceiptPage(f.actor, selection, { ...io, suggest: async () => suggest({ pageNumber: index + 1 }) });
      assert.equal(analyzed.status, 'matched');
      const info = await readReceiptReview(f.actor, selection, io);
      const approved = await reviewReceipt(f.actor, { ...selection, uid: person.uid, employeeId: person.employee,
        receiptHash: stored.get('receiptHash'), pageTextHash: info.pageTextHash, visualHash: info.visualHash, analysisHash: info.analysisHash,
        attestedSinglePersonPage: true, attestedPrintedValues: true, attestedPrintedCompetence: competence, operationId: randomUUID() }, io);
      assert.equal(approved.status, 'approved');
      ids.push(approved.receiptId);
    }
    return ids;
  }
  const proofA = await f.release(exclusive);
  const proofB = await f.release(shared, f.principal, 2);
  for (const [cycle, person] of [[cycleA, exclusive], [cycleB, shared]]) {
    const input = { competence, organizationKey: cycle.organizationKey };
    const readiness = await readPayrollReadiness(f.actor, competence, deps, cycle.organizationKey);
    assert.deepEqual(readiness.people.map(({ uid, status }) => [uid, status]), [[person.uid, 'ready']]);
    const list = await readAccountantList(f.actor, input, listDeps);
    assert.deepEqual(list.includedUids, [person.uid]);
    assert.deepEqual(list.reviewUids, []);
    await rh('dp_payrollContacts', payrollContactId(f.workspaceId, cycle.organizationKey)).set({
      workspaceId: f.workspaceId, organizationKey: cycle.organizationKey, accountantEntityId: f.workspaceId + '-email', version: 1,
    });
    await sendRegionalPayrollCycle(f.actor, { cycleId: cycle.id, expectedRevision: 1, operationId: randomUUID() }, sendDeps);
    const emailPdf = Buffer.from(sent.at(-1).attachments[0].content, 'base64');
    const email = await readPayrollPdfPages(emailPdf, { startPage: 1, limit: 10 });
    const text = email.pages.map((page) => page.text).join(' ');
    assert.ok(text.includes(person.name));
    assert.ok(!text.includes(person === shared ? exclusive.name : shared.name));
    const selected = await preview(cycle.id);
    assert.equal(selected.teamSize, 1);
    assert.equal(selected.canUpload, true);
    await enablePayrollPortal(f.actor, { action: 'enable', cycleId: cycle.id, memberId: f.principal.memberId,
      expectedRevision: selected.expectedRevision, previewHash: selected.previewHash, operationId: randomUUID() }, deps);
    const portal = await readPortalPayroll(f.principal, { view: 'person', cycleId: cycle.id, uid: person.uid }, deps);
    assert.equal(portal.closureVersion, cycle.closureVersion);
    await returnReceipts(cycle, [person]);
  }
  assert.equal(sent.length, 2);
  await assert.rejects(readPortalPayroll(f.principal, { view: 'person', cycleId: cycleA.id, uid: shared.uid }, deps));
  const owner = { workspace_id: f.workspaceId, decoded: { uid: shared.uid }, viewAs: null, permissions: {} };
  async function releaseInput(cycleId) {
    const ready = await readPayrollReleaseReadiness(f.actor, { cycleId, uid: shared.uid }, deps);
    const { existingPreviewId, existingStatus, replacesPreview, ...input } = ready;
    return { ...input, operationId: randomUUID() };
  }
  const original = await releasePayrollPreview(f.actor, await releaseInput(cycleB.id), deps);
  const originalDoc = await rh('dp_payrollPersonPreviews', original.previewId).get();
  const originalReceipt = await rh('dp_payrollReceipts', originalDoc.get('receiptId')).get();
  const conversation = await actOnOwnPayrollConversation(owner, { action: 'open', competence, expectedPreviewHash: original.previewHash,
    message: 'Conferência da primeira edição do contracheque.', operationId: randomUUID() }, deps);

  const beforeReopen = await authorizePortalPayrollUpload(f.principal, uploadInput(cycleB.id, 'receipt'), sendDeps);
  await f.reopen(a, 1);
  assert.equal((await f.closure.get()).get('organizations')[b].manifestHash, bClosed.manifestHash);
  assert.equal((await read(b, 2)).stale, true);
  await assert.rejects(preview(cycleB.id), { code: 'DP_PAYROLL_PORTAL_CLOSURE_CHANGED' });
  await assert.rejects(beforeReopen.receive(pdfBody(await makePdf('Resposta após reabrir A'))), { code: 'DP_PAYROLL_PORTAL_CLOSURE_CHANGED' });
  await assert.rejects(postPortalPayrollMessage(f.principal, { cycleId: cycleB.id, uid: shared.uid,
    operationId: randomUUID(), text: 'A prova de lançamento ficou antiga.' }, deps), { code: 'DP_PAYROLL_PORTAL_CLOSURE_CHANGED' });
  await assert.rejects(readReleasedClosure(f.principal, proofB.grantId, proofB.release.id, deps),
    { code: 'PROVIDER_CLOSURE_UNAVAILABLE' });
  // This portal fixture has a distinct tenant. Financial source invalidation is
  // exercised by the paired handoff test in the canonical financial workspace.
  await assert.rejects(handoffPayrollReceiptToFinance(f.actor, { cycleId: cycleB.id, uid: shared.uid, employeeId: shared.employee,
    receiptVersionId: sha('recibo'), receiptHash: sha('hash recibo'), approvedStatementHash: sha('extrato'),
    provisionId: 'previsao-demo', scheduledFor: '2026-03-10', scheduledForConfirmed: true, expectedCycleRevision: 1, operationId: randomUUID() }, deps),
    { code: 'DP_PAYROLL_FINANCE_WORKSPACE' });

  const aReclosed = await f.close(a, 2);
  assert.equal(aReclosed.version, 3);
  const next = await prepare(a, 3);
  assert.deepEqual(next.subjectKeys, [exclusive.uid, shared.uid].map((uid) => 'main.users:' + uid).sort());
  assert.equal((await read(b, 2)).stale, true);
  assert.equal((await preview(next.id)).people, 0);
  await Promise.all(f.people.map((person) => f.storeOutputs.get(person.uid)(3, aReclosed.manifestHash)));
  let proofNew = await f.release(shared, f.principal, 3);
  const legacyInput = () => ({ grantId: proofNew.grantId, releaseId: proofNew.release.id, action: 'open' });
  const assertIndividualBlocked = async () => {
    const { grantId, releaseId } = legacyInput();
    await assert.rejects(readReleasedClosure(f.principal, grantId, releaseId, deps), { code: 'PROVIDER_CLOSURE_UNAVAILABLE' });
    await assert.rejects(recordClosureAccess(f.principal, legacyInput(), deps), { code: 'PROVIDER_CLOSURE_UNAVAILABLE' });
    await assert.rejects(readReleasedPayslip(f.principal, grantId, releaseId, { ...deps, readStorage: async () => assert.fail('pré-selo') }),
      { code: 'PROVIDER_CLOSURE_UNAVAILABLE' });
  };
  await assertIndividualBlocked();
  assert.equal((await listReleasedClosures(f.principal, proofNew.grantId, deps))[0].status, 'awaiting_accountant_seal');
  assert.notEqual(proofNew.release.id, proofB.release.id);
  assert.equal((await proofNew.release.get()).get('closureVersion'), 3);
  assert.equal((await preview(next.id)).canUpload, false);
  await f.release(exclusive, f.principal, 3);
  assert.equal((await preview(next.id)).canUpload, true);
  assert.equal((await proofA.release.get()).get('closureVersion'), 1);
  assert.equal((await readOwnPayrollPreview(owner, { competence }, deps)).previewId, original.previewId);
  await assert.rejects(readAccountantList(f.actor, { competence, organizationKey: a }, listDeps),
    { code: 'DP_PAYROLL_DELIVERY_COMMON_LIST_BLOCKED' });
  const emailPreview = () => readRegionalPayrollSendPreview(f.actor, { cycleId: next.id }, sendDeps);
  const legacy = rh('dp_payrollCycles', sha(next.id + 'legacy'));
  const unfinished = rh('dp_payrollStatementVersions', sha(next.id + 'receiving'));
  await legacy.set({ ...cycleB, id: legacy.id, status: 'prepared', revision: 1 });
  await unfinished.set({ workspaceId: f.workspaceId, cycleId: legacy.id, status: 'receiving' });
  await assert.rejects(emailPreview(), { code: 'DP_PAYROLL_DELIVERY_ANTECEDENT_UNPROVEN' });
  await unfinished.update({ status: 'archive_failed' });
  await assert.rejects(emailPreview(), { code: 'DP_PAYROLL_DELIVERY_ANTECEDENT_UNPROVEN' });
  await unfinished.delete();
  await legacy.update({ status: 'preparing_send' });
  await assert.rejects(emailPreview(), { code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT' });
  await legacy.delete();
  const previousB = await rh('dp_payrollCycles', cycleB.id).get();
  const modernB = [previousB.get('sendState.exposureId'), previousB.get('portalEnableId')]
    .map((id) => rh('dp_payrollCycleEvents', id));
  // Simula o ciclo original anterior aos manifestos, conservando as provas reais do retorno aprovado.
  await Promise.all(modernB.map((ref) => ref.update({ action: 'synthetic_old_exposure' })));
  try {
    const legacyProven = (await emailPreview()).rectifications.find(({ uid }) => uid === shared.uid);
    assert.equal(legacyProven.antecedent.cycleId, cycleB.id);
    assert.equal(legacyProven.antecedent.exposureId, previousB.get('approvedStatementVersionId'));
  } finally {
    await Promise.all(modernB.map((ref) => ref.update({ action: 'accountant_exposure' })));
  }
  // Reproduce a release from the individual portal before the regional exposure protocol.
  const oldRelease = await proofB.release.get();
  const oldAudit = main('providerPortalAudit', randomUUID());
  await proofB.release.update({ deliveryProtocol: FieldValue.delete() });
  await rh('dp_payrollCycles', cycleB.id).set({ ...cycleB, status: 'prepared' });
  await Promise.all(modernB.map((ref) => ref.update({ action: 'synthetic_old_exposure' })));
  try {
    await assert.rejects(emailPreview(), { code: 'DP_PAYROLL_DELIVERY_ANTECEDENT_UNPROVEN' });
    const release = oldRelease.data();
    await oldAudit.create({ workspaceId: f.workspaceId, officeId: release.officeId, memberId: release.memberId,
      actorMemberId: release.memberId, actorUid: null, employeeUid: shared.uid, employerUnitId: release.employerUnitId,
      competence, closureVersion: 2, releaseId: release.id, event: 'closure_open', at: release.createdAt });
    const previous = (await emailPreview()).rectifications.find(({ uid }) => uid === shared.uid)?.antecedent;
    assert.deepEqual([previous?.cycleId, previous?.closureVersion, previous?.exposureId], [cycleB.id, 2, sha256(['individual-legacy', f.workspaceId, oldAudit.id])]);
  } finally {
    await Promise.all([proofB.release.set(oldRelease.data()), rh('dp_payrollCycles', cycleB.id).set(previousB.data()), oldAudit.delete(),
      ...modernB.map((ref) => ref.update({ action: 'accountant_exposure' }))]);
  }
  const initialEmail = await emailPreview();
  let initialPortal = await preview(next.id);
  assert.equal(initialEmail.rectifications.length, 2);
  assert.equal(initialPortal.rectifications.find(({ uid }) => uid === shared.uid).antecedent.cycleId, cycleB.id);
  const confirmations = initialEmail.rectifications.map(({ uid, antecedent }) => ({
    uid, antecedentHash: antecedent.hash, launched: uid === shared.uid,
    reference: 'Conferência sintética com contador', reason: 'Ajuste da composição do fechamento após reabertura.',
  }));
  const emailInput = (prepared, operationId = randomUUID()) => ({ cycleId: next.id, expectedRevision: prepared.expectedRevision,
    previewHash: prepared.previewHash, operationId });
  const portalInput = (prepared) => ({ ...emailInput(prepared), action: 'enable', memberId: f.principal.memberId });
  await assert.rejects(sendRegionalPayrollCycle(f.actor, emailInput(initialEmail), sendDeps),
    { code: 'DP_PAYROLL_DELIVERY_CONFIRMATION_REQUIRED' });
  await assert.rejects(enablePayrollPortal(f.actor, portalInput(initialPortal), deps),
    { code: 'DP_PAYROLL_DELIVERY_CONFIRMATION_REQUIRED' });
  assert.equal(sent.length, 2);
  assert.equal((await rh('dp_payrollCycles', next.id).get()).get('portalEnableId'), undefined);

  const materialInput = { ...emailInput(initialEmail), confirmations };
  const antecedentVersion = f.closure.collection('versions').doc('2');
  const predecessorPackage = antecedentVersion.collection('packages').doc(shared.uid);
  const predecessorRequest = rh('hrSignatureRequests', randomUUID());
  await predecessorPackage.create({ uid: shared.uid, competence, closureVersion: 2, status: 'sending', signatureRequestId: predecessorRequest.id });
  await predecessorRequest.create({ purpose: 'time_closing_package', workspaceId: f.workspaceId, competence, closureVersion: 2,
    employeeUid: shared.uid, status: 'sending' });
  try {
    await assert.rejects(sendRegionalPayrollCycle(f.actor, materialInput, sendDeps),
      { code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT' });
  } finally {
    await Promise.all([predecessorPackage.delete(), predecessorRequest.delete()]);
  }
  await originalReceipt.ref.update({ paymentRequestId: 'demo-prior-order' });
  await assert.rejects(sendRegionalPayrollCycle(f.actor, materialInput, sendDeps),
    { code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT' });
  assert.equal((await originalReceipt.ref.get()).get('paymentRequestId'), 'demo-prior-order');
  await originalReceipt.ref.update({ paymentRequestId: null });
  await originalDoc.ref.update({ signatureStatus: 'signed' });
  await assert.rejects(enablePayrollPortal(f.actor, { ...portalInput(initialPortal), confirmations }, deps),
    { code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT' });
  await originalDoc.ref.update({ signatureStatus: 'not_started' });
  proofNew = await f.release(shared, f.principal, 3);
  const otherRecipient = await f.release(shared, f.colleague, 3);
  await assertIndividualBlocked();
  await assert.rejects(enablePayrollPortal(f.actor, { ...portalInput(initialPortal), confirmations }, deps),
    { code: 'DP_PAYROLL_PORTAL_PREVIEW' });
  initialPortal = await preview(next.id);

  const parallel = await Promise.allSettled([
    sendRegionalPayrollCycle(f.actor, materialInput, sendDeps),
    enablePayrollPortal(f.actor, { ...portalInput(initialPortal), confirmations }, deps),
  ]);
  assert.equal(parallel.filter(({ status }) => status === 'fulfilled').length, 1);
  const retryEmail = parallel[0].status === 'fulfilled' ? materialInput : { ...emailInput(await emailPreview()), confirmations };
  if (parallel[0].status === 'rejected') await sendRegionalPayrollCycle(f.actor, retryEmail, sendDeps);
  if (parallel[1].status === 'rejected') await enablePayrollPortal(f.actor, { ...portalInput(await preview(next.id)), confirmations }, deps);
  await sendRegionalPayrollCycle(f.actor, { ...retryEmail, operationId: randomUUID() }, sendDeps);
  assert.equal(sent.length, 3);
  assert.match(sent[2].subject, /Retificação.*v3.*retifica.*v2/);
  assert.match(sent[2].html, /Lançamento anterior confirmado/);
  assert.ok(sent[2].html.includes(cycleB.id));
  const amendment = await readPayrollPdfPages(Buffer.from(sent[2].attachments[0].content, 'base64'), { startPage: 1, limit: 10 });
  const printedAmendment = amendment.pages.map((page) => page.text).join(' ');
  assert.match(printedAmendment, /Retificação/);
  assert.ok(printedAmendment.includes(cycleB.id));
  // Historical protocol-less releases still require the same explicit seal.
  await proofNew.release.update({ deliveryProtocol: FieldValue.delete() });
  const individual = await recordClosureAccess(f.principal, legacyInput(), deps);
  assert.match(individual.deliveryInstruction, /Retificação do fechamento v2/);
  assert.match(individual.deliveryInstruction, /Lançamento anterior confirmado/);
  assert.equal((await readReleasedClosure(f.principal, proofNew.grantId, proofNew.release.id, deps)).deliveryInstruction,
    individual.deliveryInstruction);
  const immutable = (await proofNew.release.get()).data();
  assert.equal(immutable.contentHash, sha256(immutable.content));
  assert.equal(immutable.content.deliveryInstruction, undefined);
  await assert.rejects(readReleasedClosure(f.colleague, otherRecipient.grantId, otherRecipient.release.id, deps),
    { code: 'PROVIDER_CLOSURE_UNAVAILABLE' }); // valid grant and prepared release, different recipient
  const sharedPortal = await readPortalPayroll(f.principal, { view: 'person', cycleId: next.id, uid: shared.uid }, deps);
  assert.equal(sharedPortal.delivery.previousVersion, 2);
  assert.equal(sharedPortal.delivery.previousCycleId, cycleB.id);
  assert.equal(sharedPortal.delivery.launched, true);
  assert.equal(individual.deliveryInstruction.includes('Cópia da mesma instrução'), sharedPortal.delivery.copy);
  assert.doesNotMatch(JSON.stringify(sharedPortal), /referência sintética|contador@example|storagePath/);

  const [, currentReceiptId] = await returnReceipts(next, [exclusive, shared]);
  const currentReceipt = await rh('dp_payrollReceipts', currentReceiptId).get();
  assert.equal(currentReceipt.get('supersedesReceipt.id'), originalReceipt.id);
  assert.equal((await originalReceipt.ref.get()).get('status'), 'approved');
  const duplicate = rh('dp_payrollReceipts', sha(next.id + shared.uid + 'duplicate'));
  await duplicate.set(currentReceipt.data());
  await assert.rejects(readPayrollReleaseReadiness(f.actor, { cycleId: next.id, uid: shared.uid }, deps),
    { code: 'DP_PAYROLL_PREVIEW_MULTIPLE_RECEIPTS' });
  await duplicate.delete();
  const nextInput = await releaseInput(next.id);
  const editions = await Promise.all([releasePayrollPreview(f.actor, nextInput, deps),
    releasePayrollPreview(f.actor, { ...nextInput, operationId: randomUUID() }, deps)]);
  assert.equal(editions[0].previewId, editions[1].previewId);
  assert.deepEqual(editions.map(({ replayed }) => replayed).sort(), [false, true]);
  const current = await readOwnPayrollPreview(owner, { competence }, deps);
  assert.equal(current.previewId, editions[0].previewId);
  assert.equal(current.version, 2);
  assert.equal(current.supersedes, original.previewId);
  assert.equal(current.conversationStatus, 'none');
  const archived = await readOwnPayrollPreview(owner, { competence, previewId: original.previewId }, deps);
  assert.equal(archived.previewHash, original.previewHash);
  assert.equal(archived.supersededBy, current.previewId);
  assert.equal((await readOwnPayrollConversation(owner, { competence, conversationId: conversation.conversationId }, deps))
    .messages.items[0].text, 'Conferência da primeira edição do contracheque.');
  assert.deepEqual((await readOwnPayrollPreview(owner, { view: 'notices' }, deps)).items.map(({ previewHash }) => previewHash), [current.previewHash]);
  assert.deepEqual((await readOwnPayrollPreview(owner, { view: 'list', year: 2026 }, deps)).items.map(({ previewId }) => previewId), [current.previewId]);
  const historicalSignature = await readOwnPayrollSignature(owner, { competence, previewId: original.previewId, view: 'status' }, deps);
  assert.equal(historicalSignature.previewHash, original.previewHash);
  assert.equal(historicalSignature.previewId, original.previewId);
  const lastYear = '2025-12';
  const lastYearId = payrollPreviewId(f.workspaceId, lastYear, shared.uid);
  await rh('dp_payrollPersonPreviews', lastYearId).set({ workspaceId: f.workspaceId, uid: shared.uid, employeeId: shared.employee,
    competence: lastYear, subjectKeys: [`main.users:${shared.uid}`, `hr.employees:${shared.employee}`], noticePending: true,
    previewHash: sha(lastYear), status: 'available' });
  assert.deepEqual((await readOwnPayrollPreview(owner, { view: 'notices' }, deps)).items.map((item) => item.competence), [competence, lastYear]);
  assert.deepEqual((await readOwnPayrollPreview(owner, { view: 'list', year: 2026 }, deps)).items.map((item) => item.competence), [competence]);
  const reply = await replyPayrollConversation(f.actor, { conversationId: conversation.conversationId, expectedRevision: 1,
    message: 'Resposta da edição histórica.', operationId: randomUUID() }, deps);
  assert.equal(reply.revision, 2);
  const oldThread = await readOwnPayrollConversation(owner, { competence, conversationId: conversation.conversationId }, deps);
  assert.equal(oldThread.conversation.deadlineAt, '2026-03-05T00:00:00.000Z', 'prazo de 12 horas corridas a partir da resposta do RH');
  assert.equal((await closeInactivePayrollConversations(f.workspaceId, { ...deps, now: () => new Date('2026-03-04T23:59:59Z') })).closed, 0);
  assert.equal((await closeInactivePayrollConversations(f.workspaceId, { ...deps, now: () => new Date('2026-03-05T00:00:00Z') })).closed, 1);
  assert.equal((await readOwnPayrollPreview(owner, { competence }, deps)).conversationStatus, 'none');
  const { head } = await currentPayrollPreview(hrDbAdmin, f.workspaceId, competence, shared.uid);
  const discovered = await collectPersonSource({ actor: f.actor, sourceId: 'payroll-preview-head-subjects',
    ref: { namespace: 'main.users', id: shared.uid }, limit: 10 });
  assert.deepEqual(discovered.items.map(({ id, role }) => [id, role]), [[head.id, 'subject']]);
  const operatorRefs = await collectPersonSource({ actor: f.actor, sourceId: 'payroll-preview-head-actors',
    ref: { namespace: 'main.users', id: f.actor.decoded.uid }, limit: 10 });
  assert.deepEqual(operatorRefs.items.map(({ id, role }) => [id, role]), [[head.id, 'actor']]);
  const foreignOwner = { ...owner, decoded: { uid: exclusive.uid } };
  await assert.rejects(readOwnPayrollPreview(foreignOwner, { competence, previewId: original.previewId }, deps),
    { code: 'DP_PAYROLL_PREVIEW_OWNER_DENIED' });

  const empty = await fixture({ multiregional: true });
  const regional = await empty.close(empty.otherOrganizationKey, 0);
  assert.equal(regional.peopleCount, 1);
  const list = await listRegionalPayrollContext(empty.actor, { competence, limit: 10 }, deps);
  assert.equal(list.regions.find((row) => row.organizationKey === empty.otherOrganizationKey).personCount, 0);
  await assert.rejects(prepareRegionalPayrollCycle(empty.actor, { action: 'prepare', competence,
    organizationKey: empty.otherOrganizationKey, closureVersion: 1, operationId: randomUUID() }, deps),
    { code: 'DP_PAYROLL_NO_LAUNCH_PEOPLE' });
  await assert.rejects(readAccountantList(empty.actor, { competence, organizationKey: empty.otherOrganizationKey }, listDeps),
    { code: 'DP_PAYROLL_NO_LAUNCH_PEOPLE' });
});

test('folha multirregional preserva aceite do provedor durante reabertura e retém o retorno no ciclo de origem', async (t) => {
  const previousAddress = process.env.PAYROLL_INBOUND_ADDRESS;
  process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
  t.after(() => {
    if (previousAddress === undefined) delete process.env.PAYROLL_INBOUND_ADDRESS;
    else process.env.PAYROLL_INBOUND_ADDRESS = previousAddress;
  });
  const f = await fixture();
  const contact = f.workspaceId + '-accountant';
  await rh('dp_payrollContacts', payrollContactId(f.workspaceId, f.organizationKey)).set({
    workspaceId: f.workspaceId, organizationKey: f.organizationKey, accountantEntityId: contact, version: 1,
  });
  let providerCalls = 0, storageCalls = 0, captured;
  const fake = { ...deps, resolveContact: async () => ({ entityId: contact, email: 'contador@example.test' }),
    renderPdf: async () => ({ bytes: await makePdf('Remessa de demonstração'), filename: 'demo.pdf',
      includedUids: f.people.map(({ uid }) => uid), reviewUids: [] }),
    saveFile: async () => { storageCalls++; },
    send: async (input) => {
      providerCalls++; captured = input;
      await f.closure.update({ ['organizations.' + f.organizationKey + '.status']: 'open' });
      return { id: 'accepted-after-reopen' };
    },
  };
  const prepared = await readRegionalPayrollSendPreview(f.actor, { cycleId: f.cycleId }, fake);
  const result = await sendRegionalPayrollCycle(f.actor, { cycleId: f.cycleId, expectedRevision: prepared.expectedRevision,
    previewHash: prepared.previewHash, operationId: randomUUID() }, fake);
  assert.equal(result.providerId, 'accepted-after-reopen');
  assert.deepEqual(await sendRegionalPayrollCycle(f.actor, { cycleId: f.cycleId, expectedRevision: prepared.expectedRevision,
    previewHash: prepared.previewHash, operationId: randomUUID() }, fake), result);
  assert.equal(providerCalls, 1);
  assert.equal(storageCalls, 1);
  const state = (await f.cycle.get()).get('sendState');
  const accepted = await rh('dp_payrollCycleEvents', state.exposureId + '_accepted').get();
  assert.equal(accepted.get('providerId'), result.providerId);
  assert.equal(accepted.get('deliveryManifestHash'), state.exposureHash);
  const inbound = await ingestPayrollInbound({ eventId: 'event-demo-after-reopen', emailId: 'demo-' + f.workspaceId,
    eventAt: now().toISOString(), apiKey: 'demo', recipient: payrollInboundRecipient([captured.replyTo]),
    received: { from: 'contador@example.test', subject: 'Retorno de demonstração', authentication: { dmarc: 'pass' },
      headers: { 'in-reply-to': '<demo-sent@example.test>' }, attachments: [] },
  }, { ...fake, sentMessageId: async () => '<demo-sent@example.test>', archive: async () => { assert.fail('Arquivou retorno vencido'); } });
  assert.equal(inbound.reason, 'closure_superseded');
  assert.equal((await rh('dp_payrollInboundTriage', inbound.triageId).get()).get('cycleId'), f.cycleId);
  assert.equal((await f.cycle.get()).get('latestStatementVersionId'), undefined);
});

test('portal mede leituras de paginação e arquivos em uma regional sintética de 30 pessoas', async (t) => {
  const f = await fixture({ peopleCount: 30 });
  for (const person of f.people) await f.release(person);
  await f.enable();
  let counts;
  const originals = [];
  const observe = (prototype, method) => {
    const original = prototype[method];
    originals.push(() => { prototype[method] = original; });
    prototype[method] = async function (...args) {
      const result = await original.apply(this, args);
      if (counts) {
        const documents = Array.isArray(result) ? result.length : Array.isArray(result?.docs) ? result.size : 1;
        counts.operations += 1;
        counts.documentReadEstimate += Math.max(1, documents);
      }
      return result;
    };
  };
  // Instrument only this process and restore even on failure. This is a logical
  // document-read estimate, not billing, index-entry reads or a production benchmark.
  for (const [prototype, method] of [[Firestore.prototype, 'getAll'], [Query.prototype, 'get'],
    [Transaction.prototype, 'get'], [Transaction.prototype, 'getAll']]) observe(prototype, method);
  const measurements = [];
  const measure = async (label, query) => {
    counts = { operations: 0, documentReadEstimate: 0 };
    const started = performance.now();
    const result = await readPortalPayroll(f.principal, { cycleId: f.cycleId, limit: 15, ...query }, deps);
    measurements.push({ label, ...counts, elapsedMs: Math.round(performance.now() - started) });
    counts = null;
    return result;
  };
  try {
    const first = await measure('people:first15', { view: 'people' });
    assert.equal(first.people.length, 15);
    assert.equal(first.coverage.authorizedPeople, 30);
    assert.equal(first.coverage.complete, true);
    assert.ok(first.nextCursor);
    const second = await measure('people:next15', { view: 'people', cursor: first.nextCursor });
    assert.equal(second.people.length, 15);
    assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.people, ...second.people].map((person) => person.employee.uid)).size, 30);
    for (const kind of ['statement', 'receipt']) {
      const files = await measure('files:' + kind, { view: 'files', kind });
      assert.equal(files.files.length, 0);
    }
    t.diagnostic('portal-cost-measurement ' + JSON.stringify({ people: 30, grants: 30, pageSize: 15, measurements }));
  } finally {
    counts = null;
    for (const restore of originals.reverse()) restore();
  }
});

test('revogar a sessão durante a leitura do PDF impede reserva, armazenamento e seleção', async () => {
  const f = await fixture();
  for (const person of f.people) await f.release(person);
  await f.enable();
  await main('providerOffices', f.principal.officeId).update({ sessionVersion: 0 });
  const token = 's'.repeat(43);
  const session = main('providerPortalSessions', portalHash(token));
  await session.set({ memberId: f.principal.memberId, officeId: f.principal.officeId, workspaceId: f.workspaceId,
    sessionVersion: 0, officeSessionVersion: 0, revokedAt: null, expiresAt: live });
  const input = uploadInput(f.cycleId, 'statement');
  let saves = 0;
  const authorized = await authorizeAuthenticatedPayrollUpload(f.principal, input,
    { ...deps, saveFile: async () => { saves += 1; } },
    () => authenticatePortalSession(token, { db: dbAdmin, now }));
  const before = (await f.cycle.get()).data();
  const bytes = await makePdf('PDF sintético com sessão revogada durante o corpo');
  let reachedBody;
  const reading = new Promise((resolve) => { reachedBody = resolve; });
  let finishBody;
  const finish = new Promise((resolve) => { finishBody = resolve; });
  let part = 0;
  const body = new ReadableStream({ async pull(controller) {
    if (part++ === 0) { controller.enqueue(bytes.subarray(0, 16)); return; }
    reachedBody();
    await finish;
    controller.enqueue(bytes.subarray(16)); controller.close();
  } });
  const result = authorized.receive(new Response(body, { headers: { 'content-type': 'application/pdf' } }));
  const rejected = assert.rejects(result, { code: 'SERVICE_PORTAL_ACCESS_DENIED', httpStatus: 401 });
  await reading;
  await revokePortalSession(token, { db: dbAdmin, now });
  finishBody();
  await rejected;
  const protocol = payrollPortalInboundId(f.cycleId, 'statement', f.principal.memberId, f.principal.officeId, input.operationId);
  assert.equal((await rh('dp_payrollStatementVersions', protocol).get()).exists, false);
  assert.equal((await rh('employeeDocuments', 'payroll-statement-' + protocol).get()).exists, false);
  assert.deepEqual((await f.cycle.get()).data(), before);
  assert.equal(saves, 0);
  assert.equal((await main('providerMembers', f.principal.memberId).get()).get('active'), true);
});


test('o titular conserva o espelho pela rota própria, independente da publicação do pacote pessoal', async () => {
  const f = await fixture(), person = f.people[0];
  const { mirrorPdf } = await import('../../src/features/dp/time-adjustments/mirror.server.ts');
  const owner = { ...f.actor, decoded: { uid: person.uid }, authenticatedActor: { uid: person.uid },
    userDoc: { id: person.uid, hrEmployeeId: person.employee }, isDefaultAdmin: false, permissions: {}, viewAs: null };
  const before = (await f.closure.get()).data();
  const pdf = await mirrorPdf(owner, competence, undefined, { mainDb: dbAdmin, hrDb: hrDbAdmin, now });
  assert.equal(pdf.bytes.subarray(0, 4).toString(), '%PDF');
  assert.ok(pdf.bytes.length > 100);
  assert.deepEqual((await f.closure.get()).data(), before);
});
