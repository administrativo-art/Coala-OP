import { AppError } from "@/lib/observability/app-error";
import { assertCronSecret, AnalyticsAdminInputError, parseWorkspaceIds } from "./admin-operations";

export type AnalyticsJobInput = { workspaceIds: string[]; params: URLSearchParams };

// The Scheduler currently supplies query parameters, including the legacy secret.
// Keep that transport until its job definition is promoted with the POST method.
export function authenticateAnalyticsJob(request: Request) {
  try {
    assertCronSecret(request);
  } catch {
    throw new AppError({ code: "FORMS_ANALYTICS_JOB_AUTH", kind: "AUTHENTICATION", safeMessage: "Não autorizado.", reportable: false });
  }
  return { service: "firebase-scheduler" };
}

export function parseAnalyticsJobInput(request: Request, allowed: readonly string[]): AnalyticsJobInput {
  try {
    const params = new URL(request.url).searchParams;
    if ([...params.keys()].some((key) => !allowed.includes(key)) ||
        [...new Set(params.keys())].some((key) => params.getAll(key).length > 1)) {
      throw new AnalyticsAdminInputError("Parâmetros inválidos.");
    }
    const workspaceIds = parseWorkspaceIds(params.get("workspace_id"));
    if (workspaceIds.length === 0) {
      throw new AnalyticsAdminInputError("Informe workspace_id ou FORMS_ANALYTICS_JOB_WORKSPACE_IDS.");
    }
    return { workspaceIds, params };
  } catch (cause) {
    throw new AppError({ code: "FORMS_ANALYTICS_JOB_INPUT", kind: "VALIDATION", safeMessage: "Parâmetros inválidos.", cause });
  }
}
