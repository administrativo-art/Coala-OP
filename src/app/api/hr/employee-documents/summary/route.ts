import { NextRequest, NextResponse } from "next/server";

import { assertHrAccess, type HrAccess } from "@/features/hr/lib/server-access";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { canAccessDocument } from "@/lib/hr/employee-document-access";
import { buildEmployeeDocumentAccessSubject, loadEmployeeDocumentAccessSettings, loadVisibleEmployeeIds } from "@/features/hr/lib/employee-document-access-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { defineSecurityEnforcer } from "@/lib/security/enforcer";
import { secureRoute } from "@/lib/security/secure-route.server";
import { rethrowServerAuthenticationFailure } from "@/lib/server-authentication-failure";
const contract = defineSecurityContract({ schemaVersion: 1, id: "hr.employee-documents.summary", version: 1,
  surface: { method: "GET", path: "/api/hr/employee-documents/summary" }, exposure: "authenticated",
  identity: { kind: "active-user" }, authorization: { kind: "custom", strategy: "hr-view-and-unit" },
  resourceScope: { kind: "unit" }, input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, HrAccess, undefined, { workspaceId: string }>({
  id: "hr-document-summary-v1", guarantees: ["authenticated-user", "active-user", "authorization:hr-view-and-unit", "unit-scoped"],
  async enforce({ request }) {
    if (request.nextUrl.searchParams.size) throw new AppError({ code: "EMPLOYEE_DOCUMENT_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Parâmetro inválido." });
    let actor: HrAccess;
    try { actor = await assertHrAccess(request, "view"); }
    catch (cause) {
      if (cause instanceof Error && cause.message.startsWith("Sem permissão")) throw new AppError({ code: "EMPLOYEE_DOCUMENT_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para documentos de colaboradores." });
      rethrowServerAuthenticationFailure(cause);
    }
    return { actor, input: undefined, resource: { workspaceId: actor.workspaceId } };
  },
});
const summaryLimit = () => new AppError({ code: "EMPLOYEE_DOCUMENT_SUMMARY_LIMIT", kind: "CONFLICT", safeMessage: "O resumo excede o limite. Consulte os documentos por colaborador." });
async function scopedRows(collection: string, ids: string[], maximum: number, statuses: string[] = []) {
  const docs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  for (let offset = 0; offset < ids.length; offset += 20) {
    for (const status of statuses.length ? statuses : [null]) {
      let query = hrDbAdmin.collection(collection).where("employeeId", "in", ids.slice(offset, offset + 20));
      if (status) query = query.where("status", "==", status);
      const page = await query.limit(maximum - docs.length + 1).get();
      if (docs.length + page.size > maximum) throw summaryLimit();
      docs.push(...page.docs);
    }
  }
  return { docs };
}


const COLLECTION = "employeeDocuments";
const BATCHES = "documentUploadBatches";
const BATCH_ITEMS = "documentUploadItems";
const VALID_STATUSES = ["pending", "received", "validated", "rejected", "expired"] as const;
const REVIEW_BATCH_STATUSES = new Set(["AWAITING_REVIEW", "PARTIALLY_FILED", "ANALYZING"]);
const UNRESOLVED_ITEM_STATUSES = new Set(["analyzing", "ready", "review", "blocked", "duplicate", "filing"]);

type DocumentStatus = (typeof VALID_STATUSES)[number];

type EmployeeDocumentSummary = {
  employeeId: string;
  total: number;
  pending: number;
  received: number;
  validated: number;
  rejected: number;
  expired: number;
  confidential: number;
  candidateLinked: number;
  pendingReviewBatches: number;
  pendingReviewFiles: number;
  lastUploadedAt: string | null;
  categories: Record<string, number>;
};

function emptySummary(employeeId: string): EmployeeDocumentSummary {
  return {
    employeeId,
    total: 0,
    pending: 0,
    received: 0,
    validated: 0,
    rejected: 0,
    expired: 0,
    confidential: 0,
    candidateLinked: 0,
    pendingReviewBatches: 0,
    pendingReviewFiles: 0,
    lastUploadedAt: null,
    categories: {},
  };
}

function timestampToIso(value: unknown): string | null {
  if (!value) return null;

  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }

  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }

  return null;
}

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
    const access = security.actor;
    const ownProfileOnly = access.permissions.dp?.collaborators?.ownProfileOnly === true;
    const ownEmployeeId = access.userDoc.id;
    const accessSettings = await loadEmployeeDocumentAccessSettings(access);
    const visibleEmployeeIds = await loadVisibleEmployeeIds(access, 500);
    const ids = ownProfileOnly ? [...visibleEmployeeIds].filter((id) => id === ownEmployeeId) : [...visibleEmployeeIds];

    const snap = await scopedRows(COLLECTION, ids, 2000);
    const summaries = new Map<string, EmployeeDocumentSummary>();

    for (const doc of snap.docs) {
      const data = doc.data();
      if (data.deletedAt) continue;

      const employeeId = typeof data.employeeId === "string" ? data.employeeId.trim() : "";
      if (!employeeId) continue;
      if (!visibleEmployeeIds.has(employeeId)) continue;
      if (ownProfileOnly && employeeId !== ownEmployeeId) continue;
      const subject = buildEmployeeDocumentAccessSubject(access, accessSettings, employeeId);
      if (!canAccessDocument(
        { accessPolicyId: data.accessPolicyId, documentTypeCode: data.documentTypeCode, category: data.category, accessLevel: data.accessLevel },
        subject,
        accessSettings.visibilityConfig,
      ).allowed) continue;

      const summary = summaries.get(employeeId) ?? emptySummary(employeeId);
      const status = VALID_STATUSES.includes(data.status) ? data.status as DocumentStatus : "received";
      const category = typeof data.category === "string" && data.category ? data.category : "pending_classification";
      const uploadedAt = timestampToIso(data.uploadedAt);

      summary.total += 1;
      summary[status] += 1;
      summary.categories[category] = (summary.categories[category] ?? 0) + 1;

      if (data.accessLevel === "confidential") summary.confidential += 1;
      if (typeof data.candidateId === "string" && data.candidateId.trim()) summary.candidateLinked += 1;
      if (uploadedAt && (!summary.lastUploadedAt || uploadedAt > summary.lastUploadedAt)) {
        summary.lastUploadedAt = uploadedAt;
      }

      summaries.set(employeeId, summary);
    }

    const batchSnap = await scopedRows(BATCHES, ids, 100, [...REVIEW_BATCH_STATUSES]);
    let itemReads = 0;
    for (const batch of batchSnap.docs) {
      if (!REVIEW_BATCH_STATUSES.has(String(batch.get("status") ?? ""))) continue;
      const employeeId = String(batch.get("employeeId") ?? "").trim();
      if (!employeeId || (ownProfileOnly && employeeId !== ownEmployeeId)) continue;
      if (!visibleEmployeeIds.has(employeeId)) continue;

      const summary = summaries.get(employeeId) ?? emptySummary(employeeId);
      const subject = buildEmployeeDocumentAccessSubject(access, accessSettings, employeeId);
      const itemSnap = await hrDbAdmin.collection(BATCH_ITEMS).where("batchId", "==", batch.id).limit(2001 - itemReads).get();
      itemReads += itemSnap.size;
      if (itemReads > 2000) throw summaryLimit();
      const unresolvedFiles = itemSnap.docs.filter((item) => {
        if (!UNRESOLVED_ITEM_STATUSES.has(String(item.get("status") ?? ""))) return false;
        return canAccessDocument(
          { accessPolicyId: item.get("accessPolicyId"), documentTypeCode: item.get("documentTypeCode"), category: item.get("category"), accessLevel: item.get("accessLevel") },
          subject,
          accessSettings.visibilityConfig,
        ).allowed;
      }).length;
      if (unresolvedFiles === 0) continue;

      summary.pendingReviewBatches += 1;
      summary.pendingReviewFiles += unresolvedFiles;
      summaries.set(employeeId, summary);
    }

    return NextResponse.json({ summaries: Array.from(summaries.values()) });
});
