import "server-only";
import { AppError, reportSystemError, type ErrorSink } from "@/lib/observability";
import { PdvSourceStageError, pdvSourceFailure, type PdvSourceFailure } from "@/lib/integrations/pdv-source-diagnostics";

export type CashSourceObservation = { source?: "api" | "job"; requestId?: string; correlationId?: string; sink?: ErrorSink };
/** Never pass the caught provider error (or any cause) to the error reporter. */
export function reportCashSourceFailure(failure: PdvSourceFailure, scope: { workspaceId: string; closureId: string }, observation: CashSourceObservation = {}) {
  const safe = pdvSourceFailure(new PdvSourceStageError(failure.stage, failure.reasonCode), "collection");
  const source = observation.source === "job" ? "job" : "api";
  return reportSystemError({ error: new AppError({ code: "CASH_CONFERENCE_SOURCE_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL",
    safeMessage: "Não foi possível coletar a fonte da conferência. Os dados financeiros foram preservados." }),
    source, operation: `cash-conference-source.${safe.stage}`,
    routeOrJob: source === "job" ? "/api/jobs/cash-closures/daily-sync" : "/api/financial/cash-closures/[closureId]/daily-conference",
    requestId: observation.requestId, correlationId: observation.correlationId, sink: observation.sink,
    metadata: { provider: "pdvlegal", operation: safe.stage, reasonCode: safe.reasonCode, resourceId: scope.closureId, workspaceId: scope.workspaceId } }).eventId;
}
