import { AppError } from "@/lib/observability/app-error";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { NextResponse } from "next/server";

import { updateTaskDocument } from "@/features/tasks/lib/server";
import { requireUser } from "@/lib/auth-server";
import { dbAdmin } from "@/lib/firebase-admin";
import { type ReturnRequest, type ReturnRequestHistoricoItem, type Task } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ requestId: string }>;
};

function canUpdateRequests(context: Awaited<ReturnType<typeof requireUser>>) {
  return context.isDefaultAdmin || !!context.permissions?.stock?.returns?.updateStatus;
}

function canDeleteRequests(context: Awaited<ReturnType<typeof requireUser>>) {
  return context.isDefaultAdmin || !!context.permissions?.stock?.returns?.delete;
}

function cleanUndefined<T extends Record<string, unknown>>(value: T) {
  const next = { ...value };
  Object.keys(next).forEach((key) => {
    if (next[key] === undefined) {
      delete next[key];
    }
  });
  return next;
}

function mapReturnStatusToTaskStatus(status: ReturnRequest["status"]): Task["status"] {
  if (status === "finalizado_sucesso") return "completed";
  if (status === "finalizado_erro") return "rejected";
  return "in_progress";
}

function getReturnTaskTitle(request: Pick<ReturnRequest, "numero" | "insumoNome" | "status">) {
  if (request.status === "finalizado_sucesso") {
    return `Avaria concluída: ${request.numero}`;
  }
  if (request.status === "finalizado_erro") {
    return `Avaria encerrada sem sucesso: ${request.numero}`;
  }
  return `Acompanhar avaria: ${request.numero} - ${request.insumoNome}`;
}

export const PATCH = secureRoute(employeeRoute<RouteContext>(
  "PATCH", "/api/stock/return-requests/[requestId]", "stock.return-requests.patch",
  canUpdateRequests,
), async ({ security, request, routeContext }) => {
  try {
    const context = security.actor;
    if (!canUpdateRequests(context)) {
      return NextResponse.json(
        { error: "Sem permissão para atualizar avarias." },
        { status: 403 }
      );
    }

    const { requestId } = await routeContext.params;
    const body = (await request.json().catch(() => null)) as
      | Partial<ReturnRequest>
      | null;

    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Payload inválido." }, { status: 400 });
    }

    const requestRef = dbAdmin.collection("returnRequests").doc(requestId);
    const snap = await requestRef.get();
    if (snap.exists && !localWorkspaceRecord(snap.data())) throw new AppError({code:"OPERATION_REFERENCE_404",kind:"VALIDATION",httpStatus:404,safeMessage:"Registro não encontrado."});
    if (!snap.exists) {
      return NextResponse.json({ error: "Avaria não encontrada." }, { status: 404 });
    }

    const current = {
      id: snap.id,
      ...(snap.data() as Omit<ReturnRequest, "id">),
    };

    const now = new Date().toISOString();
    const updateData: Partial<ReturnRequest> = cleanUndefined({
      status: body.status,
      dataPrevisaoRetorno: body.dataPrevisaoRetorno,
      dataContatoRepresentante: body.dataContatoRepresentante,
      dataConclusao: body.dataConclusao,
      detalhesResultado: body.detalhesResultado,
      anexos: body.anexos,
      checklist: body.checklist,
      isArchived: body.isArchived,
      updatedAt: now,
    });

    if (body.status && body.status !== current.status) {
      const historyItem: ReturnRequestHistoricoItem = {
        statusAnterior: current.status,
        statusNovo: body.status,
        changedBy: {
          userId: context.userDoc.id,
          username: context.userDoc.username,
        },
        changedAt: now,
        ...(body.detalhesResultado
          ? { detalhes: body.detalhesResultado }
          : {}),
      };
      updateData.historico = [...current.historico, historyItem];
    } else {
      updateData.historico = current.historico;
    }

    await requestRef.update(updateData, { lastUpdateTime: snap.updateTime });

    const taskId =
      typeof (current as ReturnRequest & { taskId?: string }).taskId === "string"
        ? (current as ReturnRequest & { taskId?: string }).taskId
        : null;

    if (taskId && body.status) {
      await updateTaskDocument({
        context,
        taskId,
        allowOriginStatusChange: true,
        updates: {
          status: mapReturnStatusToTaskStatus(body.status),
          title: getReturnTaskTitle({
            ...current,
            status: body.status,
          }),
          originLink: "/dashboard/stock/returns",
        },
      });
    }

    return NextResponse.json({
      request: {
        ...current,
        ...updateData,
      },
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    return NextResponse.json(
      {
        error:
          "Falha ao atualizar avaria.",
      },
      { status: 400 }
    );
  }
});

export const DELETE = secureRoute(employeeRoute<RouteContext>(
  "DELETE", "/api/stock/return-requests/[requestId]", "stock.return-requests.delete",
  canDeleteRequests,
), async ({ security, routeContext }) => {
  try {
    const context = security.actor;
    if (!canDeleteRequests(context)) {
      return NextResponse.json(
        { error: "Sem permissão para excluir avarias." },
        { status: 403 }
      );
    }

    const { requestId } = await routeContext.params;
    const requestRef = dbAdmin.collection("returnRequests").doc(requestId);
    const snap = await requestRef.get();
    if (snap.exists && !localWorkspaceRecord(snap.data())) throw new AppError({code:"OPERATION_REFERENCE_404",kind:"VALIDATION",httpStatus:404,safeMessage:"Registro não encontrado."});
    const current = snap.exists
      ? ({ id: snap.id, ...(snap.data() as Omit<ReturnRequest, "id">) } as ReturnRequest)
      : null;

    if (snap.exists) await requestRef.delete({ lastUpdateTime: snap.updateTime });

    if (current?.taskId) {
      await updateTaskDocument({
        context,
        taskId: current.taskId,
        allowOriginStatusChange: true,
        updates: {
          status: "rejected",
          title: `Avaria removida: ${current.numero}`,
          description: "O chamado de avaria/devolução foi removido.",
          originLink: "/dashboard/stock/returns",
        },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AppError) throw error;
    return NextResponse.json(
      {
        error:
          "Falha ao excluir avaria.",
      },
      { status: 400 }
    );
  }
});
