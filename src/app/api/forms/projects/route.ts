import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { listFormProjects, serializeFormValue } from "@/features/forms/lib/server";
import { formProjectSchema } from "@/features/forms/lib/schemas";
import { assertFormPermission } from "@/features/forms/lib/server-access";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute(
  "GET", "/api/forms/projects", "forms.access",
), async ({ security }) => {
  try {
    const user = security.actor;
    const projects = await listFormProjects(user.workspace_id);
    const visibleProjects = projects.filter((project) => {
      try {
        assertFormPermission(
          user.permissions,
          user.isDefaultAdmin,
          project.id,
          "view",
          { userId: user.userDoc.id, project }
        );
        return true;
      } catch {
        return false;
      }
    });
    return NextResponse.json({ projects: visibleProjects });
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao listar projetos." },
      { status: 403 }
    );
  }
});

export const POST = secureRoute(projectRoute(
  "POST", "/api/forms/projects", "forms.create",
), async ({ security, request }) => {
  try {
    const user = security.actor;
    assertFormPermission(user.permissions, user.isDefaultAdmin, null, "manage");

    const parsed = formProjectSchema.parse(await request.json());
    const now = new Date();
    const ref = checklistDbAdmin.collection("form_projects").doc();
    const project = {
      workspace_id: user.workspace_id,
      name: parsed.name,
      description: parsed.description ?? null,
      color: parsed.color ?? null,
      icon: parsed.icon ?? null,
      source: parsed.source ?? "manual",
      unit_id: parsed.unit_id ?? null,
      unit_name_snapshot: parsed.unit_name_snapshot ?? null,
      is_active: parsed.is_active,
      members: parsed.members,
      created_at: now,
      updated_at: now,
      created_by: {
        user_id: user.userDoc.id,
        username: user.userDoc.username,
      },
    };

    await ref.set(project);
    await logAction({
      workspace_id: user.workspace_id,
      user_id: user.userDoc.id,
      username: user.userDoc.username,
      module: "forms",
      action: "project_created",
      metadata: {
        project_id: ref.id,
        name: parsed.name,
      },
    });

    return NextResponse.json(
      {
        project: {
          id: ref.id,
          ...((serializeFormValue(project) as Record<string, unknown>) ?? {}),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao criar projeto." },
      { status: 400 }
    );
  }
});
