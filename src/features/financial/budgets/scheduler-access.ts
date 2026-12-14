import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { AppError } from '@/lib/observability/app-error';
import type { ApiObservationContext } from '@/lib/observability/api-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';

export const BUDGET_SCHEDULER_ACTOR = 'system:financial-budget-scheduler';

export const budgetSchedulerContract = defineSecurityContract({
  schemaVersion: 1,
  id: 'financial.budgets.scheduled-generation',
  version: 1,
  surface: { method: 'POST', path: '/api/jobs/financial-budgets/generate' },
  exposure: 'internal-service',
  identity: { kind: 'service-job', service: 'firebase-scheduler' },
  authorization: { kind: 'none' },
  resourceScope: { kind: 'none' },
  input: { kind: 'none' },
  effects: { mode: 'write', audit: 'server-authoritative' },
  errorExposure: 'sanitized',
});

/** HTTP trims exterior whitespace; compare the same single-token representation on both sides. */
export function verifyBudgetSchedulerSecret(provided: string | null, configured: string | undefined): boolean {
  const expected = configured?.trim();
  const received = provided?.trim();
  if (!expected || !received || /[\r\n]/.test(expected) || /[\r\n]/.test(received)) return false;
  return timingSafeEqual(
    createHash('sha256').update(expected).digest(),
    createHash('sha256').update(received).digest(),
  );
}

export function createBudgetSchedulerEnforcer(configuredSecret: () => string | undefined) {
  return createStandardSecurityEnforcer<
    NextRequest,
    { params: Promise<Record<string, never>> },
    ApiObservationContext,
    { service: string; actorId: string },
    undefined,
    undefined
  >(budgetSchedulerContract, {
    authenticate({ request }) {
      if (!verifyBudgetSchedulerSecret(request.headers.get('x-financial-budget-scheduler-secret'), configuredSecret())) {
        throw new AppError({ code: 'BUDGET_SCHEDULER_UNAUTHORIZED', kind: 'AUTHENTICATION', reportable: false });
      }
      return { service: 'firebase-scheduler', actorId: BUDGET_SCHEDULER_ACTOR };
    },
  });
}
