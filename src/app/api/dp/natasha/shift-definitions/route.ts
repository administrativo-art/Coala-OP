import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';

import { loadNatashaShiftDirectory } from '@/features/dp/natasha-shift-directory/service.server';

import { natashaShiftDirectoryRequestSchema } from '@/lib/natasha-shift-directory';
import { AppError } from '@/lib/observability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/dp/natasha/shift-definitions';

export const GET = secureRoute(employeeRoute("GET", "/api/dp/natasha/shift-definitions", "dp-natasha-shift-definitions-get", a => a.isDefaultAdmin || Boolean(a.permissions.dp.schedules.view)), async ({ request, security }) => {
  const context = security.actor;
  const parsed = natashaShiftDirectoryRequestSchema.safeParse({
    unitIds: request.nextUrl.searchParams.getAll('unit'),
  });
  if (!parsed.success) {
    throw new AppError({
      code: 'NATASHA_SHIFT_DEFINITION_QUERY_INVALID',
      kind: 'VALIDATION',
      safeMessage: 'Informe de uma a cinco unidades distintas.',
      cause: parsed.error,
    });
  }
  const result = await loadNatashaShiftDirectory({ context, unitIds: parsed.data.unitIds });
  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'private, no-store' },
  });
});
