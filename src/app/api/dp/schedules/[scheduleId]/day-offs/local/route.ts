import { NextResponse, type NextRequest } from 'next/server';
import { dayOffRouteSchema, removeLocalDayOffSchema } from '@/features/dp/day-offs/schemas';
import { assertLocalDayOffPermission, removeLocalDayOff } from '@/features/dp/day-offs/local-service.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { canAccessUnit } from '@/lib/unit-access';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';

export const runtime = 'nodejs';
type RouteContext = { params: Promise<{ scheduleId: string }> };
type Input = ReturnType<typeof removeLocalDayOffSchema.parse>;
type Resource = { scheduleId: string; unitId: string };
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.schedules.day-offs.local.remove', version: 1,
  surface: { method: 'DELETE', path: '/api/dp/schedules/[scheduleId]/day-offs/local' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.schedules.publish' }, resourceScope: { kind: 'unit' },
  input: { kind: 'schema', schema: 'dp.schedule.local-day-off.remove', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, Input, Resource>({
  id: 'dp-schedule-local-day-off-remove-v1', guarantees: ['authenticated-user', 'active-user', 'permission-checked',
    'unit-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch((cause) => {
      throw new AppError({ code: 'AUTHENTICATION_REQUIRED', kind: 'AUTHENTICATION', cause });
    });
    assertLocalDayOffPermission(actor);
    const route = dayOffRouteSchema.strict().safeParse(await routeContext.params);
    const body = removeLocalDayOffSchema.safeParse(await request.json().catch(() => null));
    if (!route.success || !body.success) throw new AppError({ code: 'DP_DAY_OFF_LOCAL_PAYLOAD_INVALID', kind: 'VALIDATION',
      safeMessage: 'Os dados da folga são inválidos.' });
    if (!canAccessUnit(actor.userDoc, body.data.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) {
      throw new AppError({ code: 'DP_DAY_OFF_UNIT_FORBIDDEN', kind: 'AUTHORIZATION' });
    }
    return { actor, input: body.data, resource: { scheduleId: route.data.scheduleId, unitId: body.data.unitId } };
  },
});
export const DELETE = secureRoute({ contract, enforcer }, async ({ security, observation }) =>
  NextResponse.json(await removeLocalDayOff({ context: security.actor, scheduleId: security.resource.scheduleId,
    input: security.input, requestId: observation.requestId }), { headers: { 'Cache-Control': 'private, no-store' } }));
