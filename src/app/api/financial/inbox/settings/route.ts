import { NextResponse } from "next/server";
import { z } from "zod";

import {
  getFinancialInboxAutomationSettings,
  updateFinancialInboxAutomationSettings,
} from "@/features/financial/inbox/automation-settings.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { financialRoute } from "@/features/financial/lib/financial-route.server";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateSchema = z.object({
  mode: z.enum(["manual", "document_identity"]),
}).strict();

function canViewInbox(actor: import("@/lib/auth-server").ServerUserContext) {
  return actor.isDefaultAdmin
    || (actor.permissions.financial?.view === true && actor.permissions.financial?.inbox?.view === true);
}

function canManageInboxAutomation(actor: import("@/lib/auth-server").ServerUserContext) {
  return actor.isDefaultAdmin
    || (canViewInbox(actor) && actor.permissions.financial?.inbox?.link === true);
}

export const GET = secureRoute(financialRoute("inbox.settings"), async ({ security }) => {
  const actor = security.actor;

  if (!canViewInbox(actor)) {
    throw new AppError({
      code: "FINANCIAL_INBOX_SETTINGS_VIEW_FORBIDDEN",
      kind: "AUTHORIZATION",
      safeMessage: "Sem permissão para visualizar a configuração da caixa de cobranças.",
    });
  }
  const settings = await getFinancialInboxAutomationSettings(actor.workspace_id);
  return NextResponse.json({ settings }, { headers: { "Cache-Control": "private, no-store" } });
});

export const PUT = secureRoute(financialRoute("inbox.configure"), async ({ request, security }) => {
  const actor = security.actor;

  if (!canManageInboxAutomation(actor)) {
    throw new AppError({
      code: "FINANCIAL_INBOX_SETTINGS_UPDATE_FORBIDDEN",
      kind: "AUTHORIZATION",
      safeMessage: "Sem permissão para alterar a vinculação automática.",
    });
  }
  const raw = await request.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch (cause) {
    throw new AppError({
      code: "FINANCIAL_INBOX_SETTINGS_INVALID_JSON",
      kind: "VALIDATION",
      safeMessage: "A configuração informada não é válida.",
      cause,
    });
  }
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError({
      code: "FINANCIAL_INBOX_SETTINGS_INVALID",
      kind: "VALIDATION",
      safeMessage: "Escolha vinculação manual ou automática por identidade documental.",
      cause: parsed.error,
    });
  }
  const settings = await updateFinancialInboxAutomationSettings({
    workspaceId: actor.workspace_id,
    mode: parsed.data.mode,
    actorId: actor.decoded.uid,
    actorEmail: actor.decoded.email,
  });
  return NextResponse.json({ settings }, { headers: { "Cache-Control": "private, no-store" } });
});
