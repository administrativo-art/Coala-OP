import { assertFirestoreEmulatorSafety } from '../tests/helpers/firestore-emulator-safety.mjs';

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};
const allowed = new Set(['--workspace', '--limit', '--cursor', '--apply-emulator', '--expected-fingerprint']);
if (args.some((arg) => arg.startsWith('--') && !allowed.has(arg))) throw new Error('Opção desconhecida.');
const workspaceId = option('--workspace');
const limit = option('--limit') ? Number(option('--limit')) : 20;
const cursor = option('--cursor');
const apply = args.includes('--apply-emulator');
const expectedFingerprint = option('--expected-fingerprint');
if (!workspaceId || !Number.isInteger(limit) || limit < 1 || limit > 20
  || apply && !expectedFingerprint || !apply && expectedFingerprint) {
  throw new Error('Use --workspace ID [--limit 1..20] [--cursor OPACO]; --apply-emulator exige --expected-fingerprint do dry-run.');
}
// Esta versão da rotina não possui modo de consulta/escrita em banco real.
if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_PROJECT_ID !== 'demo-coala-repository') {
  throw new Error('Esta rotina só consulta e grava no emulador demo-coala-repository.');
}
assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
const { dbAdmin } = await import('../src/lib/firebase-admin.ts');
const { planLegacyCoveragePage, applyLegacyCoveragePageInEmulator } = await import('../src/features/dp/responsibility-coverage/migration.server.ts');
const plan = await planLegacyCoveragePage(dbAdmin, workspaceId, { limit, cursor });
const summary = { mode: apply ? 'apply-emulator' : 'dry-run', workspaceId, cursor: plan.cursor,
  nextCursor: plan.nextCursor, scanned: plan.scanned, fingerprint: plan.fingerprint,
  rows: plan.rows.map((row) => ({ sourceId: row.sourceId, targetId: row.targetId, scope: row.scope,
    sourceVersion: row.sourceVersion, sourceFingerprint: row.sourceFingerprint,
    targetVersion: row.targetVersion, status: row.status, reason: row.reason })) };
if (!apply) console.log(JSON.stringify(summary, null, 2));
else {
  const result = await applyLegacyCoveragePageInEmulator(dbAdmin, workspaceId, { limit, cursor, expectedFingerprint: expectedFingerprint! });
  console.log(JSON.stringify({ ...summary, result }, null, 2));
}
