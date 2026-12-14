import "server-only";
import { reportSystemError } from "@/lib/observability/reporter";

export type MobileOpenAiStage = "account_fallback" | "visual_fallback" | "fiscal_verification";

const defaults: Record<MobileOpenAiStage, string> = {
  account_fallback: "gpt-6-luna",
  visual_fallback: "gpt-6.1-terra",
  fiscal_verification: "gpt-6.1-terra",
};

const overrides: Record<MobileOpenAiStage, string> = {
  account_fallback: "OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL",
  visual_fallback: "OPENAI_MOBILE_RECEIPT_VISION_MODEL",
  fiscal_verification: "OPENAI_MOBILE_RECEIPT_FISCAL_MODEL",
};

/** The former shared override applies only to the visual stage for compatibility. */
export function mobileOpenAiModel(stage: MobileOpenAiStage): string {
  const variable = overrides[stage];
  const configured = process.env[variable]?.trim()
    || (stage === "visual_fallback" ? process.env.OPENAI_MOBILE_RECEIPT_MODEL?.trim() : undefined);
  if (!configured) return defaults[stage];
  // Guard retired IDs and malformed values without logging environment contents.
  if (!/^[a-z0-9][a-z0-9._-]{1,79}$/.test(configured) || /^gpt-5-mini(?:-|$)/.test(configured)) {
    reportSystemError({ error: new Error("Mobile model override invalid or retired."),
      source: "financial.mobile-purchase", operation: "select-model", code: "MOBILE_PURCHASE_MODEL_OVERRIDE_REJECTED",
      kind: "VALIDATION", severity: "medium", metadata: { stage, variable } });
    return defaults[stage];
  }
  return configured;
}
