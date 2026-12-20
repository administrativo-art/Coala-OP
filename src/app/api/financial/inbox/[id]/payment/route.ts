import { NextResponse } from "next/server";
import { PaymentRequestRuleError } from "@/features/financial/payment-requests/business-error";
import { AppError } from "@/lib/observability";
import { createInboxBarcodePaymentRequest } from "@/features/financial/payment-requests/service.server";
import { inboxBarcodePaymentPreparationSchema } from "@/features/financial/payment-requests/inbox-barcode";
import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";

export const runtime = "nodejs";

export const POST = secureRoute(financialRoute("inbox.prepare"), async ({ request, security }) => {
  const actor = security.actor;
  const messageId = security.resource.id;
  const validated = inboxBarcodePaymentPreparationSchema.safeParse(await request.json().catch(() => null));
  if (!validated.success) return NextResponse.json({ error: "Dados de preparação inválidos." }, { status: 400 });
  const input = validated.data;
  const paymentRequest = await createInboxBarcodePaymentRequest({ ...input, inboxMessageId: messageId, workspaceId: actor.workspace_id }, {
    uid: actor.decoded.uid,
    email: actor.decoded.email,
    name: actor.userDoc.username,
  }, actor).catch(cause => {
    if (cause instanceof PaymentRequestRuleError) {
      throw new AppError({ code: "INBOX_PREPARATION_INVALID", kind: "VALIDATION", safeMessage: cause.message, cause });
    }
    throw cause;
  });
  // A CLI valida a identidade da ordem e os marcadores de envio antes de autorizar.
  const { id, sourceId, sourceType, expenseId, paymentRail, amount, status, interRequestId,
    bankStatus, submissionStartedAt, barcodeSnapshot } = paymentRequest;
  return NextResponse.json({ request: {
    id, sourceId, sourceType, expenseId, paymentRail, amount, status, interRequestId, bankStatus, submissionStartedAt,
    barcodeSnapshot: barcodeSnapshot && {
      code: barcodeSnapshot.code, dueDate: barcodeSnapshot.dueDate,
      scheduledFor: barcodeSnapshot.scheduledFor, beneficiaryDocument: barcodeSnapshot.beneficiaryDocument,
    },
  } }, { headers: { "Cache-Control": "private, no-store" } });
});
