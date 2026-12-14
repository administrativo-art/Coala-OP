/** Safe transport/parser boundaries. No provider error text or cause is retained. */
export const PDV_SOURCE_STAGES = ["collection", "token", "native_fetch", "native_validate", "coupons_fetch", "withdrawals_fetch", "supplies_fetch", "payment_methods_fetch", "payment_methods_validate", "withdrawals_validate", "supplies_validate", "movement_validate", "users_fetch"] as const;
export type PdvSourceStage = typeof PDV_SOURCE_STAGES[number];
export const PDV_SOURCE_REASONS = ["HTTP_AUTH_REJECTED", "HTTP_NOT_FOUND", "HTTP_RATE_LIMITED", "HTTP_SERVER_ERROR", "HTTP_REJECTED", "AUTH_FAILED", "AUTH_BAD_JSON", "AUTH_NO_TOKEN", "FETCH_FAILED", "BAD_JSON", "EVIDENCE_LIMIT", "EVIDENCE_DEADLINE", "COUPONS_BAD_JSON", "COUPONS_INVALID", "COUPONS_INCOMPLETE", "INVALID_SCOPE", "NATIVE_INVALID", "NATIVE_IDENTITY", "NATIVE_AMBIGUOUS", "MOVEMENT_ENVELOPE_INVALID", "MOVEMENT_ENVELOPE_INCOMPLETE", "PAYMENT_CATALOG_INCOMPLETE", "MOVEMENT_FILIAL_MISSING", "MOVEMENT_COVERAGE_INCOMPLETE", "MOVEMENT_IDENTITY_CONFLICT", "BUDGET_EXCEEDED", "CANCELLED", "TIMEOUT", "RUNTIME_TYPE_ERROR", "RUNTIME_RANGE_ERROR", "UNKNOWN_SOURCE_FAILURE"] as const;
export type PdvSourceReason = typeof PDV_SOURCE_REASONS[number];
export type PdvSourceFailure = { stage: PdvSourceStage; reasonCode: PdvSourceReason };
/** Response.status only; never derive a code from provider messages or bodies. */
export function pdvHttpFailureCode(status: number): PdvSourceReason {
  if (status === 401 || status === 403) return "HTTP_AUTH_REJECTED";
  if (status === 404) return "HTTP_NOT_FOUND";
  if (status === 429) return "HTTP_RATE_LIMITED";
  if (status >= 500 && status < 600) return "HTTP_SERVER_ERROR";
  return "HTTP_REJECTED";
}
const stages = new Set<string>(PDV_SOURCE_STAGES), reasons = new Set<string>(PDV_SOURCE_REASONS);
function ownValue(error: unknown, key: string): unknown {
  try { return error !== null && (typeof error === "object" || typeof error === "function") ? Object.getOwnPropertyDescriptor(error, key)?.value : undefined; }
  catch { return undefined; }
}
export class PdvSourceStageError extends Error {
  readonly stage: PdvSourceStage;
  readonly reasonCode: PdvSourceReason;
  constructor(stage: PdvSourceStage, reasonCode: PdvSourceReason) {
    super("Não foi possível coletar a fonte PDV com segurança.");
    this.name = "PdvSourceStageError";
    this.stage = stages.has(stage) ? stage : "collection";
    this.reasonCode = reasons.has(reasonCode) ? reasonCode : "UNKNOWN_SOURCE_FAILURE";
  }
}
export function isPdvSourceStageError(error: unknown): error is PdvSourceStageError {
  try { return error instanceof PdvSourceStageError; } catch { return false; }
}
export function pdvSourceFailure(error: unknown, stage: PdvSourceStage, context: { signal?: AbortSignal; deadlineAt?: number } = {}): PdvSourceFailure {
  try {
    if (error instanceof PdvSourceStageError) {
      const knownStage = ownValue(error, "stage"), reason = ownValue(error, "reasonCode");
      return { stage: typeof knownStage === "string" && stages.has(knownStage) ? knownStage as PdvSourceStage : stage,
        reasonCode: typeof reason === "string" && reasons.has(reason) ? reason as PdvSourceReason : "UNKNOWN_SOURCE_FAILURE" };
    }
    if (context.deadlineAt !== undefined && Date.now() >= context.deadlineAt) return { stage, reasonCode: "EVIDENCE_DEADLINE" };
    if (context.signal?.aborted) return { stage, reasonCode: "CANCELLED" };
    const code = ownValue(error, "code");
    if (stage === "native_validate" && (code === "INVALID" || code === "IDENTITY" || code === "AMBIGUOUS")) return { stage, reasonCode: `NATIVE_${code}` };
    if (typeof code === "string" && reasons.has(code)) return { stage, reasonCode: code as PdvSourceReason };
    if (error instanceof TypeError) return { stage, reasonCode: "RUNTIME_TYPE_ERROR" };
    if (error instanceof RangeError) return { stage, reasonCode: "RUNTIME_RANGE_ERROR" };
    // Built-in DOMException names are mapped to constants; no external name is output.
    if (error instanceof DOMException) {
      try {
        if (error.name === "AbortError") return { stage, reasonCode: "CANCELLED" };
        if (error.name === "TimeoutError") return { stage, reasonCode: "TIMEOUT" };
      } catch { /* Unknown exception stays opaque. */ }
    }
    return { stage, reasonCode: "UNKNOWN_SOURCE_FAILURE" };
  } catch {
    return { stage, reasonCode: "UNKNOWN_SOURCE_FAILURE" };
  }
}

export function pdvSourceError(error: unknown, stage: PdvSourceStage, context?: { signal?: AbortSignal; deadlineAt?: number }) {
  const failure = pdvSourceFailure(error, stage, context);
  return new PdvSourceStageError(failure.stage, failure.reasonCode);
}
export async function pdvSourceBoundary<T>(stage: PdvSourceStage, action: () => Promise<T>, context?: { signal?: AbortSignal; deadlineAt?: number }): Promise<T> {
  try { return await action(); } catch (error) { throw pdvSourceError(error, stage, context); }
}
export function pdvSourceValidation<T>(stage: PdvSourceStage, action: () => T): T {
  try { return action(); } catch (error) { throw pdvSourceError(error, stage); }
}
