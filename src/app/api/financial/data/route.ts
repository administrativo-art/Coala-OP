import { AppError } from "@/lib/observability/app-error";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import {
  canReadFinancialPath,
  resolveFinancialPermissions,
  serializeFinancialValue,
} from "@/features/financial/lib/server-access";

function normalizePath(rawPath: string | null) {
  if (!rawPath) return null;
  const trimmed = rawPath.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return null;
  if (trimmed.includes("..")) return null;
  return trimmed;
}

export const GET = secureRoute(employeeRoute(
  "GET", "/api/financial/data", "financial.data.get",
  actor => actor.isDefaultAdmin || actor.permissions.financial.view,
), async ({ security, request }) => {
  if (request.nextUrl.searchParams.get("view") === "inter-statement-review") {
    const conflicts = request.nextUrl.searchParams.get("conflicts") === "counts";
    if ([...request.nextUrl.searchParams].length !== (conflicts ? 2 : 1)) {
      throw new AppError({ code: "INTER_REVIEW_INVALID_QUERY", kind: "VALIDATION", reportable: false });
    }
    const { readStatementDiagnostic } = await import("@/features/financial/inter-statement-diagnostic.server");
    const result = await readStatementDiagnostic(security.actor, conflicts).catch(() => {
      throw new AppError({ code: "INTER_REVIEW_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL", httpStatus: 503 });
    });
    if (!result) throw new AppError({ code: "INTER_REVIEW_DENIED", kind: "AUTHORIZATION", reportable: false });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const decoded = security.actor.decoded;
    if (!decoded.uid) {
      return NextResponse.json({ error: "Usuário inválido." }, { status: 401 });
    }

    const path = normalizePath(request.nextUrl.searchParams.get("path"));
    if (!path) {
      return NextResponse.json({ error: "Path financeiro inválido." }, { status: 400 });
    }

    const access = await resolveFinancialPermissions(decoded);
    if (!canReadFinancialPath(path, access.permissions, access.isDefaultAdmin)) {
      return NextResponse.json(
        {
          error: access.lookupError ?? "Sem permissão para ler dados financeiros.",
          userLookupStatus: access.userLookupStatus,
        },
        { status: 403 }
      );
    }

    const segments = path.split("/").filter(Boolean);

    if (segments.length % 2 === 1) {
      const snapshot = await financialDbAdmin.collection(path).get();
      return NextResponse.json({
        kind: "collection",
        path,
        docs: snapshot.docs.map((doc) => ({
          id: doc.id,
          ...((serializeFinancialValue(doc.data()) as Record<string, unknown>) ?? {}),
        })),
      });
    }

    const snapshot = await financialDbAdmin.doc(path).get();
    return NextResponse.json({
      kind: "document",
      path,
      doc: snapshot.exists
        ? {
            id: snapshot.id,
            ...((serializeFinancialValue(snapshot.data()) as Record<string, unknown>) ?? {}),
          }
        : null,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Erro ao ler dados do módulo financeiro.",
      },
      { status: 500 }
    );
  }
});
