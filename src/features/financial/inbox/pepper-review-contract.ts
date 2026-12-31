import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,170}$/);
export const pepperReviewIdSchema = id;
export const pepperReviewAnswerSchema = z.object({
  version: z.number().int().positive(),
  apportionments: z.array(z.object({
    resultCenterId: id,
    percentageBasisPoints: z.number().int().positive().max(10_000),
  }).strict()).min(2).max(20),
}).strict().refine(answer => {
  const rows = answer.apportionments;
  return new Set(rows.map(row => row.resultCenterId)).size === rows.length
    && rows.reduce((total, row) => total + row.percentageBasisPoints, 0) === 10_000;
}, "Informe centros distintos e percentuais que somem 100%.");

export type PepperReviewAnswer = z.infer<typeof pepperReviewAnswerSchema>;

const positiveCents = z.number().int().positive().max(100_000_000);
export const pepperAmountAnswerSchema = z.object({
  version: z.number().int().positive(),
  fixedCents: positiveCents,
  variableCents: positiveCents,
  documentComponentsConfirmed: z.literal(true).optional(),
  futureFrom: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullish(),
  futureEvidence: z.enum(["itemized_bill", "contract_or_notice"]).nullish(),
  identityEvidence: z.enum(["unit_on_document", "contract_on_document", "payer_on_document"]).nullish(),
  futureEvidenceReference: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{2,79}$/).nullish(),
}).strict().refine(answer => Boolean(answer.futureFrom) === Boolean(answer.futureEvidence)
  && Boolean(answer.futureEvidenceReference) === (answer.futureEvidence === "contract_or_notice"));

export type PepperAmountAnswer = z.infer<typeof pepperAmountAnswerSchema>;
export type PepperMobileAnswer = PepperReviewAnswer | PepperAmountAnswer;
