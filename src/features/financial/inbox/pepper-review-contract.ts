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
