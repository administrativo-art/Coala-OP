import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { competenceDocument, type OrganizationClosureDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { payrollCycleContextSchema, payrollCycleQuerySchema, preparePayrollCycleSchema, type RegionalPayrollCycle } from './model';
import { isCurrentPayrollTeam, readRegionalLaunchTeam, payrollClosureStale } from './launch-team.server';
import { payrollCycleId, payrollSemanticHash } from './semantic-hash';

const cycles = (db: Firestore) => db.collection('dp_payrollCycles');
const audit = (db: Firestore) => db.collection('dp_payrollCycleEvents');
const fail = (code: string, message: string, kind: 'CONFLICT' | 'AUTHORIZATION' | 'DATA_INTEGRITY' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage: message });
export { payrollCycleId };

type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date() };

/** Month context for payroll-only operators; no point roster or global directory is exposed. */
export async function listRegionalPayrollContext(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollCycleContextSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'view');
  let lastKey = '';
  if (input.cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (parsed.competence !== input.competence || parsed.workspaceId !== actor.workspace_id || typeof parsed.lastKey !== 'string') throw new Error();
      lastKey = parsed.lastKey;
    } catch { throw fail('DP_PAYROLL_CONTEXT_CURSOR_INVALID', 'Atualize a lista de regionais.'); }
  }
  const closure = await competenceDocument(deps.hrDb, actor.workspace_id, input.competence).get();
  const organizations = (closure.get('organizations') ?? {}) as Record<string, { status?: string; version?: number;
    peopleCount?: number; unitIds?: string[]; manifestHash?: string }>;
  const keys = Object.keys(organizations).filter((key) => /^(none|(org|unit):[A-Za-z0-9_-]{1,128})$/.test(key)).sort();
  const after = lastKey ? keys.findIndex((key) => key === lastKey) + 1 : 0;
  if (lastKey && after === 0) throw fail('DP_PAYROLL_CONTEXT_CURSOR_INVALID', 'Atualize a lista de regionais.');
  const page = keys.slice(after, after + input.limit), hasMore = after + input.limit < keys.length;
  const visible = [];
  for (const key of page) {
    try { await assertOrganizationAccess(actor, deps.mainDb, key as ClosureOrganizationKey, organizations[key].unitIds ?? []); }
    catch (error) { if ((error as { code?: string }).code === 'PTRP_CLOSURE_ORGANIZATION_FORBIDDEN') continue; throw error; }
    visible.push(key);
  }
  const result = await Promise.all(visible.map(async (key) => {
    const id = key.slice(key.indexOf(':') + 1);
    const name = key === 'none' ? 'Sem unidade financeira' : String((await (key.startsWith('org:')
      ? deps.mainDb.collection('dp_unitOrganizations').doc(id).get()
      : deps.mainDb.collection('dp_units').doc(id).get())).get('name') ?? key);
    const entry = organizations[key];
    const scope = { workspaceId: actor.workspace_id, competence: input.competence, organizationKey: key, closureVersion: Number(entry.version ?? 0) };
    let personCount: number | null = null;
    if (entry.status === 'closed') {
      try { personCount = (await readRegionalLaunchTeam(deps.hrDb, scope, undefined, closure)).people.length; }
      catch (cause) {
        if (!(cause instanceof AppError) || cause.code !== 'DP_PAYROLL_CLOSURE_STALE') throw cause;
      }
    }
    return { organizationKey: key, name, status: entry.status === 'closed' ? 'closed' : 'open',
      closureVersion: Number(entry.version ?? 0), personCount,
      cycleId: entry.status === 'closed' && entry.version && personCount !== 0 ? payrollCycleId(actor.workspace_id, input.competence, key, entry.version) : null };
  }));
  return { regions: result, nextCursor: hasMore && page.length ? Buffer.from(JSON.stringify({
    workspaceId: actor.workspace_id, competence: input.competence, lastKey: page.at(-1) })).toString('base64url') : null };
}
export function assertPayrollCyclePermission(actor: ServerUserContext, permission: keyof NonNullable<ServerUserContext['permissions']['dp']['payroll']>) {
  if (actor.viewAs || actor.permissions.dp?.view !== true || actor.permissions.dp?.payroll?.view !== true
    || actor.permissions.dp?.payroll?.[permission] !== true) {
    throw fail('DP_PAYROLL_PERMISSION_DENIED', 'Sem permissão para esta etapa da folha.', 'AUTHORIZATION');
  }
}

export async function prepareRegionalPayrollCycle(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = preparePayrollCycleSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'sendToAccountant');
  const closureRef = competenceDocument(deps.hrDb, actor.workspace_id, input.competence);
  const closure = await closureRef.get();
  const entry = (closure.data() as OrganizationClosureDocument | undefined)?.organizations?.[input.organizationKey];
  if (entry?.status !== 'closed' || entry.version !== input.closureVersion || !entry.unitIds?.length)
    throw fail('DP_PAYROLL_CLOSURE_CHANGED', 'Feche e confira esta regional antes de preparar a folha.');
  await assertOrganizationAccess(actor, deps.mainDb, input.organizationKey as ClosureOrganizationKey, entry.unitIds);
  const scope = { workspaceId: actor.workspace_id, ...input };
  const id = payrollCycleId(actor.workspace_id, input.competence, input.organizationKey, input.closureVersion);
  const ref = cycles(deps.hrDb).doc(id);
  return deps.hrDb.runTransaction(async (tx) => {
    const [team, prior] = await Promise.all([readRegionalLaunchTeam(deps.hrDb, scope, tx), tx.get(ref)]);
    const { subjectKeys } = team;
    if (team.entry.manifestHash !== entry.manifestHash || payrollSemanticHash(team.entry.unitIds) !== payrollSemanticHash(entry.unitIds))
      throw payrollClosureStale();
    if (!subjectKeys.length) throw fail('DP_PAYROLL_NO_LAUNCH_PEOPLE', 'Esta regional não tem pessoas para lançamento nesta versão.');
    const operationHash = payrollSemanticHash({ actorUid: actor.decoded.uid, ...input, manifestHash: entry.manifestHash, subjectKeys });
    if (prior.exists) {
      const previous = prior.data() as RegionalPayrollCycle;
      if (previous.personCount !== subjectKeys.length || payrollSemanticHash(previous.subjectKeys) !== payrollSemanticHash(subjectKeys)
        || previous.closureManifestHash !== entry.manifestHash) throw payrollClosureStale();
      if (previous.operationId !== input.operationId || previous.operationHash !== operationHash) {
        throw fail('DP_PAYROLL_CYCLE_EXISTS', 'O ciclo regional já foi preparado por outra operação. Atualize a tela.');
      }
      return previous;
    }
    const at = deps.now().toISOString();
    const value: RegionalPayrollCycle = { id, workspaceId: actor.workspace_id, competence: input.competence,
      organizationKey: input.organizationKey, closureVersion: input.closureVersion, closureManifestHash: entry.manifestHash,
      unitIds: entry.unitIds, personCount: subjectKeys.length, subjectKeys, status: 'prepared', macro: 'payroll', micro: 'ready_to_send',
      revision: 1, preparedAt: at, preparedBy: actor.decoded.uid, actorKeys: [`main.users:${actor.decoded.uid}`],
      operationId: input.operationId, operationHash };
    tx.create(ref, value);
    tx.create(audit(deps.hrDb).doc(`${id}_1`), { workspaceId: actor.workspace_id, cycleId: id, competence: input.competence,
      organizationKey: input.organizationKey, closureVersion: input.closureVersion, action: 'prepared', revision: 1,
      actorKeys: [`main.users:${actor.decoded.uid}`], actorUid: actor.decoded.uid, at });
    return value;
  });
}

export async function readRegionalPayrollCycle(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollCycleQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  if (actor.permissions.dp?.view !== true || actor.permissions.dp?.payroll?.view !== true || actor.viewAs) {
    throw fail('DP_PAYROLL_PERMISSION_DENIED', 'Sem permissão para consultar a folha.', 'AUTHORIZATION');
  }
  const ref = cycles(deps.hrDb).doc(payrollCycleId(actor.workspace_id, input.competence, input.organizationKey, input.closureVersion));
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.get('workspaceId') !== actor.workspace_id) return null;
  const data = snapshot.data() as RegionalPayrollCycle;
  if (data.id !== ref.id || data.competence !== input.competence || data.organizationKey !== input.organizationKey
    || data.closureVersion !== input.closureVersion) return null;
  await assertOrganizationAccess(actor, deps.mainDb, input.organizationKey as ClosureOrganizationKey, data.unitIds);
  const stale = !(await isCurrentPayrollTeam(deps.hrDb, data));
  return { cycle: data, stale };
}
