import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { Timestamp } = await import('firebase-admin/firestore');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { defaultAdminPermissions, defaultGuestPermissions } = await import('../../src/types/index.ts');
const { personClosureLock, readPersonClosure } = await import('../../src/features/dp/time-adjustments/closure-lock.server.ts');
const { assertRepPCompetenceAcceptsMarking, holdRepPCompetenceForSchedulePublication, readRepPMarkingOrganization, repPCompetenceFenceRef } = await import('../../src/features/dp/rep-p/competence-fence.server.ts');
const { closeCompetence, readCompetenceClosure } = await import('../../src/features/dp/time-adjustments/closure.server.ts');
const { closeOrganizationCompetence, reopenOrganizationCompetence } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { generateBankClosedCompetence, generateBankMonth, readBankStatement, readPayrollReadiness } = await import('../../src/features/dp/time-bank/service.server.ts');
const { generateMirror, readMirrorStatus } = await import('../../src/features/dp/time-adjustments/mirror.server.ts');
const { finalizeClosingMonth, readClosingSummary } = await import('../../src/features/dp/time-adjustments/closing-package.server.ts');

// Ligada só neste arquivo: os testes do fechamento geral rodam com ela desligada.
process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED = 'true';
const { readOrganizationOverview } = await import('../../src/features/dp/time-adjustments/organization-overview.server.ts');
const { checkOverdueClosingPackages, listClosingPackageFiles, readClosingPackageFile } = await import('../../src/features/dp/time-adjustments/closing-package.server.ts');
const competence = '2026-08';
const clock = { async read() { return { instant: new Date('2026-10-17T12:00:00.000Z') }; } };

async function scenario(label) {
  const prefix = `${label}-${randomUUID().slice(0, 6)}`;
  const ids = { workspaceId: `${prefix}-ws`, unitA: `${prefix}-ua`, unitB: `${prefix}-ub`, orgA: `${prefix}-oa`, orgB: `${prefix}-ob`,
    mover: `${prefix}-mover`, stayer: `${prefix}-stayer` };
  const adminUid = `${prefix}-admin`;
  const coverageId = (unitId) => createHash('sha256').update(`${ids.workspaceId}:time:unit:${unitId}`).digest('hex');
  await Promise.all([
    dbAdmin.collection('dp_units').doc(ids.unitA).set({ name: 'A', organizationId: ids.orgA }),
    dbAdmin.collection('dp_units').doc(ids.unitB).set({ name: 'B', organizationId: ids.orgB }),
    // Muda de A para B no dia 16: a unidade antiga só existe no registro da primeira alteração com data.
    dbAdmin.collection('users').doc(ids.mover).set({ isActive: true, unitId: ids.unitB, unitIds: [ids.unitB],
      contractualDataPeriods: [{ validFrom: `${competence}-16`, changeId: 'c1', fields: { unitId: ids.unitB } }] }),
    dbAdmin.collection('users').doc(ids.mover).collection('contractualChanges').doc('c1').set({ effectiveDate: `${competence}-16`,
      status: 'applied', createdAt: Timestamp.fromDate(new Date('2026-08-10T12:00:00Z')), changes: { unitId: { before: ids.unitA, after: ids.unitB } } }),
    dbAdmin.collection('users').doc(ids.stayer).set({ isActive: true, unitId: ids.unitB, unitIds: [ids.unitB] }),
    dbAdmin.collection('users').doc(adminUid).set({ isActive: true, profileId: `${adminUid}-profile`, unitAccessScope: 'all' }),
    dbAdmin.collection('profiles').doc(`${adminUid}-profile`).set({ isDefaultAdmin: true, permissions: structuredClone(defaultAdminPermissions) }),
    ...[ids.unitA, ids.unitB].map((unitId) => dbAdmin.collection('dp_responsibilityCoverages').doc(coverageId(unitId)).set({
      workspaceId: ids.workspaceId, activity: 'time', scope: { kind: 'unit', id: unitId },
      levels: [{ kind: 'people', personIds: [adminUid] }], state: 'active', version: 1,
    })),
  ]);
  // Pedidos já decididos, um em cada metade do mês, para conferir o recorte e a reunião das partes.
  await Promise.all(['05', '20'].map((day) => hrDbAdmin.collection('ptrp_adjustmentRequests').doc(`${prefix}-adj-${day}`).set({
    id: `${prefix}-adj-${day}`, workspaceId: ids.workspaceId, employeeUid: ids.mover, employeeName: 'Maria', workDate: `${competence}-${day}`,
    kind: 'include', status: 'rejected', target: null, inclusion: { markedAt: `${competence}-${day}T08:00:00-0300` }, reason: 'Ensaio',
    acts: [{ action: 'requested', actorUid: ids.mover, at: `${competence}-${day}T12:00:00.000Z` }], createdAt: `${competence}-${day}T12:00:00.000Z` })));
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, clock,
    readRoster: async () => [{ uid: ids.mover, name: 'Maria', rosterReason: 'registered' }, { uid: ids.stayer, name: 'João', rosterReason: 'registered' }] };
  const admin = { decoded: { uid: adminUid }, userDoc: { id: adminUid, unitAccessScope: 'all' }, profileId: `${adminUid}-profile`,
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: ids.workspaceId };
  const documentRef = hrDbAdmin.collection('ptrp_competenceClosures').doc(`${ids.workspaceId}_${competence}`);
  const person = (version, uid) => documentRef.collection('versions').doc(String(version)).collection('people').doc(uid).get().then((doc) => doc.data());
  const state = (uid, day) => readPersonClosure({ hrDb: hrDbAdmin, mainDb: dbAdmin }, ids.workspaceId, uid, `${competence}-${day}`);
  const punch = async (uid, day) => {
    const subject = await readRepPMarkingOrganization({ repDb: hrDbAdmin, mainDb: dbAdmin }, ids.workspaceId, uid, `${competence}-${day}`);
    assertRepPCompetenceAcceptsMarking(await repPCompetenceFenceRef(hrDbAdmin, ids.workspaceId, competence).get(), ids.workspaceId, competence, subject);
  };
  const publish = async (uid, day) => (await holdRepPCompetenceForSchedulePublication(hrDbAdmin, ids.workspaceId, competence,
    { mainDb: dbAdmin, days: [{ uid, date: `${competence}-${day}` }] }))();
  const close = (organization, expectedVersion, actor = admin) => closeOrganizationCompetence(actor,
    { competence, organizationKey: `org:${organization}`, expectedVersion }, deps);
  const reopen = (organization, expectedVersion) => reopenOrganizationCompetence(admin,
    { competence, organizationKey: `org:${organization}`, expectedVersion, reason: 'Revisão do ensaio' }, deps);
  return { ids, deps, admin, documentRef, person, state, punch, publish, close, reopen };
}

test('cada organização trava só os próprios dias, e quem mudou se completa na última parte', async () => {
  const { ids, documentRef, person, state, punch, publish, close } = await scenario('org-split');
  const second = await close(ids.orgB, 0);
  assert.equal(second.version, 1);
  assert.equal(second.peopleCount, 2);
  let document = (await documentRef.get()).data();
  assert.equal(document.status, 'open');
  assert.equal(document.version, undefined);
  assert.deepEqual(Object.keys(document.completions), [ids.stayer]);
  const part = await person(1, ids.mover);
  assert.equal(part.partial, true);
  assert.deepEqual(part.adjustments.map((item) => item.workDate), [`${competence}-20`]);

  assert.equal((await state(ids.mover, '20')).closed, true);
  assert.equal((await state(ids.mover, '10')).closed, false);
  await assert.rejects(punch(ids.mover, '20'), { code: 'REP_P_COMPETENCE_CLOSED' });
  await punch(ids.mover, '10');
  await assert.rejects(publish(ids.mover, '20'), { code: 'DP_SCHEDULE_COMPETENCE_CLOSED' });
  await publish(ids.mover, '10');

  const first = await close(ids.orgA, 1);
  assert.equal(first.version, 2);
  assert.equal(first.peopleCount, 1);
  document = (await documentRef.get()).data();
  assert.deepEqual(document.completions[ids.mover], { version: 2, parts: { [`org:${ids.orgB}`]: 1, [`org:${ids.orgA}`]: 2 } });
  const whole = await person(2, ids.mover);
  assert.equal(whole.completes, true);
  assert.deepEqual(whole.adjustments.map((item) => item.workDate), [`${competence}-05`, `${competence}-20`]);
  assert.deepEqual(whole.part.adjustments.map((item) => item.workDate), [`${competence}-05`]);
  assert.equal((await state(ids.mover, '10')).closed, true);
});

test('editar o cadastro depois de fechar não destrava dia congelado', async () => {
  const { ids, state, punch, publish, close } = await scenario('org-registry');
  await close(ids.orgB, 0);
  // A unidade passa para uma organização que não fechou, e a pessoa perde o histórico datado.
  await dbAdmin.collection('dp_units').doc(ids.unitB).update({ organizationId: ids.orgA });
  assert.deepEqual(await state(ids.mover, '20'), { closed: true, version: 1 });
  await assert.rejects(punch(ids.mover, '20'), { code: 'REP_P_COMPETENCE_CLOSED' });
  await assert.rejects(publish(ids.stayer, '03'), { code: 'DP_SCHEDULE_COMPETENCE_CLOSED' });
  // Cadastro quebrado: sem saber a organização, o dia não congelado também fica travado.
  await dbAdmin.collection('users').doc(ids.mover).update({ contractualDataPeriods: 'quebrado' });
  assert.equal((await state(ids.mover, '10')).closed, true);
  await assert.rejects(punch(ids.mover, '10'), { code: 'REP_P_COMPETENCE_CLOSED' });
});

test('reabrir uma organização mantém a outra e desfaz a conclusão de quem tinha parte nela', async () => {
  const { ids, documentRef, person, state, punch, close, reopen } = await scenario('org-reopen');
  await close(ids.orgB, 0);
  await close(ids.orgA, 1);
  await assert.rejects(reopen(ids.orgB, 2), { code: 'PTRP_CLOSURE_VERSION_CONFLICT' });
  await reopen(ids.orgB, 1);
  let document = (await documentRef.get()).data();
  assert.equal(document.completions[ids.mover], null);
  assert.equal(document.completions[ids.stayer], null);
  assert.equal((await state(ids.mover, '20')).closed, false);
  assert.equal((await state(ids.mover, '10')).closed, true);
  await punch(ids.mover, '20');
  await assert.rejects(punch(ids.mover, '10'), { code: 'REP_P_COMPETENCE_CLOSED' });

  const again = await close(ids.orgB, 2);
  assert.equal(again.version, 3);
  document = (await documentRef.get()).data();
  assert.deepEqual(document.completions[ids.mover], { version: 3, parts: { [`org:${ids.orgA}`]: 2, [`org:${ids.orgB}`]: 3 } });
  const whole = await person(3, ids.mover);
  assert.deepEqual(whole.adjustments.map((item) => item.workDate), [`${competence}-05`, `${competence}-20`]);
});

test('duas alterações na mesma data: a unidade anterior vem da que mudou a unidade', async () => {
  const { ids, state, close } = await scenario('org-same-date');
  // A mais antiga muda só o cargo; a seguinte muda a unidade. Antes do dia 16 a pessoa continua em A.
  await dbAdmin.collection('users').doc(ids.mover).collection('contractualChanges').doc('c0').set({ effectiveDate: `${competence}-16`,
    status: 'applied', createdAt: Timestamp.fromDate(new Date('2026-08-01T12:00:00Z')), changes: { jobRoleId: { before: 'x', after: 'y' } } });
  await close(ids.orgA, 0);
  assert.equal((await state(ids.mover, '10')).closed, true);
  assert.equal((await state(ids.mover, '20')).closed, false);
});

test('trava que ficou para trás é igualada ao documento do RH na tentativa seguinte', async () => {
  const { ids, punch, close, reopen } = await scenario('org-recovery');
  const entry = await close(ids.orgB, 0);
  const fence = repPCompetenceFenceRef(hrDbAdmin, ids.workspaceId, competence);
  const { FieldPath } = await import('firebase-admin/firestore');
  // Queda antes de selar: o RH fechou e a trava ficou em `closing`.
  await fence.update(new FieldPath('organizations', `org:${ids.orgB}`), { status: 'closing', token: 'perdido', version: null, updatedAt: '2026-10-17T11:00:00.000Z' });
  await reopen(ids.orgB, entry.version);
  await punch(ids.mover, '20');
  assert.equal((await fence.get()).get('organizations')[`org:${ids.orgB}`].status, 'open');
  // Queda no segundo passo da reabertura: o RH abriu e a trava continuou fechada.
  await fence.update(new FieldPath('organizations', `org:${ids.orgB}`), { status: 'closed', token: null, version: entry.version, updatedAt: '2026-10-17T11:00:00.000Z' });
  const again = await close(ids.orgB, 1);
  assert.equal(again.version, 2);
});

test('resposta com erro depois do commit não solta a trava', async () => {
  const { ids, deps, admin, punch } = await scenario('org-ambiguous');
  const hrDb = new Proxy(hrDbAdmin, { get: (target, property) => {
    if (property === 'runTransaction') return async (work) => { await target.runTransaction(work); throw new Error('resposta perdida'); };
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  const entry = await closeOrganizationCompetence(admin, { competence, organizationKey: `org:${ids.orgB}`, expectedVersion: 0 }, { ...deps, hrDb });
  assert.equal(entry.status, 'closed');
  await assert.rejects(punch(ids.mover, '20'), { code: 'REP_P_COMPETENCE_CLOSED' });
});

test('reaberta, a versão da pessoa continua a da organização que congelou o dia', async () => {
  const { ids, state, close, reopen } = await scenario('org-version');
  await close(ids.orgB, 0);
  await reopen(ids.orgB, 1);
  assert.deepEqual(await state(ids.stayer, '20'), { closed: false, version: 1 });
});

test('trava solta por outra tentativa no meio do fechamento é selada pelo que o RH gravou', async () => {
  const { ids, deps, admin, punch } = await scenario('org-stolen');
  const { FieldPath } = await import('firebase-admin/firestore');
  const fence = repPCompetenceFenceRef(hrDbAdmin, ids.workspaceId, competence);
  const key = `org:${ids.orgB}`;
  // Depois do commit no RH, e antes do selo, a trava aparece aberta, como se outra tentativa a tivesse soltado.
  const hrDb = new Proxy(hrDbAdmin, { get: (target, property) => {
    if (property === 'runTransaction') return async (work) => {
      const value = await target.runTransaction(work);
      await fence.update(new FieldPath('organizations', key), { status: 'open', token: null, version: null, updatedAt: '2026-10-17T12:00:00.000Z' });
      return value;
    };
    const member = Reflect.get(target, property, target);
    return typeof member === 'function' ? member.bind(target) : member;
  } });
  await closeOrganizationCompetence(admin, { competence, organizationKey: key, expectedVersion: 0 }, { ...deps, hrDb });
  assert.equal((await fence.get()).get('organizations')[key].status, 'closed');
  await assert.rejects(punch(ids.mover, '20'), { code: 'REP_P_COMPETENCE_CLOSED' });
});

test('banco, espelho e fechamento geral de quem mudou só saem na versão que completa o mês', async () => {
  const { ids, deps, admin, close, reopen } = await scenario('org-consumers');
  const bankDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin };
  const mirrorDeps = { ...bankDeps, clock };
  const packageDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date('2026-10-17T12:00:00.000Z') };
  const bank = (uid, version) => generateBankMonth(admin, { action: 'generate', competence, employeeUid: uid, expectedVersion: version }, bankDeps);
  const mirror = (uid, version) => generateMirror(admin, { action: 'generate', competence, employeeUid: uid, expectedVersion: version }, mirrorDeps);
  const summary = (organization) => readClosingSummary(admin, competence, packageDeps, `org:${organization}`);
  const readiness = (organization) => readPayrollReadiness(admin, competence, bankDeps, `org:${organization}`);

  const second = await close(ids.orgB, 0);
  await assert.rejects(bank(ids.mover, 1), { code: 'PTRP_BANK_NOT_CLOSED' });
  await assert.rejects(mirror(ids.mover, 1), { code: 'PTRP_MIRROR_NOT_CLOSED' });
  assert.equal((await readMirrorStatus(admin, competence, ids.mover, mirrorDeps)).mirror, null);
  assert.equal((await bank(ids.stayer, 1)).closureVersion, 1);
  assert.deepEqual((await generateBankClosedCompetence(admin, competence, 1, bankDeps)).total, 1);
  let pending = (await summary(ids.orgB)).people.find((person) => person.uid === ids.mover);
  assert.equal(pending.awaitingOrganization, true);
  assert.deepEqual((await readiness(ids.orgB)).people.map(({ uid }) => uid), [ids.stayer]);
  assert.equal((await readClosingSummary(admin, competence, packageDeps)).counts.total, 0);

  const first = await close(ids.orgA, 1);
  assert.equal((await bank(ids.mover, 2)).closureVersion, 2);
  assert.deepEqual((await generateBankClosedCompetence(admin, competence, 2, bankDeps)).total, 1);
  const snapshot = (await mirror(ids.mover, 2)).snapshot;
  assert.equal(snapshot.closureVersion, 2);
  assert.equal(snapshot.manifestHash, first.manifestHash);
  assert.notEqual(first.manifestHash, second.manifestHash);
  pending = (await summary(ids.orgB)).people.find((person) => person.uid === ids.mover);
  assert.equal(pending.closureVersion, 2);
  assert.deepEqual((await readiness(ids.orgB)).people.map(({ uid }) => uid), [ids.stayer]);
  assert.deepEqual((await readiness(ids.orgA)).people.map(({ uid }) => uid), [ids.mover]);
  const statement = await readBankStatement(admin, { employeeUid: ids.mover, date: `${competence}-20` }, { ...bankDeps, now: () => new Date('2026-10-17T12:00:00.000Z') });
  assert.ok(!statement.statement || statement.closures[competence] === 2);
  const unassignedAdmin = { ...admin, decoded: { uid: `${ids.workspaceId}-unassigned-admin` } };
  await assert.rejects(finalizeClosingMonth(unassignedAdmin, { competence, expectedVersion: 1, organizationKey: `org:${ids.orgB}` }, packageDeps),
    { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
  const finalized = await finalizeClosingMonth(admin, { competence, expectedVersion: 1, organizationKey: `org:${ids.orgB}` }, packageDeps);
  assert.deepEqual([finalized.people, finalized.signed], [2, 0]);
  await assert.rejects(finalizeClosingMonth(unassignedAdmin, { competence, expectedVersion: 1, organizationKey: `org:${ids.orgB}` }, packageDeps),
    { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
  await assert.rejects(finalizeClosingMonth(admin, { competence, expectedVersion: 1 }, packageDeps), { code: 'PTRP_PACKAGE_NOT_CLOSED' });

  // Reaberta uma parte, o resultado de quem tinha dias nela deixa de valer.
  await reopen(ids.orgA, 2);
  await assert.rejects(bank(ids.mover, 2), { code: 'PTRP_BANK_NOT_CLOSED' });
  await assert.rejects(mirror(ids.mover, 2), { code: 'PTRP_MIRROR_NOT_CLOSED' });
  assert.equal((await summary(ids.orgB)).people.find((person) => person.uid === ids.mover).awaitingOrganization, true);
});

test('tentativa repetida de fechar não abre a trava de uma organização fechada', async () => {
  const { ids, punch, close, reopen } = await scenario('org-repeat');
  await close(ids.orgB, 0);
  const fence = repPCompetenceFenceRef(hrDbAdmin, ids.workspaceId, competence);
  const key = `org:${ids.orgB}`;
  await assert.rejects(close(ids.orgB, 0), { code: 'PTRP_CLOSURE_ALREADY_CLOSED' });
  assert.equal((await fence.get()).get('organizations')[key].status, 'closed');
  await assert.rejects(reopen(ids.orgB, 9), { code: 'PTRP_CLOSURE_VERSION_CONFLICT' });
  assert.equal((await fence.get()).get('organizations')[key].status, 'closed');
  await assert.rejects(punch(ids.mover, '20'), { code: 'REP_P_COMPETENCE_CLOSED' });
});

test('trava fechada sem reabertura gravada daquela versão não é solta, mesmo com o RH visto aberto', async () => {
  const { ids, close, reopen } = await scenario('org-proof');
  await close(ids.orgB, 0);
  await reopen(ids.orgB, 1);
  const fence = repPCompetenceFenceRef(hrDbAdmin, ids.workspaceId, competence);
  const { FieldPath } = await import('firebase-admin/firestore');
  const key = `org:${ids.orgB}`;
  // Trava de uma versão que o RH ainda não mostra (leitura velha): a reabertura gravada é de outra versão.
  await fence.update(new FieldPath('organizations', key), { status: 'closed', token: null, version: 2, updatedAt: '2026-10-17T12:00:00.000Z' });
  await assert.rejects(close(ids.orgB, 1), { code: 'PTRP_CLOSURE_ALREADY_CLOSED' });
  assert.equal((await fence.get()).get('organizations')[key].status, 'closed');
});

test('a tela recebe cada organização com os dias de cada pessoa, e quem não alcança não recebe a equipe', async () => {
  const { ids, deps, admin, documentRef, person, close } = await scenario('org-screen');
  let overview = await readOrganizationOverview(admin, competence, deps);
  assert.equal(overview.mode, 'organization');
  const of = (view, organization) => view.organizations.find((item) => item.key === `org:${organization}`);
  assert.deepEqual(of(overview, ids.orgA).people.map((item) => [item.uid, item.days.length, item.awaiting]), [[ids.mover, 15, true]]);
  assert.equal(of(overview, ids.orgB).people.length, 2);
  assert.equal(of(overview, ids.orgB).people.find((item) => item.uid === ids.mover).days.length, 16);

  await close(ids.orgB, 0);
  await close(ids.orgA, 1);
  overview = await readOrganizationOverview(admin, competence, deps);
  assert.equal(overview.organizationVersion, 2);
  assert.deepEqual(overview.organizations.map((item) => item.status), ['closed', 'closed']);
  assert.equal(of(overview, ids.orgA).people[0].awaiting, false);

  // O carimbo da versão que completa cobre o mês reunido, e a versão grava a origem das partes.
  const version = (await documentRef.collection('versions').doc('2').get()).data();
  assert.deepEqual(version.composed[ids.mover].parts, { [`org:${ids.orgB}`]: 1, [`org:${ids.orgA}`]: 2 });
  assert.equal(version.composed[ids.mover].hash.length, 64);
  assert.equal((await person(2, ids.mover)).completes, true);

  const permissions = structuredClone(defaultGuestPermissions);
  permissions.dp.timeClosure = { close: true, reopen: false };
  const onlyA = { ...admin, isDefaultAdmin: false, permissions, userDoc: { id: admin.decoded.uid, unitAccessScope: 'selected', unitAccessUnitIds: [ids.unitA] } };
  const partial = await readOrganizationOverview(onlyA, competence, deps);
  assert.deepEqual(partial.organizations.map((item) => item.key), [`org:${ids.orgA}`]);
  assert.equal(partial.hiddenOrganizations, 1);
  const packageDeps = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date('2026-10-17T12:00:00.000Z') };
  await assert.rejects(readClosingSummary(onlyA, competence, packageDeps, `org:${ids.orgB}`), { code: 'PTRP_CLOSURE_ORGANIZATION_FORBIDDEN' });
  assert.equal((await readClosingSummary(onlyA, competence, packageDeps, `org:${ids.orgA}`)).counts.total, 1);
});

test('reabrir cancela só os envios sem assinatura de quem perdeu o resultado, e repete o que falhou', async () => {
  const { ids, deps, admin, documentRef, close } = await scenario('org-cancel');
  await close(ids.orgB, 0);
  await close(ids.orgA, 1);
  const pack = (version, uid) => documentRef.collection('versions').doc(String(version)).collection('packages').doc(uid);
  const request = (id) => hrDbAdmin.collection('hrSignatureRequests').doc(id);
  const put = async (version, uid, status, label) => {
    const id = `${ids.workspaceId}-${label}`;
    await pack(version, uid).set({ uid, competence, closureVersion: version, status, signatureRequestId: id, providerDocumentId: `doc-${label}`, createdAt: '2026-10-17T12:00:00.000Z', sentAt: '2026-10-17T12:00:00.000Z' });
    await request(id).set({ status, workspaceId: ids.workspaceId, purpose: 'time_closing_package', employeeUid: uid, competence, closureVersion: version });
  };
  await put(2, ids.mover, 'sent', 'mover');
  await put(1, ids.stayer, 'signed', 'stayer');
  // Uma tentativa anterior sem ato nenhum e outra recusada.
  await pack(2, ids.mover).update({ attempts: [{ providerDocumentId: 'doc-old', endedStatus: 'sent' }, { providerDocumentId: 'doc-refused', endedStatus: 'refused' }] });
  const deleted = [];
  let fail = true;
  const deleteDocument = async (id) => { if (fail) throw new Error('provedor fora do ar'); deleted.push(id); };
  const hasProviderAct = async () => false;
  const reopened = await reopenOrganizationCompetence(admin, { competence, organizationKey: `org:${ids.orgB}`, expectedVersion: 1, reason: 'Revisão do ensaio' }, { ...deps, deleteDocument, hasProviderAct });
  assert.deepEqual(reopened.cancellations, { requested: 1, cancelled: 0, failed: 1 });
  assert.equal((await pack(2, ids.mover).get()).get('status'), 'sent');
  assert.equal((await pack(1, ids.stayer).get()).get('status'), 'signed');

  fail = false;
  await checkOverdueClosingPackages(ids.workspaceId, { hrDb: hrDbAdmin, mainDb: dbAdmin, deleteDocument, hasProviderAct, now: () => new Date('2026-10-17T13:00:00.000Z'),
    notices: { open: async () => {}, resolve: async () => {} } });
  assert.deepEqual(deleted, ['doc-old', 'doc-mover']);
  assert.equal((await pack(2, ids.mover).get()).get('status'), 'cancelled');
  assert.equal((await request(`${ids.workspaceId}-mover`).get()).get('status'), 'cancelled');
  assert.equal((await pack(1, ids.stayer).get()).get('status'), 'signed');
});

test('documento com assinatura ou recusa nunca é excluído, mesmo com o retorno atrasado', async () => {
  const { ids, deps, admin, documentRef, close } = await scenario('org-keep');
  await close(ids.orgB, 0);
  await close(ids.orgA, 1);
  const cases = [
    // O webhook ainda não chegou, mas o provedor já tem a assinatura.
    { label: 'provider-signed', request: 'sent', providerActed: true },
    // Assinatura aceita, documento ainda não finalizado.
    { label: 'partial', request: 'partially_signed', providerActed: false },
    // Sem conseguir consultar o provedor, nada é excluído e a intenção continua.
    { label: 'unknown', request: 'sent', providerActed: null },
  ];
  for (const item of cases) {
    const { cancelRequestedPackage } = await import('../../src/features/dp/time-adjustments/closing-package-cancel.server.ts');
    const id = `${ids.workspaceId}-${item.label}`;
    const pack = documentRef.collection('versions').doc('2').collection('packages').doc(ids.mover);
    await pack.set({ status: 'sent', uid: ids.mover, competence, closureVersion: 2, signatureRequestId: id, providerDocumentId: `doc-${item.label}`, cancelRequestedAt: '2026-10-17T12:00:00.000Z' });
    await hrDbAdmin.collection('hrSignatureRequests').doc(id).set({ status: item.request, workspaceId: ids.workspaceId, purpose: 'time_closing_package', employeeUid: ids.mover, competence, closureVersion: 2 });
    const outcome = await cancelRequestedPackage(pack, { hrDb: hrDbAdmin, now: () => new Date('2026-10-17T13:00:00.000Z'),
      deleteDocument: async () => assert.fail('não pode excluir'),
      hasProviderAct: async () => { if (item.providerActed === null) throw new Error('fora do ar'); return item.providerActed; } });
    const stored = (await pack.get()).data();
    assert.equal(stored.status, 'sent');
    assert.equal(outcome, item.providerActed === null ? 'failed' : 'skipped');
    assert.equal(Boolean(stored.cancelRequestedAt), item.providerActed === null);
  }
});

test('pacotes mensais anteriores são preservados na reabertura e no job; efeito anterior sem recibo continua bloqueado', async () => {
  const { prepareRegionalPayrollCycle } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
  const { assertNoPriorPayrollEffect } = await import('../../src/features/dp/payroll-cycle/rectification-effects.server.ts');
  for (const status of ['sending', 'sent', 'signed', 'failed']) {
    const { ids, deps, admin, documentRef, close } = await scenario('org-protected-' + status);
    await close(ids.orgA, 0);
    await close(ids.orgB, 1);
    const organizationKey = 'org:' + ids.orgB;
    const cycle = await prepareRegionalPayrollCycle(admin, { action: 'prepare', competence, organizationKey, closureVersion: 2,
      operationId: randomUUID() }, deps);
    const pack = documentRef.collection('versions').doc('2').collection('packages').doc(ids.mover);
    const request = hrDbAdmin.collection('hrSignatureRequests').doc(randomUUID());
    const bytes = Buffer.from('%PDF-1.7\nPacote mensal sintético');
    const bundle = { storagePath: 'fixture/' + pack.id, sha256: createHash('sha256').update(bytes).digest('hex') };
    const saved = { uid: ids.mover, competence, closureVersion: 2, status, signatureRequestId: request.id,
      providerDocumentId: status === 'failed' ? null : 'provider-' + request.id, bundle, sentAt: '2026-10-17T11:00:00Z' };
    await pack.create(saved);
    const signature = { status, workspaceId: ids.workspaceId, purpose: 'time_closing_package',
      employeeUid: ids.mover, competence, closureVersion: 2, documentHash: bundle.sha256, providerDocumentId: saved.providerDocumentId };
    await request.create(signature);
    let consults = 0, deletes = 0;
    const noProvider = { hasProviderAct: async () => { consults++; throw new Error('Provedor sintético indisponível'); },
      deleteDocument: async () => { deletes++; } };
    const originalSource = { workspaceId: ids.workspaceId, uid: ids.mover, competence, closureVersion: 2, cycleId: cycle.id };
    const guard = (source = originalSource) => hrDbAdmin.runTransaction((tx) => assertNoPriorPayrollEffect(hrDbAdmin, tx, source));
    await assert.rejects(guard(), { code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT' });
    await guard({ ...originalSource, uid: ids.stayer });
    await guard({ ...originalSource, closureVersion: 1 });
    await guard({ ...originalSource, workspaceId: ids.workspaceId + '-foreign' });
    const reopened = await reopenOrganizationCompetence(admin, { competence, organizationKey: 'org:' + ids.orgA,
      expectedVersion: 1, reason: 'Conferência técnica após reabertura' }, { ...deps, ...noProvider });
    assert.deepEqual(reopened.cancellations, { requested: 0, cancelled: 0, failed: 0 });
    assert.deepEqual((await pack.get()).data(), saved);
    await pack.update({ cancelRequestedAt: '2026-10-17T12:00:00Z' });
    const job = { ...deps, ...noProvider, now: () => new Date('2026-10-17T13:00:00Z'),
      notices: { open: async () => assert.fail('intenção encerrada'), resolve: async () => {} } };
    assert.equal((await checkOverdueClosingPackages(ids.workspaceId, job)).checked, 1);
    assert.equal((await checkOverdueClosingPackages(ids.workspaceId, job)).checked, 0);
    const kept = (await pack.get()).data();
    assert.equal(kept.cancelRequestedAt, null);
    assert.equal(kept.cancelPreservationReason, 'linked');
    assert.equal(kept.status, status);
    assert.equal(kept.cancelledAt, undefined);
    assert.deepEqual((await request.get()).data(), signature);
    assert.deepEqual(kept.bundle, bundle);
    assert.equal(consults, 0); assert.equal(deletes, 0);
    const history = await listClosingPackageFiles(admin, { competence, employeeUid: ids.mover }, deps);
    assert.ok(history.entries.some((entry) => entry.version === 2 && entry.status === status && entry.files.includes('sent')));
    const file = await readClosingPackageFile(admin, { competence, employeeUid: ids.mover, version: 2, attempt: 1, file: 'sent' },
      { ...job, storage: { download: async (path) => { assert.equal(path, bundle.storagePath); return bytes; } } });
    assert.deepEqual(file.bytes, bytes);
  }
});

test('solicitação de outra pessoa não autoriza excluir documento', async () => {
  const { ids, documentRef } = await scenario('org-foreign');
  const { cancelRequestedPackage } = await import('../../src/features/dp/time-adjustments/closing-package-cancel.server.ts');
  const id = `${ids.workspaceId}-foreign`;
  const pack = documentRef.collection('versions').doc('2').collection('packages').doc(ids.mover);
  await pack.parent.parent.set({ workspaceId: ids.workspaceId, competence, manifestHash: '1'.repeat(64) });
  await pack.set({ status: 'sent', uid: ids.mover, competence, closureVersion: 2, signatureRequestId: id, providerDocumentId: 'doc-x', cancelRequestedAt: '2026-10-17T12:00:00.000Z' });
  await hrDbAdmin.collection('hrSignatureRequests').doc(id).set({ status: 'sent', purpose: 'time_closing_package', employeeUid: ids.stayer, competence, closureVersion: 2 });
  for (const mismatch of [
    { workspaceId: ids.workspaceId, employeeUid: ids.stayer, closureVersion: 2 },
    { workspaceId: ids.workspaceId, employeeUid: ids.mover, closureVersion: 1 },
    { workspaceId: 'another-workspace', employeeUid: ids.mover, closureVersion: 2 },
  ]) {
    await hrDbAdmin.collection('hrSignatureRequests').doc(id).update(mismatch);
    assert.equal(await cancelRequestedPackage(pack, { hrDb: hrDbAdmin, now: () => new Date('2026-10-17T13:00:00.000Z'),
      deleteDocument: async () => assert.fail('não pode excluir'),
      hasProviderAct: async () => assert.fail('não pode consultar com vínculo alheio') }), 'failed');
  }
  assert.equal((await pack.get()).get('status'), 'sent');
});

test('volta atrás: com a chave desligada, a competência por organização ainda reabre e fecha; as outras, não', async () => {
  const used = await scenario('org-rollback');
  const fresh = await scenario('org-rollback-new');
  await used.close(used.ids.orgB, 0);
  process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED = 'false';
  try {
    await used.reopen(used.ids.orgB, 1);
    assert.equal((await used.close(used.ids.orgB, 1)).version, 2);
    assert.equal((await readOrganizationOverview(used.admin, competence, used.deps)).mode, 'organization');
    await assert.rejects(fresh.close(fresh.ids.orgB, 0), { code: 'PTRP_CLOSURE_ORGANIZATION_PENDING' });
    await assert.rejects(readOrganizationOverview(fresh.admin, competence, fresh.deps), { code: 'PTRP_CLOSURE_ORGANIZATION_PENDING' });
  } finally { process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED = 'true'; }
});

test('a consulta comum do mês não expõe os dados internos das organizações', async () => {
  const { ids, deps, admin, close } = await scenario('org-projection');
  await close(ids.orgB, 0);
  const view = await readCompetenceClosure(admin, competence, deps);
  assert.equal(view.organizationEnabled, true);
  assert.deepEqual(view.organizationStatuses, { [`org:${ids.orgB}`]: 'closed' });
  const text = JSON.stringify(view.closure);
  for (const internal of ['frozenDays', 'lockedDays', 'completions', 'unitIds', 'organizations']) assert.equal(text.includes(internal), false, internal);
  assert.equal(view.closure.status, 'open');
});

test('os dois modos não se misturam e fechar exige todas as unidades da organização', async () => {
  const { ids, deps, admin, close } = await scenario('org-modes');
  const permissions = structuredClone(defaultGuestPermissions);
  permissions.dp.timeClosure = { close: true, reopen: true };
  const onlyA = { ...admin, isDefaultAdmin: false, permissions, userDoc: { id: admin.decoded.uid, unitAccessScope: 'selected', unitAccessUnitIds: [ids.unitA] } };
  await assert.rejects(close(ids.orgB, 0, onlyA), { code: 'PTRP_CLOSURE_ORGANIZATION_FORBIDDEN' });
  await close(ids.orgA, 0, onlyA);
  await assert.rejects(closeCompetence(admin, { competence, expectedVersion: 0 }, deps), (error) => error.code === 'PTRP_CLOSURE_MODE_CONFLICT');
  await assert.rejects(close(ids.orgA, 1), { code: 'PTRP_CLOSURE_ALREADY_CLOSED' });

  const other = await scenario('org-legacy');
  await assert.rejects(closeCompetence(other.admin, { competence, expectedVersion: 0 }, other.deps), { code: 'PTRP_CLOSURE_BY_ORGANIZATION' });
  process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED = 'false';
  await assert.rejects(other.close(other.ids.orgA, 0), { code: 'PTRP_CLOSURE_ORGANIZATION_PENDING' });
  await closeCompetence(other.admin, { competence, expectedVersion: 0 }, other.deps);
  process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED = 'true';
  await assert.rejects(other.close(other.ids.orgA, 0), { code: 'PTRP_CLOSURE_ALREADY_CLOSED' });
  assert.equal((await other.state(other.ids.mover, '20')).closed, true);
  const lock = await personClosureLock({ hrDb: hrDbAdmin, mainDb: dbAdmin }, other.ids.workspaceId, other.ids.mover, competence);
  assert.equal(lock.stateOf(await lock.ref.get()).closed, true);
});

test('hora extra sem destino trava só a organização do dia, e quem tem parte fechada ainda decide o resto', async (t) => {
  const previous = process.env.DP_TIME_OVERTIME_DECISION_ENABLED;
  t.after(() => { if (previous === undefined) delete process.env.DP_TIME_OVERTIME_DECISION_ENABLED; else process.env.DP_TIME_OVERTIME_DECISION_ENABLED = previous; });
  process.env.DP_TIME_OVERTIME_DECISION_ENABLED = 'true';
  const { ids, deps, admin, close } = await scenario('org-extra');
  const { actOnBankReview, readOvertimeMonth } = await import('../../src/features/dp/time-bank/overtime-decision.server.ts');
  const reviewDeps = { ...deps, now: () => new Date('2026-10-17T12:00:00.000Z') };
  const journeyId = `${ids.workspaceId}-journey`;
  const days = [['A', ids.unitA, `${competence}-04`], ['B', ids.unitB, `${competence}-18`]];
  await Promise.all([
    dbAdmin.collection('dp_journeys').doc(journeyId).set({ lineageId: journeyId, version: 1, status: 'published', validFrom: `${competence}-01`, cycleLengthDays: 7,
      days: [1, 2, 3, 4, 5, 6, 7].map((dayIndex) => ({ dayIndex, plannedMinutes: 240, isRestDay: false })), toleranceMinutes: 0 }),
    dbAdmin.collection('dp_overtimePolicies').doc(`${ids.workspaceId}-policy`).set({ lineageId: `${ids.workspaceId}-policy`, version: 1, status: 'published', name: 'Extra',
      applicability: { scope: { kind: 'company' }, collaboratorIds: [ids.mover] }, validFrom: '2026-01-01', externalCoverageRule: 'origin',
      categories: [{ id: 'he1', name: 'HE1', trigger: 'workday', ratePercent: 50, destination: 'payroll', requiresApproval: true }],
      timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review' } }),
    ...days.flatMap(([label, unitId, date], index) => {
      const schedule = dbAdmin.collection('dp_schedules').doc(`${ids.workspaceId}-${label}`);
      return [schedule.set({ year: 2026, month: 8, unitId, locked: true, createdAt: new Date('2026-07-20T00:00:00Z') }),
        schedule.collection('shifts').doc(`${ids.workspaceId}-${date}`).set({ scheduleId: schedule.id, unitId, userId: ids.mover, type: 'work', date,
          startTime: '08:00', endTime: '12:00', journeyResolution: { journeyId, lineageId: journeyId, version: 1 } }),
        ...['08:00', '13:00'].map((time, half) => hrDbAdmin.collection('repP_receipts').doc(`${ids.workspaceId}-${date}-${half}`).set({ workspaceId: ids.workspaceId,
          employeeId: ids.mover, recordedDate: date, status: 'issued', snapshot: { nsr: index * 2 + half + 1, markedAt: `${date}T${time}:00-0300`, executionUnitId: unitId } }))];
    }),
  ]);

  await assert.rejects(close(ids.orgB, 0), (error) => error.code === 'PTRP_CLOSURE_OVERTIME_UNDECIDED' && /18\/08/.test(error.safeMessage) && !/04\/08/.test(error.safeMessage));
  const query = { competence, employeeUid: ids.mover };
  const batch = async (reason) => actOnBankReview(admin, { action: 'decideOvertimeBatch', employeeUid: ids.mover, competence, operationId: randomUUID(),
    expectedRevision: (await readOvertimeMonth(admin, query, reviewDeps)).revision, destination: 'time_bank', reason }, reviewDeps);
  assert.equal((await batch('Cobertura de colega')).approved, 2);
  const decisionRef = (await hrDbAdmin.collection('dp_timeOvertimeDecisions').where('employeeUid', '==', ids.mover).get()).docs[0].ref;
  const saved = (await decisionRef.get()).get('days');
  // Sem a escolha do dia de A, fechar B continua possível: o dia é de outra organização.
  await decisionRef.update({ days: { [`${competence}-18`]: saved[`${competence}-18`] } });
  await close(ids.orgB, 0);
  const view = await readOvertimeMonth(admin, query, reviewDeps);
  assert.deepEqual([view.closed, view.days.map((item) => item.date), view.review.undecided.map((item) => item.date)], [false, [`${competence}-04`], [`${competence}-04`]]);
  await assert.rejects(close(ids.orgA, 1), { code: 'PTRP_CLOSURE_OVERTIME_UNDECIDED' });
  assert.equal((await batch('Fechamento do caixa')).approved, 1);
  assert.equal((await close(ids.orgA, 1)).version, 2);
});
