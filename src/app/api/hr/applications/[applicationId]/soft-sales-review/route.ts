import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import type { ServerUserContext } from '@/lib/auth-server';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { requireRouteUser, parseRouteBody } from '@/lib/security/route-access.server';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { SOFT_SALES_HISTORY_ID } from '@/lib/kiosk-attendant-form';

const schema = z.object({
  status: z.enum(['confirmed', 'unconfirmed', 'pending']),
  evidence: z.string().trim().min(1).max(500),
}).strict();

const contract = defineSecurityContract({
  schemaVersion: 1, id: 'hr.application.soft-sales-review', version: 1,
  surface: { method: 'PATCH', path: '/api/hr/applications/[applicationId]/soft-sales-review' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'recruitment-manage' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'soft-sales-review', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'none' }, errorExposure: 'sanitized',
});

type Context = { params: Promise<{ applicationId: string }> };
type Input = { applicationId: string; review: z.infer<typeof schema> };
function assertReviewable(data: FirebaseFirestore.DocumentData | undefined, actor: ServerUserContext) {
  if (!data || (data.workspaceId ?? 'coala') !== actor.workspace_id ||
      !data.formQuestionSnapshot?.some((q: { id: string }) => q.id === SOFT_SALES_HISTORY_ID)) {
    throw new AppError({ code: 'HR_REVIEW_UNAVAILABLE', kind: 'VALIDATION', safeMessage: 'Candidatura indisponível para esta avaliação.' });
  }
}
const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, Input, FirebaseFirestore.DocumentData>(contract, {
  authenticate: ({ request }) => requireRouteUser(request, 'HR_REVIEW'),
  authorize: ({ actor }) => {
    if (actor.viewAs || !(actor.isDefaultAdmin || actor.permissions.recruitment?.manage || actor.permissions.recruitment?.pipeline?.manage ||
        actor.permissions.dp?.collaborators?.edit || actor.permissions.settings?.manageUsers)) {
      throw new AppError({ code: 'HR_REVIEW_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para avaliar candidaturas.' });
    }
  },
  parseInput: async ({ request, routeContext }) => {
    const { applicationId } = await routeContext.params;
    if (!/^[\w-]{1,240}$/.test(applicationId)) throw new AppError({ code: 'HR_REVIEW_ID', kind: 'VALIDATION', safeMessage: 'Candidatura inválida.' });
    return { applicationId, review: await parseRouteBody(request, schema, 'HR_REVIEW') };
  },
  loadResource: async ({ input }) => (await hrDbAdmin.collection('applications').doc(input.applicationId).get()).data() ?? {},
  assertScope: ({ resource, actor }) => assertReviewable(resource, actor),
});

export const PATCH = secureRoute({ contract, enforcer }, async ({ security }) => {
  const ref = hrDbAdmin.collection('applications').doc(security.input.applicationId);
  const review = { ...security.input.review, reviewedAt: new Date().toISOString(), reviewedBy: security.actor.decoded.uid };
  await hrDbAdmin.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    assertReviewable(snapshot.data(), security.actor);
    transaction.update(ref, { softSalesReview: review });
  });
  return NextResponse.json(review);
});
