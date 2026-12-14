import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import type { ProviderClosureRelease } from './closure-types';

export type ClosureReleaseProof = { release: ProviderClosureRelease; manifestHash: string };
export const recipientScope = (principal: { workspaceId: string; officeId: string; memberId: string }) =>
  [principal.workspaceId, principal.officeId, principal.memberId];

// An old audit cannot be synthesized from the access pointer or from portal enablement.
export async function legacyClosureAccessAudit(mainDb: Firestore, release: ProviderClosureRelease, grant: FirebaseFirestore.DocumentData,
  chargeRead = () => {}) {
  if (grant.id !== release.grantId || grant.workspaceId !== release.workspaceId
    || grant.memberId !== release.memberId || grant.officeId !== release.officeId
    || grant.employerUnitId !== release.employerUnitId || grant.competence !== release.competence
    || !Number.isFinite(Date.parse(grant.createdAt)) || !Number.isFinite(Date.parse(release.createdAt))
    || Date.parse(grant.createdAt) > Date.parse(release.createdAt)) return null;
  chargeRead();
  const events = await mainDb.collection('providerPortalAudit').where('workspaceId', '==', release.workspaceId)
    .where('releaseId', '==', release.id).where('event', 'in', ['closure_open', 'closure_download_payslip'])
    .orderBy('at').limit(1).get();
  const event = events.docs[0];
  if (!event || event.get('deliveryProtocol') !== undefined || event.get('memberId') !== release.memberId || event.get('actorMemberId') !== release.memberId
    || event.get('actorUid') !== null || event.get('officeId') !== release.officeId
    || event.get('employeeUid') !== release.employeeUid || event.get('employerUnitId') !== release.employerUnitId
    || event.get('competence') !== release.competence || event.get('closureVersion') !== release.closureVersion
    || event.get('event') === 'closure_download_payslip' && !release.payslip) return null;
  const at = Date.parse(event.get('at'));
  if (!Number.isFinite(at) || at < Date.parse(release.createdAt) || !(at < Date.parse(grant.expiresAt))
    || grant.revokedAt !== null && !(at < Date.parse(grant.revokedAt))) return null;
  return event;
}
