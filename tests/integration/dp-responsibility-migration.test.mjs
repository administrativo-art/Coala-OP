import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { responsibilityCoverageId } = await import('../../src/features/dp/responsibility-coverage/service.server.ts');
const { planLegacyCoveragePage, applyLegacyCoveragePageInEmulator } = await import('../../src/features/dp/responsibility-coverage/migration.server.ts');

async function fixture(label) {
  const workspaceId = `${label}-${randomUUID().slice(0, 8)}`;
  const unitId = `${workspaceId}-unit`, uid = `${workspaceId}-dp`, profileId = `${uid}-profile`;
  const scope = { kind: 'unit', id: unitId };
  const sourceId = responsibilityCoverageId(workspaceId, 'absences', scope);
  const targetId = responsibilityCoverageId(workspaceId, 'time', scope);
  const sourceRef = dbAdmin.collection('dp_responsibilityCoverages').doc(sourceId);
  const targetRef = dbAdmin.collection('dp_responsibilityCoverages').doc(targetId);
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ name: 'Unidade do ensaio' }),
    dbAdmin.collection('users').doc(uid).set({ username: 'DP sintético', isActive: true, profileId, unitIds: [unitId] }),
    dbAdmin.collection('profiles').doc(profileId).set({ permissions: { dp: { view: true, requests: { review: true } } } }),
    sourceRef.set({ id: sourceId, workspaceId, activity: 'absences', scope, levels: [{ kind: 'people', personIds: [uid] }],
      state: 'active', version: 1, createdAt: '2026-01-01T00:00:00Z' }),
  ]);
  return { workspaceId, sourceRef, targetRef, sourceId, targetId, scope,
    cleanup: () => Promise.all([
      sourceRef.delete(), targetRef.delete(), dbAdmin.collection('dp_responsibilityCoverageAudit').doc(`${targetId}_1`).delete(),
      dbAdmin.collection('dp_units').doc(unitId).delete(), dbAdmin.collection('users').doc(uid).delete(),
      dbAdmin.collection('profiles').doc(profileId).delete(),
    ]) };
}

test('migração dry-run é idempotente e preserva origem e histórico no emulador', async (t) => {
  const data = await fixture('migration-idempotent');
  t.after(data.cleanup);
  const before = (await data.sourceRef.get()).data();
  const plan = await planLegacyCoveragePage(dbAdmin, data.workspaceId, { limit: 1 });
  assert.equal(plan.rows[0].status, 'ready');
  assert.equal((await data.targetRef.get()).exists, false, 'dry-run não grava');
  const applied = await applyLegacyCoveragePageInEmulator(dbAdmin, data.workspaceId,
    { limit: 1, expectedFingerprint: plan.fingerprint });
  assert.equal(applied.results[0].status, 'created');
  assert.deepEqual((await data.sourceRef.get()).data(), before);
  assert.equal((await data.targetRef.get()).get('activity'), 'time');
  assert.deepEqual((await data.targetRef.get()).get('participantKeys'), [`main.users:${data.workspaceId}-dp`]);
  assert.deepEqual((await data.targetRef.get()).get('actorKeys'), []);
  const audit = await dbAdmin.collection('dp_responsibilityCoverageAudit').doc(`${data.targetId}_1`).get();
  assert.equal(audit.get('actorType'), 'migration');
  assert.equal(audit.get('actorUid'), null);
  assert.deepEqual(audit.get('participantKeys'), [`main.users:${data.workspaceId}-dp`]);
  assert.deepEqual(audit.get('actorKeys'), []);
  const repeatedPlan = await planLegacyCoveragePage(dbAdmin, data.workspaceId, { limit: 1 });
  assert.equal(repeatedPlan.fingerprint, plan.fingerprint);
  assert.equal(repeatedPlan.rows[0].status, 'already_migrated');
  const repeated = await applyLegacyCoveragePageInEmulator(dbAdmin, data.workspaceId,
    { limit: 1, expectedFingerprint: plan.fingerprint });
  assert.equal(repeated.results[0].status, 'already_migrated');
  assert.equal((await data.targetRef.get()).get('version'), 1);
});

test('migração recusa mudanças de origem/alvo e configuração time manual', async (t) => {
  const changed = await fixture('migration-changed');
  const manual = await fixture('migration-manual');
  t.after(async () => { await Promise.all([changed.cleanup(), manual.cleanup()]); });
  const first = await planLegacyCoveragePage(dbAdmin, changed.workspaceId);
  await changed.sourceRef.update({ version: 2 });
  await assert.rejects(applyLegacyCoveragePageInEmulator(dbAdmin, changed.workspaceId,
    { expectedFingerprint: first.fingerprint }), { code: 'DP_COVERAGE_MIGRATION_PLAN_CHANGED' });
  assert.equal((await changed.targetRef.get()).exists, false);
  const second = await planLegacyCoveragePage(dbAdmin, changed.workspaceId);
  await applyLegacyCoveragePageInEmulator(dbAdmin, changed.workspaceId, { expectedFingerprint: second.fingerprint });
  await changed.targetRef.update({ state: 'draft', version: 2 });
  const conflict = await planLegacyCoveragePage(dbAdmin, changed.workspaceId);
  assert.equal(conflict.rows[0].reason, 'target_configured_or_changed');
  await assert.rejects(applyLegacyCoveragePageInEmulator(dbAdmin, changed.workspaceId,
    { expectedFingerprint: second.fingerprint }), { code: 'DP_COVERAGE_MIGRATION_PLAN_CHANGED' });
  await manual.targetRef.set({ workspaceId: manual.workspaceId, activity: 'time', scope: manual.scope,
    levels: [], state: 'draft', version: 4, createdBy: 'human-configured' });
  const manualPlan = await planLegacyCoveragePage(dbAdmin, manual.workspaceId);
  assert.equal(manualPlan.rows[0].reason, 'target_configured_or_changed');
  await assert.rejects(applyLegacyCoveragePageInEmulator(dbAdmin, manual.workspaceId,
    { expectedFingerprint: manualPlan.fingerprint }), { code: 'DP_COVERAGE_MIGRATION_CONFLICT' });
  assert.equal((await manual.targetRef.get()).get('createdBy'), 'human-configured');
});

test('migração pagina a atividade legada por workspace sem depender do tamanho da coleção', async (t) => {
  const data = await fixture('migration-pages');
  const secondUnitId = `${data.workspaceId}-other-unit`, secondScope = { kind: 'unit', id: secondUnitId };
  const secondId = responsibilityCoverageId(data.workspaceId, 'absences', secondScope);
  const secondRef = dbAdmin.collection('dp_responsibilityCoverages').doc(secondId);
  const unitRef = dbAdmin.collection('dp_units').doc(secondUnitId);
  t.after(async () => { await Promise.all([data.cleanup(), secondRef.delete(), unitRef.delete()]); });
  await Promise.all([
    unitRef.set({ name: 'Outra unidade' }),
    secondRef.set({ id: secondId, workspaceId: data.workspaceId, activity: 'absences', scope: secondScope,
      levels: [], state: 'draft', version: 1 }),
  ]);
  const first = await planLegacyCoveragePage(dbAdmin, data.workspaceId, { limit: 1 });
  assert.equal(first.scanned, 1);
  assert.ok(first.nextCursor);
  const next = await planLegacyCoveragePage(dbAdmin, data.workspaceId, { limit: 1, cursor: first.nextCursor });
  assert.equal(next.scanned, 1);
  assert.equal(next.nextCursor, null);
  assert.notEqual(first.rows[0].sourceId, next.rows[0].sourceId);
});
