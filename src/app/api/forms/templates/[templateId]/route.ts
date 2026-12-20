import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";

import { buildFormTemplatePayload } from "@/features/forms/lib/service";
import { getFormProjectById } from "@/features/forms/lib/server";
import { formTemplateSchema } from "@/features/forms/lib/schemas";
import {
  assertFormAnalyticsPermission,
  assertFormPermission,
} from "@/features/forms/lib/server-access";
import {
  hasEnabledAnalyticsConfig,
  validateTemplateAnalyticsPublication,
} from "@/features/forms/analytics/template-publication";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { logAction } from "@/lib/log-action";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute<{ params: Promise<{ templateId: string }> }>(
  "GET", "/api/forms/templates/[templateId]", "forms.access",
), async ({ security, routeContext: context }) => {
  try {
    const user = security.actor;
    const { templateId } = await context.params;
    const payload = await buildFormTemplatePayload({
      templateId,
      workspaceId: user.workspace_id,
      permissions: user.permissions,
      isDefaultAdmin: user.isDefaultAdmin,
    });

    return NextResponse.json(payload);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Falha ao carregar template.",
      },
      { status: 403 }
    );
  }
});

export const PATCH = secureRoute(projectRoute<{ params: Promise<{ templateId: string }> }>(
  "PATCH", "/api/forms/templates/[templateId]", "forms.access",
), async ({ security, request, routeContext: context }) => {
  try {
    const user = security.actor;
    const { templateId } = await context.params;
    const ref = checklistDbAdmin.collection("form_templates").doc(templateId);
    const existing = await ref.get();

    if (!existing.exists) {
      return NextResponse.json({ error: "Template não encontrado." }, { status: 404 });
    }

    const currentData = (existing.data() ?? {}) as Record<string, unknown>;
    if (currentData.workspace_id !== user.workspace_id) {
      return NextResponse.json({ error: "Template não encontrado neste workspace." }, { status: 404 });
    }

    const parsed = formTemplateSchema.parse(await request.json());
    const project = await getFormProjectById(parsed.form_project_id, user.workspace_id);
    if (!project) {
      return NextResponse.json({ error: "Projeto não encontrado neste workspace." }, { status: 404 });
    }
    assertFormPermission(
      user.permissions,
      user.isDefaultAdmin,
      parsed.form_project_id,
      "manage"
    );
    if (hasEnabledAnalyticsConfig(parsed.sections)) {
      assertFormAnalyticsPermission(
        user.permissions,
        user.isDefaultAdmin,
        "configure_templates"
      );
      const analyticsReport = await validateTemplateAnalyticsPublication({
        db: checklistDbAdmin,
        workspaceId: user.workspace_id,
        sections: parsed.sections,
      });
      if (!analyticsReport.ok) {
        return NextResponse.json(
          {
            error: "Configuração analítica inválida.",
            validation: analyticsReport,
          },
          { status: 422 }
        );
      }
    }

    const currentVersion =
      typeof currentData.version === "number" ? currentData.version : 1;
    const nextVersion = currentVersion + 1;
    const versionRef = checklistDbAdmin.collection("form_versions").doc();
    const history = Array.isArray(currentData.version_history)
      ? currentData.version_history
      : [];
    const patch = {
      ...parsed,
      version: nextVersion,
      current_version_id: versionRef.id,
      version_history: [
        ...history,
        {
          version: currentVersion,
          updated_by: user.userDoc.username,
          updated_at: new Date().toISOString(),
          change_notes: parsed.change_notes,
        },
      ],
      updated_at: new Date(),
      updated_by: {
        user_id: user.userDoc.id,
        username: user.userDoc.username,
      },
    };

    await checklistDbAdmin.runTransaction(async (transaction) => {
      transaction.update(ref, patch);
      transaction.set(versionRef, {
        workspace_id: user.workspace_id,
        form_template_id: templateId,
        form_project_id: parsed.form_project_id,
        version: nextVersion,
        name: parsed.name,
        description: parsed.description ?? "",
        sections: parsed.sections,
        change_notes: parsed.change_notes ?? "",
        created_at: new Date(),
        created_by: {
          user_id: user.userDoc.id,
          username: user.userDoc.username,
        },
      });
    });
    await logAction({
      workspace_id: user.workspace_id,
      user_id: user.userDoc.id,
      username: user.userDoc.username,
      module: "forms",
      action: "template_updated",
      metadata: {
        template_id: templateId,
        form_project_id: parsed.form_project_id,
        version: nextVersion,
        name: parsed.name,
      },
    });

    return NextResponse.json({
      template: {
        id: templateId,
        ...currentData,
        ...patch,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao atualizar template." },
      { status: 400 }
    );
  }
});
