import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { getFormProjectById, listFormTypes, serializeFormValue } from "@/features/forms/lib/server";
import { formTypeSchema } from "@/features/forms/lib/schemas";
import { assertFormPermission } from "@/features/forms/lib/server-access";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute(
  "GET", "/api/forms/types", "forms.access",
), async ({ security, request }) => {
  try {
    const context = security.actor;
    const { searchParams } = new URL(request.url);
    const formProjectId = searchParams.get("formProjectId")?.trim() || null;
    const activeParam = searchParams.get("active");
    const isActive =
      activeParam === null ? undefined : activeParam.toLowerCase() === "true";

    if (formProjectId) {
      assertFormPermission(
        context.permissions,
        context.isDefaultAdmin,
        formProjectId,
        "view"
      );
    }

    const types = await listFormTypes({
      workspaceId: context.workspace_id,
      formProjectId,
      isActive,
    });

    return NextResponse.json({ types });
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao listar tipos." },
      { status: 403 }
    );
  }
});

export const POST = secureRoute(projectRoute(
  "POST", "/api/forms/types", "forms.access",
), async ({ security, request }) => {
  try {
    const context = security.actor;
    const parsed = formTypeSchema.parse(await request.json());
    const project = await getFormProjectById(parsed.form_project_id, context.workspace_id);
    if (!project) {
      return NextResponse.json({ error: "Projeto não encontrado neste workspace." }, { status: 404 });
    }
    assertFormPermission(
      context.permissions,
      context.isDefaultAdmin,
      parsed.form_project_id,
      "manage"
    );

    const now = new Date();
    const ref = checklistDbAdmin.collection("form_types").doc();
    const payload = {
      ...parsed,
      workspace_id: context.workspace_id,
      created_at: now,
      updated_at: now,
    };

    await ref.set(payload);
    await logAction({
      workspace_id: context.workspace_id,
      user_id: context.userDoc.id,
      username: context.userDoc.username,
      module: "forms",
      action: "type_created",
      metadata: {
        type_id: ref.id,
        form_project_id: parsed.form_project_id,
        name: parsed.name,
      },
    });

    return NextResponse.json(
      {
        type: {
          id: ref.id,
          ...((serializeFormValue(payload) as Record<string, unknown>) ?? {}),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao criar tipo." },
      { status: 400 }
    );
  }
});
