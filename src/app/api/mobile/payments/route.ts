import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { loadMobileExpenseContexts, loadMobilePayeeNames } from "@/features/financial/payment-requests/mobile-context.server";
import { canViewMobileExpense, canViewMobilePayments, MOBILE_FAILED_STATUSES, MOBILE_SEND_STATUSES, mobilePaymentsFor, mobileRequestsFor } from "@/features/financial/payment-requests/mobile-view";
import { listPaymentRequests, listPaymentRequestsForBeneficiaryReview, listPaymentRequestsInStatuses } from "@/features/financial/payment-requests/repository.server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { assertMobileAppAttested } from "@/lib/security/mobile-app-attestation.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { WORKSPACE_ID } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StaticRouteContext = { params: Promise<Record<string, never>> };
/** "open" is what the home asks for; without it the screen also gets the recent history. */
const querySchema = z.object({ scope: z.literal("open").optional() }).strict();
type Query = z.infer<typeof querySchema>;

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "mobile.payments.list",
  version: 1,
  surface: { method: "GET", path: "/api/mobile/payments" },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.view" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "mobile.payments.list-query", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" },
  errorExposure: "sanitized",
});

const enforcer = defineSecurityEnforcer<NextRequest, StaticRouteContext, unknown, ServerUserContext, Query, { workspaceId: string }>({
  id: "mobile-payments-list-v1",
  guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => {
      throw new AppError({ code: "MOBILE_PAYMENTS_AUTH_REQUIRED", kind: "AUTHENTICATION", cause });
    });
    assertMobileAppAttested(request, actor.decoded.uid);
    if (!canViewMobilePayments(actor)) {
      throw new AppError({ code: "MOBILE_PAYMENTS_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para visualizar pagamentos." });
    }
    const query = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!query.success) throw new AppError({ code: "MOBILE_PAYMENTS_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Consulta de pagamentos inválida." });
    return { actor, input: query.data, resource: { workspaceId: actor.workspace_id } };
  },
});

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const openOnly = security.input?.scope === "open";
  const limit = 500;
  const [send, approval, failed, review, recent] = await Promise.all([listPaymentRequestsInStatuses(MOBILE_SEND_STATUSES, limit),
    listPaymentRequestsInStatuses(["awaiting_bank_approval"], limit),
    listPaymentRequestsInStatuses(MOBILE_FAILED_STATUSES, limit), listPaymentRequestsForBeneficiaryReview(limit),
    openOnly ? [] : listPaymentRequests(limit)]);
  const requests = mobileRequestsFor([...recent, ...send, ...approval, ...failed, ...review.requests], security.actor.workspace_id, WORKSPACE_ID);
  // The home screen only counts: it does not pay for the expense reads.
  const [contexts, names] = openOnly ? [new Map(), new Map()] : await Promise.all([
    canViewMobileExpense(security.actor)
      ? loadMobileExpenseContexts(requests.map((request) => request.expenseId), security.actor) : new Map(),
    loadMobilePayeeNames(requests, security.actor.workspace_id)]);
  return NextResponse.json(
    // At a limit something may be missing: the app says so and never claims "em dia".
    { payments: mobilePaymentsFor(requests, security.actor.workspace_id, WORKSPACE_ID, contexts, names),
      truncated: send.length >= limit || approval.length >= limit || failed.length >= limit || review.truncated || recent.length >= limit },
    { headers: { "Cache-Control": "private, no-store" } },
  );
});
