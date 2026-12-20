import { secureRoute } from '@/lib/security/secure-route.server';
import { onboardingProcessRoute } from '@/features/hr/onboarding/process-route.server';
import { NextResponse } from "next/server";

import { completeProbationEvaluation, createProbationProcess, decideProbation, probationIsReleasedAfterFormalization, refreshProbationProcess, type ProbationProcessState } from "@/features/hr/integration/probation-process";
import { serializeHrValue } from "@/features/hr/lib/server-access";

export const runtime = "nodejs";
function error(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }
function text(value: unknown) { return typeof value === "string" && value.trim() ? value.trim() : null; }

export const GET = secureRoute(onboardingProcessRoute('probation', 'GET', 'view'), async ({ security: { resource: document } }) => {
  const current = document.get("probationV2") as ProbationProcessState | undefined; if (!current) return error("Experiência não configurada.", 409);
  const released = probationIsReleasedAfterFormalization(document.data() ?? {});
  if (!released) return NextResponse.json({ probation: serializeHrValue(current), released: false });
  const next = refreshProbationProcess(current, new Date().toISOString().slice(0, 10));
  return NextResponse.json({ probation: serializeHrValue(next), released: true });
});

export const PATCH = secureRoute(onboardingProcessRoute('probation', 'PATCH', 'onboarding.manage'), async ({ request, security: { actor: access, resource: document } }) => {
  const reference = document.ref;
  if (!probationIsReleasedAfterFormalization(document.data() ?? {})) {
    return error("As avaliações de experiência serão liberadas após a conclusão da formalização.", 409);
  }
  const body = await request.json().catch(() => ({})); const action = text(body.action); const now = new Date().toISOString();
  let current = document.get("probationV2") as ProbationProcessState | undefined;
  try {
    if (action === "set_admission_date") current = createProbationProcess(text(body.admissionDate), current?.config, now);
    else if (!current) return error("Experiência não configurada.", 409);
    else if (action === "evaluate") current = completeProbationEvaluation(current, { evaluationId: body.evaluationId === "second" ? "second" : "first", result: body.result === "rejected" ? "rejected" : body.result === "review" ? "review" : "approved", notes: text(body.notes) ?? undefined, actorId: access.decoded.uid, now });
    else if (action === "decide") current = decideProbation(current, { result: body.result === "terminated" ? "terminated" : "effective", notes: text(body.notes) ?? undefined, actorId: access.decoded.uid, now });
    else return error("Ação inválida.");
  } catch (cause) { return error(cause instanceof Error ? cause.message : "Falha ao atualizar experiência."); }
  await reference.update({ probationV2: current, ...(action === "set_admission_date" ? { expectedAdmissionDate: current.admissionDate } : {}), updatedAt: now });
  return NextResponse.json({ probation: serializeHrValue(current) });
});
