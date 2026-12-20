import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';

import { loadNatashaTeam } from '@/features/dp/natasha-team/service.server';

import { natashaTeamRequestSchema } from '@/lib/natasha-team-directory';
import { AppError } from '@/lib/observability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/dp/natasha/team';

export const GET = secureRoute(employeeRoute("GET", "/api/dp/natasha/team", "dp-natasha-team-get", a => a.isDefaultAdmin || Boolean(a.permissions.dp.schedules.view && (a.permissions.settings.manageUsers || (a.permissions.dp.collaborators.view && !a.permissions.dp.collaborators.ownProfileOnly)))), async ({ request, security }) => {
  const context = security.actor;
  const parsed = natashaTeamRequestSchema.safeParse({
    unitIds: request.nextUrl.searchParams.getAll('unit'),
  });
  if (!parsed.success) {
    throw new AppError({
      code: 'NATASHA_TEAM_QUERY_INVALID',
      kind: 'VALIDATION',
      safeMessage: 'Informe de uma a cinco unidades distintas.',
      cause: parsed.error,
    });
  }
  const result = await loadNatashaTeam({ context, unitIds: parsed.data.unitIds });
  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'private, no-store' },
  });
});
