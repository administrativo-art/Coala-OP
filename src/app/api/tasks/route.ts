import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import {
  assertTaskPermission,
  assertTasksModuleEnabled,
} from "@/features/tasks/lib/server-access";
import {
  createManualTask,
  listTaskProjects,
  listTaskStatuses,
  listTaskSubprojects,
  listTasks,
} from "@/features/tasks/lib/server";
import { resolveTaskBootstrapPolicy } from "@/features/tasks/lib/query-policy";
import { type Task, type TaskOrigin } from "@/types";
import { canAccessUnit } from "@/lib/unit-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isTaskParticipantType(value: unknown): value is Task["assigneeType"] {
  return (
    value === "user" ||
    value === "profile" ||
    value === "role" ||
    value === "team" ||
    value === "unit"
  );
}

function asStringArray(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const entries = value
    .map((entry) => String(entry || "").trim())
    .filter(Boolean);
  return entries.length ? entries : undefined;
}

export const GET = secureRoute(projectRoute(
  "GET", "/api/tasks", "tasks.view",
), async ({ security, request }) => {
  try {
    const context = security.actor;
    await assertTasksModuleEnabled(context.workspace_id);
    assertTaskPermission(
      context.permissions,
      context.isDefaultAdmin,
      null,
      "view"
    );

    const policy = resolveTaskBootstrapPolicy(request.nextUrl.searchParams.get("scope"));
    const projects = await listTaskProjects(context.workspace_id);
    const subprojects = await listTaskSubprojects(projects.map((project) => project.id));
    const statuses = await listTaskStatuses(projects.map((project) => project.id));
    const tasks = await listTasks(context, {
      limit: policy.limit,
      statuses: policy.statuses,
    });

    return NextResponse.json({ projects, subprojects, statuses, tasks, scope: policy.scope });
  } catch (error) {
    const status =
      error instanceof Error &&
      error.message.toLowerCase().includes("permiss")
        ? 403
        : 400;

    return NextResponse.json(
      {
        error:
          "Falha ao carregar as tarefas.",
      },
      { status }
    );
  }
});

export const POST = secureRoute(projectRoute(
  "POST", "/api/tasks", "tasks.manage",
), async ({ security, request }) => {
  try {
    const context = security.actor;
    await assertTasksModuleEnabled(context.workspace_id);
    assertTaskPermission(
      context.permissions,
      context.isDefaultAdmin,
      null,
      "manage"
    );

    const body = (await request.json().catch(() => null)) as
      | Record<string, unknown>
      | null;
    if (!body || typeof body.title !== "string" || !body.title.trim()) {
      return NextResponse.json(
        { error: "Título da tarefa é obrigatório." },
        { status: 400 }
      );
    }

    if (
      typeof body.unitId === "string" &&
      !canAccessUnit(context.userDoc, body.unitId, {
        isDefaultAdmin: context.isDefaultAdmin,
      })
    ) {
      return NextResponse.json(
        { error: "A unidade da tarefa está fora do seu escopo de acesso." },
        { status: 403 }
      );
    }

    const origin =
      body?.origin &&
      typeof body.origin === "object" &&
      body.origin !== null &&
      "kind" in body.origin
        ? (body.origin as TaskOrigin)
        : undefined;

    const task = await createManualTask({
      context,
      input: {
        title: body.title.trim(),
        ...(typeof body.description === "string"
          ? { description: body.description.trim() }
          : {}),
        ...(isTaskParticipantType(body.assigneeType)
          ? { assigneeType: body.assigneeType }
          : {}),
        ...(typeof body.assigneeId === "string" ? { assigneeId: body.assigneeId } : {}),
        ...(typeof body.requiresApproval === "boolean"
          ? { requiresApproval: body.requiresApproval }
          : {}),
        ...(isTaskParticipantType(body.approverType)
          ? { approverType: body.approverType }
          : {}),
        ...(typeof body.approverId === "string" ? { approverId: body.approverId } : {}),
        ...(typeof body.dueDate === "string" ? { dueDate: body.dueDate } : {}),
        ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
        ...(typeof body.subprojectId === "string" ? { subprojectId: body.subprojectId } : {}),
        ...(typeof body.subprojectName === "string" ? { subprojectName: body.subprojectName } : {}),
        ...(typeof body.unitId === "string" ? { unitId: body.unitId } : {}),
        ...(typeof body.unitName === "string" ? { unitName: body.unitName } : {}),
        ...(typeof body.originLink === "string" ? { originLink: body.originLink } : {}),
        ...(body.priority === "low" ||
        body.priority === "normal" ||
        body.priority === "high" ||
        body.priority === "urgent"
          ? { priority: body.priority }
          : {}),
        ...(asStringArray(body.watcherUserIds)
          ? { watcherUserIds: asStringArray(body.watcherUserIds) }
          : {}),
        ...(asStringArray(body.watcherProfileIds)
          ? { watcherProfileIds: asStringArray(body.watcherProfileIds) }
          : {}),
        ...(asStringArray(body.watcherRoleIds)
          ? { watcherRoleIds: asStringArray(body.watcherRoleIds) }
          : {}),
        ...(origin && (origin.kind === "manual" || origin.kind === "legacy")
          ? { origin }
          : {}),
      },
    });

    return NextResponse.json(task, { status: 201 });
  } catch (error) {
    const status =
      error instanceof Error &&
      error.message.toLowerCase().includes("permiss")
        ? 403
        : 400;

    return NextResponse.json(
      {
        error:
          "Falha ao criar a tarefa.",
      },
      { status }
    );
  }
});
