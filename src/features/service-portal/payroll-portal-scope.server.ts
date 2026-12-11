import 'server-only';

import { FieldPath, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { isCurrentPayrollTeam } from '@/features/dp/payroll-cycle/launch-team.server';
import type { RegionalPayrollCycle } from '@/features/dp/payroll-cycle/model';
import { assertPayrollOperatorIdentity } from '@/features/dp/payroll-cycle/owner-route-security';
import { payrollSemanticHash as hash } from '@/features/dp/payroll-cycle/semantic-hash';
import { assertPayrollCyclePermission, payrollCycleId } from '@/features/dp/payroll-cycle/service.server';
import { portalDeliveryRow, readPortalSeal } from '@/features/dp/payroll-cycle/delivery.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { recipientScope } from './closure-exposure.server';
import { provePayrollClosureRelease, providerClosureAccessId } from './closure-server';
import type { ClosureReleaseDependencies, ProviderClosureAccess } from './closure-types';
import type { PortalPrincipal, ProviderGrant, ProviderOffice, StoredProviderMember } from './types';

export type PortalPayrollDependencies = Pick<ClosureReleaseDependencies, 'mainDb' | 'hrDb' | 'now'>
  & Partial<Pick<ClosureReleaseDependencies, 'readStatement'>>;
export const portalPayrollDefaults: PortalPayrollDependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date() };
export const payrollPortalError = (code: string, safeMessage: string, kind: 'VALIDATION' | 'AUTHORIZATION' | 'CONFLICT' = 'CONFLICT') =>
  new AppError({ code: 'DP_PAYROLL_PORTAL_' + code, kind, safeMessage });
const forbidden = () => payrollPortalError('SCOPE', 'Ciclo ou pessoa fora do acesso atual.', 'AUTHORIZATION');
const safeId = /^[A-Za-z0-9_-]{1,180}$/;
const digestId = /^[a-f0-9]{64}$/;
export type PortalCycle = RegionalPayrollCycle & {
  portalMemberId?: string; portalOfficeId?: string; portalEnabledAt?: string; portalEnableId?: string;
  latestStatementVersionId?: string; approvedStatementVersionId?: string; approvedStatementHash?: string;
  latestReceiptVersionId?: string; dependentReceiptsStale?: boolean; composingStatementVersionId?: string;
  statementVersion?: number;
};

export const portalCycles = (db: Firestore) => db.collection('dp_payrollCycles');
export function cycleData(snap: FirebaseFirestore.DocumentSnapshot, workspaceId: string) {
  const cycle = snap.data() as PortalCycle | undefined;
  if (!cycle || cycle.id !== snap.id || cycle.workspaceId !== workspaceId
    || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(cycle.competence) || !/^(none|(org|unit):[A-Za-z0-9_-]{1,128})$/.test(cycle.organizationKey)
    || !Number.isSafeInteger(cycle.closureVersion) || cycle.closureVersion < 1 || !digestId.test(cycle.closureManifestHash)
    || cycle.id !== payrollCycleId(workspaceId, cycle.competence, cycle.organizationKey, cycle.closureVersion)
    || !Array.isArray(cycle.unitIds) || !cycle.unitIds.length || cycle.unitIds.some((id) => !safeId.test(id))
    || !Array.isArray(cycle.subjectKeys) || cycle.personCount < 1 || cycle.personCount > 500
    || cycle.subjectKeys.length !== cycle.personCount || new Set(cycle.subjectKeys).size !== cycle.personCount
    || cycle.subjectKeys.some((key) => !/^main\.users:[A-Za-z0-9_-]{1,180}$/.test(key))) throw forbidden();
  return cycle;
}
export async function operatorCycle(actor: ServerUserContext, cycleId: string, action: 'view' | 'sendToAccountant' | 'sendCorrections', deps: PortalPayrollDependencies) {
  assertPayrollOperatorIdentity(actor);
  assertPayrollCyclePermission(actor, action);
  const snap = await portalCycles(deps.hrDb).doc(cycleId).get();
  const cycle = cycleData(snap, actor.workspace_id);
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  return cycle;
}

export async function liveCycle(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle) {
  if (!await isCurrentPayrollTeam(deps.hrDb, cycle, tx))
    throw payrollPortalError('CLOSURE_CHANGED', 'O fechamento da regional mudou. Aguarde a conferência do RH.');
}

export async function portalRecipient(deps: PortalPayrollDependencies, workspaceId: string, memberId: string): Promise<PortalPrincipal> {
  const member = (await deps.mainDb.collection('providerMembers').doc(memberId).get()).data() as StoredProviderMember | undefined;
  if (!member || member.id !== memberId || member.workspaceId !== workspaceId || !safeId.test(member.officeId)
    || member.active !== true || member.status !== 'active' || member.profile !== 'accounting'
    || member.accountType !== 'service_provider') throw forbidden();
  const office = (await deps.mainDb.collection('providerOffices').doc(member.officeId).get()).data() as ProviderOffice | undefined;
  if (!office || office.id !== member.officeId || office.workspaceId !== workspaceId || office.active !== true) throw forbidden();
  return { memberId, officeId: member.officeId, workspaceId, name: member.name, email: member.email,
    accountType: 'service_provider', profile: 'accounting' };
}

export async function portalCycle(deps: PortalPayrollDependencies, tx: Transaction, principal: PortalPrincipal, cycleId: string) {
  const cycle = cycleData(await tx.get(portalCycles(deps.hrDb).doc(cycleId)), principal.workspaceId);
  if (!cycle.portalEnableId || cycle.portalMemberId !== principal.memberId || cycle.portalOfficeId !== principal.officeId) throw forbidden();
  await liveCycle(deps, tx, cycle);
  return cycle;
}

export { portalFiscalLine } from '@/features/dp/payroll-cycle/delivery.server';
export { recipientScope };

export function portalSeal(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle, principal: PortalPrincipal) {
  return readPortalSeal(deps.hrDb, tx, cycle, principal);
}

export const activeGrantQuery = (deps: PortalPayrollDependencies, workspaceId: string, competence: string) =>
  deps.mainDb.collection('providerPortalGrants').where('workspaceId', '==', workspaceId)
    .where('competence', '==', competence).where('revokedAt', '==', null).where('expiresAt', '>', deps.now().toISOString());

async function memberGrants(deps: PortalPayrollDependencies, cycle: PortalCycle, principal: PortalPrincipal) {
  const grants = await activeGrantQuery(deps, cycle.workspaceId, cycle.competence)
    .where('memberId', '==', principal.memberId).where('officeId', '==', principal.officeId).limit(101).get();
  if (grants.size > 100) throw payrollPortalError('GRANT_LIMIT', 'O acesso desta competência excede o limite de concessões. Consulte o RH.');
  return grants.docs.flatMap((doc) => {
    const grant = doc.data() as ProviderGrant;
    return grant.id === doc.id && safeId.test(grant.id) ? [grant] : [];
  });
}

export function requireCyclePerson(cycle: PortalCycle, uid: string) {
  if (!cycle.subjectKeys.includes('main.users:' + uid)) throw forbidden();
}
type Candidate = { grantId: string; releaseId: string };
export async function releaseCandidates(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle,
  principal: PortalPrincipal, uid?: string) {
  if (uid) requireCyclePerson(cycle, uid);
  const grants = await memberGrants(deps, cycle, principal);
  const candidates = new Map<string, Candidate[]>();
  const team = new Set(cycle.subjectKeys);
  let scanned = 0;
  for (const grant of grants) {
    const refs = deps.hrDb.collection('providerClosureAccess');
    const docs = uid ? [await tx.get(refs.doc(providerClosureAccessId(grant.id, uid)))] :
      (await tx.get(refs.where('workspaceId', '==', cycle.workspaceId).where('grantId', '==', grant.id).limit(451))).docs;
    scanned += docs.length;
    if (docs.length > 450 || scanned > 1000) throw payrollPortalError('RELEASE_LIMIT', 'A lista de liberações excedeu o limite. Consulte o RH.');
    for (const doc of docs) {
      const pointer = doc.data() as ProviderClosureAccess | undefined;
      if (!pointer || pointer.id !== doc.id || pointer.workspaceId !== cycle.workspaceId
        || pointer.memberId !== principal.memberId || pointer.officeId !== principal.officeId || pointer.grantId !== grant.id
        || pointer.closureVersion !== cycle.closureVersion || !safeId.test(pointer.releaseId)
        || !team.has('main.users:' + pointer.employeeUid)) continue;
      const entries = candidates.get(pointer.employeeUid) ?? [];
      entries.push({ grantId: grant.id, releaseId: pointer.releaseId });
      candidates.set(pointer.employeeUid, entries);
    }
  }
  return candidates;
}

export async function currentRelease(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle,
  principal: PortalPrincipal, uid: string, candidates: readonly Candidate[] = [],
  seal?: Awaited<ReturnType<typeof portalSeal>> | null) {
  if (seal === undefined) seal = await portalSeal(deps, tx, cycle, principal);
  const row = seal?.manifest.rows.find((item) => item.uid === uid);
  if (seal && !row) return null;
  const proofs = [];
  for (const candidate of candidates) {
    if (row && (candidate.grantId !== row.grantId || candidate.releaseId !== row.releaseId)) continue;
    try {
      const proof = await provePayrollClosureRelease(principal, candidate.grantId, candidate.releaseId, tx, deps);
      const { release } = proof;
      if (release.employeeUid === uid && release.closureVersion === cycle.closureVersion && proof.manifestHash === cycle.closureManifestHash
        && release.content.employee.uid === uid && release.content.employer.unitId === release.employerUnitId
        && release.content.competence === cycle.competence && release.content.closureVersion === cycle.closureVersion
        && (!seal || portalDeliveryRow(seal, proof))) proofs.push(proof);
    } catch (cause) {
      if (!(cause instanceof AppError) || cause.code !== 'PROVIDER_CLOSURE_UNAVAILABLE') throw cause;
    }
  }
  // Duplicate active grants are acceptable only when all released business evidence agrees.
  const keys = new Set(proofs.map(({ release }) => hash([release.contentHash, release.sourceHash, release.employerUnitId, release.employmentProofHash])));
  return keys.size === 1 ? proofs.sort((a, b) => a.release.id.localeCompare(b.release.id))[0] : null;
}

export async function personRelease(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle, principal: PortalPrincipal, uid: string) {
  const candidates = await releaseCandidates(deps, tx, cycle, principal, uid);
  const proof = await currentRelease(deps, tx, cycle, principal, uid, candidates.get(uid));
  if (!proof) throw forbidden();
  return proof;
}

export async function portalCoverage(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle, principal: PortalPrincipal, sealed = true) {
  const seal = sealed ? await portalSeal(deps, tx, cycle, principal) : null;
  const candidates = await releaseCandidates(deps, tx, cycle, principal);
  const people = [...candidates.keys()].sort();
  const proofs = [];
  for (let offset = 0; offset < people.length; offset += 8) {
    proofs.push(...await Promise.all(people.slice(offset, offset + 8).map((uid) => currentRelease(deps, tx, cycle, principal, uid, candidates.get(uid), seal))));
  }
  return proofs.flatMap((proof) => proof ? [proof] : []);
}

export function cursorPosition(cursor: string | undefined, scope: unknown[], pattern: RegExp = safeId) {
  if (!cursor) return null;
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as unknown;
    if (Array.isArray(value) && value.length === 2 && value[0] === hash(scope)
      && typeof value[1] === 'string' && pattern.test(value[1])) return value[1];
  } catch { /* Return one public validation error for malformed cursors. */ }
  throw payrollPortalError('CURSOR', 'Página inválida. Atualize a lista.', 'VALIDATION');
}
export const portalCursor = (scope: unknown[], id: string) => Buffer.from(JSON.stringify([hash(scope), id])).toString('base64url');
export const portalOrder = FieldPath.documentId();
