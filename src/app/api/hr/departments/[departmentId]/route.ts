import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import {
  jobDepartmentPatchSchema,
  normalizeJobDepartmentPatch,
  stripUndefined,
} from "@/features/hr/lib/schemas";
import {
  serializeHrValue,
} from "@/features/hr/lib/server-access";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ departmentId: string }>;
};

export const PATCH = secureRoute(employeeRoute<RouteContext>(
  "PATCH", "/api/hr/departments/[departmentId]", "hr.manage", hrPermission("manage"),
), async ({ request, routeContext: context }) => {
  try {
    const { departmentId } = await context.params;
    const payload = normalizeJobDepartmentPatch(
      jobDepartmentPatchSchema.parse(await request.json())
    );
    const ref = hrDbAdmin.collection("jobDepartments").doc(departmentId);
    const current = await ref.get();

    if (!localWorkspaceRecord(current.data())) {
      return NextResponse.json(
        { error: "Departamento não encontrado." },
        { status: 404 }
      );
    }

    if (payload.parentId === departmentId) {
      return NextResponse.json(
        { error: "Um departamento não pode ser pai dele mesmo." },
        { status: 400 }
      );
    }

    const data = stripUndefined({
      ...payload,
      updatedAt: new Date().toISOString(),
    });

    await ref.update(data, { lastUpdateTime: current.updateTime! });
    const saved = await ref.get();

    return NextResponse.json({
      department: {
        id: saved.id,
        ...((serializeHrValue(saved.data()) as Record<string, unknown>) ?? {}),
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Erro ao atualizar departamento.",
      },
      { status: 400 }
    );
  }
});
