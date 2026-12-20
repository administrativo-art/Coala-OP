import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { getFormProjectById, listFormSubtypes, serializeFormValue } from "@/features/forms/lib/server";
import { formSubtypeSchema } from "@/features/forms/lib/schemas";
import { assertFormPermission } from "@/features/forms/lib/server-access";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute(
  "GET", "/api/forms/subtypes", "forms.access",
), async ({ security, request }) => {
  try {
    const context = security.actor;
    const { searchParams } = new URL(request.url);
    const formProjectId = searchParams.get("formProjectId")?.trim() || null;
    const formTypeId = searchParams.get("formTypeId")?.trim() || null;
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

    const subtypes = await listFormSubtypes({
      workspaceId: context.workspace_id,
      formProjectId,
      formTypeId,
      isActive,
    });

    return NextResponse.json({ subtypes });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Falha ao listar subtipos.",
      },
      { status: 403 }
    );
  }
});

export const POST = secureRoute(projectRoute(
  "POST", "/api/forms/subtypes", "forms.access",
), async ({ security, request }) => {
  try {
    const context = security.actor;
    const parsed = formSubtypeSchema.parse(await request.json());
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
    const ref = checklistDbAdmin.collection("form_subtypes").doc();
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
      action: "subtype_created",
      metadata: {
        subtype_id: ref.id,
        form_project_id: parsed.form_project_id,
        form_type_id: parsed.form_type_id,
        name: parsed.name,
      },
    });

    return NextResponse.json(
      {
        subtype: {
          id: ref.id,
          ...((serializeFormValue(payload) as Record<string, unknown>) ?? {}),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Falha ao criar subtipo.",
      },
      { status: 400 }
    );
  }
});
