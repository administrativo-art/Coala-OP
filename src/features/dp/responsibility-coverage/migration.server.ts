import 'server-only';

import { createHash } from 'node:crypto';
import { FieldPath, type DocumentData, type Firestore, type Query } from 'firebase-admin/firestore';

import { AppError } from '@/lib/observability/app-error';
import type { DPResponsibilityCoverage, DPResponsibilityScope } from '@/types';
import { responsibilityLevelSchema } from './schemas';
import { responsibilityParticipantKeys } from './model';
import { responsibilityCoverageId, responsibilityScopeKey, resolveResponsibilityCoverage } from './service.server';

const MIGRATION_ID = 'dp-coverage-absences-to-time-v1';
const MAX_PAGE = 20;
type Status = 'ready' | 'already_migrated' | 'conflict';
type PlanRow = { sourceId: string; targetId: string | null; scope: DPResponsibilityScope | null;
  sourceVersion: number | null; sourceFingerprint: string; targetVersion: number | null;
  status: Status; reason: string | null };
export type LegacyCoverageMigrationPage = { workspaceId: string; cursor: string | null; nextCursor: string | null;
  scanned: number; rows: PlanRow[]; fingerprint: string };

function fail(code: string, safeMessage: string) {
  return new AppError({ code, kind: 'CONFLICT', safeMessage });
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    if ('toDate' in value && typeof value.toDate === 'function') return value.toDate().toISOString();
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const targetBody = (data: DocumentData) => Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'migration'));
function validSource(id: string, data: DocumentData, workspaceId: string): data is DPResponsibilityCoverage {
  return data.workspaceId === workspaceId && data.activity === 'absences' && data.scope
    && ['unit', 'unit_group'].includes(data.scope.kind) && typeof data.scope.id === 'string'
    && /^[A-Za-z0-9_-]{1,128}$/.test(data.scope.id)
    && id === responsibilityCoverageId(workspaceId, 'absences', data.scope)
    && Number.isSafeInteger(data.version) && data.version > 0 && ['draft', 'active'].includes(data.state)
    && Array.isArray(data.levels) && data.levels.length <= 20
    && data.levels.every((level: unknown) => responsibilityLevelSchema.safeParse(level).success);
}
function cursorId(value: string | undefined, workspaceId: string) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { v: number; workspaceId: string; lastId: string };
    if (parsed.v === 1 && parsed.workspaceId === workspaceId && /^[A-Za-z0-9_-]{1,128}$/.test(parsed.lastId)) return parsed.lastId;
  } catch { /* cursor inválido */ }
  throw fail('DP_COVERAGE_MIGRATION_CURSOR_INVALID', 'Cursor do ensaio inválido.');
}

/** Lê só uma página de `absences`; não grava, não consulta pessoas fora da resolução limitada de Coberturas. */
export async function planLegacyCoveragePage(db: Firestore, workspaceId: string, options: { limit?: number; cursor?: string } = {}): Promise<LegacyCoverageMigrationPage> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) throw fail('DP_COVERAGE_MIGRATION_WORKSPACE_INVALID', 'Workspace inválido.');
  const limit = options.limit ?? MAX_PAGE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE) throw fail('DP_COVERAGE_MIGRATION_LIMIT_INVALID', 'O lote deve ter de 1 a 20 configurações.');
  const lastId = cursorId(options.cursor, workspaceId);
  let query: Query = db.collection('dp_responsibilityCoverages').where('workspaceId', '==', workspaceId).where('activity', '==', 'absences')
    .orderBy(FieldPath.documentId());
  if (lastId) query = query.startAfter(lastId);
  const page = await query.limit(limit + 1).get();
  const scanned = page.docs.slice(0, limit);
  const rows: PlanRow[] = [];
  for (const document of scanned) {
    const source = document.data(), sourceFingerprint = fingerprint(source);
    if (!validSource(document.id, source, workspaceId)) {
      rows.push({ sourceId: document.id, targetId: null, scope: null, sourceVersion: Number.isSafeInteger(source.version) ? source.version : null,
        sourceFingerprint, targetVersion: null, status: 'conflict', reason: 'source_invalid' });
      continue;
    }
    const targetId = responsibilityCoverageId(workspaceId, 'time', source.scope);
    const target = await db.collection('dp_responsibilityCoverages').doc(targetId).get();
    let status: Status = 'ready', reason: string | null = null;
    if (target.exists) {
      const data = target.data()!;
      const migration = data.migration as { id?: string; sourceId?: string; sourceVersion?: number;
        sourceFingerprint?: string; targetFingerprint?: string } | undefined;
      if (migration?.id === MIGRATION_ID && migration.sourceId === document.id && migration.sourceVersion === source.version
        && migration.sourceFingerprint === sourceFingerprint && migration.targetFingerprint === fingerprint(targetBody(data))) {
        status = 'already_migrated';
      } else { status = 'conflict'; reason = 'target_configured_or_changed'; }
    } else {
      try {
        const resolution = await resolveResponsibilityCoverage({ workspaceId, activity: 'time', scope: source.scope,
          proposed: { state: source.state, levels: source.levels, version: 1 } });
        if (!resolution.unitIds.length || source.state === 'active' && resolution.status === 'uncovered') {
          status = 'conflict'; reason = 'scope_or_candidate_unavailable';
        }
      } catch { status = 'conflict'; reason = 'resolution_failed'; }
    }
    rows.push({ sourceId: document.id, targetId, scope: source.scope, sourceVersion: source.version, sourceFingerprint,
      targetVersion: target.exists ? Number(target.get('version') ?? 0) : 0, status, reason });
  }
  const nextCursor = page.size > limit && scanned.length
    ? Buffer.from(JSON.stringify({ v: 1, workspaceId, lastId: scanned.at(-1)!.id })).toString('base64url') : null;
  // `ready` e `already_migrated` têm o mesmo fingerprint lógico para permitir repetição idempotente do mesmo plano.
  const planRows = rows.map((row) => ({ sourceId: row.sourceId, targetId: row.targetId, scope: row.scope,
    sourceVersion: row.sourceVersion, sourceFingerprint: row.sourceFingerprint,
    target: row.status === 'ready' || row.status === 'already_migrated' ? 'empty_or_same_migration' : row.targetVersion,
    conflict: row.reason }));
  return { workspaceId, cursor: options.cursor ?? null, nextCursor, scanned: scanned.length, rows,
    fingerprint: fingerprint({ migrationId: MIGRATION_ID, workspaceId, cursor: options.cursor ?? null, nextCursor, rows: planRows }) };
}

/** Escrita permitida só no emulador e só com fingerprint obtido do dry-run para a mesma página. */
export async function applyLegacyCoveragePageInEmulator(db: Firestore, workspaceId: string,
  options: { limit?: number; cursor?: string; expectedFingerprint: string }) {
  if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.NODE_ENV === 'production'
    || process.env.FIREBASE_PROJECT_ID !== 'demo-coala-repository') {
    throw fail('DP_COVERAGE_MIGRATION_EMULATOR_ONLY', 'A escrita desta rotina está restrita ao emulador demo.');
  }
  if (!/^[a-f0-9]{64}$/.test(options.expectedFingerprint)) throw fail('DP_COVERAGE_MIGRATION_PLAN_REQUIRED', 'Informe o fingerprint do dry-run.');
  const page = await planLegacyCoveragePage(db, workspaceId, options);
  if (page.fingerprint !== options.expectedFingerprint) throw fail('DP_COVERAGE_MIGRATION_PLAN_CHANGED', 'Origem ou destino mudou desde o dry-run. Gere um novo plano.');
  if (page.rows.some((row) => row.status === 'conflict')) throw fail('DP_COVERAGE_MIGRATION_CONFLICT', 'O lote contém conflitos; nada foi migrado.');
  if (!page.rows.length) return { fingerprint: page.fingerprint, results: [], nextCursor: page.nextCursor };
  const at = new Date().toISOString();
  const results = await db.runTransaction(async (tx) => {
    const reads = await tx.getAll(...page.rows.flatMap((row) => [db.collection('dp_responsibilityCoverages').doc(row.sourceId),
      db.collection('dp_responsibilityCoverages').doc(row.targetId!)]));
    const created = [];
    const writes: Array<{ ref: FirebaseFirestore.DocumentReference; data: DocumentData }> = [];
    for (const [index, row] of page.rows.entries()) {
      const sourceSnapshot = reads[index * 2], targetSnapshot = reads[index * 2 + 1];
      const source = sourceSnapshot.data();
      if (!source || !validSource(row.sourceId, source, workspaceId) || fingerprint(source) !== row.sourceFingerprint) {
        throw fail('DP_COVERAGE_MIGRATION_SOURCE_CHANGED', 'A origem mudou durante a aplicação.');
      }
      if (targetSnapshot.exists) {
        const existing = targetSnapshot.data()!;
        const migration = existing.migration;
        if (migration?.id === MIGRATION_ID && migration.sourceFingerprint === row.sourceFingerprint
          && migration.targetFingerprint === fingerprint(targetBody(existing))) {
          created.push({ sourceId: row.sourceId, status: 'already_migrated' });
          continue;
        }
        throw fail('DP_COVERAGE_MIGRATION_TARGET_CHANGED', 'A cobertura Ponto já existe ou mudou.');
      }
      const resolution = await resolveResponsibilityCoverage({ workspaceId, activity: 'time', scope: source.scope,
        reader: tx, proposed: { state: source.state, levels: source.levels, version: 1 } });
      if (!resolution.unitIds.length || source.state === 'active' && resolution.status === 'uncovered') {
        throw fail('DP_COVERAGE_MIGRATION_ELIGIBILITY_CHANGED', 'A abrangência ou elegibilidade mudou durante a aplicação.');
      }
      const target = { id: row.targetId!, workspaceId, activity: 'time', scope: source.scope,
        scopeKey: responsibilityScopeKey(source.scope), levels: source.levels, state: source.state, version: 1,
        participantKeys: responsibilityParticipantKeys(source.levels), actorKeys: [],
        createdAt: at, updatedAt: at, createdBy: `system:${MIGRATION_ID}`, updatedBy: `system:${MIGRATION_ID}` };
      writes.push({ ref: db.collection('dp_responsibilityCoverages').doc(row.targetId!), data: { ...target, migration: { id: MIGRATION_ID, sourceId: row.sourceId,
        sourceVersion: source.version, sourceFingerprint: row.sourceFingerprint, targetFingerprint: fingerprint(target) } } });
      writes.push({ ref: db.collection('dp_responsibilityCoverageAudit').doc(`${row.targetId}_1`), data: {
        workspaceId, coverageId: row.targetId, activity: 'time', scope: source.scope, version: 1, state: source.state,
        levels: source.levels, participantKeys: responsibilityParticipantKeys(source.levels), actorKeys: [],
        action: 'migrated_from_absences', sourceCoverageId: row.sourceId,
        sourceVersion: source.version, sourceFingerprint: row.sourceFingerprint, actorType: 'migration', actorUid: null, at,
      } });
      created.push({ sourceId: row.sourceId, status: 'created' });
    }
    for (const write of writes) tx.create(write.ref, write.data);
    return created;
  });
  return { fingerprint: page.fingerprint, results, nextCursor: page.nextCursor };
}
