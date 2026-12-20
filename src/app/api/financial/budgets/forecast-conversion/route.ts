import { secureRoute } from "@/lib/security/secure-route.server";
import { budgetRoute } from "@/features/financial/budgets/route.server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { budgetError } from "@/features/financial/budgets/access.server";
import { forecastConversionSchema } from "@/features/financial/budgets/forecast-conversion";
import { assertForecastConversionActor, convertForecastsToBudgets, listForecastConversionCandidates } from "@/features/financial/budgets/forecast-conversion.server";
import { financialCompetenceMonthSchema } from "@/features/financial/lib/expense-accounting-contract";
import { AppError } from "@/lib/observability";

export const runtime = "nodejs";
const schema = z.object({ input: forecastConversionSchema,
  confirmation: z.object({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true) }).optional() });
export const GET = secureRoute(budgetRoute(
  "GET", "/api/financial/budgets/forecast-conversion", "preview-vt-forecasts", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  assertForecastConversionActor(actor);
  const month = financialCompetenceMonthSchema.safeParse(request.nextUrl.searchParams.get("month"));
  if (!month.success) throw new AppError({ code: "BUDGET_MONTH_INVALID", kind: "VALIDATION" });
  try { return NextResponse.json({ candidates: await listForecastConversionCandidates(month.data, actor) }, { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { budgetError(error); }
});
export const POST = secureRoute(budgetRoute(
  "POST", "/api/financial/budgets/forecast-conversion", "convert-vt-forecasts", "manage",
), async ({ request, security }) => {
  const actor = security.actor;
  assertForecastConversionActor(actor);
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) throw new AppError({ code: "BUDGET_CONVERSION_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Confira origem, destinos e motivo." });
  try { return NextResponse.json(await convertForecastsToBudgets(parsed.data.input, actor, parsed.data.confirmation), { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { budgetError(error); }
});
