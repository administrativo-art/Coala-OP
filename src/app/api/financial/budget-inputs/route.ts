import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { dbAdmin } from "@/lib/firebase-admin";

import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
export const GET = secureRoute(budgetRoute(
  "GET", "/api/financial/budget-inputs", "list-budget-inputs", "manage",
), async ({ security }) => {
  const actor = security.actor;
  const snapshot = await dbAdmin.collection("baseProducts").where("workspaceId", "==", actor.workspace_id).limit(501).get();
  if (snapshot.size > 500) throw new AppError({ code: "BUDGET_INPUT_CATALOG_TOO_LARGE", kind: "VALIDATION", safeMessage: "Há insumos demais para esta seleção. Refine o catálogo." });
  return NextResponse.json({ inputs: snapshot.docs.map((doc) => ({ id: doc.id, name: doc.data().name, unit: doc.data().unit, isArchived: doc.data().isArchived }))
    .filter((item) => !item.isArchived).sort((a, b) => String(a.name).localeCompare(String(b.name), "pt-BR")) });
});
