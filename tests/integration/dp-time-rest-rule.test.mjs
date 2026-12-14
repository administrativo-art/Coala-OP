import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';

import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { defaultAdminPermissions, defaultGuestPermissions } = await import('../../src/types/index.ts');
const { CLOSURES, closureKey } = await import('../../src/features/dp/time-adjustments/service.server.ts');
const { createBankMovement, generateBankMonth, reverseBankMovement, decideBreak, readBreakDecisions, readPayrollReadiness, readBankStatement } = await import('../../src/features/dp/time-bank/service.server.ts');

test('mutação manual e estorno de banco recusam falta de cobertura e admin fora da indicação', async () => {
  const workspaceId = `bank-cover-${randomUUID().slice(0, 8)}`, uid = `${workspaceId}-employee`;
  const unitId = `${workspaceId}-unit`, dpUid = `${workspaceId}-dp`;
  const admin = { decoded: { uid: `${workspaceId}-admin` }, userDoc: { id: `${workspaceId}-admin`, unitAccessScope: 'all' },
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Unidade de banco' }),
    dbAdmin.collection('users').doc(uid).set({ isActive: true, unitIds: [unitId] }),
  ]);
  const movement = { action: 'movement', operationId: randomUUID(), employeeUid: uid, date: '2026-12-01',
    kind: 'compensation', minutes: 30, expectedBalance: 0, reason: 'Ajuste de ensaio.' };
  const reversal = { action: 'reverse', employeeUid: uid, date: '2026-12-01', movementId: 'synthetic', reason: 'Estorno de ensaio.' };
  await assert.rejects(createBankMovement(admin, movement), { code: 'DP_TIME_COVERAGE_NOT_CONFIGURED' });
  await assert.rejects(reverseBankMovement(admin, reversal), { code: 'DP_TIME_COVERAGE_NOT_CONFIGURED' });
  const profileId = `${dpUid}-profile`;
  const coverageId = createHash('sha256').update(`${workspaceId}:time:unit:${unitId}`).digest('hex');
  await Promise.all([
    dbAdmin.collection('users').doc(dpUid).set({ isActive: true, unitIds: [unitId], profileId }),
    dbAdmin.collection('profiles').doc(profileId).set({ isDefaultAdmin: true, permissions: structuredClone(defaultAdminPermissions) }),
    dbAdmin.collection('dp_responsibilityCoverages').doc(coverageId).set({ workspaceId, activity: 'time', scope: { kind: 'unit', id: unitId },
      levels: [{ kind: 'people', personIds: [dpUid] }], state: 'active', version: 1 }),
  ]);
  await assert.rejects(createBankMovement(admin, movement), { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
  await assert.rejects(reverseBankMovement(admin, reversal), { code: 'DP_TIME_COVERAGE_FORBIDDEN' });
});

test('descanso de 11h na virada do mês usa a apuração gravada do mês anterior', async (t) => {
  const previousFlag = process.env.DP_TIME_INTERJORNADA_FROM;
  t.after(() => { if (previousFlag === undefined) delete process.env.DP_TIME_INTERJORNADA_FROM; else process.env.DP_TIME_INTERJORNADA_FROM = previousFlag; });
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2027-01-05T12:00:00.000Z') };

  /** Um workspace por cenário: dezembro fechado com duas batidas incluídas no dia 1; novembro como o cenário pede. */
  async function scenario({ from, november, waiting = false }) {
    const workspaceId = `rest-${randomUUID().slice(0, 8)}-ws`;
    const uid = `${workspaceId}-employee`;
    const admin = { decoded: { uid: `${workspaceId}-admin` }, userDoc: { id: `${workspaceId}-admin`, unitIds: [] }, profileId: null,
      permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
    await dbAdmin.collection('users').doc(uid).set({ isActive: true });
    const december = hrDbAdmin.collection(CLOSURES).doc(closureKey(workspaceId, '2026-12'));
    await december.set({ workspaceId, competence: '2026-12', status: 'closed', version: 1, peopleCount: 1 });
    await december.collection('versions').doc('1').collection('people').doc(uid).set({ uid, name: null, absences: [], shiftSwaps: [],
      adjustments: ['07:00', '13:00'].map((time, index) => ({ id: `a${index}`, workDate: '2026-12-01', kind: 'include', status: 'approved', original: null,
        inclusion: { markedAt: `2026-12-01T${time}:00-0300` }, operations: [] })) });
    if (november) {
      const closure = hrDbAdmin.collection(CLOSURES).doc(closureKey(workspaceId, '2026-11'));
      await closure.set({ workspaceId, competence: '2026-11', status: november.status, version: 2 });
      const version = closure.collection('versions').doc('2');
      if (november.member) await version.collection('people').doc(uid).set({ uid });
      if (!november.missing) await version.collection('timeBank').doc(uid).set({ uid, competence: '2026-11', closureVersion: 2,
        algorithmVersion: november.algorithmVersion, days: [{ date: '2026-11-30', lines: [], issues: [],
          ...(november.algorithmVersion === 'time-bank-v8' ? { workSpan: { first: '2026-11-30T16:00:00-0300', last: '2026-11-30T22:00:00-0300' } } : {}) }] });
    }
    if (from) process.env.DP_TIME_INTERJORNADA_FROM = from; else delete process.env.DP_TIME_INTERJORNADA_FROM;
    const generate = () => generateBankMonth(admin, { action: 'generate', competence: '2026-12', expectedVersion: 1, employeeUid: uid }, deps);
    if (waiting) {
      await assert.rejects(generate(), { code: 'PTRP_BANK_REST_PREVIOUS_PENDING' });
      assert.equal((await december.collection('versions').doc('1').collection('timeBank').doc(uid).get()).exists, false);
      return null;
    }
    const month = await generate();
    const first = month.days.find((day) => day.date === '2026-12-01');
    return { month, first, rest: first.lines.filter((line) => line.reason === 'rest_suppressed') };
  }

  const paid = await scenario({ from: '2026-12-01', november: { status: 'closed', algorithmVersion: 'time-bank-v8' } });
  assert.deepEqual(paid.rest.map((line) => [line.nature, line.minutes, line.ratePercent]), [['payroll_indemnity', 120, 50]]);
  assert.deepEqual(paid.month.restRule, { from: '2026-12-01', previousClosureVersion: 2 });
  assert.equal(paid.month.totals.restIndemnity, 120);

  const old = await scenario({ from: '2026-12-01', november: { status: 'closed', algorithmVersion: 'time-bank-v7' } });
  assert.deepEqual(old.rest, []);
  assert.deepEqual(old.first.restReview, { reason: 'previous_unavailable' });

  const open = await scenario({ from: '2026-12-01', november: { status: 'open', algorithmVersion: 'time-bank-v8' } });
  assert.deepEqual(open.rest, []);
  assert.deepEqual(open.first.restReview, { reason: 'previous_unavailable' });
  assert.deepEqual(open.month.restRule, { from: '2026-12-01', previousClosureVersion: null });

  // Mês anterior fechado, pessoa da equipe e sem apuração: dezembro não é gravado até ela existir.
  await scenario({ from: '2026-12-01', november: { status: 'closed', missing: true, member: true }, waiting: true });
  const newcomer = await scenario({ from: '2026-12-01', november: { status: 'closed', missing: true } });
  assert.deepEqual(newcomer.first.restReview, { reason: 'previous_unavailable' });

  const off = await scenario({ from: null, november: { status: 'closed', algorithmVersion: 'time-bank-v8' } });
  assert.deepEqual(off.rest, []);
  assert.equal(off.first.restReview, undefined);
  assert.equal(off.month.restRule, undefined);
  assert.equal(off.first.workSpan.first, '2026-12-01T07:00:00-0300');
});

test('decisão do DP destrava a liberação, pode ser alterada e cai quando o mês é fechado de novo', async (t) => {
  const previousFlag = process.env.DP_TIME_INTERJORNADA_FROM;
  t.after(() => { if (previousFlag === undefined) delete process.env.DP_TIME_INTERJORNADA_FROM; else process.env.DP_TIME_INTERJORNADA_FROM = previousFlag; });
  delete process.env.DP_TIME_INTERJORNADA_FROM;
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2027-01-05T12:00:00.000Z') };
  const workspaceId = `break-${randomUUID().slice(0, 8)}-ws`;
  const uid = `${workspaceId}-employee`;
  const unitId = `${workspaceId}-unit`;
  const admin = { decoded: { uid: `${workspaceId}-admin` }, userDoc: { id: `${workspaceId}-admin`, unitIds: [] }, profileId: null,
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  const coverageId = createHash('sha256').update(`${workspaceId}:time:unit:${unitId}`).digest('hex');
  await Promise.all([
    dbAdmin.collection('users').doc(uid).set({ isActive: true, unitIds: [unitId] }),
    dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Unidade do intervalo' }),
    dbAdmin.collection('users').doc(admin.decoded.uid).set({ isActive: true, profileId: `${admin.decoded.uid}-profile`, unitIds: [unitId] }),
    dbAdmin.collection('profiles').doc(`${admin.decoded.uid}-profile`).set({ isDefaultAdmin: true, permissions: structuredClone(defaultAdminPermissions) }),
    dbAdmin.collection('dp_responsibilityCoverages').doc(coverageId).set({ workspaceId, activity: 'time', scope: { kind: 'unit', id: unitId },
      levels: [{ kind: 'people', personIds: [admin.decoded.uid] }], state: 'active', version: 1 }),
  ]);
  const closure = hrDbAdmin.collection(CLOSURES).doc(closureKey(workspaceId, '2026-12'));
  const freeze = async (version) => {
    await closure.set({ workspaceId, competence: '2026-12', status: 'closed', version, peopleCount: 1 });
    await closure.collection('versions').doc(String(version)).collection('people').doc(uid).set({ uid, name: null, absences: [], shiftSwaps: [], adjustments: [],
      breakReviewDates: ['2026-12-01'] });
    await generateBankMonth(admin, { action: 'generate', competence: '2026-12', expectedVersion: version, employeeUid: uid }, deps);
  };
  await freeze(1);
  const status = async () => (await readPayrollReadiness(admin, '2026-12', deps)).people[0];
  assert.match((await status()).reason, /Decida o intervalo de 01\/12/);
  const view = () => readBreakDecisions(admin, { competence: '2026-12', employeeUid: uid }, deps);
  assert.deepEqual((await view()).items.map((item) => [item.date, item.restKind, item.required, item.decision]), [['2026-12-01', 'intrajornada', true, null]]);

  const input = { action: 'decide_break', operationId: randomUUID(), employeeUid: uid, date: '2026-12-01', restKind: 'intrajornada', minutes: 40, expectedVersion: 1,
    expectedDecisionId: null, reason: 'Intervalo conferido com a pessoa.' };
  await assert.rejects(decideBreak(admin, { ...input, operationId: randomUUID(), minutes: 121 }, deps), { code: 'PTRP_BREAK_DECISION_MINUTES' });
  await assert.rejects(decideBreak({ ...admin, decoded: { uid }, userDoc: { id: uid, unitIds: [] } }, input, deps), { code: 'PTRP_BREAK_DECISION_FORBIDDEN' });
  const closerOnly = structuredClone(defaultGuestPermissions);
  closerOnly.dp.timeClosure = { close: true, reopen: false };
  await assert.rejects(decideBreak({ ...admin, isDefaultAdmin: false, permissions: closerOnly }, input, deps), { code: 'PTRP_BREAK_DECISION_FORBIDDEN' });
  await assert.rejects(decideBreak(admin, { ...input, operationId: randomUUID(), expectedVersion: 9 }, deps), { code: 'PTRP_CLOSURE_VERSION_CONFLICT' });
  await assert.rejects(decideBreak(admin, { ...input, operationId: randomUUID(), date: '2026-12-02' }, deps), { code: 'PTRP_BREAK_DECISION_NOTHING' });
  await assert.rejects(decideBreak(admin, { ...input, operationId: randomUUID(), restKind: 'interjornada' }, deps), { code: 'PTRP_BREAK_DECISION_NOTHING' });

  const first = await decideBreak(admin, input, deps);
  assert.equal((await decideBreak(admin, input, deps)).id, first.id);
  await assert.rejects(decideBreak(admin, { ...input, minutes: 50 }, deps), { code: 'PTRP_BANK_OPERATION_CONFLICT' });
  assert.doesNotMatch((await status()).reason, /Decida o intervalo/);
  assert.deepEqual((await view()).items[0].decision.minutes, 40);

  // Quem decide sem ter visto a decisão vigente é recusado.
  await assert.rejects(decideBreak(admin, { ...input, operationId: randomUUID(), minutes: 10 }, deps), { code: 'PTRP_BREAK_DECISION_CHANGED' });
  // Sem estorno, nem pelo DP nem pela própria pessoa.
  for (const [actor, code] of [[admin, 'PTRP_BREAK_DECISION_REVERSAL_FORBIDDEN'],
    [{ ...admin, decoded: { uid }, userDoc: { id: uid, unitIds: [] } }, 'DP_TIME_COVERAGE_FORBIDDEN']]) {
    await assert.rejects(reverseBankMovement(actor, { action: 'reverse', employeeUid: uid, date: '2026-12-01', movementId: first.id, reason: 'Tentativa de estorno.' }, deps),
      { code });
  }
  await decideBreak(admin, { ...input, expectedDecisionId: first.id, operationId: randomUUID(), minutes: 0, reason: 'Pausa feita e não registrada.' }, { ...deps, now: () => new Date('2027-01-05T13:00:00.000Z') });
  assert.equal((await view()).items[0].decision.minutes, 0);
  assert.doesNotMatch((await status()).reason, /Decida o intervalo/);
  assert.equal((await closure.collection('timeBankMovements').get()).size, 2);


  // O motivo é interno: o extrato leva a linha resultante, sem o movimento da decisão nem o texto.
  const policyRef = dbAdmin.collection('dp_overtimePolicies').doc(`${workspaceId}-policy`);
  await policyRef.set({ lineageId: policyRef.id, version: 1, status: 'published', name: 'Banco do ensaio', applicability: { scope: { kind: 'company' }, collaboratorIds: [uid] },
    validFrom: '2026-12-01', externalCoverageRule: 'origin', categories: [{ id: 'folha', name: 'Folha', trigger: 'workday', ratePercent: 50, destination: 'payroll', requiresApproval: false }],
    timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review' } });
  t.after(() => policyRef.delete());
  await decideBreak(admin, { ...input, expectedDecisionId: (await view()).items[0].decision.id, operationId: randomUUID(), minutes: 25, reason: 'Texto interno do DP.' },
    { ...deps, now: () => new Date('2027-01-05T14:00:00.000Z') });
  const holder = { ...admin, decoded: { uid }, userDoc: { id: uid, unitIds: [] } };
  for (const actor of [holder, admin]) {
    const extract = await readBankStatement(actor, { employeeUid: uid, date: '2026-12-31' }, deps);
    assert.deepEqual(extract.statement.lines.filter((item) => item.line.reason === 'break_suppressed').map((item) => item.line.minutes), [25]);
    assert.deepEqual(extract.statement.movements, []);
    assert.doesNotMatch(JSON.stringify(extract), /Texto interno do DP|Pausa feita e não registrada|Intervalo conferido com a pessoa/);
  }
  assert.equal((await readBreakDecisions(holder, { competence: '2026-12', employeeUid: uid }, deps)).items[0].decision.reason, '');

  await freeze(2);
  assert.match((await status()).reason, /Decida o intervalo de 01\/12/);
  assert.equal((await view()).items[0].decision, null);
});

test('hora do banco paga com mês anterior faltando sai sem faixa; mês anterior à participação não conta', async (t) => {
  const previous = process.env.DP_TIME_PARTICIPANTS;
  t.after(() => { if (previous === undefined) delete process.env.DP_TIME_PARTICIPANTS; else process.env.DP_TIME_PARTICIPANTS = previous; });
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2027-01-05T12:00:00.000Z') };
  const workspaceId = `lots-${randomUUID().slice(0, 8)}-ws`;
  const uid = `${workspaceId}-employee`;
  const admin = { decoded: { uid: `${workspaceId}-admin` }, userDoc: { id: `${workspaceId}-admin`, unitIds: [] }, profileId: null,
    permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
  await dbAdmin.collection('users').doc(uid).set({ isActive: true });
  const policyRef = dbAdmin.collection('dp_overtimePolicies').doc(`${workspaceId}-policy`);
  await policyRef.set({ lineageId: policyRef.id, version: 1, status: 'published', name: 'Banco do ensaio', applicability: { scope: { kind: 'company' }, collaboratorIds: [uid] },
    validFrom: '2026-11-01', externalCoverageRule: 'origin', categories: [{ id: 'banco', name: 'Banco', trigger: 'workday', ratePercent: 50, destination: 'time_bank', bankCreditFactor: 1, requiresApproval: false }],
    timeBank: { enabled: true, allowNegativeBalance: true, expiredBalanceDestination: 'review' } });
  t.after(() => policyRef.delete());
  const december = hrDbAdmin.collection(CLOSURES).doc(closureKey(workspaceId, '2026-12'));
  await december.set({ workspaceId, competence: '2026-12', status: 'closed', version: 1, peopleCount: 1 });
  await december.collection('versions').doc('1').collection('timeBank').doc(uid).set({ uid, competence: '2026-12', closureVersion: 1, algorithmVersion: 'time-bank-v8',
    days: [{ date: '2026-12-02', issues: [], lines: [{ nature: 'bank_credit', minutes: 60, reason: 'worked_more', ratePercent: 50, factor: 1, categoryId: 'banco' }] }] });
  await december.collection('timeBankMovements').doc('pay').set({ id: 'pay', uid, date: '2026-12-20', competence: '2026-12', status: 'active', kind: 'payroll', minutes: 60,
    reason: 'Pagamento do ensaio.', createdAt: '2026-12-20T12:00:00Z', createdBy: 'dp', line: { nature: 'bank_debit', minutes: 60, reason: 'payroll_settlement' },
    counterLine: { nature: 'payroll_overtime', minutes: 60, reason: 'payroll_settlement' } });
  const paidOrigin = async (participation) => {
    process.env.DP_TIME_PARTICIPANTS = participation;
    const extract = await readBankStatement(admin, { employeeUid: uid, date: '2026-12-31' }, deps);
    return extract.statement.lines.filter((item) => item.line.nature === 'payroll_overtime').map((item) => item.line.origin?.ratePercent ?? null);
  };
  // Novembro está aberto e a pessoa participava dele: a faixa não é afirmada.
  assert.deepEqual(await paidOrigin(`${uid}@2026-11-01`), [null]);
  assert.deepEqual(await paidOrigin(`${uid}@2026-12-01`), [50]);
});

test('hora noturna reduzida só vale a partir da data configurada e fica registrada na apuração', async (t) => {
  const previous = process.env.DP_TIME_NIGHT_REDUCED_FROM;
  t.after(() => { if (previous === undefined) delete process.env.DP_TIME_NIGHT_REDUCED_FROM; else process.env.DP_TIME_NIGHT_REDUCED_FROM = previous; });
  const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: hrDbAdmin, now: () => new Date('2027-01-05T12:00:00.000Z') };
  async function december(from) {
    if (from) process.env.DP_TIME_NIGHT_REDUCED_FROM = from; else delete process.env.DP_TIME_NIGHT_REDUCED_FROM;
    const workspaceId = `night-${randomUUID().slice(0, 8)}-ws`;
    const uid = `${workspaceId}-employee`;
    const admin = { decoded: { uid: `${workspaceId}-admin` }, userDoc: { id: `${workspaceId}-admin`, unitIds: [] }, profileId: null,
      permissions: structuredClone(defaultAdminPermissions), isDefaultAdmin: true, workspace_id: workspaceId };
    await dbAdmin.collection('users').doc(uid).set({ isActive: true });
    const closure = hrDbAdmin.collection(CLOSURES).doc(closureKey(workspaceId, '2026-12'));
    await closure.set({ workspaceId, competence: '2026-12', status: 'closed', version: 1, peopleCount: 1 });
    await closure.collection('versions').doc('1').collection('people').doc(uid).set({ uid, name: null, absences: [], shiftSwaps: [],
      adjustments: ['01', '02'].flatMap((day) => ['21:00', '23:00'].map((time, index) => ({ id: `${day}-${index}`, workDate: `2026-12-${day}`, kind: 'include', status: 'approved',
        original: null, inclusion: { markedAt: `2026-12-${day}T${time}:00-0300` }, operations: [] }))) });
    const month = await generateBankMonth(admin, { action: 'generate', competence: '2026-12', expectedVersion: 1, employeeUid: uid }, deps);
    return { month, days: ['2026-12-01', '2026-12-02'].map((date) => { const day = month.days.find((item) => item.date === date); return [day.workedMinutes, day.nightMinutes, day.nightSplit ?? null]; }) };
  }
  const off = await december(null);
  assert.deepEqual(off.days, [[120, 60, null], [120, 60, null]]);
  assert.equal(off.month.nightFrom, undefined);
  const on = await december('2026-12-02');
  assert.deepEqual(on.days[0], [120, 60, null]);
  assert.deepEqual(on.days[1].slice(0, 2), [120, 60]);
  assert.equal(on.days[1][2].normal + on.days[1][2].overtime, 69);
  assert.equal(on.month.nightFrom, '2026-12-02');
});
