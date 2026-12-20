import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";
import { analyzeConsumption } from "@/ai/flows/analyze-consumption-flow";
import { ConsumptionAnalysisInputSchema } from "@/ai/flows/consumption-schemas";

import { assertAiEnabled } from "@/ai/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export const POST = secureRoute(employeeRoute("POST", "/api/ai/analyze-consumption", "ai-analyze-consumption-post", a => a.isDefaultAdmin || Boolean(a.permissions.stock.analysis.consumption)), async ({ request: req }) => {
  assertAiEnabled("analyze-consumption");



  try {
    const json = await req.json();
    const input = ConsumptionAnalysisInputSchema.parse(json);

    // Call the existing flow function
    const analysisResult = await analyzeConsumption(input);

    return NextResponse.json(analysisResult);
  } catch (err: any) {
    console.error("AI Analysis API Error:", err);
    return NextResponse.json(
      { error: "Falha ao analisar consumo." },
      { status: 500 }
    );
  }
});
