import "server-only";
import { z } from "zod";
import { PEPPER_ACTIONS, PEPPER_EFFORT, PEPPER_MODEL, type PepperCase } from "./pepper-policy";

const decisions = [...PEPPER_ACTIONS, "hold"] as const;
const decisionSchema = z.object({ decision: z.enum(decisions) }).strict();
const outputSchema = z.object({
  status: z.literal("completed"),
  model: z.string().min(1),
  output: z.array(z.object({
    type: z.string(),
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  })),
});

export async function decideWithPepper(candidate: PepperCase) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new Error("PEPPER_MODEL_UNAVAILABLE");
  const input = {
    actionSupportedByEvidence: candidate.action,
    approvedRule: Boolean(candidate.rule),
    linkageConfirmed: candidate.action === "prepare_linked",
    accountingRuleAvailable: Boolean(candidate.rule && candidate.rule.accountPlanId),
  };
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(35_000),
    body: JSON.stringify({
      model: PEPPER_MODEL,
      reasoning: { effort: PEPPER_EFFORT },
      store: false,
      max_output_tokens: 2000,
      instructions: "Você é Pepper Potts e decide o tratamento de uma cobrança do Coala. Execute somente a ação comprovada por evidência quando a regra aprovada cobrir o caso. Se não houver regra aprovada ou houver dúvida, retorne hold. Nunca autorize, envie ou baixe pagamentos. O backend consulta a evidência completa novamente antes de gravar.",
      input: JSON.stringify(input),
      text: { format: { type: "json_schema", name: "pepper_financial_inbox", strict: true,
        schema: { type: "object", properties: { decision: { type: "string", enum: decisions } },
          required: ["decision"], additionalProperties: false } } },
    }),
  });
  if (!response.ok) throw new Error("PEPPER_MODEL_UNAVAILABLE");
  const output = outputSchema.parse(await response.json());
  const message = output.output.find(item => item.type === "message")?.content?.find(item => item.type === "output_text");
  if (!message?.text) throw new Error("PEPPER_MODEL_NO_DECISION");
  const { decision } = decisionSchema.parse(JSON.parse(message.text));
  return { decision, model: output.model };
}
