import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from "next/server";

import {
  jobFunctionCreateSchema,
  normalizeJobFunctionInput,
  stripUndefined,
} from "@/features/hr/lib/schemas";
import {
  serializeHrValue,
} from "@/features/hr/lib/server-access";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import {
  applyRecruitmentScoring,
  getRecruitmentScoringBlockMessage,
} from "@/lib/recruitment-scoring";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(employeeRoute(
  "GET", "/api/hr/functions", "hr.view", hrPermission("view"),
), async () => {
  try {
    const snapshot = await hrDbAdmin
      .collection("jobFunctions")
      .orderBy("name")
      .get();

    return NextResponse.json({
      functions: snapshot.docs.filter(doc => localWorkspaceRecord(doc.data())).map((doc) => ({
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
            : "Erro ao carregar funções.",
      },
      { status: 403 }
    );
  }
});

export const POST = secureRoute(employeeRoute(
  "POST", "/api/hr/functions", "hr.manage", hrPermission("manage"),
), async ({ request }) => {
  try {
    const payload = normalizeJobFunctionInput(
      jobFunctionCreateSchema.parse(await request.json())
    );
    const scoringBlock = getRecruitmentScoringBlockMessage(
      applyRecruitmentScoring(payload.formQuestions ?? [], "role_100").snapshot
    );
    if (scoringBlock) {
      return NextResponse.json({ error: scoringBlock }, { status: 400 });
    }
    if (payload.salaryCalculation) {
      const baseFunction = await hrDbAdmin
        .collection("jobFunctions")
        .doc(payload.salaryCalculation.baseFunctionId)
        .get();
      if (!localWorkspaceRecord(baseFunction.data())) {
        return NextResponse.json({ error: "A função-base da regra salarial não existe." }, { status: 400 });
      }
    }

    const now = new Date().toISOString();
    const data = stripUndefined({
      ...payload,
      workspaceId: WORKSPACE_ID,
      createdAt: now,
      updatedAt: now,
    });

    const ref = await hrDbAdmin.collection("jobFunctions").add(data);
    const saved = await ref.get();

    return NextResponse.json(
      {
        function: {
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
          error instanceof Error ? error.message : "Erro ao criar função.",
      },
      { status: 400 }
    );
  }
});
