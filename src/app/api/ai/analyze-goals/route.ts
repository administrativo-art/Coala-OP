import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { analyzeGoals } from "@/ai/flows/analyze-goals-flow";
import { GoalsAnalysisInputSchema } from "@/ai/flows/goals-schemas";

import { assertAiEnabled } from "@/ai/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = secureRoute(employeeRoute("POST", "/api/ai/analyze-goals", "ai-analyze-goals-post", a => a.isDefaultAdmin || Boolean(a.permissions.goals.manage || a.permissions.goals.view)), async ({ request: req }) => {
  assertAiEnabled("analyze-goals");



  try {
    const json = await req.json();
    const input = GoalsAnalysisInputSchema.parse(json);

    // Call the existing flow function
    const analysisResult = await analyzeGoals(input);

    return NextResponse.json(analysisResult);
  } catch (err: any) {
    console.error("Goals AI Analysis API Error:", err);
    return NextResponse.json(
      { error: "Falha ao analisar metas." },
      { status: 500 }
    );
  }
});
