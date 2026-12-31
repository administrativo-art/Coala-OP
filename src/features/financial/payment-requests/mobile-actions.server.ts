import "server-only";

import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import type { ServerUserContext } from "@/lib/auth-server";
import { isInterConfigured } from "@/lib/integrations/inter/config.server";
import { AppError } from "@/lib/observability";
import { assertMobileAppAttested } from "@/lib/security/mobile-app-attestation.server";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { requireRouteUser } from "@/lib/security/route-access.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { canAuthorizeAndSubmitMobileBoleto, canViewMobilePayments, mobileBoletoCnpj, mobilePaymentActions, toMobilePayment, type MobileExpenseContext, type MobilePaymentAction } from "./mobile-view";
import { MobileBoletoSubmissionBlocked } from "./barcode-bank-preflight";
import { authorizePaymentRequest, submitPaymentRequest } from "./service.server";
import type { BankPaymentRequest } from "./types";
import { loadPaymentRequestForAction } from "./workspace-scope.server";

export type MobilePaymentContext = { params: Promise<{ id: string }> };
/** What the person saw: a request that changed meanwhile is not authorized or sent. */
const bodySchema = z.object({ version: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
type Body = z.infer<typeof bodySchema>;

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem" }).format(new Date());

/** The bank can use instruction fields the phone masks or omits. Compare the whole stored order. */
export function mobilePaymentVersion(request: BankPaymentRequest) {
  const document = JSON.stringify(request, (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const fields = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(fields).sort().map((key) => [key, fields[key]]));
  });
  return createHash("sha256").update(document).digest("hex");
}

/** The expense context is only for reading: the version never depends on it. */
export function mobilePaymentDetail(request: BankPaymentRequest, actor: ServerUserContext, context?: MobileExpenseContext,
  names?: ReadonlyMap<string, string>) {
  const access = { interConfigured: isInterConfigured(), today: today() };
  return {
    payment: toMobilePayment(request, context, names?.get(mobileBoletoCnpj(request) ?? "")),
    version: mobilePaymentVersion(request),
    actions: mobilePaymentActions(request, actor, access),
    canAuthorizeAndSubmitBoleto: canAuthorizeAndSubmitMobileBoleto(request, actor, access),
  };
}

export function mobilePaymentEnforcer(id: string, operation: "read" | "bank-check" | "authorize" | "submit") {
  return defineSecurityEnforcer<NextRequest, MobilePaymentContext, unknown, ServerUserContext, Body | null, BankPaymentRequest>({
    id,
    guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "input-validated", "fields-allowlisted"],
    async enforce({ request, routeContext }) {
      const actor = await requireRouteUser(request, "MOBILE_PAYMENT");
      assertMobileAppAttested(request, actor.decoded.uid);
      const financial = actor.permissions.financial;
      // Asking the bank is part of sending: it takes the same permission.
      const needed = operation === "bank-check" ? "submit" : operation === "read" ? null : operation;
      if (!canViewMobilePayments(actor) || (needed && !actor.isDefaultAdmin && financial?.paymentRequests?.[needed] !== true)) {
        throw new AppError({ code: "MOBILE_PAYMENT_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para esta ação em pagamentos." });
      }
      let input: Body | null = null;
      if (operation === "authorize" || operation === "submit") {
        const parsed = bodySchema.safeParse(await request.json().catch(() => undefined));
        if (!parsed.success) throw new AppError({ code: "MOBILE_PAYMENT_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Confirmação de pagamento inválida." });
        input = parsed.data;
      }
      const resource = await loadPaymentRequestForAction((await routeContext.params).id);
      if (!resource || (resource.workspaceId ?? WORKSPACE_ID) !== actor.workspace_id) {
        throw new AppError({ code: "MOBILE_PAYMENT_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Pagamento não encontrado." });
      }
      return { actor, input, resource };
    },
  });
}

export async function performMobilePaymentAction(operation: "authorize" | "submit", security: { actor: ServerUserContext; input: Body | null; resource: BankPaymentRequest }) {
  const { actor, input, resource } = security;
  const allowed = mobilePaymentDetail(resource, actor).actions;
  const wanted: MobilePaymentAction[] = operation === "submit" ? ["submit"] : ["authorize", "authorize_and_submit"];
  const expected = input?.version;
  if (!allowed.some((action) => wanted.includes(action)) || expected !== mobilePaymentVersion(resource)) {
    throw new AppError({ code: "MOBILE_PAYMENT_CHANGED", kind: "CONFLICT",
      safeMessage: "Este pagamento mudou ou não aceita mais esta ação. Atualize e confira." });
  }
  const paymentActor = { uid: actor.decoded.uid, email: actor.decoded.email, name: actor.userDoc.username, workspaceId: actor.workspace_id };
  const check = { expected, fingerprint: mobilePaymentVersion };
  try {
    const updated = operation === "submit"
      ? await submitPaymentRequest(resource.id, paymentActor, undefined, undefined, { versionCheck: check, requireClearMobileBoleto: true })
      : await authorizePaymentRequest(resource.id, paymentActor, undefined, check);
    return mobilePaymentDetail(updated, actor);
  } catch (cause) {
    throw new AppError({ code: operation === "submit" ? "MOBILE_PAYMENT_SUBMISSION_FAILED" : "MOBILE_PAYMENT_AUTHORIZATION_CONFLICT",
      kind: "CONFLICT", cause, safeMessage: cause instanceof MobileBoletoSubmissionBlocked ? cause.message
        : "Não foi possível confirmar o resultado. Consulte a situação atual antes de qualquer nova tentativa." });
  }
}
