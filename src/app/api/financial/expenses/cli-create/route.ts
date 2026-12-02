import { NextRequest, NextResponse } from "next/server";
import { CliExpenseConflict, createCliExpense, preflightCliExpense, preflightCliRateio, updateCliRateio } from "@/features/financial/expenses/cli-create.server";
import {
  cliExpenseCreateRequestSchema, cliExpenseRateioRequestSchema,
  type CliExpenseCreateRequest, type CliExpenseRateioRequest,
} from "@/features/financial/expenses/cli-create-contract";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { canAccessUnit, resolveUnitAccess } from "@/lib/unit-access";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { WORKSPACE_ID } from "@/lib/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.expense-cli-create", version: 1,
  surface: { method: "POST", path: "/api/financial/expenses/cli-create" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "financial-expenses-create" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.expense-cli-create", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, CliExpenseCreateRequest, null>({
  id: "financial-expense-cli-create-v1",
  guarantees: ["authenticated-user", "active-user", "authorization:financial-expenses-create", "workspace-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = await requireUser(request).catch(cause => {
      throw new AppError({ code: "FINANCIAL_EXPENSE_CLI_AUTH", kind: "AUTHENTICATION", cause });
    });
    if (actor.workspace_id !== WORKSPACE_ID || (!actor.isDefaultAdmin && (!actor.permissions.financial?.view
      || !actor.permissions.financial?.expenses?.view || !actor.permissions.financial?.expenses?.create))) {
      throw new AppError({ code: "FINANCIAL_EXPENSE_CLI_FORBIDDEN", kind: "AUTHORIZATION" });
    }
    const parsed = cliExpenseCreateRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "FINANCIAL_EXPENSE_CLI_INVALID", kind: "VALIDATION",
      safeMessage: "Revise o valor, as parcelas e a classificação da despesa." });
    if (!canAccessUnit(actor.userDoc, parsed.data.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) {
      throw new AppError({ code: "FINANCIAL_EXPENSE_CLI_UNIT_SCOPE", kind: "AUTHORIZATION" });
    }
    if (parsed.data.forecast && !resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits) {
      throw new AppError({ code: "FINANCIAL_EXPENSE_CLI_FORECAST_SCOPE", kind: "AUTHORIZATION" });
    }
    return { actor, input: parsed.data, resource: null };
  },
});

export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  try {
    const { dryRun, preflightToken, ...input } = security.input;
    const preflight = await preflightCliExpense(input, security.actor.workspace_id);
    if (dryRun === true) return NextResponse.json(preflight, { headers: { "Cache-Control": "private, no-store" } });
    if (preflightToken !== preflight.preflightToken || !preflight.canCreate) {
      throw new CliExpenseConflict("Preflight inválido ou despesa equivalente encontrada.");
    }
    const result = await createCliExpense(input, security.actor.workspace_id,
      { uid: security.actor.decoded.uid });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    throw cause instanceof CliExpenseConflict
      ? new AppError({ code: "FINANCIAL_EXPENSE_CLI_CONFLICT", kind: "CONFLICT",
        safeMessage: cause.message, cause })
      : new AppError({ code: "FINANCIAL_EXPENSE_CLI_FAILURE", kind: "UNEXPECTED_APPLICATION", cause });
  }
});

const rateioContract = defineSecurityContract({
  schemaVersion: 1, id: "financial.expense-cli-rateio", version: 1,
  surface: { method: "PATCH", path: "/api/financial/expenses/cli-create" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "financial-expenses-edit" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.expense-cli-rateio", unknownFields: "reject" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});
const rateioEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, CliExpenseRateioRequest, null>({
  id: "financial-expense-cli-rateio-v1",
  guarantees: ["authenticated-user", "active-user", "authorization:financial-expenses-edit", "workspace-scoped", "input-validated", "fields-allowlisted", "server-authoritative-audit"],
  async enforce({ request }) {
    const actor = await requireUser(request).catch(cause => {
      throw new AppError({ code: "FINANCIAL_EXPENSE_RATEIO_AUTH", kind: "AUTHENTICATION", cause });
    });
    if (actor.workspace_id !== WORKSPACE_ID || (!actor.isDefaultAdmin && (!actor.permissions.financial?.view
      || !actor.permissions.financial?.expenses?.view || !actor.permissions.financial?.expenses?.edit))) {
      throw new AppError({ code: "FINANCIAL_EXPENSE_RATEIO_FORBIDDEN", kind: "AUTHORIZATION" });
    }
    const parsed = cliExpenseRateioRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "FINANCIAL_EXPENSE_RATEIO_INVALID", kind: "VALIDATION",
      safeMessage: "Revise a identificação da despesa e os percentuais de rateio." });
    if (!canAccessUnit(actor.userDoc, parsed.data.unitId, { isDefaultAdmin: actor.isDefaultAdmin })) {
      throw new AppError({ code: "FINANCIAL_EXPENSE_RATEIO_UNIT_SCOPE", kind: "AUTHORIZATION" });
    }
    return { actor, input: parsed.data, resource: null };
  },
});

export const PATCH = secureRoute({ contract: rateioContract, enforcer: rateioEnforcer }, async ({ security }) => {
  try {
    const { dryRun, preflightToken, ...input } = security.input;
    const workspaceId = security.actor.workspace_id;
    const headers = { "Cache-Control": "private, no-store" };
    if (dryRun === true) return NextResponse.json(await preflightCliRateio(input, workspaceId), { headers });
    if (!preflightToken) throw new CliExpenseConflict("Execute a prévia antes de gravar o rateio.");
    return NextResponse.json(await updateCliRateio(input, preflightToken, workspaceId,
      { uid: security.actor.decoded.uid }), { headers });
  } catch (cause) {
    throw cause instanceof CliExpenseConflict
      ? new AppError({ code: "FINANCIAL_EXPENSE_RATEIO_CONFLICT", kind: "CONFLICT", safeMessage: cause.message, cause })
      : new AppError({ code: "FINANCIAL_EXPENSE_RATEIO_FAILURE", kind: "UNEXPECTED_APPLICATION", cause });
  }
});
