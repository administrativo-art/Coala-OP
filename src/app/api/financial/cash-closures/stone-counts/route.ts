import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { AppError } from "@/lib/observability";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { salesReviewRequestSchema } from "@/features/financial/sales-reconciliation/query";
import { assertStoneCashAccess, collectStoneCashDay } from "@/features/financial/cash-closures/stone-cash-service.server";
import { applyStoneCashDay } from "@/features/financial/cash-closures/repository.server";

export const runtime = "nodejs";
export const maxDuration = 180;
const schema = z.discriminatedUnion("action", [
  salesReviewRequestSchema.extend({ action: z.literal("preview") }).strict(),
  salesReviewRequestSchema.extend({ action: z.literal("apply"), previewHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);
const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-closure.stone-counts", version: 1,
  surface: { method: "POST", path: "/api/financial/cash-closures/stone-counts" }, exposure: "authenticated",
  identity: { kind: "active-user" }, authorization: { kind: "permission", action: "financial.cash-closures.approve" },
  resourceScope: { kind: "unit" }, input: { kind: "schema", schema: "financial.cash-closure.stone-counts", unknownFields: "reject" },
  effects: { mode: "external", audit: "server-authoritative" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, z.infer<typeof schema>, { workspaceId: string; unitId: string }>({
  id: "financial-cash-closure-stone-counts-v1",
  guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted"],
  async enforce({ request }) {
    const actor = await requireUser(request).catch(cause => { throw new AppError({ code: "CASH_STONE_AUTH_REQUIRED", kind: "AUTHENTICATION", cause }); });
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "CASH_STONE_INPUT_INVALID", kind: "VALIDATION", cause: parsed.error });
    try { assertStoneCashAccess(actor, parsed.data.kioskId); }
    catch (cause) { throw new AppError({ code: "CASH_STONE_FORBIDDEN", kind: "AUTHORIZATION", cause }); }
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id, unitId: parsed.data.kioskId } };
  },
});
export const POST = secureRoute({ contract, enforcer }, async ({ security, request }) => {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(150_000)]);
  const { kioskId, mappingId, stoneCode, referenceDate } = security.input;
  try {
    const collected = await collectStoneCashDay({ kioskId, mappingId, stoneCode, referenceDate }, security.actor, signal);
    signal.throwIfAborted();
    const result = security.input.action === "preview" ? { preview: collected.prepared.preview, changed: false }
      : await applyStoneCashDay(collected, security.input.previewHash, security.actor);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof AppError) throw cause;
    throw new AppError({ code: "CASH_STONE_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL",
      safeMessage: "Não foi possível comprovar os canais pela Stone. Nenhuma conferência foi inferida.", cause });
  }
});
