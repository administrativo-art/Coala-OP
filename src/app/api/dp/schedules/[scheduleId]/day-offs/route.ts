import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';

import { dayOffRouteSchema, publishDayOffSchema, removeDayOffSchema } from '@/features/dp/day-offs/schemas';
import { publishDayOff, removeDayOff } from '@/features/dp/day-offs/service.server';

import { AppError } from '@/lib/observability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/dp/schedules/[scheduleId]/day-offs';

type RouteContext = {
  params: Promise<{ scheduleId: string }>;
};

export const POST = secureRoute(employeeRoute<RouteContext>("POST", "/api/dp/schedules/[scheduleId]/day-offs", "dp-schedules-scheduleid-day-offs-post", a => a.isDefaultAdmin || Boolean(a.permissions.dp.schedules.view && a.permissions.dp.schedules.edit && a.permissions.dp.schedules.publishBizneo)), async ({ request, routeContext: contextArg, observation, security }) => {
  const context = security.actor;
  const parsedRoute = dayOffRouteSchema.safeParse(await contextArg.params);
  if (!parsedRoute.success) {
    throw new AppError({ code: 'DP_DAY_OFF_SCHEDULE_ID_INVALID', kind: 'VALIDATION' });
  }
  const parsedBody = publishDayOffSchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) {
    throw new AppError({
      code: 'DP_DAY_OFF_PAYLOAD_INVALID',
      kind: 'VALIDATION',
      safeMessage: 'Os dados da folga são inválidos.',
      cause: parsedBody.error,
    });
  }

  const result = await publishDayOff({
    context,
    scheduleId: parsedRoute.data.scheduleId,
    input: parsedBody.data,
    requestId: observation.requestId,
  });

  return NextResponse.json(result, {
    status: result.alreadyPublished ? 200 : 201,
    headers: { 'Cache-Control': 'private, no-store' },
  });
});

export const DELETE = secureRoute(employeeRoute<RouteContext>("DELETE", "/api/dp/schedules/[scheduleId]/day-offs", "dp-schedules-scheduleid-day-offs-delete", a => a.isDefaultAdmin || Boolean(a.permissions.dp.schedules.view && a.permissions.dp.schedules.edit && a.permissions.dp.schedules.publishBizneo)), async ({ request, routeContext: contextArg, observation, security }) => {
  const context = security.actor;
  const parsedRoute = dayOffRouteSchema.safeParse(await contextArg.params);
  if (!parsedRoute.success) {
    throw new AppError({ code: 'DP_DAY_OFF_SCHEDULE_ID_INVALID', kind: 'VALIDATION' });
  }
  const parsedBody = removeDayOffSchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) {
    throw new AppError({
      code: 'DP_DAY_OFF_REMOVE_PAYLOAD_INVALID',
      kind: 'VALIDATION',
      safeMessage: 'Os dados da folga são inválidos.',
      cause: parsedBody.error,
    });
  }

  const result = await removeDayOff({
    context,
    scheduleId: parsedRoute.data.scheduleId,
    input: parsedBody.data,
    requestId: observation.requestId,
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'private, no-store' },
  });
});
