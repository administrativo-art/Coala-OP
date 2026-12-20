import { AppError } from "@/lib/observability/app-error";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { canAccessUnit } from "@/lib/unit-access";
import { NextResponse } from "next/server";

import { requireUser } from "@/lib/auth-server";
import { dbAdmin } from "@/lib/firebase-admin";
import { updateTaskDocument } from "@/features/tasks/lib/server";
import { type ItemAdditionRequest, type Task, type TaskHistoryItem } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function canApproveRequests(context: Awaited<ReturnType<typeof requireUser>>) {
  return context.isDefaultAdmin || context.permissions.itemRequests.approve;
}

type RouteContext = {
  params: Promise<{ requestId: string }>;
};

export const PATCH = secureRoute(employeeRoute<RouteContext>(
  "PATCH", "/api/stock/item-requests/[requestId]", "stock.item-requests.patch",
  canApproveRequests,
), async ({ security, request, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    if (!canApproveRequests(context)) {
      return NextResponse.json(
        { error: "Sem permissão para atualizar solicitações." },
        { status: 403 }
      );
    }

    const { requestId } = await contextArg.params;
    const body = (await request.json().catch(() => null)) as
      | { status?: "completed" | "rejected" }
      | null;

    if (body?.status !== "completed" && body?.status !== "rejected") {
      return NextResponse.json(
        { error: "Status inválido para a solicitação." },
        { status: 400 }
      );
    }

    const requestRef = dbAdmin.collection("itemAdditionRequests").doc(requestId);
    const snap = await requestRef.get();
    if (snap.exists && (!localWorkspaceRecord(snap.data()) || !canAccessUnit(context.userDoc, snap.get("kioskId"), { isDefaultAdmin: context.isDefaultAdmin }))) throw new AppError({code:"OPERATION_REFERENCE_404",kind:"VALIDATION",httpStatus:404,safeMessage:"Registro não encontrado."});
    if (!snap.exists) {
      return NextResponse.json(
        { error: "Solicitação não encontrada." },
        { status: 404 }
      );
    }

    const currentRequest = {
      id: snap.id,
      ...(snap.data() as Omit<ItemAdditionRequest, "id">),
    };
    const now = new Date().toISOString();
    const payload: Partial<ItemAdditionRequest> = {
      status: body.status,
      reviewedBy: {
        userId: context.userDoc.id,
        username: context.userDoc.username,
      },
      reviewedAt: now,
    };

    await requestRef.update(payload, { lastUpdateTime: snap.updateTime });

    if (currentRequest.taskId) {
      const taskSnap = await dbAdmin.collection("tasks").doc(currentRequest.taskId).get();
      const currentTaskData = (taskSnap.data() ?? {}) as Partial<Task>;
      const currentHistory = Array.isArray(currentTaskData.history)
        ? (currentTaskData.history as TaskHistoryItem[])
        : [];

      await updateTaskDocument({
        context,
        taskId: currentRequest.taskId,
        allowOriginStatusChange: true,
        updates: {
          status: body.status === "rejected" ? "rejected" : "completed",
          title:
            body.status === "rejected"
              ? `Solicitação rejeitada: ${currentRequest.productName}`
              : `Solicitação concluída: ${currentRequest.productName}`,
          originLink: "/dashboard/stock/item-requests",
          completedAt: now,
          history: [
            ...currentHistory,
            {
              timestamp: now,
              author: { id: context.userDoc.id, name: context.userDoc.username },
              action: "completed",
              details: `Solicitação marcada como '${body.status === "completed" ? "Concluída" : "Rejeitada"}'.`,
            },
          ],
        },
      });
    }

    return NextResponse.json({
      request: {
        ...currentRequest,
        ...payload,
      },
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    return NextResponse.json(
      {
        error:
          "Falha ao atualizar solicitação.",
      },
      { status: 400 }
    );
  }
});

export const DELETE = secureRoute(employeeRoute<RouteContext>(
  "DELETE", "/api/stock/item-requests/[requestId]", "stock.item-requests.delete",
  a => a.isDefaultAdmin,
), async ({ security, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    if (!context.isDefaultAdmin) {
      return NextResponse.json(
        { error: "Sem permissão para excluir solicitações." },
        { status: 403 }
      );
    }

    const { requestId } = await contextArg.params;
    const requestRef = dbAdmin.collection("itemAdditionRequests").doc(requestId);
    const snap = await requestRef.get();
    if (snap.exists && (!localWorkspaceRecord(snap.data()) || !canAccessUnit(context.userDoc, snap.get("kioskId"), { isDefaultAdmin: context.isDefaultAdmin }))) throw new AppError({code:"OPERATION_REFERENCE_404",kind:"VALIDATION",httpStatus:404,safeMessage:"Registro não encontrado."});
    const currentRequest = snap.exists
      ? ({ id: snap.id, ...(snap.data() as Omit<ItemAdditionRequest, "id">) } as ItemAdditionRequest)
      : null;

    if (snap.exists) await requestRef.delete({ lastUpdateTime: snap.updateTime });

    if (currentRequest?.taskId) {
      await updateTaskDocument({
        context,
        taskId: currentRequest.taskId,
        allowOriginStatusChange: true,
        updates: {
          status: "rejected",
          title: `Solicitação removida: ${currentRequest.productName}`,
          description: "A solicitação de cadastro foi removida.",
          originLink: "/dashboard/stock/item-requests",
        },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AppError) throw error;
    return NextResponse.json(
      {
        error:
          "Falha ao excluir solicitação.",
      },
      { status: 400 }
    );
  }
});
