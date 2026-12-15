import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { canUseCashClosure } from "@/features/financial/cash-closures/access.server";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { canViewContextArchive } from "@/features/documents/central/context-archive-access";
import { contextFileReference } from "@/features/documents/central/context-archive-reference";
import type { CashAuditDecisionDto } from "@/features/financial/cash-audit/contract";

type Context = { params: Promise<{ runId: string }> };
const path = "/api/financial/cash-audit/windows/[runId]";
const inputSchema = z.object({ unitId: z.string().min(1).max(200).regex(/^[^/\\\u0000]+$/),
  operatorId: z.string().min(1).max(200).regex(/^[^/\\\u0000]+$/).optional(),
  cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
const contract = defineSecurityContract({ schemaVersion: 1, id: "financial.cash-audit.window-detail.read", version: 1,
  surface: { method: "GET", path }, exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.cash-closures.view" }, resourceScope: { kind: "unit" },
  input: { kind: "schema", schema: "financial.cash-audit.decision-query", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext,
  z.infer<typeof inputSchema> & { runId: string }, { workspaceId: string; unitId: string }>({
    id: "cash-audit-window-detail-v1", guarantees: ["authenticated-user", "active-user", "permission-checked", "workspace-scoped", "unit-scoped", "input-validated", "fields-allowlisted"],
    async enforce({ request, routeContext }) {
      const actor = await requireUser(request).catch(() => { throw new AppError({ code: "CASH_AUDIT_AUTH_REQUIRED", kind: "AUTHENTICATION" }); });
      const query = Object.fromEntries(request.nextUrl.searchParams);
      const parsed = inputSchema.safeParse(query);
      const { runId } = await routeContext.params;
      if (!parsed.success || request.nextUrl.searchParams.size !== Object.keys(query).length || !/^[a-f0-9]{64}$/.test(runId))
        throw new AppError({ code: "CASH_AUDIT_QUERY_INVALID", kind: "VALIDATION" });
      if (!canUseCashClosure(actor, "view", parsed.data.unitId)) throw new AppError({ code: "CASH_AUDIT_UNIT_FORBIDDEN", kind: "AUTHORIZATION" });
      return { actor, input: { ...parsed.data, runId }, resource: { workspaceId: actor.workspace_id, unitId: parsed.data.unitId } };
    },
  });
export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const run = await db.collection("cashAuditWindows").doc(security.input.runId).get();
  if (!run.exists || run.get("workspaceId") !== security.actor.workspace_id || run.get("unitId") !== security.input.unitId)
    throw new AppError({ code: "CASH_AUDIT_WINDOW_NOT_FOUND", kind: "NOT_FOUND" });
  let query = run.ref.collection("decisions").where("scanId", "==", run.get("scanId")).orderBy("sourceId").limit(51);
  if (security.input.operatorId) query = query.where("operatorId", "==", security.input.operatorId);
  if (security.input.cursor) query = query.startAfter(security.input.cursor);
  const [rows, pendingRows] = await Promise.all([query.get(),
    db.collection("cashAuditPendingDays").where("runId", "==", run.id).limit(16).get()]);
  if (pendingRows.size > 15) throw new AppError({ code: "CASH_AUDIT_PENDING_LIMIT", kind: "CONFLICT" });
  if (rows.docs.some(row => row.get("workspaceId") !== security.actor.workspace_id || row.get("unitId") !== security.input.unitId
    || typeof row.get("day") !== "string" || row.get("day") < run.get("from") || row.get("day") >= run.get("through")
    || row.get("closureId") !== `${security.input.unitId}_${row.get("day")}`))
    throw new AppError({ code: "CASH_AUDIT_DECISION_SCOPE_INVALID", kind: "DATA_INTEGRITY" });
  const operatorKeys = [...new Set(rows.docs.slice(0, 50).map(row => `${row.get("closureId")}\u0000${row.get("operatorId")}`))];
  const operatorStates = new Map(await Promise.all(operatorKeys.map(async key => {
    const [closureId, operatorId] = key.split("\u0000");
    if (!closureId.startsWith(`${security.input.unitId}_`) || !/^\d{4}-\d{2}-\d{2}$/.test(closureId.slice(security.input.unitId.length + 1)) || !operatorId)
      return [key, "unavailable"] as const;
    const operators = await db.collection("cashClosures").doc(closureId).collection("cashClosureOperators")
      .where("operatorId", "==", operatorId).limit(1).get();
    return [key, operators.docs[0]?.get("status") ?? "missing"] as const;
  })));
  const decisions = await Promise.all(rows.docs.slice(0, 50).map(async row => {
    const evidenceId = row.get("evidenceId");
    const evidenceSha256 = row.get("evidenceSha256");
    let document: { status: "available" | "forbidden" | "invalid" | "absent"; url: string | null; archiveId: string | null } =
      { status: evidenceId ? "invalid" : "absent", url: null, archiveId: null };
    if (typeof evidenceId === "string" && /^[a-f0-9]{64}$/.test(evidenceSha256)) {
      if (!canViewContextArchive("cashWithdrawalEvidence", security.actor)) document = { status: "forbidden", url: null, archiveId: null };
      else {
        const archive = await db.collection("cashWithdrawalDocuments").doc(evidenceId).get();
        const data = archive.data();
        if (data && data.workspaceId === security.actor.workspace_id && data.unitId === security.input.unitId
          && data.businessDate === row.get("day") && data.sourceId === row.get("sourceId")
          && data.sha256 === evidenceSha256
          && contextFileReference("cashWithdrawalEvidence", evidenceId, data, { workspaceId: security.actor.workspace_id }))
          document = { status: "available", archiveId: evidenceId,
            url: `/api/documents/archive/sources/cashWithdrawalEvidence/file?id=${encodeURIComponent(evidenceId)}` };
      }
    }
    const decisionOrigin = row.get("decisionOrigin");
    const ruleId = row.get("ruleId") ?? null;
    const classified = ruleId || (decisionOrigin === "documented_occurrence" && row.get("state") === "verified");
    return { sourceId: row.get("sourceId"), fingerprint: row.get("fingerprint"), closureId: row.get("closureId"),
      operatorId: row.get("operatorId"), unitId: row.get("unitId"), day: row.get("day"),
      state: row.get("state"), reason: row.get("reason"), amountCents: row.get("amountCents") ?? null,
      currency: "BRL", originLiteral: row.get("originLiteral") ?? null,
      treatedName: row.get("treatedName") ?? null, treatedDescription: row.get("treatedDescription") ?? null,
      treatmentProof: row.get("treatmentProof") ?? null, expenseId: row.get("expenseId") ?? null,
      purchaseId: row.get("purchaseId") ?? null,
      evidenceId: document.status === "available" ? evidenceId : null, document,
      classification: classified ? { kind: row.get("ruleKind") ?? "approved_rule", ruleId,
        description: row.get("classificationDescription") ?? null } : { kind: "pending", ruleId: null, description: null },
      operatorState: operatorStates.get(`${row.get("closureId")}\u0000${row.get("operatorId")}`) ?? "unavailable",
      manualReference: { closureId: row.get("closureId"), sourceId: row.get("sourceId"),
        url: `/dashboard/financial/cash-closures/${encodeURIComponent(security.input.unitId)}/${row.get("day").replaceAll("-", "/")}` },
      ruleId, ruleVersion: row.get("ruleVersion") ?? null,
      ...(decisionOrigin === "documented_occurrence" || decisionOrigin === "approved_rule" ? { decisionOrigin } : {}),
      ...(typeof row.get("planHash") === "string" ? { planHash: row.get("planHash") } : {}) } satisfies CashAuditDecisionDto;
  }));
  return NextResponse.json({ window: { id: run.id, from: run.get("from"), through: run.get("through"), status: run.get("status"),
    pending: run.get("pending"), pendingDays: run.get("pendingDays") ?? 0,
    visits: run.get("visits") ?? 0, modelReservations: run.get("modelReservations") ?? 0,
    resumeAt: run.get("resumeAt") ?? null, processed: run.get("processed"), reason: run.get("reason") ?? null },
    pendingDays: pendingRows.docs.filter(row => row.get("workspaceId") === security.actor.workspace_id
      && row.get("unitId") === security.input.unitId).map(row => ({ day: row.get("day"), reason: row.get("reason"),
        attempts: row.get("attempts"), nextRetryAt: row.get("nextRetryAt") })),
    decisions,
    nextCursor: rows.size > 50 ? rows.docs[49].get("sourceId") : null },
  { headers: { "Cache-Control": "private, no-store" } });
});
