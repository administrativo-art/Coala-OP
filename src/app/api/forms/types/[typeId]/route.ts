import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import {
  getFormProjectById,
  getFormTypeById,
  serializeFormValue,
} from "@/features/forms/lib/server";
import { formTypeSchema } from "@/features/forms/lib/schemas";
import { assertFormPermission } from "@/features/forms/lib/server-access";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute<{ params: Promise<{ typeId: string }> }>(
  "GET", "/api/forms/types/[typeId]", "forms.access",
), async ({ security, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    const { typeId } = await contextArg.params;
    const type = await getFormTypeById(typeId, context.workspace_id);
    if (!type) {
      return NextResponse.json({ error: "Tipo não encontrado." }, { status: 404 });
    }

    assertFormPermission(
      context.permissions,
      context.isDefaultAdmin,
      type.form_project_id,
      "view"
    );

    return NextResponse.json(type);
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao carregar tipo." },
      { status: 403 }
    );
  }
});

export const PATCH = secureRoute(projectRoute<{ params: Promise<{ typeId: string }> }>(
  "PATCH", "/api/forms/types/[typeId]", "forms.access",
), async ({ security, request, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    const { typeId } = await contextArg.params;
    const existing = await checklistDbAdmin.collection("form_types").doc(typeId).get();
    if (!existing.exists) {
      return NextResponse.json({ error: "Tipo não encontrado." }, { status: 404 });
    }
    if (existing.data()?.workspace_id !== context.workspace_id) {
      return NextResponse.json({ error: "Tipo não encontrado neste workspace." }, { status: 404 });
    }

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

    const patch = {
      ...parsed,
      updated_at: new Date(),
    };

    await checklistDbAdmin.collection("form_types").doc(typeId).update(patch);
    await logAction({
      workspace_id: context.workspace_id,
      user_id: context.userDoc.id,
      username: context.userDoc.username,
      module: "forms",
      action: "type_updated",
      metadata: {
        type_id: typeId,
        form_project_id: parsed.form_project_id,
        name: parsed.name,
      },
    });

    return NextResponse.json({
      type: {
        id: typeId,
        ...((serializeFormValue({ ...(existing.data() ?? {}), ...patch }) as Record<
          string,
          unknown
        >) ?? {}),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao atualizar tipo." },
      { status: 400 }
    );
  }
});
