import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import {
  jobDepartmentCreateSchema,
  normalizeJobDepartmentInput,
  stripUndefined,
} from "@/features/hr/lib/schemas";
import {
  serializeHrValue,
} from "@/features/hr/lib/server-access";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute(
  "GET", "/api/hr/departments", "hr.view", hrPermission("view"),
), async () => {
  try {
    const snapshot = await hrDbAdmin
      .collection("jobDepartments")
      .orderBy("name")
      .get();

    return NextResponse.json({
      departments: snapshot.docs.filter(doc => localWorkspaceRecord(doc.data())).map((doc) => ({
        id: doc.id,
        ...((serializeHrValue(doc.data()) as Record<string, unknown>) ?? {}),
      })),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Erro ao carregar departamentos.",
      },
      { status: 403 }
    );
  }
});

export const POST = secureRoute(employeeRoute(
  "POST", "/api/hr/departments", "hr.manage", hrPermission("manage"),
), async ({ request }) => {
  try {
    const payload = normalizeJobDepartmentInput(
      jobDepartmentCreateSchema.parse(await request.json())
    );
    const now = new Date().toISOString();
    const data = stripUndefined({
      ...payload,
      workspaceId: WORKSPACE_ID,
      createdAt: now,
      updatedAt: now,
    });

    const ref = await hrDbAdmin.collection("jobDepartments").add(data);
    const saved = await ref.get();

    return NextResponse.json(
      {
        department: {
          id: saved.id,
          ...((serializeHrValue(saved.data() ?? data) as Record<string, unknown>) ??
            {}),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Erro ao criar departamento.",
      },
      { status: 400 }
    );
  }
});
