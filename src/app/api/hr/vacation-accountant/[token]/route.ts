import { secureRoute } from "@/lib/security/secure-route.server";
import { portalRoute } from "@/lib/security/portal-route.server";
import { NextResponse } from 'next/server';

import { getVacationReceiptPortal, uploadVacationReceipt } from '@/features/hr/vacations/receipt-upload.server';
import { AppError } from '@/lib/observability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function tokenValue(value: string) {
  const token = value.trim();
  if (!token || token.length > 256) {
    throw new AppError({
      code: 'DP_VACATION_RECEIPT_TOKEN_INVALID',
      kind: 'VALIDATION',
      safeMessage: 'Link inválido.',
      httpStatus: 400,
    });
  }
  return token;
}

export const GET = secureRoute(portalRoute("GET", "/api/hr/vacation-accountant/[token]", getVacationReceiptPortal), async ({ routeContext: context, security }) => {
  const { token } = await context.params;
  return NextResponse.json({
    process: security.actor,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
});

export const POST = secureRoute(portalRoute("POST", "/api/hr/vacation-accountant/[token]", getVacationReceiptPortal), async ({ request, routeContext: context }) => {
  const { token } = await context.params;
  const form = await request.formData();
  const files = [
    ...form.getAll('files'),
    ...form.getAll('file'),
  ].filter((value): value is File => value instanceof File && value.size > 0);
  if (!files.length) {
    throw new AppError({
      code: 'DP_VACATION_RECEIPT_FILE_REQUIRED',
      kind: 'VALIDATION',
      safeMessage: 'Selecione ao menos um arquivo em PDF, JPG ou PNG.',
      httpStatus: 400,
    });
  }
  const result = await uploadVacationReceipt({
    token: tokenValue(token),
    files,
    ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || request.headers.get('x-real-ip'),
    userAgent: request.headers.get('user-agent'),
  });
  return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
});
