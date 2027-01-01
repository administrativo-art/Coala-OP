import { z } from "zod";
import { pepperReviewIdSchema } from "./pepper-review-contract";

export const pepperEvidenceView = "pepper-recurring-evidence";
export const pepperEvidenceHeaders = {
  previous: "x-coala-pepper-previous",
  current: "x-coala-pepper-current",
} as const;

export const pepperEvidencePairSchema = z.object({
  previousId: pepperReviewIdSchema,
  currentId: pepperReviewIdSchema,
}).strict().refine(pair => pair.previousId !== pair.currentId);

const caseSchema = z.object({
  competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  reviewVersion: z.number().int().positive(),
  ruleFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  ruleSource: z.enum(["approval_event", "current_configuration"]),
  state: z.enum(["open", "answered", "prepared"]),
  decision: z.object({
    fixedCents: z.number().int().positive(),
    variableCents: z.number().int().positive(),
    billedCents: z.number().int().positive(),
  }).strict().nullable(),
}).strict();

export const pepperEvidenceResponseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("evidence_unavailable") }).strict(),
  z.object({ status: z.literal("different_series") }).strict(),
  z.object({ status: z.literal("available"), previous: caseSchema, current: caseSchema }).strict(),
]);
