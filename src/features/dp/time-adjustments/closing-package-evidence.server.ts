import 'server-only';

import type { DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';

import { closureKey, CLOSURES } from './closure-lock.server';
import { ORGANIZATION_KEY } from './closure-organization';
import { payrollCycleId } from '../payroll-cycle/semantic-hash';

type PackageScope = { workspaceId: string; competence: string; version: number; uid: string };
const safeId = /^[A-Za-z0-9_-]{1,500}$/;
export function closingPackageVersion(db: Firestore, scope: PackageScope) {
  return db.collection(CLOSURES).doc(closureKey(scope.workspaceId, scope.competence)).collection('versions').doc(String(scope.version));
}

export function closingPackageScope(pack: DocumentSnapshot): PackageScope | null {
  const versionRef = pack.ref.parent.parent;
  const competenceRef = versionRef?.parent.parent;
  const competence = pack.get('competence'), version = pack.get('closureVersion'), uid = pack.get('uid');
  if (competenceRef?.parent.id !== CLOSURES || versionRef?.parent.id !== 'versions' || pack.ref.parent.id !== 'packages'
    || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(competence) || !Number.isSafeInteger(version) || version < 1
    || versionRef.id !== String(version) || uid !== pack.id || !safeId.test(uid)) return null;
  const workspaceId = competenceRef.id.slice(0, -competence.length - 1);
  if (!safeId.test(workspaceId) || competenceRef.id !== closureKey(workspaceId, competence)
    || (pack.get('workspaceId') != null && pack.get('workspaceId') !== workspaceId)) return null;
  return { workspaceId, competence, version, uid };
}

export function closingRequestBelongs(request: DocumentSnapshot, scope: PackageScope) {
  return request.exists && request.get('workspaceId') === scope.workspaceId
    && request.get('purpose') === 'time_closing_package' && request.get('employeeUid') === scope.uid
    && request.get('competence') === scope.competence && request.get('closureVersion') === scope.version;
}

/** Exact historical sources. A corrupt link is uncertain and cannot authorize a deletion. */
export async function closingPackageMonthlyLink(tx: Transaction, pack: DocumentSnapshot) {
  const scope = closingPackageScope(pack);
  if (!scope) return 'uncertain';
  const db = pack.ref.firestore;
  const attempts = pack.get('attempts') ?? [];
  if (!Array.isArray(attempts) || attempts.length > 20) return 'uncertain';
  const stamps = [pack.get('reconciliation'), ...attempts.map((attempt) => attempt?.reconciliation)].filter((stamp) => stamp != null);
  if (stamps.length) {
    if (stamps.some((stamp) => typeof stamp.id !== 'string' || !safeId.test(stamp.id))) return 'uncertain';
    const refs = stamps.map(({ id }) => db.collection('ptrp_payslipReconciliations').doc(id));
    const proofs = await tx.getAll(...refs);
    return proofs.some((proof, index) => proof.get('workspaceId') === scope.workspaceId && proof.get('competence') === scope.competence
      && proof.get('closureVersion') === scope.version && proof.get('employeeUid') === scope.uid
      && proof.get('employeeId') === pack.get('employeeId') && proof.get('comparison.status') === 'match'
      && ['inputHash', 'releaseId', 'documentId', 'documentHash', 'documentVersion']
        .every((key) => stamps[index][key] != null && proof.get(key) === stamps[index][key])) ? 'linked' : 'uncertain';
  }
  const version = await tx.get(closingPackageVersion(db, scope));
  if (!version.exists || !/^[a-f0-9]{64}$/.test(version.get('manifestHash'))) return 'uncertain';
  if (!version.get('organizationKey')) return 'unlinked';
  const organizationKey = version.get('organizationKey');
  if (!ORGANIZATION_KEY.test(organizationKey) || version.get('workspaceId') !== scope.workspaceId
    || version.get('competence') !== scope.competence || !/^[a-f0-9]{64}$/.test(version.get('manifestHash'))) return 'uncertain';
  const cycleId = payrollCycleId(scope.workspaceId, scope.competence, organizationKey, scope.version);
  const cycle = await tx.get(db.collection('dp_payrollCycles').doc(cycleId));
  if (!cycle.exists) return 'unlinked';
  if (cycle.get('workspaceId') !== scope.workspaceId || cycle.get('competence') !== scope.competence
    || cycle.get('id') !== cycleId || cycle.get('organizationKey') !== organizationKey || cycle.get('closureVersion') !== scope.version
    || cycle.get('closureManifestHash') !== version.get('manifestHash') || !Array.isArray(cycle.get('subjectKeys'))) return 'uncertain';
  if (!cycle.get('subjectKeys').includes('main.users:' + scope.uid)) return 'unlinked';
  const frozen = await tx.get(version.ref.collection('people').doc(scope.uid));
  return frozen.get('uid') === scope.uid && frozen.get('partial') !== true ? 'linked' : 'uncertain';
}

export async function hasPriorClosingPackageEffect(db: Firestore, tx: Transaction, scope: PackageScope, chargeRead: () => void) {
  const version = closingPackageVersion(db, scope);
  const canonicalId = `time_closing_${scope.workspaceId}_${scope.competence}_v${scope.version}_${scope.uid}`;
  chargeRead();
  const pack = await tx.get(version.collection('packages').doc(scope.uid));
  if (pack.exists && !closingPackageScope(pack)) return true;
  const attempts = pack.get('attempts') ?? [];
  if (!Array.isArray(attempts) || attempts.length > 20) return true;
  const current = pack.get('signatureRequestId');
  if (pack.exists && (typeof current !== 'string' || !safeId.test(current))) return true;
  const requestIds = [...new Set([canonicalId, ...(current ? [current] : []),
    ...attempts.map((attempt) => attempt?.signatureRequestId)])];
  if (requestIds.some((id) => typeof id !== 'string' || !safeId.test(id))) return true;
  requestIds.forEach(chargeRead);
  const requests = await tx.getAll(...requestIds.map((id) => db.collection('hrSignatureRequests').doc(id)));
  if (requests.some((request) => request.exists && (!closingRequestBelongs(request, scope)
    || request.get('documentHash') && request.id === current && request.get('documentHash') !== pack.get('bundle.sha256')
    || request.id === current && request.get('providerDocumentId') && pack.get('providerDocumentId')
      && request.get('providerDocumentId') !== pack.get('providerDocumentId')
    || request.get('providerDocumentId') || request.get('status') !== 'cancelled'))) return true;
  if (!pack.exists) return false;
  // A legacy failure can be a timeout after provider creation, even without an ID.
  const inactive = (status: string) => status === 'cancelled';
  return !inactive(pack.get('status')) || Boolean(pack.get('providerDocumentId') || pack.get('signedStoragePath')
    || pack.get('signedSha256') || pack.get('archivedDocumentId'))
    || attempts.some((attempt) => !inactive(attempt.endedStatus) || attempt.providerDocumentId || attempt.signedStoragePath);
}
