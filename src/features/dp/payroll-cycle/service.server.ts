import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

import { competenceDocument, type OrganizationClosureDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { payrollCycleContextSchema, payrollCycleQuerySchema, preparePayrollCycleSchema, type RegionalPayrollCycle } from './model';
import { payrollSemanticHash } from './semantic-hash';

const MAX_PEOPLE = 500;
const cycles = (db: Firestore) => db.collection('dp_payrollCycles');
const audit = (db: Firestore) => db.collection('dp_payrollCycleEvents');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, message: string, kind: 'CONFLICT' | 'AUTHORIZATION' | 'DATA_INTEGRITY' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage: message });
export const payrollCycleId = (workspaceId: string, competence: string, organizationKey: string, version: number) =>
  digest([workspaceId, competence, organizationKey, version].join(':'));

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
    return { organizationKey: key, name, status: entry.status === 'closed' ? 'closed' : 'open',
      closureVersion: Number(entry.version ?? 0), personCount: Number(entry.peopleCount ?? 0),
      cycleId: entry.status === 'closed' && entry.version ? payrollCycleId(actor.workspace_id, input.competence, key, entry.version) : null };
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

function closedOrganization(data: OrganizationClosureDocument | undefined, organizationKey: string, version: number) {
  const entry = data?.organizations?.[organizationKey];
  if (entry?.status !== 'closed' || entry.version !== version || !entry.manifestHash || !entry.unitIds?.length || entry.peopleCount < 1) {
    throw fail('DP_PAYROLL_CLOSURE_CHANGED', 'Feche e confira esta regional antes de preparar a folha.');
  }
  if (entry.peopleCount > MAX_PEOPLE) throw fail('DP_PAYROLL_TEAM_LIMIT', 'A regional ultrapassa o limite deste lote; divida a preparação operacional.', 'DATA_INTEGRITY');
  return entry;
}

/** Bounded, read-only projection of the frozen team's canonical UIDs. No name/CPF matching. */
async function frozenPeople(db: Firestore, workspaceId: string, competence: string, version: number, expectedCount: number) {
  const snapshot = await competenceDocument(db, workspaceId, competence).collection('versions').doc(String(version))
    .collection('people').limit(MAX_PEOPLE + 1).get();
  if (snapshot.size !== expectedCount || snapshot.size > MAX_PEOPLE || snapshot.docs.some((doc) => doc.get('uid') !== doc.id)) {
    throw fail('DP_PAYROLL_TEAM_INCOMPLETE', 'A equipe congelada diverge do fechamento.', 'DATA_INTEGRITY');
  }
  return snapshot.docs.map((doc) => `main.users:${doc.id}`).sort();
}

export async function prepareRegionalPayrollCycle(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = preparePayrollCycleSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'sendToAccountant');
  const closureRef = competenceDocument(deps.hrDb, actor.workspace_id, input.competence);
  const closure = await closureRef.get();
  const entry = closedOrganization(closure.data() as OrganizationClosureDocument | undefined, input.organizationKey, input.closureVersion);
  await assertOrganizationAccess(actor, deps.mainDb, input.organizationKey as ClosureOrganizationKey, entry.unitIds);
  const versionRef = closureRef.collection('versions').doc(String(input.closureVersion));
  const version = await versionRef.get();
  if (version.get('workspaceId') !== actor.workspace_id || version.get('competence') !== input.competence
    || version.get('organizationKey') !== input.organizationKey || version.get('manifestHash') !== entry.manifestHash) {
    throw fail('DP_PAYROLL_VERSION_INVALID', 'A versão congelada da regional não corresponde ao fechamento.', 'DATA_INTEGRITY');
  }
  const subjectKeys = await frozenPeople(deps.hrDb, actor.workspace_id, input.competence, input.closureVersion, entry.peopleCount);
  const id = payrollCycleId(actor.workspace_id, input.competence, input.organizationKey, input.closureVersion);
  const operationHash = payrollSemanticHash({ actorUid: actor.decoded.uid, ...input, manifestHash: entry.manifestHash, subjectKeys });
  const ref = cycles(deps.hrDb).doc(id);
  return deps.hrDb.runTransaction(async (tx) => {
    const [freshClosure, freshVersion, prior] = await Promise.all([tx.get(closureRef), tx.get(versionRef), tx.get(ref)]);
    const fresh = closedOrganization(freshClosure.data() as OrganizationClosureDocument | undefined, input.organizationKey, input.closureVersion);
    if (fresh.manifestHash !== entry.manifestHash || freshVersion.get('manifestHash') !== entry.manifestHash) {
      throw fail('DP_PAYROLL_CLOSURE_CHANGED', 'O fechamento mudou durante a preparação. Atualize a tela.');
    }
    if (prior.exists) {
      const previous = prior.data() as RegionalPayrollCycle;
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
  await assertOrganizationAccess(actor, deps.mainDb, input.organizationKey as ClosureOrganizationKey, data.unitIds);
  const closure = await competenceDocument(deps.hrDb, actor.workspace_id, input.competence).get();
  const current = closure.get(`organizations.${input.organizationKey}`);
  const stale = !current || current.status !== 'closed' || current.version !== input.closureVersion
    || current.manifestHash !== data.closureManifestHash;
  return { cycle: data, stale };
}
