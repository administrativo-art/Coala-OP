import { createHash } from 'node:crypto';

/** Firestore may reorder map keys. This is the established recursive canonical hash used by frozen closures. */
export { sha256 as payrollSemanticHash } from '@/features/dp/time-adjustments/closure-core';

export const payrollCycleId = (workspaceId: string, competence: string, organizationKey: string, version: number) =>
  createHash('sha256').update([workspaceId, competence, organizationKey, version].join(':')).digest('hex');
