import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import {
  assertTasksModuleEnabled,
  canActOnTask,
} from "@/features/tasks/lib/server-access";
import { getTaskById, updateTaskStatus } from "@/features/tasks/lib/server";
import { type Task, type TaskCompletionResult } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ taskId: string }>;
};

export const PATCH = secureRoute(projectRoute<RouteContext>(
  "PATCH", "/api/tasks/[taskId]/status", "tasks.act",
), async ({ security, request, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    await assertTasksModuleEnabled(context.workspace_id);

    const { taskId } = await contextArg.params;
    const currentTask = await getTaskById(taskId);
    if (!currentTask) {
      return NextResponse.json(
        { error: "Tarefa não encontrada." },
        { status: 404 }
      );
    }

    if (!canActOnTask(context, currentTask)) {
      return NextResponse.json(
        { error: "Sem permissão para atuar nesta tarefa ou unidade." },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => null)) as
      | {
          status?: Task["status"];
          completionResult?: TaskCompletionResult;
          details?: string;
        }
      | null;

    if (!body?.status) {
      return NextResponse.json(
        { error: "Status da tarefa é obrigatório." },
        { status: 400 }
      );
    }

    const task = await updateTaskStatus({
      context,
      taskId,
      status: body.status,
      ...(typeof body.completionResult === "string"
        ? { completionResult: body.completionResult }
        : {}),
      ...(typeof body.details === "string" ? { details: body.details } : {}),
    });

    return NextResponse.json(task);
  } catch (error) {
    const code =
      typeof error === "object" &&
      error &&
      "code" in error &&
      typeof error.code === "number"
        ? error.code
        : undefined;

    return NextResponse.json(
      {
        error:
          "Falha ao atualizar o status da tarefa.",
      },
      { status: code ?? 400 }
    );
  }
});
