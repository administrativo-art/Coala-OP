import 'server-only';

import type { DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';

import { ORGANIZATION_KEY } from '@/features/dp/time-adjustments/closure-organization';
import { maskCovers, monthDates } from '@/features/dp/time-adjustments/closure-organization-state';
import { competenceDocument, type OrganizationClosureDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { AppError } from '@/lib/observability/app-error';

import type { RegionalPayrollCycle } from './model';
import { payrollSemanticHash } from './semantic-hash';

const MAX_PEOPLE = 500;
const uidPattern = /^[A-Za-z0-9_-]{1,180}$/;
type RegionalVersion = Pick<RegionalPayrollCycle, 'workspaceId' | 'competence' | 'organizationKey' | 'closureVersion'>;
export type PayrollClosurePart = { key: string; version: number; manifestHash: string };

export const payrollClosureStale = () => new AppError({
  code: 'DP_PAYROLL_CLOSURE_STALE', kind: 'CONFLICT',
  safeMessage: 'A equipe de lançamento ou uma parte do fechamento mudou. Confira o fechamento da folha.',
});

/** The completing version owns the launch. Every part must still be the frozen version for this subject. */
function verifiedPayrollClosureParts(raw: Record<string, unknown> | undefined, organizationKey: string,
  uid: string, cycleVersion: number, cycleManifestHash: string): PayrollClosurePart[] | null {
  const { organizations, completions } = (raw ?? {}) as OrganizationClosureDocument;
  const regional = organizations?.[organizationKey];
  const completion = completions?.[uid];
  if (!regional || regional.version !== cycleVersion || regional.manifestHash !== cycleManifestHash
    || completion?.version !== cycleVersion || completion.parts?.[organizationKey] !== cycleVersion) return null;
  const participation = Object.keys(organizations!).filter((key) => Boolean(organizations![key].frozenDays?.[uid])).sort();
  const keys = Object.keys(completion.parts).sort();
  if (payrollSemanticHash(keys) !== payrollSemanticHash(participation)) return null;
  const result: PayrollClosurePart[] = [];
  for (const key of keys) {
    const version = completion.parts[key];
    const entry = organizations![key];
    if (entry?.status !== 'closed' || !Number.isSafeInteger(version) || version < 1 || entry.version !== version
      || (key !== organizationKey && version >= cycleVersion)
      || typeof entry.manifestHash !== 'string' || !entry.manifestHash) return null;
    result.push({ key, version, manifestHash: entry.manifestHash });
  }
  const competence = raw?.competence;
  if (typeof competence !== 'string' || !monthDates(competence).every((date) =>
    keys.some((key) => maskCovers(organizations![key].frozenDays?.[uid], date)))) return null;
  return result;
}

/** Matches the completion recorded by the producer, including the frozen composition for a merged month. */
export function proveFrozenPayrollPerson(closure: DocumentSnapshot, version: DocumentSnapshot,
  person: DocumentSnapshot, scope: RegionalVersion, manifestHash: string) {
  const uid = person.id;
  if (!uidPattern.test(uid) || person.get('uid') !== uid || person.get('partial') === true) return null;
  const parts = verifiedPayrollClosureParts(closure.data(), scope.organizationKey, uid, scope.closureVersion, manifestHash);
  if (!parts) return null;
  const composed = version.get('composed')?.[uid];
  if (parts.length === 1) return person.get('completes') === true || composed ? null : parts;
  const frozenParts = Object.fromEntries(parts.map(({ key, version }) => [key, version]));
  return person.get('completes') === true && /^[a-f0-9]{64}$/.test(composed?.hash ?? '')
    && payrollSemanticHash(composed.parts) === payrollSemanticHash(frozenParts) ? parts : null;
}

/** Earlier parts are pinned by the composed version and confirmed against their own immutable manifests. */
export async function assertPayrollPartManifests(closure: DocumentSnapshot, scope: RegionalVersion,
  parts: Iterable<PayrollClosurePart>, tx?: Transaction) {
  const versions = new Map<number, PayrollClosurePart>();
  for (const part of parts) {
    if (part.version === scope.closureVersion && part.key === scope.organizationKey) continue;
    const prior = versions.get(part.version);
    if (prior && (prior.key !== part.key || prior.manifestHash !== part.manifestHash)) throw payrollClosureStale();
    versions.set(part.version, part);
  }
  if (versions.size > MAX_PEOPLE) throw payrollClosureStale();
  const versionRefs = [...versions.keys()].map((version) => closure.ref.collection('versions').doc(String(version)));
  if (!versionRefs.length) return;
  const documents = await (tx ? tx.getAll(...versionRefs) : closure.ref.firestore.getAll(...versionRefs));
  for (const doc of documents) {
    const part = versions.get(Number(doc.id));
    if (!part || doc.get('workspaceId') !== scope.workspaceId || doc.get('competence') !== scope.competence
      || doc.get('organizationKey') !== part.key || doc.get('manifestHash') !== part.manifestHash) throw payrollClosureStale();
  }
}

/** One exact version and that version's bounded people projection. No live directory or cross-regional roster query. */
export async function readRegionalLaunchTeam(db: Firestore, scope: RegionalVersion, tx?: Transaction, stored?: DocumentSnapshot) {
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(scope.workspaceId) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(scope.competence)
    || !ORGANIZATION_KEY.test(scope.organizationKey) || !Number.isSafeInteger(scope.closureVersion) || scope.closureVersion < 1) throw payrollClosureStale();
  const ref = competenceDocument(db, scope.workspaceId, scope.competence);
  const closure = stored ?? await (tx ? tx.get(ref) : ref.get());
  const entry = (closure.data() as OrganizationClosureDocument | undefined)?.organizations?.[scope.organizationKey];
  if (closure.get('workspaceId') !== scope.workspaceId || closure.get('competence') !== scope.competence
    || entry?.status !== 'closed' || entry.version !== scope.closureVersion || !entry.manifestHash
    || !Array.isArray(entry.unitIds) || (!entry.unitIds.length && scope.organizationKey !== 'none') || !Number.isInteger(entry.peopleCount)
    || entry.peopleCount < 0 || entry.peopleCount > MAX_PEOPLE || Object.keys(entry.frozenDays ?? {}).length !== entry.peopleCount) throw payrollClosureStale();

  const versionRef = ref.collection('versions').doc(String(scope.closureVersion));
  const roster = versionRef.collection('people').select('uid', 'partial', 'completes', 'breakReviewDates').limit(MAX_PEOPLE + 1);
  const [version, team] = await Promise.all([tx ? tx.get(versionRef) : versionRef.get(), tx ? tx.get(roster) : roster.get()]);
  if (version.get('workspaceId') !== scope.workspaceId || version.get('competence') !== scope.competence
    || version.get('organizationKey') !== scope.organizationKey || version.get('manifestHash') !== entry.manifestHash
    || team.size !== entry.peopleCount) throw payrollClosureStale();

  const partsByUid = new Map<string, PayrollClosurePart[]>();
  const people = team.docs.filter((person) => {
    if (person.get('uid') !== person.id || !uidPattern.test(person.id) || !entry.frozenDays[person.id]) throw payrollClosureStale();
    if (person.get('partial') === true) {
      const completion = closure.get('completions')?.[person.id];
      if (completion?.version === scope.closureVersion || version.get('composed')?.[person.id]
        || person.get('completes') === true) throw payrollClosureStale();
      return false;
    }
    const parts = proveFrozenPayrollPerson(closure, version, person, scope, entry.manifestHash);
    if (!parts) throw payrollClosureStale();
    partsByUid.set(person.id, parts);
    return true;
  });
  await assertPayrollPartManifests(closure, scope, [...partsByUid.values()].flat(), tx);
  return { entry, people, partsByUid, subjectKeys: people.map((person) => `main.users:${person.id}`).sort() };
}

export async function assertCurrentPayrollTeam(db: Firestore, cycle: RegionalVersion &
  Pick<RegionalPayrollCycle, 'closureManifestHash' | 'unitIds' | 'subjectKeys' | 'personCount'>, tx?: Transaction, stored?: DocumentSnapshot) {
  if (!cycle) throw payrollClosureStale();
  const team = tx || stored ? await readRegionalLaunchTeam(db, cycle, tx, stored)
    : await db.runTransaction((read) => readRegionalLaunchTeam(db, cycle, read), { readOnly: true });
  if (!team.subjectKeys.length || cycle.personCount !== team.subjectKeys.length || !Array.isArray(cycle.subjectKeys)
    || payrollSemanticHash([...cycle.subjectKeys].sort()) !== payrollSemanticHash(team.subjectKeys)
    || cycle.closureManifestHash !== team.entry.manifestHash || !Array.isArray(cycle.unitIds)
    || payrollSemanticHash([...cycle.unitIds].sort()) !== payrollSemanticHash([...team.entry.unitIds].sort())) throw payrollClosureStale();
  return team;
}

export async function isCurrentPayrollTeam(db: Firestore, cycle: RegionalPayrollCycle, tx?: Transaction, stored?: DocumentSnapshot) {
  try { await assertCurrentPayrollTeam(db, cycle, tx, stored); return true; }
  catch (cause) {
    if (cause instanceof AppError && cause.code === 'DP_PAYROLL_CLOSURE_STALE') return false;
    throw cause;
  }
}
