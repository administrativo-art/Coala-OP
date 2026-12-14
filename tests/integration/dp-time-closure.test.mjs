import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';

import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { defaultAdminPermissions, defaultGuestPermissions } = await import('../../src/types/index.ts');
const { publishEmploymentReference } = await import('../../src/features/dp/employment-reference/service.server.ts');
const { classifyOwnRepPMarking } = await import('../../src/features/dp/rep-p/service.server.ts');
const { assertRepPCompetenceAcceptsMarking, repPCompetenceFenceRef } = await import('../../src/features/dp/rep-p/competence-fence.server.ts');
const { createOwnAdjustment, decideAdjustment, CLOSURES } = await import('../../src/features/dp/time-adjustments/service.server.ts');
const { closeCompetence, readCompetenceClosure, reopenCompetence, previewClosureAlerts, justifyClosureAlert } = await import('../../src/features/dp/time-adjustments/closure.server.ts');
const { generateMirror, mirrorPdf, readMirrorStatus } = await import('../../src/features/dp/time-adjustments/mirror.server.ts');
const { checkOverdueClosingPackages, finalizeClosingMonth, readClosingPackage, readClosingSummary, sendClosingPackage, syncClosingPackageSignature } = await import('../../src/features/dp/time-adjustments/closing-package.server.ts');
const { PDFDocument } = await import('pdf-lib');
const { exportAej } = await import('../../src/features/dp/time-adjustments/aej.server.ts');
const { TREATMENTS, AEJ_EXPORTS } = await import('../../src/features/dp/time-adjustments/service.server.ts');
const { createBankMovement, generateBankMonth, generateBankClosedCompetence, readPayrollReadiness, retryPayrollCalculation, readBankStatement, reverseBankMovement, settleBankCycle } = await import('../../src/features/dp/time-bank/service.server.ts');

async function setupTimeCoverage(workspaceId, unitId, actors) {
  const id = createHash('sha256').update(`${workspaceId}:time:unit:${unitId}`).digest('hex');
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Unidade do ensaio' }, { merge: true }),
    ...actors.flatMap((uid) => [
      dbAdmin.collection('users').doc(uid).set({ isActive: true, profileId: `${uid}-coverage-profile`, unitIds: [unitId] }, { merge: true }),
      dbAdmin.collection('profiles').doc(`${uid}-coverage-profile`).set({ isDefaultAdmin: true, permissions: structuredClone(defaultAdminPermissions) }),
    ]),
    dbAdmin.collection('dp_responsibilityCoverages').doc(id).set({ workspaceId, activity: 'time',
      scope: { kind: 'unit', id: unitId }, levels: [{ kind: 'people', personIds: actors }], state: 'active', version: 1 }),
  ]);
}

test('fechamento legado bloqueia sem cobertura e admin fora dos responsáveis nomeados', async () => {
  const prefix = `legacy-coverage-${randomUUID().slice(0, 7)}`;
  const workspaceId = `${prefix}-ws`, unitId = `${prefix}-unit`, uid = `${prefix}-person`;
  const admin = { decoded: { uid: `${prefix}-admin` }, userDoc: { id: `${prefix}-admin`, unitAccessScope: 'all' },
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin,
    clock: { async read() { return { instant: new Date('2026-10-17T12:00:00Z') }; } },
    readRoster: async () => [{ uid, name: 'Pessoa', rosterReason: 'registered' }] };
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Unidade' }),
    dbAdmin.collection('users').doc(uid).set({ isActive: true, unitIds: [unitId] }),
  ]);
  await assert.rejects(closeCompetence(admin, { competence: '2026-08', expectedVersion: 0 }, deps),
    { code: 'DP_TIME_COVERAGE_NOT_CONFIGURED' });
  await setupTimeCoverage(workspaceId, unitId, [`${prefix}-other-dp`]);
  await assert.rejects(closeCompetence(admin, { competence: '2026-08', expectedVersion: 0 }, deps),
    { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
  const ref = hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_2026-08`);
  await ref.set({ workspaceId, competence: '2026-08', status: 'closed', version: 1, reopenings: [] });
  await ref.collection('versions').doc('1').collection('people').doc(uid).set({ uid });
  await assert.rejects(reopenCompetence(admin, '2026-08', { action: 'reopen', expectedVersion: 1, reason: 'Revisão' }, deps),
    { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
});

test('fechamento concorrente com classificação converge sem editar diretamente um mês já fechado', async () => {
  const prefix = `closure-classification-${randomUUID().slice(0, 6)}`;
  const workspaceId = `${prefix}-ws`;
  const employeeId = `${prefix}-employee`;
  const unitId = `${prefix}-unit`;
  const competence = '2026-08';
  const workDate = `${competence}-12`;
  const receiptId = `${prefix}-receipt`;
  const clock = { async read() { return { instant: new Date('2026-10-17T12:00:00.000Z') }; } };
  const admin = { decoded: { uid: `${prefix}-admin` }, userDoc: { id: `${prefix}-admin`, unitIds: [unitId] }, profileId: null,
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  const owner = { decoded: { uid: employeeId }, userDoc: { id: employeeId, username: 'Maria', unitIds: [unitId] }, profileId: null,
    permissions: structuredClone(defaultGuestPermissions), isDefaultAdmin: false, workspace_id: workspaceId };
  const closureDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock, readRoster: async () => [] };
  const classificationDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock };
  const receiptRef = hrDbAdmin.collection('repP_receipts').doc(receiptId);
  await receiptRef.set({ workspaceId, employeeId, recordedDate: workDate, status: 'issued', snapshot: {
    nsr: 21, markedAt: `${workDate}T08:00:00-0300`, executionUnitId: unitId,
  } });
  const [closed, classified] = await Promise.allSettled([
    closeCompetence(admin, { competence, expectedVersion: 0 }, closureDeps),
    classifyOwnRepPMarking(owner, receiptId, { purpose: 'journey_start' }, classificationDeps),
  ]);
  assert.equal(classified.status, 'fulfilled');
  const closure = await hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).get();
  if (closed.status === 'fulfilled') assert.equal(closure.get('status'), 'closed');
  if (classified.value.changeStatus === 'in_review') {
    assert.equal(closure.get('status'), 'closed');
    assert.equal((await receiptRef.get()).get('classification'), undefined);
  } else {
    assert.equal((await hrDbAdmin.collection('ptrp_markingClassifications').doc(receiptId).get()).get('classification.purpose'), 'journey_start');
    assert.equal((await receiptRef.get()).get('classification'), undefined);
  }
});

function zipEntries(zip) {
  const entries = new Map();
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameSize = zip.readUInt16LE(offset + 26);
    const extraSize = zip.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameSize + extraSize;
    entries.set(zip.subarray(nameStart, nameStart + nameSize).toString('utf8'), zip.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

test('fechamento da competência: pendência bloqueia, declaração congela, mês fechado recusa pedido, reabertura gera nova versão', async () => {
  const prefix = `closure-${randomUUID().slice(0, 6)}`;
  const workspaceId = `${prefix}-ws`;
  const userId = `${prefix}-employee`;
  const otherUserId = `${prefix}-other`;
  const unitId = `${prefix}-unit`;
  const competence = '2026-08';
  const clock = { async read() { return { instant: new Date('2026-10-17T12:00:00.000Z') }; } };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock };
  const roster = [{ uid: userId, name: 'Maria' }];
  const closureDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock, readRoster: async () => [...roster] };
  const actor = (uid, permissions, extra = {}) => ({ decoded: { uid }, userDoc: { id: uid, unitIds: [unitId], ...extra }, profileId: null,
    permissions, isDefaultAdmin: false, workspace_id: workspaceId });
  const admin = { ...actor(`${prefix}-admin`, structuredClone(defaultAdminPermissions)), isDefaultAdmin: true };
  const titular = actor(userId, structuredClone(defaultGuestPermissions), { username: 'Maria' });
  const reviewerPermissions = structuredClone(defaultGuestPermissions);
  reviewerPermissions.dp.requests.review = true;
  const reviewer = actor(`${prefix}-reviewer`, reviewerPermissions);
  const closerPermissions = structuredClone(defaultGuestPermissions);
  closerPermissions.dp.timeClosure = { close: true, reopen: false };
  const closer = actor(`${prefix}-closer`, closerPermissions);
  const absenceRef = hrDbAdmin.collection('dp_absenceRequests').doc(`${prefix}-absence`);
  const shiftSwapRef = dbAdmin.collection('dp_shiftSwapRequests').doc(`${prefix}-shift-swap`);
  const fenceRef = repPCompetenceFenceRef(hrDbAdmin, workspaceId, competence);
  await setupTimeCoverage(workspaceId, unitId, [admin.decoded.uid, reviewer.decoded.uid, closer.decoded.uid]);

  try {
    await Promise.all([
      dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Quiosque', address: 'Rua fiscal, 1', cnpj: '14276603000125', timeZone: 'America/Fortaleza' }),
      dbAdmin.collection('users').doc(userId).set({ isActive: true, unitId, unitIds: [unitId] }),
      dbAdmin.collection('users').doc(otherUserId).set({ isActive: true, unitId, unitIds: [unitId] }),
    ]);
    await publishEmploymentReference(admin, { userId, expectedRevision: 0, requestId: `${prefix}-ref`, periods: [{
      validFrom: '2026-01-01', employmentRelationshipType: 'clt', employerUnitId: unitId, unitId, unitIds: [unitId],
      jobFunctionIds: [], sourceDocumentId: 'admission', sourceReason: 'Admissão conferida para o ensaio' }] });

    const preview = await readCompetenceClosure(closer, competence, deps);
    assert.equal(preview.people.find((person) => person.uid === userId)?.rosterReason, 'historical');
    const beforeAdmission = await readCompetenceClosure(closer, '2025-12', deps);
    assert.equal(beforeAdmission.people.some((person) => person.uid === userId), false);

    // Sem permissão não lê nem fecha; quem só fecha não reabre.
    await assert.rejects(readCompetenceClosure(reviewer, competence, closureDeps), { code: 'PTRP_CLOSURE_FORBIDDEN' });
    await assert.rejects(closeCompetence(closer, { competence: '2026-10', expectedVersion: 0 }, closureDeps), { code: 'PTRP_CLOSURE_TOO_EARLY' });

    const pending = await createOwnAdjustment(titular, { attemptId: randomUUID(), workDate: '2026-08-12', kind: 'include', newTime: '08:00',
      reason: 'Esqueci de bater a entrada.' }, deps);
    await absenceRef.set({ id: absenceRef.id, workspaceId, beneficiaryUid: userId, beneficiaryName: 'Maria', status: 'in_review', startDate: '2026-07-30', endDate: '2026-08-02',
      input: { startDate: '2026-07-30', endDate: '2026-08-02', unit: 'day' }, quantity: 4, unit: 'day', typeId: 'medical', typeSnapshot: { name: 'Atestado médico' },
      attachments: [{ id: 'a' }], history: [], reason: 'dado de saúde que não entra na declaração' });
    await shiftSwapRef.set({ schemaVersion: 1, workspaceId, workDate: '2026-08-15', unitId, status: 'pending', version: 1,
      requesterUid: userId, requesterName: 'Maria', targetUid: otherUserId, targetName: 'Outra pessoa', participantUids: [userId, otherUserId],
      offeredShift: { scheduleId: 'schedule', shiftId: 'morning', unitId, unitName: 'Quiosque', date: '2026-08-15', startTime: '08:00', endTime: '16:00',
        shiftDefinitionId: null, shiftName: 'Manhã', occupantUid: userId, occupantName: 'Maria', fingerprint: 'a' },
      requestedShift: { scheduleId: 'schedule', shiftId: 'afternoon', unitId, unitName: 'Quiosque', date: '2026-08-15', startTime: '12:00', endTime: '20:00',
        shiftDefinitionId: null, shiftName: 'Tarde', occupantUid: otherUserId, occupantName: 'Outra pessoa', fingerprint: 'b' },
      reason: 'Compromisso familiar.', createdAt: '2026-08-10T12:00:00.000Z', updatedAt: '2026-08-10T12:00:00.000Z', decidedAt: null,
      events: [{ action: 'submitted', at: '2026-08-10T12:00:00.000Z', actorUid: userId, actorName: 'Maria', declaration: 'Solicito a troca.', evidence: { authenticatedUid: userId } }] });

    const before = await readCompetenceClosure(closer, competence, closureDeps);
    assert.deepEqual(before.pending, { adjustments: 1, absences: 1, shiftSwaps: 1 });
    assert.equal(before.people.length, 2);
    assert.equal(JSON.stringify(before.people).includes('dado de saúde'), false);
    await assert.rejects(closeCompetence(closer, { competence, expectedVersion: 0 }, closureDeps), { code: 'PTRP_CLOSURE_PENDING' });

    await decideAdjustment(reviewer, pending.id, { action: 'approve', expectedVersion: 1, reason: 'Conferido com a gerente da unidade.' }, deps);
    await absenceRef.update({ status: 'approved', approvalOrigin: 'tacit_timeout', decidedAt: '2026-08-05T12:00:00.000Z' });
    await assert.rejects(closeCompetence(closer, { competence, expectedVersion: 0 }, closureDeps), { code: 'PTRP_CLOSURE_PENDING' });
    await shiftSwapRef.update({ status: 'accepted', version: 2, decidedAt: '2026-08-10T13:00:00.000Z', updatedAt: '2026-08-10T13:00:00.000Z',
      events: [{ action: 'submitted', at: '2026-08-10T12:00:00.000Z', actorUid: userId, actorName: 'Maria', declaration: 'Solicito a troca.', evidence: { authenticatedUid: userId } },
        { action: 'accepted', at: '2026-08-10T13:00:00.000Z', actorUid: otherUserId, actorName: 'Outra pessoa', declaration: 'Aceito a troca.', evidence: { authenticatedUid: otherUserId } }] });
    await assert.rejects(closeCompetence(closer, { competence, expectedVersion: 3 }, closureDeps), { code: 'PTRP_CLOSURE_VERSION_CONFLICT' });
    // A inclusão aprovada deixou uma batida ímpar. O servidor bloqueia mesmo sem pedidos abertos.
    const hrPermissions = structuredClone(closerPermissions);
    hrPermissions.dp.requests.review = true;
    const hrReviewer = actor(prefix + '-hr', hrPermissions, { unitAccessScope: 'selected', unitAccessUnitIds: [unitId] });
    const otherUnit = actor(prefix + '-elsewhere', hrPermissions, { unitAccessScope: 'selected', unitAccessUnitIds: ['outside'] });
    await setupTimeCoverage(workspaceId, unitId, [admin.decoded.uid, reviewer.decoded.uid, closer.decoded.uid, hrReviewer.decoded.uid]);
    const release = async (expectedVersion) => {
      const preview = await previewClosureAlerts(admin, competence, closureDeps);
      assert.ok(preview.alerts.some((item) => item.incidents.includes('odd')));
      for (const alert of preview.alerts) {
        const input = { action: 'justifyAlert', competence, expectedVersion, employeeUid: alert.employeeUid,
          fingerprint: alert.fingerprint, reason: 'RH conferiu a ocorrência com a unidade.' };
        await assert.rejects(justifyClosureAlert(closer, input, closureDeps), { code: 'PTRP_ALERT_REVIEW_FORBIDDEN' });
        await assert.rejects(justifyClosureAlert({ ...admin, decoded: { uid: alert.employeeUid } }, input, closureDeps), { code: 'PTRP_ALERT_REVIEW_FORBIDDEN' });
        await assert.rejects(justifyClosureAlert(admin, { ...input, fingerprint: 'f'.repeat(64) }, closureDeps), { code: 'PTRP_CLOSURE_ALERT_CHANGED' });
        await assert.rejects(justifyClosureAlert(otherUnit, input, closureDeps), { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
        const decision = await justifyClosureAlert(hrReviewer, input, closureDeps);
        assert.equal(decision.by, hrReviewer.decoded.uid);
        assert.deepEqual(await justifyClosureAlert(admin, input, closureDeps), decision);
      }
    };
    await assert.rejects(closeCompetence(closer, { competence, expectedVersion: 0 }, closureDeps), { code: 'PTRP_CLOSURE_CRITICAL_ALERT' });
    await release(0);
    const approvedTreatment = (await hrDbAdmin.collection(TREATMENTS).where('adjustmentId', '==', pending.id).get()).docs[0];
    const previousTime = approvedTreatment.get('markedAt');
    await approvedTreatment.ref.update({ markedAt: '2026-08-12T08:05:00-0300' });
    await assert.rejects(closeCompetence(closer, { competence, expectedVersion: 0 }, closureDeps), { code: 'PTRP_CLOSURE_CRITICAL_ALERT' });
    await approvedTreatment.ref.update({ markedAt: previousTime });

    let releaseFence;
    let confirmFence;
    const fenceAcquired = new Promise((resolve) => { confirmFence = resolve; });
    const continueClosure = new Promise((resolve) => { releaseFence = resolve; });
    const closing = closeCompetence(closer, { competence, expectedVersion: 0 }, { ...closureDeps,
      afterFenceAcquired: async () => { confirmFence(); await continueClosure; } });
    await fenceAcquired;
    assert.equal((await fenceRef.get()).get('status'), 'closing');
    await assert.rejects(hrDbAdmin.runTransaction(async (tx) => {
      assertRepPCompetenceAcceptsMarking(await tx.get(fenceRef), workspaceId, competence, { uid: userId, date: `${competence}-12`, organization: undefined });
    }), { code: 'REP_P_COMPETENCE_CLOSED' });
    releaseFence();
    const first = await closing;
    assert.equal(first.status, 'closed');
    const alertAudit = await previewClosureAlerts(admin, competence, closureDeps);
    assert.ok(alertAudit.alerts.some((item) => item.decision?.by === hrReviewer.decoded.uid && item.decision?.reason.includes('unidade')));
    const { sourceById } = await import('../../src/features/privacy/person-inventory.ts');
    for (const [sourceId, id] of [['closure-alert-subjects', userId], ['closure-alert-reviewers', hrReviewer.decoded.uid]]) {
      const source = sourceById(sourceId);
      const discovered = await hrDbAdmin.collection(source.collection).where(source.field, '==', id).get();
      assert.ok(discovered.docs.some((doc) => doc.id === alertAudit.alerts[0].fingerprint));
    }
    assert.equal(first.version, 1);
    assert.deepEqual(first.counts, { adjustments: 1, absences: 1, shiftSwaps: 1 });
    assert.equal(first.closedBy, closer.decoded.uid);
    assert.equal(first.clockSource, 'hora_legal');
    assert.match(first.manifestHash, /^[a-f0-9]{64}$/);
    assert.equal(first.changes, null);
    assert.equal((await fenceRef.get()).get('status'), 'closed');
    assert.equal((await fenceRef.get()).get('closureVersion'), 1);

    const frozen = await readCompetenceClosure(closer, competence, closureDeps);
    assert.equal(frozen.people[0].adjustments[0].decidedBy, reviewer.decoded.uid);
    assert.equal(frozen.people[0].absences[0].approval, 'tacit_timeout');
    assert.deepEqual(frozen.people.map((person) => [person.uid, person.shiftSwaps[0]?.status]), [[userId, 'accepted'], [otherUserId, 'accepted']]);
    await assert.rejects(closeCompetence(closer, { competence, expectedVersion: 1 }, closureDeps), { code: 'PTRP_CLOSURE_ALREADY_CLOSED' });
    await assert.rejects(createOwnAdjustment(titular, { attemptId: randomUUID(), workDate: '2026-08-20', kind: 'include', newTime: '08:00',
      reason: 'Esqueci de bater a entrada.' }, deps), { code: 'PTRP_COMPETENCE_CLOSED' });

    await assert.rejects(reopenCompetence(closer, competence, { action: 'reopen', expectedVersion: 1, reason: 'Atestado entregue depois.' }, closureDeps), { code: 'PTRP_CLOSURE_FORBIDDEN' });
    const reopened = await reopenCompetence(admin, competence, { action: 'reopen', expectedVersion: 1, reason: 'Atestado entregue depois do fechamento.' }, closureDeps);
    assert.equal(reopened.status, 'open');
    assert.equal(reopened.reopenings[0].fromVersion, 1);
    assert.equal((await fenceRef.get()).get('status'), 'open');

    const late = await createOwnAdjustment(titular, { attemptId: randomUUID(), workDate: '2026-08-20', kind: 'include', newTime: '08:00',
      reason: 'Esqueci de bater a entrada.' }, deps);
    await decideAdjustment(reviewer, late.id, { action: 'reject', expectedVersion: 1, reason: 'Sem registro da presença neste dia.' }, deps);
    roster.push({ uid: otherUserId, name: 'Outra pessoa' });
    await assert.rejects(closeCompetence(closer, { competence, expectedVersion: 1 }, closureDeps), { code: 'PTRP_CLOSURE_CRITICAL_ALERT' });
    await release(1);
    const second = await closeCompetence(closer, { competence, expectedVersion: 1 }, closureDeps);
    assert.equal(second.version, 2);
    assert.equal(second.peopleCount, 2);
    assert.deepEqual(second.changes, { added: [`adjustment:${late.id}`], changed: [], removed: [] });
    // A versão anterior continua guardada.
    const versions = await hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').get();
    assert.deepEqual(versions.docs.map((doc) => doc.id).sort(), ['1', '2']);

    // Espelho da versão 2: gerado uma vez por pessoa e versão; a assinatura é a do pacote do fechamento.
    await hrDbAdmin.collection('repP_receipts').doc(`${prefix}-r1`).set({ workspaceId, employeeId: userId, recordedDate: '2026-08-12', status: 'issued',
      snapshot: { nsr: 41, markedAt: '2026-08-12T12:00:00-0300', executionUnitId: unitId, collectorId: '01', employeeName: 'Maria Fiscal', employeeCpf: '52998224725',
        employerLegalName: 'Empregador do ensaio LTDA', employerCnpj: '14276603000125' } });
    const mirrorDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock };
    assert.equal((await readMirrorStatus(titular, competence, undefined, mirrorDeps)).mirror, null);
    await assert.rejects(generateMirror(titular, { action: 'generate', competence, expectedVersion: 1 }, mirrorDeps), { code: 'PTRP_CLOSURE_VERSION_CONFLICT' });
    await assert.rejects(generateMirror(reviewer, { action: 'generate', competence, expectedVersion: 2, employeeUid: userId }, mirrorDeps), { code: 'PTRP_CLOSURE_FORBIDDEN' });
    const mirror = await generateMirror(titular, { action: 'generate', competence, expectedVersion: 2 }, mirrorDeps);
    assert.equal(mirror.snapshot.employee.name, 'Maria Fiscal');
    assert.equal(mirror.snapshot.employer.cnpj, '14276603000125');
    const day = mirror.snapshot.days.find((item) => item.date === '2026-08-12');
    assert.deepEqual(day.punches.map((item) => `${item.time}:${item.mark}`), ['08:00:included', '12:00:original']);
    assert.equal(day.pairedMinutes, 240);
    assert.equal(mirror.snapshot.adjustments.length, 2);
    assert.deepEqual([mirror.snapshot.shiftSwaps[0].status, mirror.snapshot.shiftSwaps[0].acts.length], ['accepted', 2]);
    assert.equal(mirror.snapshot.actors[reviewer.decoded.uid], undefined);
    assert.equal((await generateMirror(closer, { action: 'generate', competence, expectedVersion: 2, employeeUid: userId }, mirrorDeps)).snapshotHash, mirror.snapshotHash);
    const pdf = await mirrorPdf(titular, competence, undefined, mirrorDeps);
    assert.equal(pdf.bytes.subarray(0, 4).toString(), '%PDF');
    assert.equal(pdf.filename, 'espelho-ponto-2026-08-v2.pdf');
    await assert.rejects(mirrorPdf(reviewer, competence, userId, mirrorDeps), { code: 'PTRP_CLOSURE_FORBIDDEN' });

    // Pacote do fechamento: espelho e contracheque num PDF, e-CNPJ destacado, Autentique para o trabalhador.
    const files = new Map();
    const payslipDoc = await PDFDocument.create();
    payslipDoc.addPage([595, 842]);
    files.set('payslips/agosto.pdf', Buffer.from(await payslipDoc.save()));
    const sent = [];
    const notices = { opened: [], resolved: [] };
    const packageDeps = {
      notices: { open: async (input) => { notices.opened.push(input); }, resolve: async (_ws, keys, onlyThese) => { notices.resolved.push({ keys, onlyThese }); } },
      mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date('2026-10-17T12:00:00.000Z'), mirror: mirrorDeps,
      storage: { async save(path, bytes) { files.set(path, Buffer.from(bytes)); }, async download(path) { if (!files.has(path)) throw new Error('missing'); return files.get(path); } },
      sign: async () => ({ bytes: Buffer.from('p7s'), certificateCnpj: '14276603000125' }),
      createDocument: async (params) => { sent.push(params); return { sandbox: true, document: { id: `${prefix}-autentique`, created_at: '2026-10-17T12:00:01Z', signatures: [] } }; },
      downloadSigned: async () => { throw new Error('historical fixture must set signed bytes explicitly'); },
      publish: async (documentId) => hrDbAdmin.collection('employeeDocuments').doc(documentId).update({ publication: { status: 'published' } }),
      deleteDocument: async () => { throw new Error('legacy cancellation provider must be injected explicitly'); },
      hasProviderAct: async () => { throw new Error('legacy provider status must be injected explicitly'); },
    };
    // This fixture isolates the existing package/signature workflow; the reconciliation
    // production gate is exercised without stubs in payslip-reconciliation.test.mjs.
    const fixtureStamp = async () => {
      const doc = await hrDbAdmin.collection('employeeDocuments').doc(`${prefix}-payslip`).get();
      return { id: `${prefix}-fixture-review`, inputHash: 'a'.repeat(64), releaseId: `${prefix}-fixture-release`, documentId: doc.id, documentHash: doc.get('contentHash') ?? null, documentVersion: Number(doc.get('version') ?? 1) };
    };
    packageDeps.reconciliationGate = {
      reserve: async () => { const stamp = await fixtureStamp(); return { stamp, lease: { id: 'fixture-lease', until: '2099-01-01T00:00:00Z', reconciliationId: stamp.id, inputHash: stamp.inputHash }, document: { id: stamp.documentId } }; },
      check: async () => {}, release: async () => {}, current: async () => fixtureStamp(),
    };
    const packageInput = { action: 'send', competence, expectedVersion: 2, employeeUid: userId };
    await assert.rejects(sendClosingPackage(reviewer, packageInput, packageDeps), { code: 'PTRP_LEGACY_PACKAGE_SEND_DISABLED' });
    await assert.rejects(sendClosingPackage(closer, packageInput, packageDeps), { code: 'PTRP_LEGACY_PACKAGE_SEND_DISABLED' });
    await assert.rejects(sendClosingPackage(admin, packageInput, packageDeps), { code: 'PTRP_LEGACY_PACKAGE_SEND_DISABLED' });
    assert.equal(sent.length, 0);
    assert.equal(files.size, 1, 'legacy send never writes Storage');
    // A finalização é decisão do Ponto pela cobertura atual, sem assinatura e sem prazo de 24 h.
    const unauthorized = { ...closer, decoded: { uid: `${prefix}-not-named` } };
    const adminNotNamed = { ...admin, decoded: { uid: `${prefix}-admin-not-named` } };
    await assert.rejects(finalizeClosingMonth(unauthorized, { competence, expectedVersion: 2 }, packageDeps),
      { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
    await assert.rejects(finalizeClosingMonth(adminNotNamed, { competence, expectedVersion: 2 }, packageDeps),
      { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
    const historicalPdf = await PDFDocument.create();
    historicalPdf.addPage([595, 842]); historicalPdf.addPage([595, 842]); historicalPdf.addPage([595, 842]);
    const historicalBytes = Buffer.from(await historicalPdf.save());
    const historicalHash = createHash('sha256').update(historicalBytes).digest('hex');
    const historicalPath = `history/${prefix}/bundle.pdf`;
    files.set(historicalPath, historicalBytes);
    packageDeps.downloadSigned = async () => historicalBytes;
    const requestId = `time_closing_${workspaceId}_${competence}_v2_${userId}`;
    const legacyPackRef = hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').doc('2').collection('packages').doc(userId);
    const requestRef = hrDbAdmin.collection('hrSignatureRequests').doc(requestId);
    await legacyPackRef.set({ schemaVersion: 1, status: 'sent', uid: userId, employeeId: `${prefix}-hr-employee`,
      competence, closureVersion: 2, mirrorHash: mirror.snapshotHash,
      payslip: { documentId: `${prefix}-payslip`, sha256: historicalHash },
      bundle: { storagePath: historicalPath, sha256: historicalHash, pageCount: 3 },
      employerSignature: { storagePath: `${historicalPath}.p7s`, certificateCnpj: '14276603000125' },
      signatureRequestId: requestId, providerDocumentId: `${prefix}-old-provider`, createdBy: closer.decoded.uid,
      createdAt: '2026-10-15T00:00:00.000Z', sentAt: '2026-10-15T00:00:00.000Z', signedAt: null,
      signedStoragePath: null, signedSha256: null, archivedDocumentId: null, lastError: null, attempts: [] });
    await requestRef.set({ purpose: 'time_closing_package', workspaceId, competence, closureVersion: 2,
      employeeUid: userId, documentHash: historicalHash, status: 'sent' });
    const historicalRead = await readClosingPackage(closer, { competence, employeeUid: userId }, packageDeps);
    assert.equal(historicalRead.package.status, 'sent');
    assert.equal((await readMirrorStatus(titular, competence, undefined, mirrorDeps)).package.status, 'sent');
    const finalization = await finalizeClosingMonth(closer, { competence, expectedVersion: 2 }, packageDeps);
    assert.deepEqual([finalization.people, finalization.signed], [2, 0]);
    await assert.rejects(finalizeClosingMonth(unauthorized, { competence, expectedVersion: 2 }, packageDeps),
      { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
    assert.equal((await finalizeClosingMonth(closer, { competence, expectedVersion: 2 }, packageDeps)).at, finalization.at);
    assert.deepEqual((await readClosingSummary(closer, competence, packageDeps)).overdue, []);
    await checkOverdueClosingPackages(workspaceId, packageDeps);
    assert.equal(notices.opened.length, 0, '24 h and refusal never open a signing deadline');
    // Histórico assinado pelo provedor antigo continua legível e o webhook é idempotente.
    const signed = await syncClosingPackageSignature({ signatureRequestId: requestId,
      eventType: 'document.finished', signedUrl: 'https://api.autentique.com.br/x.pdf', at: '2026-10-18T09:00:00.000Z' }, packageDeps);
    assert.equal(signed.status, 'signed');
    const archived = (await hrDbAdmin.collection('employeeDocuments').doc(signed.archivedDocumentId).get()).data();
    assert.deepEqual([archived.documentTypeCode, archived.employeeId, archived.caseId, archived.signatureStatus],
      ['TIME_CLOSING_PACKAGE', `${prefix}-hr-employee`, `month-${competence}`, 'signed']);
    assert.deepEqual(archived.subjectKeys, [`main.users:${userId}`]);
    assert.equal(archived.publication?.status, 'published');
    assert.equal((await syncClosingPackageSignature({ signatureRequestId: requestId, eventType: 'signature.rejected' }, packageDeps)).status, 'signed');
    assert.equal((await finalizeClosingMonth(closer, { competence, expectedVersion: 2 }, packageDeps)).at, finalization.at);
    assert.equal(sent.length, 0, 'historical callback never creates a provider document');


    // Banco de horas do mês fechado: jornada de 7h20, turno de 4h com batida incluída, dia escalado sem batida e folga.
    const journeyId = `${prefix}-journey`;
    const scheduleRef = dbAdmin.collection('dp_schedules').doc(`${prefix}-schedule`);
    await Promise.all([
      dbAdmin.collection('dp_journeys').doc(journeyId).set({ lineageId: journeyId, version: 1, status: 'published', validFrom: '2026-08-10', cycleLengthDays: 7,
        days: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) => ({ dayIndex, plannedMinutes: dayIndex === 7 ? 0 : 440, isRestDay: dayIndex === 7 })), toleranceMinutes: 5 }),
      dbAdmin.collection('dp_overtimePolicies').doc(`${prefix}-policy`).set({ lineageId: `${prefix}-policy`, version: 1, status: 'published', name: 'Banco do ensaio',
        applicability: { scope: { kind: 'company' }, collaboratorIds: [userId] }, validFrom: '2026-01-01', externalCoverageRule: 'origin',
        categories: [{ id: 'banco', name: 'Banco', trigger: 'workday', ratePercent: 50, destination: 'time_bank', bankCreditFactor: 1, requiresApproval: false }],
        timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review', cycle: { unit: 'month', length: 1, anchorDate: '2026-01-01', residualDestination: 'review' } } }),
      scheduleRef.set({ year: 2026, month: 8, unitId, locked: true, createdAt: new Date('2026-07-20T00:00:00Z') }),
    ]);
    const plannedShift = (id, data) => scheduleRef.collection('shifts').doc(id).set({ scheduleId: scheduleRef.id, unitId, userId, type: 'work', startTime: '08:00', endTime: '12:00',
      journeyResolution: { journeyId, lineageId: journeyId, version: 1 }, ...data });
    await Promise.all([plannedShift('a', { date: '2026-08-12' }), plannedShift('b', { date: '2026-08-13' }), plannedShift('c', { date: '2026-08-16', type: 'day_off', startTime: '00:00', endTime: '00:00' })]);
    const bankDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2026-10-17T12:00:00.000Z') };
    await assert.rejects(generateBankMonth(titular, { action: 'generate', competence, expectedVersion: 1 }, bankDeps), { code: 'PTRP_CLOSURE_VERSION_CONFLICT' });
    await assert.rejects(readBankStatement(reviewer, { employeeUid: userId }, bankDeps), { code: 'PTRP_BANK_SUBJECT_FORBIDDEN' });
    const pendingStatement = await readBankStatement(titular, { date: '2026-08-20' }, bankDeps);
    assert.deepEqual([pendingStatement.statement.missing, pendingStatement.closures], [['2026-08'], { '2026-08': 2 }]);
    const bankMonth = await generateBankMonth(titular, { action: 'generate', competence, expectedVersion: 2 }, bankDeps);
    // Frozen v3 results stay readable after the rollout, without reopening/reprocessing.
    const historicalBankRef = hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').doc('2').collection('timeBank').doc(userId);
    await historicalBankRef.update({ algorithmVersion: 'time-bank-v3' });
    const historicalBankSource = (await historicalBankRef.get()).data();
    assert.deepEqual(bankMonth.days.filter((item) => item.lines.length).map((item) => [item.date, item.lines.map((line) => `${line.nature}:${line.minutes}:${line.reason}`)]),
      [['2026-08-12', ['bank_debit:200:worked_less']], ['2026-08-13', ['review:440:missing_day']]]);
    // Dia sem batida e sem ausência fica a tratar pelo DP: não entra no saldo. A ausência de 01 e 02/08, sem efeito no tipo, também vai para revisão.
    assert.deepEqual([bankMonth.totals.balance, bankMonth.totals.review, bankMonth.totals.reviewDays], [-200, 440, 3]);
    assert.deepEqual(bankMonth.policies, [{ id: `${prefix}-policy`, version: 1 }]);
    assert.equal((await generateBankMonth(closer, { action: 'generate', competence, expectedVersion: 2, employeeUid: userId }, bankDeps)).generatedAt, bankMonth.generatedAt);
    const statement = (await readBankStatement(closer, { employeeUid: userId, date: '2026-08-20' }, bankDeps)).statement;
    assert.deepEqual([statement.balanceMinutes, statement.debit, statement.missing, statement.ended], [-200, 200, [], true]);
    assert.deepEqual(statement.residual, { minutes: -200, destination: 'review' });
    assert.equal(statement.settlement, null);
    // Dia sem batida a tratar no ciclo bloqueia o encerramento.
    await assert.rejects(settleBankCycle(closer, { action: 'settle', employeeUid: userId, date: '2026-08-31', expectedMinutes: -200 }, bankDeps), { code: 'PTRP_BANK_PENDING_DAYS' });
    // Encerramento do ciclo: só quem fecha, com o residual conferido; uma vez, sem apagar nada.
    await assert.rejects(settleBankCycle(titular, { action: 'settle', employeeUid: userId, date: '2026-08-31', expectedMinutes: -200 }, bankDeps), { code: 'PTRP_CLOSURE_FORBIDDEN' });

    // Duas operações diferentes sobre o mesmo saldo não passam juntas; o movimento vencedor também integra o registro 07.
    const concurrent = await Promise.allSettled([1, 2].map((attempt) => createBankMovement(closer, { action: 'movement', operationId: randomUUID(),
      employeeUid: userId, date: '2026-08-20', kind: 'adjustment', minutes: 10, expectedBalance: -200,
      reason: `Ajuste concorrente de ensaio número ${attempt}.` }, bankDeps)));
    assert.equal(concurrent.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(concurrent.filter((item) => item.status === 'rejected').length, 1);
    assert.equal((await readBankStatement(closer, { employeeUid: userId, date: '2026-08-20' }, bankDeps)).statement.balanceMinutes, -190);

    // AEJ do estabelecimento: só de competência fechada, com a inclusão aprovada e o motivo do AEJ.
    const treatment = (await hrDbAdmin.collection(TREATMENTS).where('workspaceId', '==', workspaceId).where('employeeUid', '==', userId).limit(1).get()).docs[0].data();
    const readArp = async () => ({ profile: { establishmentId: treatment.establishmentId, employerCnpj: '14276603000125', employerLegalName: 'Empregador do ensaio LTDA',
      inpiRegistration: '512026000001', developerCnpj: '14276603000125' }, timeZone: 'America/Fortaleza', generatedAt: '2026-10-17T09:00:00-0300',
      markings: [{ receiptId: `${prefix}-r1`, nsr: 41, markedAt: '2026-08-12T12:00:00-0300', employeeCpf: '52998224725', workDate: '2026-08-12' }],
      people: [{ cpf: '52998224725', uid: userId, name: 'Maria Fiscal' }] });
    const sign = async () => ({ bytes: Buffer.from('p7s'), format: 'CAdES', detached: true, certificateCnpj: '14276603000125' });
    const readIdentity = async () => ({ cpf: '52998224725', name: 'Maria Fiscal' });
    const fiscalObjects = new Map();
    const fiscalStore = {
      async put(path, bytes, contentType, sha256, retainUntilTime) {
        assert.equal(fiscalObjects.has(path), false); const generation = String(fiscalObjects.size + 1);
        fiscalObjects.set(path, { bytes: Buffer.from(bytes), contentType, sha256, generation, retainUntilTime });
        return { bucket: 'fiscal-test', generation, retainUntilTime, retentionMode: 'Locked' };
      },
    };
    const aejDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, developerEmail: 'dev@exemplo.com', readArp, readIdentity, sign, fiscalStore };
    const input = { establishmentId: treatment.establishmentId, startDate: '2026-08-01', endDate: '2026-08-31' };
    await assert.rejects(exportAej(admin, { ...input, endDate: '2026-09-30' }, aejDeps), { code: 'PTRP_AEJ_COMPETENCE_OPEN' });
    await assert.rejects(exportAej(admin, input, { ...aejDeps, developerEmail: undefined }), { code: 'PTRP_AEJ_DEVELOPER_EMAIL_MISSING' });
    // Batida na ARP sem comprovante catalogado: o AEJ não pode divergir do AFD.
    const orphan = async () => ({ ...(await readArp()), people: [] });
    await assert.rejects(exportAej(admin, input, { ...aejDeps, readArp: orphan }), { code: 'PTRP_AEJ_MARKING_WITHOUT_CATALOG' });
    // Quem só tem inclusão (esqueceu o dia todo) entra pelo cadastro do RH.
    const onlyInclusion = async () => ({ ...(await readArp()), markings: [], people: [] });
    const inclusionOnly = await exportAej(admin, input, { ...aejDeps, readArp: onlyInclusion });
    assert.match(Buffer.from(inclusionOnly.aejBase64, 'base64').toString('latin1'), /03\|1\|52998224725\|Maria Fiscal/);
    await assert.rejects(exportAej(admin, input, { ...aejDeps, readArp: onlyInclusion, readIdentity: async () => { throw new Error('x'); } }), { code: 'PTRP_AEJ_IDENTITY_UNRESOLVED' });
    const aej = await exportAej(admin, input, aejDeps);
    assert.deepEqual((await historicalBankRef.get()).data(), historicalBankSource, 'statement, movements and AEJ never rewrite the frozen v3 source');
    const lines = Buffer.from(aej.aejBase64, 'base64').toString('latin1').split('\r\n');
    assert.deepEqual(lines.filter((line) => line.startsWith('05|')), [
      '05|1|2026-08-12T08:00:00-0300||E|001|I|HC001|Esqueci de bater a entrada.',
      '05|1|2026-08-12T12:00:00-0300|1|S|001|O||',
    ]);
    assert.equal(aej.counts['05'], 2);
    assert.deepEqual(aej.warnings.map((item) => `${item.code}:${item.date}`), ['PENDING_DAY:2026-08-13']);
    // Registro 07: débito do banco por dia e folga como DSR; o dia sem batida ainda não tratado não vira falta ("2").
    assert.deepEqual(lines.filter((line) => line.startsWith('07|')), ['07|1|3|2026-08-12|200|2', '07|1|1|2026-08-16||', '07|1|3|2026-08-20|10|1']);
    const audit = (await hrDbAdmin.collection(AEJ_EXPORTS).where('workspaceId', '==', workspaceId).where('sha256', '==', aej.sha256).get()).docs[0].data();
    assert.equal(audit.sha256, aej.sha256);
    assert.equal(audit.schemaVersion, 2);
    const aejBundle = fiscalObjects.get(audit.artifacts.bundle.storagePath).bytes;
    const aejEntries = zipEntries(aejBundle);
    assert.equal(aejEntries.get(audit.artifacts.content.filename).toString('base64'), aej.aejBase64);
    assert.equal(aejEntries.get(audit.artifacts.signature.filename).toString('base64'), aej.signatureBase64);
    assert.equal(audit.artifacts.retentionYears, 20);
    assert.equal(audit.artifacts.bundle.retentionMode, 'Locked');
    assert.equal(audit.artifacts.bundle.storageBucket, 'fiscal-test');
    assert.deepEqual(audit.closureVersions, { '2026-08': 2 });

    // Uma extra estornada pode ser aprovada de novo por uma nova operação; repetir a mesma operação continua idempotente.
    const policyRef = dbAdmin.collection('dp_overtimePolicies').doc(`${prefix}-policy`);
    const policyRecord = (await policyRef.get()).data();
    await policyRef.update({ categories: policyRecord.categories.map((item) => ({ ...item, requiresApproval: item.id === 'banco' })) });
    const bankRecordRef = hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').doc('2').collection('timeBank').doc(userId);
    const bankRecord = (await bankRecordRef.get()).data();
    await bankRecordRef.update({ days: bankRecord.days.map((item) => item.date === '2026-08-12' ? { ...item,
      lines: [{ nature: 'review', minutes: 60, reason: 'pending_approval', categoryId: 'banco', ratePercent: 50, requiresApproval: true }] } : item) });
    // Decidir a extra exige analisar ajustes e não vale para o próprio ponto, como na escolha por dia.
    const approval = { action: 'approve_overtime', operationId: randomUUID(), employeeUid: userId, date: '2026-08-12', categoryId: 'banco',
      destination: 'time_bank', minutes: 60, reason: 'Extra conferida no ensaio.' };
    await assert.rejects(createBankMovement(closer, approval, bankDeps), { code: 'PTRP_BANK_APPROVAL_FORBIDDEN' });
    await assert.rejects(createBankMovement({ ...admin, decoded: { uid: userId } }, approval, bankDeps), { code: 'PTRP_BANK_APPROVAL_FORBIDDEN' });
    await assert.rejects(createBankMovement(admin, { ...approval, destination: 'payroll' }, bankDeps), { code: 'PTRP_BANK_APPROVAL_DESTINATION' });
    const decider = actor(`${prefix}-closer`, { ...structuredClone(closerPermissions), dp: { ...structuredClone(closerPermissions).dp, requests: { ...closerPermissions.dp.requests, review: true } } });
    const firstOperationId = randomUUID();
    const firstApproval = await createBankMovement(decider, { action: 'approve_overtime', operationId: firstOperationId,
      employeeUid: userId, date: '2026-08-12', categoryId: 'banco', destination: 'time_bank', minutes: 60, reason: 'Extra conferida no ensaio.' }, bankDeps);
    await reverseBankMovement(closer, { action: 'reverse', employeeUid: userId, date: '2026-08-12', movementId: firstApproval.id,
      reason: 'A aprovação precisava ser refeita.' }, bankDeps);
    const secondOperationId = randomUUID();
    const secondApproval = await createBankMovement(decider, { action: 'approve_overtime', operationId: secondOperationId,
      employeeUid: userId, date: '2026-08-12', categoryId: 'banco', destination: 'time_bank', minutes: 60, reason: 'Extra reconferida no ensaio.' }, bankDeps);
    assert.notEqual(secondApproval.id, firstApproval.id);
    assert.equal(secondApproval.status, 'active');
    assert.equal((await createBankMovement(decider, { action: 'approve_overtime', operationId: secondOperationId,
      employeeUid: userId, date: '2026-08-12', categoryId: 'banco', destination: 'time_bank', minutes: 60, reason: 'Extra reconferida no ensaio.' }, bankDeps)).id, secondApproval.id);
    await assert.rejects(createBankMovement(decider, { action: 'approve_overtime', operationId: secondOperationId,
      employeeUid: userId, date: '2026-08-12', categoryId: 'banco', destination: 'time_bank', minutes: 60, reason: 'Payload diferente.' }, bankDeps), { code: 'PTRP_BANK_OPERATION_CONFLICT' });
    await assert.rejects(createBankMovement(decider, { action: 'approve_overtime', operationId: secondOperationId,
      employeeUid: userId, date: '2026-09-12', categoryId: 'banco', destination: 'time_bank', minutes: 60, reason: 'Extra reconferida no ensaio.' }, bankDeps), { code: 'PTRP_BANK_OPERATION_CONFLICT' });

    // A liquidação que materializa o encerramento do ciclo não pode ser estornada separadamente.
    const lockedMovementRef = hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('timeBankMovements').doc('locked-payroll');
    await lockedMovementRef.set({ id: lockedMovementRef.id, uid: userId, date: '2026-08-31', competence, status: 'active', kind: 'payroll', minutes: 30,
      reason: 'Liquidação do ciclo.', createdAt: '2026-10-17T12:00:00.000Z', createdBy: closer.decoded.uid,
      settlementCycle: { start: '2026-08-01', end: '2026-08-31' }, line: { nature: 'bank_credit', minutes: 30, reason: 'payroll_settlement' } });
    await assert.rejects(reverseBankMovement(closer, { action: 'reverse', employeeUid: userId, date: '2026-08-31', movementId: lockedMovementRef.id,
      reason: 'Tentativa isolada.' }, bankDeps), { code: 'PTRP_BANK_SETTLEMENT_REVERSAL_FORBIDDEN' });

    // Operador limitado a outra unidade não consegue consultar nem movimentar o banco da pessoa.
    const foreignCloser = actor(`${prefix}-foreign`, closerPermissions, { unitIds: [`${prefix}-foreign-unit`] });
    await assert.rejects(readBankStatement(foreignCloser, { employeeUid: userId, date: '2026-08-20' }, bankDeps), { code: 'PTRP_BANK_SUBJECT_FORBIDDEN' });
    await assert.rejects(readMirrorStatus(foreignCloser, competence, userId, mirrorDeps), { code: 'PTRP_MIRROR_SUBJECT_NOT_FOUND' });
  } finally {
    await Promise.all([absenceRef.delete(), shiftSwapRef.delete()]);
  }
});


test('folha distingue lote parcial, falha persistida, repetição individual e mudança de versão', async () => {
  const workspaceId = 'payroll-' + randomUUID();
  const competence = '2025-02';
  const actor = { decoded: { uid: 'dp' }, workspace_id: workspaceId, userDoc: {}, permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2025-03-15T12:00:00Z') };
  const ref = hrDbAdmin.collection(CLOSURES).doc(workspaceId + '_' + competence);
  const team = ref.collection('versions').doc('1').collection('people');
  const ids = ['ana', 'bia'].map((suffix) => workspaceId + '-' + suffix);
  const users = ids.map((uid) => dbAdmin.collection('users').doc(uid));
  const retry = (uid, extra = {}) => retryPayrollCalculation(actor, { action: 'retry_calculation', competence, employeeUid: uid, expectedVersion: 1 }, { ...deps, ...extra });
  const read = () => readPayrollReadiness(actor, competence, deps);
  const policyRef = dbAdmin.collection('dp_overtimePolicies').doc(workspaceId);
  const priorRef = hrDbAdmin.collection(CLOSURES).doc(workspaceId + '_2025-01');
  try {
    await ref.set({ workspaceId, competence, status: 'closed', version: 1, peopleCount: 2 });
    await Promise.all(ids.map(async (uid, index) => {
      await users[index].set({ unitIds: ['A'] });
      await team.doc(uid).set({ uid, name: uid, absences: [], adjustments: [], shiftSwaps: [] });
    }));
    assert.deepEqual((await read()).people.map((person) => person.status), ['missing', 'missing']);
    const first = await retry(ids[0]);
    const partial = await generateBankClosedCompetence(actor, competence, 1, { ...deps, now() { throw new Error('segredo de diagnóstico'); } });
    assert.equal(partial.generated, 1);
    const failed = await read();
    assert.equal(failed.ready, false);
    assert.deepEqual(failed.people.map((person) => person.status), ['ready', 'failed']);
    assert.doesNotMatch(failed.people[1].reason, /segredo/);
    await assert.rejects(retry('outside'), { code: 'PTRP_BANK_SUBJECT_INVALID' });
    await retry(ids[1]);
    assert.equal((await read()).ready, true);
    assert.equal((await retry(ids[0])).generatedAt, first.generatedAt);
    await team.doc(ids[0]).update({ breakReviewDates: ['2025-02-12'] });
    assert.equal((await read()).ready, false);
    assert.match((await read()).people[0].reason, /intervalo de 12\/02/);
    await team.doc(ids[0]).update({ breakReviewDates: [] });
    const monthRef = ref.collection('versions').doc('1').collection('timeBank').doc(ids[0]);
    const day = { date: '2025-02-01', kind: 'workday', issues: [], workedMinutes: 60, nightMinutes: 0, absences: [],
      lines: [{ categoryId: 'extra', nature: 'bank_credit', reason: 'worked_more', minutes: 60 }],
      policy: { id: workspaceId, version: 1, weeklyOvertimeLimitMinutes: 80 } };
    await monthRef.update({ days: [day] });
    await priorRef.set({ workspaceId, competence: '2025-01', status: 'open', version: 1, peopleCount: 1 });
    assert.match((await read()).people[0].reason, /mês anterior/);
    await priorRef.update({ status: 'closed' });
    const priorVersion = priorRef.collection('versions').doc('1');
    await priorVersion.collection('people').doc(ids[0]).set({ uid: ids[0] });
    await priorVersion.collection('timeBank').doc(ids[0]).set({ ...first, competence: '2025-01', days: [{ ...day, date: '2025-01-31' }] });
    assert.equal((await read()).people[0].status, 'review');
    await monthRef.update({ days: [{ ...day, date: '2025-02-05' }] });
    await policyRef.set({ name: 'Teste', lineageId: workspaceId, version: 1, status: 'published', validFrom: '2025-02-01',
      applicability: { scope: { kind: 'company' }, collaboratorIds: [ids[0]] }, categories: [], timeBank: {
        enabled: true, expirationDays: 5, expiredBalanceDestination: 'review', cycle: { unit: 'month', length: 1, anchorDate: '2025-02-01', residualDestination: 'review' } } });
    assert.match((await read()).people[0].reason, /vencido/);
    const viewer = { ...actor, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['B'] }, isDefaultAdmin: false };
    assert.deepEqual((await readPayrollReadiness(viewer, competence, deps)).people, []);
    await assert.rejects(retryPayrollCalculation(viewer, { action: 'retry_calculation', employeeUid: ids[1], competence, expectedVersion: 1 }, deps), { code: 'PTRP_BANK_SUBJECT_FORBIDDEN' });
    await ref.update({ status: 'open' });
    assert.equal((await read()).ready, false);
    await ref.update({ status: 'closed', version: 2 });
    const nextTeam = ref.collection('versions').doc('2').collection('people');
    await Promise.all(ids.map((uid) => nextTeam.doc(uid).set({ uid })));
    assert.deepEqual((await read()).people.map((person) => person.status), ['missing', 'missing']);
    await assert.rejects(retry(ids[0]), { code: 'PTRP_CLOSURE_VERSION_CONFLICT' });
  } finally {
    await Promise.all([hrDbAdmin.recursiveDelete(ref), hrDbAdmin.recursiveDelete(priorRef), policyRef.delete()]);
    await Promise.all(users.map((user) => user.delete()));
  }
});

test('devolução exige titular, revisão, versão e conclusão antes de fechar', async () => {
  const { actOnDayCorrection, listDayCorrections, assertNoPendingDayCorrections } =
    await import('../../src/features/dp/time-adjustments/day-corrections.server.ts');
  const workspaceId = 'return-' + randomUUID();
  const uid = workspaceId + '-person';
  const workDate = '2025-02-10';
  const actor = { decoded: { uid: 'dp' }, workspace_id: workspaceId, userDoc: {}, permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true };
  const owner = { ...actor, decoded: { uid }, isDefaultAdmin: false };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2025-03-15T12:00:00Z') };
  const userRef = dbAdmin.collection('users').doc(uid);
  await setupTimeCoverage(workspaceId, 'A', [actor.decoded.uid]);
  const closure = hrDbAdmin.collection(CLOSURES).doc(workspaceId + '_2025-02');
  const check = () => hrDbAdmin.runTransaction((tx) => assertNoPendingDayCorrections(hrDbAdmin, tx, workspaceId, '2025-02'));
  let id;
  try {
    await userRef.set({ unitIds: ['A', 'B'] });
    const limited = { ...actor, isDefaultAdmin: false, userDoc: { unitIds: ['A'] } };
    const request = { action: 'request', employeeUid: uid, workDate, reason: 'Confira as batidas deste dia.' };
    await assert.rejects(actOnDayCorrection(limited, request, deps));
    await userRef.set({ unitIds: ['A'] });
    await assert.rejects(actOnDayCorrection(actor, request, { ...deps, now: () => new Date('2025-02-11T00:30:00Z') }));
    const results = await Promise.all([actOnDayCorrection(actor, request, deps), actOnDayCorrection(actor, request, deps)]);
    id = results[0].id;
    assert.equal(results[0].version, results[1].version);
    assert.equal((await listDayCorrections(owner, '2025-02', undefined, deps)).items.length, 1);
    await assert.rejects(check());
    await assert.rejects(actOnDayCorrection(actor, { action: 'respond', id, expectedVersion: 1, reason: 'Resposta indevida do revisor.' }, deps));
    await actOnDayCorrection(owner, { action: 'respond', id, expectedVersion: 1, reason: 'Esqueci de registrar a saída.' }, deps);
    await assert.rejects(actOnDayCorrection(actor, { action: 'accept', id, expectedVersion: 1, reason: 'Conferência com versão antiga.' }, deps));
    await assert.rejects(check());
    await actOnDayCorrection(actor, { action: 'return', id, expectedVersion: 2, reason: 'Envie o pedido com o horário correto.' }, deps);
    await assert.rejects(check());
    await actOnDayCorrection(owner, { action: 'respond', id, expectedVersion: 3, reason: 'O dia foi conferido junto ao RH.' }, deps);
    await actOnDayCorrection(actor, { action: 'accept', id, expectedVersion: 4, reason: 'Conferência concluída com as evidências.' }, deps);
    await check();
    await hrDbAdmin.collection('ptrp_dayCorrections').doc(id).update({ status: 'responded', version: 100,
      history: Array.from({ length: 100 }, () => ({ action: 'respond', actorUid: uid, reason: 'Histórico anterior de conferência.', at: '2025-03-01T12:00:00Z', adjustmentId: null })) });
    await actOnDayCorrection(actor, { action: 'return', id, expectedVersion: 100, reason: 'Envie novamente a informação correta.' }, deps);
    await actOnDayCorrection(owner, { action: 'respond', id, expectedVersion: 101, reason: 'Resposta conferida com o responsável.' }, deps);
    await actOnDayCorrection(actor, { action: 'accept', id, expectedVersion: 102, reason: 'Conferência final encerrada pelo RH.' }, deps);
    await check();
    assert.equal((await hrDbAdmin.collection('ptrp_dayCorrectionEvents').doc(id + '_103').get()).get('action'), 'accept');
    await actOnDayCorrection(actor, { ...request, reason: 'Confirme novamente as informações do dia.' }, deps);
    await assert.rejects(check());
    await userRef.update({ unitIds: [], isActive: false });
    assert.equal((await listDayCorrections(actor, '2025-02', uid, deps)).items.length, 1);
    await actOnDayCorrection(actor, { action: 'cancel', id, expectedVersion: 104, reason: 'Devolução retirada pelo RH após conferência.' }, deps);
    await check();
    await closure.set({ status: 'closed' });
    await assert.rejects(actOnDayCorrection(actor, { ...request, reason: 'Nova conferência depois do fechamento.' }, deps));
    assert.equal((await hrDbAdmin.collection('ptrp_dayCorrections').doc(id).get()).get('history').length, 100);
  } finally {
    await Promise.all([userRef.delete(), closure.delete(), ...(id ? [hrDbAdmin.collection('ptrp_dayCorrections').doc(id).delete()] : [])]);
  }
});

// The new display warning must not turn a legacy-valid day into a payroll dead end.
test('inactive rules preserve regular and extended coverage break treatment through closure and payroll without rewriting punches', async (t) => {
  const saved = [process.env.DP_TIME_POLICY_RULES_ENABLED, process.env.DP_TIME_REVIEW_ENABLED];
  delete process.env.DP_TIME_POLICY_RULES_ENABLED; delete process.env.DP_TIME_REVIEW_ENABLED;
  t.after(() => { ['DP_TIME_POLICY_RULES_ENABLED', 'DP_TIME_REVIEW_ENABLED'].forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
  }); });
  const { readPersonAlertSources } = await import('../../src/features/dp/time-adjustments/closure-alert-check.server.ts');
  const { buildMonthView } = await import('../../src/features/dp/rep-p/day-model.ts');
  const prefix = `break-rollout-${randomUUID().slice(0, 8)}`, workspaceId = `${prefix}-ws`, unitId = `${prefix}-unit`;
  const competence = '2026-08', workDate = `${competence}-12`, journeyId = `${prefix}-journey`, definitionId = `${prefix}-shift`;
  const people = [59, 50, 15].map(minutes => ({ uid: `${prefix}-${minutes}`, name: `Synthetic ${minutes}`, minutes, coverage: minutes === 15 }));
  const admin = { decoded: { uid: `${prefix}-admin` }, workspace_id: workspaceId, isDefaultAdmin: true,
    userDoc: { unitIds: [unitId] }, permissions: structuredClone(defaultAdminPermissions) };
  const clock = { async read() { return { instant: new Date('2026-10-17T12:00:00Z') }; } };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock, readRoster: async () => people };
  const bankDeps = { ...deps, now: () => new Date('2026-10-17T12:00:00Z') };
  await setupTimeCoverage(workspaceId, unitId, [admin.decoded.uid]);
  const schedule = dbAdmin.collection('dp_schedules').doc(prefix), receiptRefs = [];
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Synthetic unit', address: 'Synthetic street', cnpj: '14276603000125', timeZone: 'America/Fortaleza' }),
    dbAdmin.collection('dp_journeys').doc(journeyId).set({ lineageId: journeyId, version: 1, status: 'published', validFrom: '2026-01-01', cycleLengthDays: 7,
      days: [1, 2, 3, 4, 5, 6, 7].map(dayIndex => ({ dayIndex, plannedMinutes: 480, isRestDay: false })), toleranceMinutes: 5 }),
    dbAdmin.collection('dp_shiftDefinitions').doc(definitionId).set({ name: 'Synthetic regular shift', breakType: 'fixed', breakStart: '12:00', breakEnd: '13:00', expectedPunches: 4 }),
    dbAdmin.collection('dp_shiftDefinitions').doc(`${definitionId}-coverage`).set({ name: 'Synthetic coverage shift', breakType: 'fixed', breakStart: '12:00', breakEnd: '12:15', expectedPunches: 4 }),
    dbAdmin.collection('dp_overtimePolicies').doc(prefix).set({ lineageId: prefix, version: 1, status: 'published', name: 'Synthetic legacy policy',
      applicability: { scope: { kind: 'company' }, collaboratorIds: people.map(person => person.uid) }, validFrom: '2026-01-01', externalCoverageRule: 'origin',
      categories: [{ id: 'bank', name: 'Bank', trigger: 'workday', ratePercent: 50, destination: 'time_bank', bankCreditFactor: 1, requiresApproval: false }],
      timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review' } }),
    schedule.set({ year: 2026, month: 8, unitId, locked: true, createdAt: new Date('2026-07-20T00:00:00Z') }),
  ]);
  for (const person of people) {
    await dbAdmin.collection('users').doc(person.uid).set({ isActive: true, unitId, unitIds: [unitId] });
    await publishEmploymentReference(admin, { userId: person.uid, expectedRevision: 0, requestId: person.uid, periods: [{ validFrom: '2026-01-01',
      employmentRelationshipType: 'clt', employerUnitId: unitId, unitId, unitIds: [unitId], jobFunctionIds: [], sourceDocumentId: 'synthetic', sourceReason: 'Synthetic admission verified' }] });
    await schedule.collection('shifts').doc(person.uid).set({ scheduleId: schedule.id, date: workDate, unitId, userId: person.uid, type: 'work', startTime: '08:00', endTime: person.coverage ? '14:15' : '17:00',
      shiftDefinitionId: person.coverage ? `${definitionId}-coverage` : definitionId, journeyResolution: { journeyId, lineageId: journeyId, version: 1,
        ...(person.coverage ? { coverage: { applies: true, matchedBy: 'job_role', journeyId, journeyVersion: 1 } } : {}) } });
    for (const [index, time] of ['08:00', '12:00', `12:${person.minutes}`, person.coverage ? '15:15' : '17:00'].entries()) {
      const ref = hrDbAdmin.collection('repP_receipts').doc(`${person.uid}-${index}`); receiptRefs.push(ref);
      await ref.set({ workspaceId, employeeId: person.uid, recordedDate: workDate, status: 'issued',
        snapshot: { nsr: index + 1, markedAt: `${workDate}T${time}:00-0300`, executionUnitId: unitId },
        classification: { purpose: ['journey_start', 'break_start', 'break_end', 'journey_end'][index], status: 'confirmed', source: 'declared' } });
    }
    const sources = await readPersonAlertSources(deps, workspaceId, competence, person.uid);
    const day = buildMonthView({ month: competence, today: '9999-12-31', shifts: sources.schedule.shifts, markings: sources.markings, absences: [] }).find(day => day.date === workDate);
    assert.equal(day.breakMinutes, person.minutes); assert.equal(day.incidents.includes('short_break'), person.minutes !== 59, 'a tolerância de cinco minutos da jornada vale também na tela');
    if (person.coverage) { assert.equal(day.shift.coverage, true); assert.equal(day.workedMinutes, 420); assert.equal(day.expectedBreakMinutes, 60); }
  }
  const originals = await Promise.all(receiptRefs.map(async ref => (await ref.get()).data()));
  const preview = await previewClosureAlerts(admin, competence, deps);
  assert.deepEqual(new Set(preview.alerts.map(alert => alert.employeeUid)), new Set([people[1].uid, people[2].uid]), 'the legacy-critical day and extended coverage remain blocking');
  await assert.rejects(closeCompetence(admin, { competence, expectedVersion: 0 }, deps), { code: 'PTRP_CLOSURE_CRITICAL_ALERT' });
  for (const alert of preview.alerts) await justifyClosureAlert(admin, { action: 'justifyAlert', competence, expectedVersion: 0,
    employeeUid: alert.employeeUid, fingerprint: alert.fingerprint, ...(alert.requiresBreakDecision ? { breakMinutes: alert.employeeUid === people[1].uid ? 10 : 45 } : {}), reason: 'Synthetic DP reviewed the true short interval; punches preserved.' }, deps);
  await closeCompetence(admin, { competence, expectedVersion: 0 }, deps);
  const team = hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').doc('1').collection('people');
  assert.deepEqual((await team.doc(people[0].uid).get()).get('breakReviewDates') ?? [], []);
  assert.deepEqual((await team.doc(people[1].uid).get()).get('breakReviewDates'), [workDate]);
  assert.deepEqual((await team.doc(people[2].uid).get()).get('breakReviewDates'), [workDate]);
  for (const person of people) await generateBankMonth(admin, { action: 'generate', competence, expectedVersion: 1, employeeUid: person.uid }, bankDeps);
  const readiness = await readPayrollReadiness(admin, competence, bankDeps);
  assert.equal(readiness.people.find(person => person.uid === people[0].uid)?.status, 'ready', JSON.stringify(readiness));
  assert.equal(readiness.people.find(person => person.uid === people[1].uid)?.status, 'ready');
  assert.equal(readiness.people.find(person => person.uid === people[2].uid)?.status, 'ready');
  assert.deepEqual(await Promise.all(receiptRefs.map(async ref => (await ref.get()).data())), originals, 'closure and payroll keep all recorded punches intact');
});

test('hora extra por dia: grava, aplica na prévia, congela no fechamento e desatualiza quando o dia muda', async (t) => {
  const previous = process.env.DP_TIME_OVERTIME_DECISION_ENABLED;
  t.after(() => { if (previous === undefined) delete process.env.DP_TIME_OVERTIME_DECISION_ENABLED; else process.env.DP_TIME_OVERTIME_DECISION_ENABLED = previous; });
  process.env.DP_TIME_OVERTIME_DECISION_ENABLED = 'true';
  const { actOnOvertimeDecision, readOvertimeMonth } = await import('../../src/features/dp/time-bank/overtime-decision.server.ts');
  const { computeBankMonth } = await import('../../src/features/dp/time-bank/service.server.ts');
  const prefix = `overtime-${randomUUID().slice(0, 6)}`;
  const workspaceId = `${prefix}-ws`;
  const uid = `${prefix}-employee`;
  const unitId = `${prefix}-unit`;
  const competence = '2026-04';
  const tuesday = '2026-04-07';
  const sunday = '2026-04-12';
  const admin = { decoded: { uid: `${prefix}-admin` }, userDoc: { id: `${prefix}-admin`, unitIds: [unitId] }, profileId: null,
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  const guest = { ...admin, decoded: { uid: `${prefix}-guest` }, userDoc: { id: `${prefix}-guest`, unitIds: [unitId] }, permissions: structuredClone(defaultGuestPermissions), isDefaultAdmin: false };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2026-05-10T12:00:00.000Z'),
    clock: { async read() { return { instant: new Date('2026-05-10T12:00:00.000Z') }; } }, readRoster: async () => [{ uid, name: 'Maria', rosterReason: 'current' }] };
  const schedule = dbAdmin.collection('dp_schedules').doc(`${prefix}-schedule`);
  const journeyId = `${prefix}-journey`;
  await setupTimeCoverage(workspaceId, unitId, [admin.decoded.uid]);
  await Promise.all([
    dbAdmin.collection('users').doc(uid).set({ username: 'Maria', isActive: true, unitIds: [unitId] }),
    dbAdmin.collection('dp_journeys').doc(journeyId).set({ lineageId: journeyId, version: 1, status: 'published', validFrom: '2026-04-06', cycleLengthDays: 7,
      days: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) => ({ dayIndex, plannedMinutes: 240, isRestDay: false })), toleranceMinutes: 0 }),
    dbAdmin.collection('dp_overtimePolicies').doc(`${prefix}-policy`).set({ lineageId: `${prefix}-policy`, version: 1, status: 'published', name: 'Ensaio da extra',
      applicability: { scope: { kind: 'company' }, collaboratorIds: [uid] }, validFrom: '2026-01-01', externalCoverageRule: 'origin',
      categories: [{ id: 'he1', name: 'HE1', trigger: 'workday', ratePercent: 50, destination: 'payroll', requiresApproval: true },
        { id: 'domingo', name: 'Domingo', trigger: 'sunday', ratePercent: 100, destination: 'payroll', requiresApproval: false }],
      timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review' } }),
    schedule.set({ year: 2026, month: 4, unitId, locked: true, createdAt: new Date('2026-03-20T00:00:00Z') }),
  ]);
  await Promise.all([tuesday, sunday].map((date) => schedule.collection('shifts').doc(`${prefix}-${date}`).set({ scheduleId: schedule.id, unitId, userId: uid, type: 'work',
    date, startTime: '08:00', endTime: '12:00', journeyResolution: { journeyId, lineageId: journeyId, version: 1 } })));
  const punch = (id, date, time, nsr) => hrDbAdmin.collection('repP_receipts').doc(`${prefix}-${id}`).set({ workspaceId, employeeId: uid, recordedDate: date, status: 'issued',
    snapshot: { nsr, markedAt: `${date}T${time}:00-0300`, executionUnitId: unitId } });
  await Promise.all([punch('a', tuesday, '08:00', 1), punch('b', tuesday, '13:00', 2), punch('c', sunday, '08:00', 3), punch('d', sunday, '13:00', 4)]);

  const query = { competence, employeeUid: uid };
  const view = await readOvertimeMonth(admin, query, deps);
  assert.deepEqual(view.days.map((item) => [item.date, item.sourceMinutes, item.blockedReason, item.options.map((option) => `${option.destination}:${option.categoryId}`)]),
    [[tuesday, 60, null, ['payroll:he1', 'time_bank:he1']], [sunday, 60, null, ['payroll:domingo']]]);
  const request = (overrides = {}) => ({ action: 'decideOvertime', employeeUid: uid, date: tuesday, operationId: randomUUID(), expectedRevision: 0, sourceMinutes: 60,
    parts: [{ destination: 'payroll', categoryId: 'he1', minutes: 40 }, { destination: 'time_bank', categoryId: 'he1', minutes: 20 }], reason: 'Cobertura de colega', ...overrides });

  await assert.rejects(actOnOvertimeDecision(guest, request(), deps), { code: 'PTRP_CLOSURE_FORBIDDEN' });
  await assert.rejects(actOnOvertimeDecision({ ...admin, decoded: { uid } }, request(), deps), { code: 'PTRP_OVERTIME_DECISION_FORBIDDEN' }, 'ninguém define a própria extra');
  await assert.rejects(actOnOvertimeDecision(admin, request({ date: sunday, parts: [{ destination: 'payroll', categoryId: 'he1', minutes: 60 }] }), deps), { code: 'PTRP_OVERTIME_DECISION_INVALID' });
  await assert.rejects(actOnOvertimeDecision(admin, request({ parts: [{ destination: 'payroll', categoryId: 'he1', minutes: 59 }] }), deps), { code: 'PTRP_OVERTIME_DECISION_INVALID' });
  await assert.rejects(actOnOvertimeDecision(admin, request({ sourceMinutes: 61 }), deps), { code: 'PTRP_OVERTIME_DAY_CHANGED' });
  const pendingRef = hrDbAdmin.collection('ptrp_adjustmentRequests').doc(`${prefix}-pending`);
  await pendingRef.set({ id: pendingRef.id, workspaceId, employeeUid: uid, workDate: tuesday, status: 'in_review', kind: 'include', target: null,
    inclusion: { markedAt: `${tuesday}T12:00:00-0300`, executionUnitId: unitId }, acts: [], reason: 'Pedido sem decisão.', createdAt: '2026-04-08T12:00:00.000Z' });
  await assert.rejects(actOnOvertimeDecision(admin, request(), deps), { code: 'PTRP_OVERTIME_DAY_BLOCKED' });
  await pendingRef.delete();

  // Dia com batida de ensaio: a prévia a somaria e o fechamento não, então não há escolha.
  const { REP_P_PILOT_RECEIPT_TITLE } = await import('../../src/features/dp/rep-p/pilot-receipt.ts');
  const pilotId = `pilot_${createHash('sha256').update(prefix).digest('hex')}`;
  const pilotHash = createHash('sha256').update(pilotId).digest('hex');
  const pilotRef = hrDbAdmin.collection('repP_pilotMarkings').doc(pilotId);
  await pilotRef.set({ schemaVersion: 1, mode: 'pilot', workspaceId, employeeId: uid, receiptId: pilotId, markingId: pilotId, sequence: 1, nsr: 1,
    workDate: tuesday, recordedDate: tuesday, markedAt: `${tuesday}T13:10:00-0300`, executionUnitId: unitId, collectorId: '01', hash: pilotHash, status: 'issued',
    snapshot: { schemaVersion: 1, title: REP_P_PILOT_RECEIPT_TITLE, sequence: 1, markedAt: `${tuesday}T13:10:00-0300`, hash: pilotHash,
      employeeName: 'Maria', unitName: 'Unidade', workLocation: 'Unidade', collectorId: '01' } });
  assert.match((await readOvertimeMonth(admin, query, deps)).days.find((item) => item.date === tuesday).blockedReason, /batida de ensaio/);
  await assert.rejects(actOnOvertimeDecision(admin, request(), deps), { code: 'PTRP_OVERTIME_DAY_BLOCKED' });
  await pilotRef.delete();

  // Quem só reabre e não acessa a unidade do dia não vê a hora extra dele.
  const otherUnit = { ...guest, userDoc: { id: guest.userDoc.id, unitIds: [`${prefix}-other-unit`] },
    permissions: (() => { const value = structuredClone(defaultGuestPermissions); value.dp.timeClosure = { close: false, reopen: true }; return value; })() };
  await assert.rejects(readOvertimeMonth(otherUnit, query, deps), { code: 'PTRP_OVERTIME_SUBJECT_FORBIDDEN' });

  // Extra que pede aprovação sem destino escolhido impede fechar o mês.
  await assert.rejects(closeCompetence(admin, { competence, expectedVersion: 0 }, deps), { code: 'PTRP_CLOSURE_OVERTIME_UNDECIDED' });

  const first = request();
  assert.equal((await actOnOvertimeDecision(admin, first, deps)).revision, 1);
  assert.equal((await actOnOvertimeDecision(admin, first, deps)).revision, 1, 'o mesmo envio não grava duas vezes');
  await assert.rejects(actOnOvertimeDecision(admin, { ...first, reason: 'Fechamento do caixa' }, deps), { code: 'PTRP_OVERTIME_OPERATION_CONFLICT' });
  await assert.rejects(actOnOvertimeDecision(admin, request(), deps), { code: 'PTRP_OVERTIME_REVISION_CONFLICT' });
  const stored = (await hrDbAdmin.collection('dp_timeOvertimeDecisions').where('employeeUid', '==', uid).get()).docs;
  assert.equal(stored.length, 1);
  assert.deepEqual([stored[0].get('actorUids'), stored[0].get('unitIds'), stored[0].get(`days.${tuesday}.decidedBy`)], [[admin.decoded.uid], [unitId], admin.decoded.uid]);
  assert.equal((await hrDbAdmin.collection('dp_timeOvertimeDecisions').where('actorUids', 'array-contains', admin.decoded.uid).where('workspaceId', '==', workspaceId).get()).size, 1);

  const summary = (record) => record.days.filter((item) => item.lines.length).map((item) => [item.date, item.lines.map((line) => `${line.nature}:${line.minutes}:${line.reason}`)]);
  const decided = [[tuesday, ['payroll_overtime:40:worked_more', 'bank_credit:20:worked_more']], [sunday, ['payroll_overtime:60:worked_more']]];
  const preview = () => computeBankMonth(deps, workspaceId, competence, null, uid);
  assert.deepEqual(summary(await preview()), decided);
  process.env.DP_TIME_OVERTIME_DECISION_ENABLED = 'false';
  assert.deepEqual(summary(await preview())[0], [tuesday, ['review:60:pending_approval']], 'desligada, a prévia ignora a escolha');
  await assert.rejects(actOnOvertimeDecision(admin, request({ expectedRevision: 1 }), deps), { code: 'PTRP_OVERTIME_DECISION_PENDING' });
  assert.deepEqual((await readOvertimeMonth(admin, query, deps)).days, []);
  process.env.DP_TIME_OVERTIME_DECISION_ENABLED = 'true';

  await closeCompetence(admin, { competence, expectedVersion: 0 }, deps);
  const versionRef = hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').doc('1');
  assert.equal((await versionRef.collection('people').doc(uid).get()).get(`overtimeDecisions.${tuesday}.sourceMinutes`), 60);
  assert.equal((await readCompetenceClosure(admin, competence, deps)).people[0].overtimeDecisions, undefined, 'a tela do mês fechado não recebe motivo nem autor');
  assert.equal((await actOnOvertimeDecision(admin, first, deps)).revision, 1, 'a repetição continua respondendo depois do fechamento');
  await assert.rejects(actOnOvertimeDecision(admin, request({ expectedRevision: 1 }), deps), { code: 'PTRP_OVERTIME_CLOSED' });
  assert.equal((await readOvertimeMonth(admin, query, deps)).closed, true);
  // A apuração oficial usa a versão congelada, mesmo com a chave desligada depois ou o documento vivo alterado.
  await stored[0].ref.update({ days: {} });
  process.env.DP_TIME_OVERTIME_DECISION_ENABLED = 'false';
  assert.deepEqual(summary(await generateBankMonth(admin, { action: 'generate', competence, expectedVersion: 1, employeeUid: uid }, deps)), decided);
  process.env.DP_TIME_OVERTIME_DECISION_ENABLED = 'true';
  await stored[0].ref.update({ days: stored[0].get('days') });

  await reopenCompetence(admin, competence, { action: 'reopen', expectedVersion: 1, reason: 'Saída corrigida depois do fechamento.' }, deps);
  await punch('b', tuesday, '13:30', 2);
  assert.deepEqual(summary(await preview())[0], [tuesday, ['review:90:decision_outdated']]);
  assert.equal((await readOvertimeMonth(admin, query, deps)).days[0].outdated, 'O tempo extra do dia mudou.');
  assert.equal((await actOnOvertimeDecision(admin, { action: 'revokeOvertime', employeeUid: uid, date: tuesday, operationId: randomUUID(), expectedRevision: 1 }, deps)).revision, 2);
  assert.deepEqual(summary(await preview())[0], [tuesday, ['review:90:pending_approval']]);
  assert.deepEqual((await stored[0].ref.get()).get('history').map((act) => act.action), ['decided', 'revoked']);

  // Etapa 2: a revisão mostra os lançamentos; confirmar nasce desligado.
  const { actOnBankReview } = await import('../../src/features/dp/time-bank/overtime-decision.server.ts');
  const previousReview = process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED;
  t.after(() => { if (previousReview === undefined) delete process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED; else process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED = previousReview; });
  delete process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED;
  const reviewOf = async () => (await readOvertimeMonth(admin, query, deps)).review;
  const off = await reviewOf();
  assert.deepEqual(off.lines.map((item) => `${item.date}:${item.line.nature}:${item.line.minutes}:${item.line.reason}`),
    [`${tuesday}:review:90:pending_approval`, `${sunday}:payroll_overtime:60:worked_more`]);
  const choose = [`Escolha folha ou banco para a hora extra de ${tuesday.slice(8, 10)}/${tuesday.slice(5, 7)}.`];
  assert.deepEqual([off.confirmEnabled, off.undecided, off.openMinutes, off.confirmBlockers, off.confirmation, off.policies.map((item) => item.name)],
    [false, [{ date: tuesday, minutes: 90, destinations: ['payroll', 'time_bank'] }], 90, choose, null, ['Ensaio da extra']]);
  // Quem não acessa a unidade de um dos dias não recebe o dia, o carimbo, a confirmação nem totais calculados com ele.
  const restricted = { ...guest, userDoc: { id: guest.userDoc.id, unitIds: [unitId] },
    permissions: (() => { const value = structuredClone(defaultGuestPermissions); value.dp.timeClosure = { close: true, reopen: false }; value.dp.requests.review = true; return value; })() };
  await punch('d', sunday, '13:00', 4);
  await hrDbAdmin.collection('repP_receipts').doc(`${prefix}-d`).update({ 'snapshot.executionUnitId': `${prefix}-other-unit` });
  const partial = (await readOvertimeMonth(restricted, query, deps)).review;
  assert.deepEqual(partial.lines.map((item) => item.date), [tuesday]);
  assert.deepEqual([partial.fingerprint, partial.confirmation, partial.undecided, partial.openMinutes, partial.confirmBlockers],
    ['', null, [], 0, ['Há dias de unidades que você não acessa.']]);
  process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED = 'true';
  await assert.rejects(actOnBankReview(restricted, { action: 'confirmBankReview', employeeUid: uid, competence, operationId: randomUUID(), expectedRevision: 2, fingerprint: off.fingerprint }, deps),
    { code: 'PTRP_BANK_REVIEW_FORBIDDEN' });
  delete process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED;
  await punch('d', sunday, '13:00', 4);
  const confirm = (overrides = {}) => ({ action: 'confirmBankReview', employeeUid: uid, competence, operationId: randomUUID(), expectedRevision: 2, fingerprint: off.fingerprint, ...overrides });
  await assert.rejects(actOnBankReview(admin, confirm(), deps), { code: 'PTRP_BANK_REVIEW_PENDING' });
  process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED = 'true';
  await assert.rejects(actOnBankReview(guest, confirm(), deps), { code: 'PTRP_CLOSURE_FORBIDDEN' });
  await assert.rejects(actOnBankReview({ ...admin, decoded: { uid } }, confirm(), deps), { code: 'PTRP_BANK_REVIEW_FORBIDDEN' });
  await assert.rejects(actOnBankReview(admin, confirm({ fingerprint: 'f'.repeat(64) }), deps), { code: 'PTRP_BANK_REVIEW_CHANGED' });
  await assert.rejects(actOnBankReview(admin, confirm(), { ...deps, now: () => new Date('2026-04-20T12:00:00.000Z') }), { code: 'PTRP_BANK_REVIEW_BLOCKED' }, 'mês em andamento');
  await assert.rejects(actOnBankReview(admin, confirm(), deps), { code: 'PTRP_BANK_REVIEW_BLOCKED' }, 'confirmar não escolhe o destino');
  const batch = { action: 'decideOvertimeBatch', employeeUid: uid, competence, operationId: randomUUID(), expectedRevision: 2, destination: 'payroll', reason: 'Cobertura de colega' };
  assert.deepEqual(await actOnBankReview(admin, batch, deps), { revision: 3, approved: 1 });
  assert.deepEqual(await actOnBankReview(admin, batch, deps), { revision: 3, approved: 1 }, 'repetição não grava duas vezes');
  const act = (await stored[0].ref.get()).get('history').at(-1);
  assert.deepEqual([act.action, act.approved.length, act.approved[0].decidedBy], ['decided', 1, admin.decoded.uid]);
  const confirmed = confirm({ expectedRevision: 3, fingerprint: (await reviewOf()).fingerprint });
  assert.deepEqual(await actOnBankReview(admin, confirmed, deps), { revision: 4, approved: 0 });
  const done = await reviewOf();
  assert.deepEqual(done.lines.map((item) => `${item.line.nature}:${item.line.minutes}`), ['payroll_overtime:90', 'payroll_overtime:60']);
  assert.deepEqual([done.confirmation.current, done.confirmation.by, done.undecided], [true, admin.decoded.uid, []]);
  // Mudar uma escolha deixa a confirmação desatualizada; reabrir a retira e mantém as escolhas.
  await actOnOvertimeDecision(admin, request({ expectedRevision: 4, sourceMinutes: 90, parts: [{ destination: 'time_bank', categoryId: 'he1', minutes: 90 }] }), deps);
  assert.equal((await reviewOf()).confirmation.current, false);
  const back = (await readOvertimeMonth(admin, query, deps)).days.find((item) => item.date === tuesday);
  assert.deepEqual(back.previous.parts, [{ destination: 'payroll', categoryId: 'he1', minutes: 90 }], 'volta à aprovada na confirmação');
  const beforeConfirm = (await readOvertimeMonth(admin, query, deps)).days.find((item) => item.date === tuesday);
  assert.equal(beforeConfirm.previous.parts.length, 1, 'a escolha removida antes não é oferecida de novo');
  assert.equal(beforeConfirm.previous.parts[0].minutes, 90);
  assert.equal((await reviewOf()).nightMinutes, 0);
  assert.equal((await actOnBankReview(admin, { action: 'reopenBankReview', employeeUid: uid, competence, operationId: randomUUID(), expectedRevision: 5 }, deps)).revision, 6);
  const reopenedReview = await reviewOf();
  assert.deepEqual([reopenedReview.confirmation, reopenedReview.lines[0].line.nature], [null, 'bank_credit']);
});

test('participação no ponto: o fechamento leva só quem participa, e faltas e pedidos de fora não travam', async (t) => {
  const previous = process.env.DP_TIME_PARTICIPANTS;
  t.after(() => { if (previous === undefined) delete process.env.DP_TIME_PARTICIPANTS; else process.env.DP_TIME_PARTICIPANTS = previous; });
  const prefix = `team-${randomUUID().slice(0, 6)}`;
  const workspaceId = `${prefix}-ws`; const inside = `${prefix}-inside`; const outside = `${prefix}-outside`;
  const competence = '2026-03';
  const clock = { async read() { return { instant: new Date('2026-05-10T12:00:00.000Z') }; } };
  const admin = { decoded: { uid: `${prefix}-admin` }, userDoc: { id: `${prefix}-admin`, unitIds: [] }, profileId: null,
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock,
    readRoster: async () => [inside, outside].map((uid) => ({ uid, name: uid, rosterReason: 'registered' })) };
  await setupTimeCoverage(workspaceId, `${prefix}-unit`, [admin.decoded.uid]);
  await Promise.all([
    dbAdmin.collection('users').doc(inside).set({ isActive: true, unitIds: [`${prefix}-unit`] }),
    dbAdmin.collection('users').doc(outside).set({ isActive: true, unitIds: [`${prefix}-unit`] }),
    hrDbAdmin.collection('ptrp_automaticAbsences').doc(`${prefix}-old`).set({ id: `${prefix}-old`, workspaceId, employeeUid: outside, employeeName: 'Fora', workDate: '2026-03-05',
      status: 'active', scheduleSyncStatus: 'review_required', createdAt: '2026-03-06T12:00:00.000Z' }),
    hrDbAdmin.collection('ptrp_adjustmentRequests').doc(`${prefix}-request`).set({ id: `${prefix}-request`, workspaceId, employeeUid: outside, employeeName: 'Fora', workDate: '2026-03-06',
      status: 'in_review', kind: 'include', target: null, inclusion: { markedAt: '2026-03-06T08:00:00-0300', executionUnitId: 'u' }, acts: [], reason: 'Pedido de quem está fora.', createdAt: '2026-03-07T12:00:00.000Z' }),
    hrDbAdmin.collection('ptrp_markingClassificationRequests').doc(`${prefix}-classification`).set({ workspaceId, employeeId: outside, status: 'in_review', workDate: '2026-03-06' }),
  ]);
  delete process.env.DP_TIME_PARTICIPANTS;
  const everyone = await readCompetenceClosure(admin, competence, deps);
  assert.deepEqual(everyone.people.map((person) => person.uid).sort(), [inside, outside].sort());
  await assert.rejects(closeCompetence(admin, { competence, expectedVersion: 0 }, deps), { code: 'PTRP_AUTOMATIC_ABSENCE_SCHEDULE_PENDING' });
  process.env.DP_TIME_PARTICIPANTS = 'someone-else@2026-04-01';
  await assert.rejects(closeCompetence(admin, { competence, expectedVersion: 0 }, deps), { code: 'PTRP_CLOSURE_NO_PARTICIPANTS' });
  process.env.DP_TIME_PARTICIPANTS = `${inside}@2026-03-01`;
  const team = await readCompetenceClosure(admin, competence, deps);
  assert.deepEqual([team.people.map((person) => person.uid), team.pending], [[inside], { adjustments: 0, absences: 0, shiftSwaps: 0 }]);
  const record = await closeCompetence(admin, { competence, expectedVersion: 0 }, deps);
  assert.equal(record.peopleCount, 1);
  assert.deepEqual(record.participation, { rule: `${inside}@2026-03-01`, excludedCount: 1 }, 'a versão registra a restrição da equipe');
  assert.equal((await hrDbAdmin.collection('ptrp_automaticAbsences').doc(`${prefix}-old`).get()).get('scheduleSyncStatus'), 'review_required');
  // Com a equipe restrita, ninguém de fora ganha apuração na versão fechada (o AEJ para aqui em vez de sair sem os pedidos).
  const bankDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2026-05-10T12:00:00.000Z') };
  await dbAdmin.collection('users').doc(outside).set({ isActive: true });
  await assert.rejects(generateBankMonth(admin, { action: 'generate', competence, expectedVersion: 1, employeeUid: outside }, bankDeps), { code: 'PTRP_BANK_OUTSIDE_CLOSURE_TEAM' });
  assert.equal((await hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').doc('1').collection('timeBank').doc(outside).get()).exists, false);
});

test('conferências do DP: mês e aviso são só registro; o abono paga a falta automática, congela na versão e trava no mês fechado', async () => {
  const { actOnClosureMark, readClosureMarks } = await import('../../src/features/dp/time-adjustments/closure-marks.server.ts');
  const { computeBankMonth } = await import('../../src/features/dp/time-bank/service.server.ts');
  const prefix = `marks-${randomUUID().slice(0, 6)}`;
  const workspaceId = `${prefix}-ws`; const uid = `${prefix}-employee`; const unitId = `${prefix}-unit`;
  const competence = '2026-04'; const absent = '2026-04-07'; const other = '2026-04-08';
  const admin = { decoded: { uid: `${prefix}-admin` }, userDoc: { id: `${prefix}-admin`, unitIds: [unitId] }, profileId: null,
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  const guest = { ...admin, decoded: { uid: `${prefix}-guest` }, userDoc: { id: `${prefix}-guest`, unitIds: [unitId] }, permissions: structuredClone(defaultGuestPermissions), isDefaultAdmin: false };
  const onlyCloser = { ...guest, decoded: { uid: `${prefix}-closer` }, permissions: (() => { const value = structuredClone(defaultGuestPermissions); value.dp.timeClosure = { close: true, reopen: false }; return value; })() };
  const outsider = { ...onlyCloser, userDoc: { id: `${prefix}-closer`, unitIds: [`${prefix}-other-unit`] } };
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2026-05-10T12:00:00.000Z'),
    clock: { async read() { return { instant: new Date('2026-05-10T12:00:00.000Z') }; } }, readRoster: async () => [{ uid, name: 'Maria', rosterReason: 'current' }] };
  const schedule = dbAdmin.collection('dp_schedules').doc(`${prefix}-schedule`);
  const journeyId = `${prefix}-journey`;
  await setupTimeCoverage(workspaceId, unitId, [admin.decoded.uid, onlyCloser.decoded.uid]);
  await Promise.all([
    dbAdmin.collection('users').doc(uid).set({ username: 'Maria', isActive: true, unitIds: [unitId] }),
    dbAdmin.collection('dp_journeys').doc(journeyId).set({ lineageId: journeyId, version: 1, status: 'published', validFrom: '2026-04-06', cycleLengthDays: 7,
      days: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) => ({ dayIndex, plannedMinutes: 240, isRestDay: false })), toleranceMinutes: 0 }),
    dbAdmin.collection('dp_overtimePolicies').doc(`${prefix}-policy`).set({ lineageId: `${prefix}-policy`, version: 1, status: 'published', name: 'Ensaio do abono',
      applicability: { scope: { kind: 'company' }, collaboratorIds: [uid] }, validFrom: '2026-01-01', externalCoverageRule: 'origin',
      categories: [{ id: 'he1', name: 'HE1', trigger: 'workday', ratePercent: 50, destination: 'payroll', requiresApproval: true }],
      timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review' } }),
    schedule.set({ year: 2026, month: 4, unitId, locked: true, createdAt: new Date('2026-03-20T00:00:00Z') }),
    hrDbAdmin.collection('ptrp_automaticAbsences').doc(`${prefix}-absence`).set({ id: `${prefix}-absence`, workspaceId, employeeUid: uid, employeeName: 'Maria', workDate: absent,
      status: 'active', scheduleSyncStatus: 'synced', effect: 'unexcused_absence', createdAt: '2026-04-08T12:00:00.000Z' }),
  ]);
  await schedule.collection('shifts').doc(`${prefix}-${absent}`).set({ scheduleId: schedule.id, unitId, userId: uid, type: 'work',
    date: absent, startTime: '08:00', endTime: '12:00', journeyResolution: { journeyId, lineageId: journeyId, version: 1 } });
  const bankDay = async () => {
    const day = (await computeBankMonth(deps, workspaceId, competence, null, uid)).days.find((item) => item.date === absent);
    return [day.unjustifiedAbsence, day.lines.filter((line) => line.nature === 'payroll_discount').length, day.abonoMinutes];
  };
  assert.deepEqual(await bankDay(), [true, 1, 0], 'sem abono a falta desconta');

  const target = { employeeUid: uid, checked: true };
  const abono = (overrides = {}) => ({ action: 'markAbono', date: absent, reason: 'Falha do equipamento comprovada pela liderança.', operationId: randomUUID(), expectedRevision: 0, ...target, ...overrides });
  await assert.rejects(actOnClosureMark(guest, abono(), deps), { code: 'PTRP_CLOSURE_FORBIDDEN' });
  await assert.rejects(actOnClosureMark(onlyCloser, abono(), deps), { code: 'PTRP_MARK_FORBIDDEN' }, 'abonar exige também analisar ajustes');
  await assert.rejects(actOnClosureMark({ ...admin, decoded: { uid } }, abono(), deps), { code: 'PTRP_MARK_FORBIDDEN' }, 'ninguém abona a própria falta');
  await assert.rejects(readClosureMarks(outsider, { competence, employeeUid: uid }, deps), { code: 'PTRP_MARK_SUBJECT_FORBIDDEN' });
  await assert.rejects(actOnClosureMark(outsider, { action: 'markMonth', competence, operationId: randomUUID(), expectedRevision: 0, ...target }, deps), { code: 'PTRP_MARK_SUBJECT_FORBIDDEN' });
  await assert.rejects(actOnClosureMark(admin, abono({ date: other }), deps), { code: 'PTRP_ABONO_NO_ABSENCE' });
  await assert.rejects(actOnClosureMark(admin, { action: 'markMonth', competence: '2026-05', operationId: randomUUID(), expectedRevision: 0, ...target }, deps), { code: 'PTRP_MARK_MONTH_OPEN' });
  await assert.rejects(actOnClosureMark(admin, { action: 'markWarning', date: '2026-05-10', incidents: ['late_exit'], operationId: randomUUID(), expectedRevision: 0, ...target }, deps), { code: 'PTRP_MARK_DAY_OPEN' });

  const month = { action: 'markMonth', competence, operationId: randomUUID(), expectedRevision: 0, ...target };
  assert.equal((await actOnClosureMark(onlyCloser, month, deps)).revision, 1);
  assert.equal((await actOnClosureMark(onlyCloser, month, deps)).revision, 1, 'o mesmo envio não grava duas vezes');
  await assert.rejects(actOnClosureMark(onlyCloser, { ...month, checked: false }, deps), { code: 'PTRP_MARK_OPERATION_CONFLICT' });
  await assert.rejects(actOnClosureMark(admin, abono(), deps), { code: 'PTRP_MARK_REVISION_CONFLICT' });
  await actOnClosureMark(admin, { action: 'markWarning', date: other, incidents: ['late_exit'], operationId: randomUUID(), expectedRevision: 1, ...target }, deps);
  assert.deepEqual(await bankDay(), [true, 1, 0], 'mês e aviso conferidos não mudam o cálculo');
  await assert.rejects(actOnClosureMark(admin, abono({ expectedRevision: 2 }), deps), { code: 'PTRP_ABONO_USE_ABSENCES' });
  const { closureMarksRef } = await import('../../src/features/dp/time-adjustments/closure-marks-store.server.ts');
  const legacyMark = { by: admin.decoded.uid, at: deps.now().toISOString(), reason: abono().reason };
  const seedLegacy = (revision) => closureMarksRef(hrDbAdmin, workspaceId, competence, uid)
    .update({ abonos: { [absent]: legacyMark }, confirmedAbsences: {}, revision });
  await seedLegacy(3);
  assert.deepEqual(await bankDay(), [false, 0, 240], 'abonada: dia pago, sem desconto');
  const declared = (await readCompetenceClosure(admin, competence, deps)).people.find((person) => person.uid === uid).absences;
  assert.deepEqual(declared.map((item) => [item.effect, item.typeName, item.automatic, item.decidedBy]), [['excused_absence', 'Falta automática abonada', true, admin.decoded.uid]]);
  await actOnClosureMark(admin, abono({ expectedRevision: 3, checked: false, reason: undefined }), deps);
  assert.deepEqual(await bankDay(), [true, 1, 0], 'voltar a descontar');
  const confirm = { action: 'confirmAbsence', date: absent, operationId: randomUUID(), expectedRevision: 4, ...target };
  await assert.rejects(actOnClosureMark(onlyCloser, confirm, deps), { code: 'PTRP_MARK_FORBIDDEN' });
  await actOnClosureMark(admin, confirm, deps);
  await actOnClosureMark(admin, confirm, deps);
  assert.deepEqual(await bankDay(), [true, 1, 0], 'uma confirmação mantém um único desconto');
  const confirmed = (await readCompetenceClosure(admin, competence, deps)).people.find((person) => person.uid === uid).absences;
  assert.equal(confirmed[0].decidedBy, admin.decoded.uid);
  await seedLegacy(6);

  const view = await readClosureMarks(admin, { competence, employeeUid: uid }, deps);
  assert.deepEqual([view.revision, view.closed, view.monthChecked.by, Object.keys(view.warnings), Object.keys(view.abonos), view.canAbonar],
    [6, false, onlyCloser.decoded.uid, [other], [absent], true]);
  assert.equal((await readClosureMarks(onlyCloser, { competence, employeeUid: uid }, deps)).canAbonar, false);
  const bySubject = (await hrDbAdmin.collection('dp_timeClosureMarks').where('employeeUid', '==', uid).get()).docs;
  assert.equal(bySubject.length, 1);
  assert.deepEqual([bySubject[0].get('unitIds'), bySubject[0].get('actorUids').sort()], [[unitId], [admin.decoded.uid, onlyCloser.decoded.uid].sort()]);
  assert.equal(bySubject[0].get('actorUids').includes(uid), false, 'titular não é ator');
  assert.equal((await hrDbAdmin.collection('dp_timeClosureMarks').where('actorUids', 'array-contains', onlyCloser.decoded.uid).get()).size, 1);

  const record = await closeCompetence(admin, { competence, expectedVersion: 0 }, deps);
  const frozen = (await hrDbAdmin.collection(CLOSURES).doc(`${workspaceId}_${competence}`).collection('versions').doc(String(record.version)).collection('people').doc(uid).get()).data();
  assert.deepEqual(frozen.absences.map((item) => [item.effect, item.typeName]), [['excused_absence', 'Falta automática abonada']]);
  await assert.rejects(actOnClosureMark(admin, abono({ expectedRevision: 5, checked: false }), deps), { code: 'PTRP_MARK_CLOSED' });
  const closed = await readClosureMarks(admin, { competence, employeeUid: uid }, deps);
  assert.deepEqual([closed.closed, closed.canMark, closed.canAbonar], [true, false, false]);
});
