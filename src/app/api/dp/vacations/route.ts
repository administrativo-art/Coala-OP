import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';

import { createVacationSchema } from '@/features/hr/vacations/schemas';
import { createVacation, listVacations } from '@/features/hr/vacations/server';
import { AppError } from '@/lib/observability';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const listSchema = z.object({
  userId: z.string().trim().min(1).max(180),
  limit: z.coerce.number().int().min(10).max(100).default(50),
  cursor: z.string().trim().min(1).max(180).nullish(),
  recordId: z.string().regex(/^[a-zA-Z0-9_-]{1,180}$/).nullish(),
}).refine(({ recordId, cursor }) => !recordId || !cursor);

export const GET = secureRoute(employeeRoute("GET", "/api/dp/vacations", "dp-vacations-get", a => a.isDefaultAdmin || Boolean(a.permissions.dp.vacation.viewAll || a.permissions.dp.vacation.approve || a.permissions.dp.vacation.request)), async ({ request }) => {
  const parsed = listSchema.safeParse({
    userId: request.nextUrl.searchParams.get('userId'),
    limit: request.nextUrl.searchParams.get('limit') ?? undefined,
    cursor: request.nextUrl.searchParams.get('cursor'),
    recordId: request.nextUrl.searchParams.get('recordId'),
  });
  if (!parsed.success) {
    throw new AppError({
      code: 'DP_VACATION_LIST_QUERY_INVALID',
      kind: 'VALIDATION',
      safeMessage: 'Informe o colaborador para consultar o histórico de férias.',
      httpStatus: 400,
    });
  }
  return NextResponse.json(await listVacations(request, parsed.data), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
});

export const POST = secureRoute(employeeRoute("POST", "/api/dp/vacations", "dp-vacations-post", a => a.isDefaultAdmin || Boolean(a.permissions.dp.vacation.request)), async ({ request }) => {
  const input = createVacationSchema.parse(await request.json());
  return NextResponse.json({ vacation: await createVacation(request, input) }, { status: 201 });
});
