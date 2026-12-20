import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { dbAdmin } from "@/lib/firebase-admin";
import { assertTaskPermission, assertTasksModuleEnabled } from "@/features/tasks/lib/server-access";
import { isDefaultTaskProjectId } from "@/features/tasks/lib/server";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = secureRoute(projectRoute<{ params: Promise<{ projectId: string }> }>(
  "PATCH", "/api/tasks/projects/[projectId]", "tasks.manage",
), async ({ security, request, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    await assertTasksModuleEnabled(context.workspace_id);
    assertTaskPermission(context.permissions, context.isDefaultAdmin, null, "manage");
    const { projectId } = await contextArg.params;

    const ref = dbAdmin.collection("task_projects").doc(projectId);
    const existing = await ref.get();
    if (!localWorkspaceRecord(existing.data())) {
      return NextResponse.json({ error: "Projeto não encontrado." }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "Nome do projeto é obrigatório." }, { status: 400 });
    }

    const patch = {
      name: body.name.trim(),
      description: typeof body.description === "string" ? body.description.trim() : "",
      members: Array.isArray(body.members) ? body.members : [],
      updated_at: new Date().toISOString(),
    };
    await ref.update(patch, {lastUpdateTime:existing.updateTime});

    await logAction({
      workspace_id: context.workspace_id,
      user_id: context.userDoc.id,
      username: context.userDoc.username,
      module: "tasks",
      action: "project_updated",
      metadata: { project_id: projectId, name: patch.name },
    });

    return NextResponse.json({ project: { id: projectId, ...(existing.data() ?? {}), ...patch } });
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao atualizar projeto." },
      { status: 400 }
    );
  }
});

export const DELETE = secureRoute(projectRoute<{ params: Promise<{ projectId: string }> }>(
  "DELETE", "/api/tasks/projects/[projectId]", "tasks.manage",
), async ({ security, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    await assertTasksModuleEnabled(context.workspace_id);
    assertTaskPermission(context.permissions, context.isDefaultAdmin, null, "manage");
    const { projectId } = await contextArg.params;

    if (isDefaultTaskProjectId(context.workspace_id, projectId)) {
      return NextResponse.json(
        { error: "O projeto padrão do motor de tarefas não pode ser removido." },
        { status: 409 }
      );
    }

    const ref = dbAdmin.collection("task_projects").doc(projectId);
    const decision = await dbAdmin.runTransaction(async tx => {
      const existing = await tx.get(ref);
      if (!localWorkspaceRecord(existing.data())) return "missing";
      const [tasks, statuses, subprojects] = await Promise.all([
        tx.get(dbAdmin.collection("tasks").where("project_id", "==", projectId).limit(1)),
        tx.get(dbAdmin.collection("task_statuses").where("project_id", "==", projectId).limit(500)),
        tx.get(dbAdmin.collection("task_subprojects").where("project_id", "==", projectId).limit(500)),
      ]);
      const children = [...statuses.docs, ...subprojects.docs];
      if (!tasks.empty || children.length >= 500 || children.some(child =>
        !localWorkspaceRecord(child.data()) || child.get("project_id") !== projectId)) return "blocked";
      children.forEach(child => tx.delete(child.ref));
      tx.delete(ref);
      return "deleted";
    });
    if (decision === "missing") return NextResponse.json({error:"Projeto não encontrado."}, {status:404});
    if (decision === "blocked") return NextResponse.json(
      {error:"Revise os vínculos do projeto antes de excluí-lo."}, {status:409}
    );

    await logAction({
      workspace_id: context.workspace_id,
      user_id: context.userDoc.id,
      username: context.userDoc.username,
      module: "tasks",
      action: "project_deleted",
      metadata: { project_id: projectId },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao excluir projeto." },
      { status: 400 }
    );
  }
});
