import type { NextRequest } from 'next/server';
import { assertFormalizationAccess, type HrAccess } from '@/features/hr/lib/server-access';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import type { FormalizationAction } from '@/lib/hr-formalization-permissions';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { toRouteAccessError } from '@/lib/security/route-access.server';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { canAccessOnboardingProcess } from './process-scope';

type Context = { params: Promise<{ id: string }> };

export function onboardingProcessRoute(
  path: string, method: 'GET' | 'PATCH' | 'POST', permission: FormalizationAction,
) {
  const contract = defineSecurityContract({
    schemaVersion: 1, id: `hr.onboarding.${path}.${method.toLowerCase()}`, version: 1,
    surface: { method, path: `/api/hr/onboarding/[id]/${path}` },
    exposure: 'authenticated', identity: { kind: 'active-user' },
    authorization: { kind: 'custom', strategy: permission.replace('.', '-') },
    resourceScope: { kind: 'custom', strategy: 'onboarding-process-workspace-unit' },
    input: { kind: 'none' },
    effects: { mode: method === 'GET' ? 'read' : path === 'aso-workflow' ? 'external' : 'write', audit: 'none' },
    errorExposure: 'sanitized',
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, HrAccess, undefined, FirebaseFirestore.DocumentSnapshot>(contract, {
    authenticate: ({ request }) => assertFormalizationAccess(request, permission)
      .catch(cause => { throw toRouteAccessError(cause, 'ONBOARDING'); }),
    authorize: () => undefined, // assertFormalizationAccess checks the requested action.
    loadResource: async ({ routeContext }) => {
      const { id } = await routeContext.params;
      if (!id || id.includes('/')) throw new AppError({ code: 'ONBOARDING_ID_INVALID', kind: 'VALIDATION' });
      return hrDbAdmin.collection('onboardingProcesses').doc(id).get();
    },
    assertScope: ({ actor, resource }) => {
      if (!resource.exists || !canAccessOnboardingProcess(actor, resource.data())) {
        throw new AppError({ code: 'ONBOARDING_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Integração não encontrada.' });
      }
    },
  });
  return { contract, enforcer };
}
