import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { finalizeRepositionActivityServer } from "@/features/reposition/lib/server";
import { syncRepositionTaskSafely } from "@/features/reposition/lib/task-sync";
import { dbAdmin } from "@/lib/firebase-admin";
import { canAccessAnyUnit } from "@/lib/unit-access";
import { type RepositionActivity } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ activityId: string }>;
};

export const POST = secureRoute(employeeRoute<RouteContext>(
  "POST", "/api/stock/reposition-activities/[activityId]/finalize", "stock.reposition-activities.post",
  a => a.isDefaultAdmin || !!a.permissions.reposition?.finalize || !!a.permissions.stock.analysis?.restock,
), async ({ security, request, routeContext }) => {
  try {
    const context = security.actor;
    if (!(context.isDefaultAdmin || !!context.permissions?.reposition?.finalize || !!context.permissions?.stock?.analysis?.restock)) {
      return NextResponse.json(
        { error: "Sem permissão para efetivar reposições." },
        { status: 403 }
      );
    }

    const { activityId } = await routeContext.params;
    const currentSnap = await dbAdmin.collection("repositionActivities").doc(activityId).get();
    if (!localWorkspaceRecord(currentSnap.data()) || (currentSnap.get("id") && currentSnap.get("id") !== activityId)) {
      return NextResponse.json({ error: "Reposição não encontrada." }, { status: 404 });
    }
    const currentActivity = {
      id: currentSnap.id,
      ...(currentSnap.data() as Omit<RepositionActivity, "id">),
    } as RepositionActivity;
    if (!canAccessAnyUnit(
      context.userDoc,
      [currentActivity.kioskOriginId, currentActivity.kioskDestinationId],
      { isDefaultAdmin: context.isDefaultAdmin }
    )) {
      return NextResponse.json({ error: "Reposição fora do seu escopo de unidades." }, { status: 403 });
    }
    const body = (await request.json().catch(() => null)) as
      | { resolution?: "trust_receipt" | "trust_dispatch" }
      | null;
    const resolution = body?.resolution ?? "trust_receipt";

    await finalizeRepositionActivityServer({
      activityId,
      resolution,
      expectedVersion: currentSnap.updateTime,
      actor: {
        userId: context.userDoc.id,
        username: context.userDoc.username,
      },
    });

    const snap = await dbAdmin.collection("repositionActivities").doc(activityId).get();
    const activity = localWorkspaceRecord(snap.data())
      ? ({ id: snap.id, ...(snap.data() as Omit<RepositionActivity, "id">) } as RepositionActivity)
      : null;

    if (activity) {
      await syncRepositionTaskSafely({
        context,
        activity,
        label: "finalize",
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Falha ao efetivar reposição.",
      },
      { status: 400 }
    );
  }
});
