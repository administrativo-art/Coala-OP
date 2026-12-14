import assert from "node:assert/strict";
import test from "node:test";
import { serverModuleLoader } from "../helpers/load-server-module";

test("mobile model selection keeps stages independent and guards retired configuration", () => {
  const names = ["OPENAI_MOBILE_RECEIPT_MODEL", "OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL",
    "OPENAI_MOBILE_RECEIPT_VISION_MODEL", "OPENAI_MOBILE_RECEIPT_FISCAL_MODEL"] as const;
  const previous = names.map((name) => process.env[name]);
  const warnings: Array<Record<string, unknown>> = [];
  const { mobileOpenAiModel } = serverModuleLoader({ "@/lib/observability/reporter": {
    reportSystemError: (input: Record<string, unknown>) => { warnings.push(input); },
  } })("src/features/financial/inbox/mobile-openai-models.server.ts") as
    typeof import("../../src/features/financial/inbox/mobile-openai-models.server");
  try {
    names.forEach((name) => delete process.env[name]);
    assert.deepEqual([mobileOpenAiModel("account_fallback"), mobileOpenAiModel("visual_fallback"), mobileOpenAiModel("fiscal_verification")],
      ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.1-terra"]);
    process.env.OPENAI_MOBILE_RECEIPT_MODEL = "legacy-visual";
    assert.deepEqual([mobileOpenAiModel("account_fallback"), mobileOpenAiModel("visual_fallback"), mobileOpenAiModel("fiscal_verification")],
      ["gpt-6-luna", "legacy-visual", "gpt-6.1-terra"]);
    process.env.OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL = "custom-text";
    process.env.OPENAI_MOBILE_RECEIPT_VISION_MODEL = "custom-vision";
    process.env.OPENAI_MOBILE_RECEIPT_FISCAL_MODEL = "custom-fiscal";
    assert.deepEqual([mobileOpenAiModel("account_fallback"), mobileOpenAiModel("visual_fallback"), mobileOpenAiModel("fiscal_verification")],
      ["custom-text", "custom-vision", "custom-fiscal"]);
    names.forEach((name) => { process.env[name] = "gpt-5-mini"; });
    assert.deepEqual([mobileOpenAiModel("account_fallback"), mobileOpenAiModel("visual_fallback"), mobileOpenAiModel("fiscal_verification")],
      ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.1-terra"]);
    assert.equal(warnings.length, 3);
    assert.equal(warnings[0]?.code, "MOBILE_PURCHASE_MODEL_OVERRIDE_REJECTED");
    assert.deepEqual(warnings[0]?.metadata, { stage: "account_fallback", variable: "OPENAI_MOBILE_RECEIPT_CLASSIFICATION_MODEL" });
    assert.doesNotMatch(JSON.stringify(warnings), /gpt-5-mini/);
    names.forEach((name) => { process.env[name] = "invalid model name"; });
    assert.equal(mobileOpenAiModel("account_fallback"), "gpt-6-luna");
  } finally {
    names.forEach((name, index) => { if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index]; });
  }
});
