import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import {
  getFormProjectById,
  getFormSubtypeById,
  serializeFormValue,
} from "@/features/forms/lib/server";
import { formSubtypeSchema } from "@/features/forms/lib/schemas";
import { assertFormPermission } from "@/features/forms/lib/server-access";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute<{ params: Promise<{ subtypeId: string }> }>(
  "GET", "/api/forms/subtypes/[subtypeId]", "forms.access",
), async ({ security, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    const { subtypeId } = await contextArg.params;
    const subtype = await getFormSubtypeById(subtypeId, context.workspace_id);
    if (!subtype) {
      return NextResponse.json(
        { error: "Subtipo não encontrado." },
        { status: 404 }
      );
    }

    assertFormPermission(
      context.permissions,
      context.isDefaultAdmin,
      subtype.form_project_id,
      "view"
    );

    return NextResponse.json(subtype);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Falha ao carregar subtipo.",
      },
      { status: 403 }
    );
  }
});

export const PATCH = secureRoute(projectRoute<{ params: Promise<{ subtypeId: string }> }>(
  "PATCH", "/api/forms/subtypes/[subtypeId]", "forms.access",
), async ({ security, request, routeContext: contextArg }) => {
  try {
    const context = security.actor;
    const { subtypeId } = await contextArg.params;
    const existing = await checklistDbAdmin.collection("form_subtypes").doc(subtypeId).get();
    if (!existing.exists) {
      return NextResponse.json(
        { error: "Subtipo não encontrado." },
        { status: 404 }
      );
    }
    if (existing.data()?.workspace_id !== context.workspace_id) {
      return NextResponse.json(
        { error: "Subtipo não encontrado neste workspace." },
        { status: 404 }
      );
    }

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

    const patch = {
      ...parsed,
      updated_at: new Date(),
    };

    await checklistDbAdmin.collection("form_subtypes").doc(subtypeId).update(patch);
    await logAction({
      workspace_id: context.workspace_id,
      user_id: context.userDoc.id,
      username: context.userDoc.username,
      module: "forms",
      action: "subtype_updated",
      metadata: {
        subtype_id: subtypeId,
        form_project_id: parsed.form_project_id,
        form_type_id: parsed.form_type_id,
        name: parsed.name,
      },
    });

    return NextResponse.json({
      subtype: {
        id: subtypeId,
        ...((serializeFormValue({ ...(existing.data() ?? {}), ...patch }) as Record<
          string,
          unknown
        >) ?? {}),
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Falha ao atualizar subtipo.",
      },
      { status: 400 }
    );
  }
});
