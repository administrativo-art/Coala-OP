import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { AppError } from "@/lib/observability";
import { queryStoneReceiptReconciliation } from "@/features/financial/receipts-reconciliation/reconciliation.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

export const POST = secureRoute({ ...employeeRoute(
  "POST", "/api/financial/stone-receipts/reconcile", "financial.stone-receipts.post",
  actor => actor.isDefaultAdmin,
), observability: { source: "api-financial", operation: "stone-receipt-reconciliation" } }, async ({ security, request }) => {
  const context = security.actor;
  const body = await request.text();
  if (body.length > 2048) throw new AppError({ code: "STONE_RECEIPT_BODY_TOO_LARGE", kind: "VALIDATION" });
  let input: unknown;
  try { input = JSON.parse(body); } catch { throw new AppError({ code: "STONE_RECEIPT_JSON_INVALID", kind: "VALIDATION" }); }
  const result = await queryStoneReceiptReconciliation(input, context, {});
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});
