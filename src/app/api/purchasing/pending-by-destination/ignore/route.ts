import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { canReceivePurchase } from "@/lib/purchasing-permissions";
import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { ignoreNoticeSchema } from '@/lib/pending-purchase-notice-policy';
import { ignorePendingPurchaseNotice } from '@/lib/pending-purchase-notice-store';
import { AppError } from '@/lib/observability/app-error';

export const runtime = 'nodejs';
export const POST = secureRoute({ ...employeeRoute("POST", "/api/purchasing/pending-by-destination/ignore", "purchasing.pending-by-destination.ignore",
  a => a.isDefaultAdmin || canReceivePurchase(a.permissions),
), observability: { source: "api-purchasing", operation: "ignore-pending-purchase-notice" } }, async ({ security, request }) => {
  const user = security.actor;
  const parsed = ignoreNoticeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: 'NOTICE_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Aviso ou motivo inválido.' });
  const result = await ignorePendingPurchaseNotice(dbAdmin, user, parsed.data);
  if (result === 'not_found') throw new AppError({ code: 'NOTICE_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Aviso não encontrado.' });
  return NextResponse.json({ ok: true, status: result });
});
