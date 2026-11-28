import { z } from "zod";
import { financialCompetenceMonthSchema } from "../lib/expense-accounting-contract";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,150}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

const cliExpenseCreateBaseSchema = z.object({
  idempotencyKey: id,
  overrideDuplicate: z.object({ expenseId: id, reason: z.string().trim().min(10).max(300) }).strict().optional(),
  description: z.string().trim().min(3).max(140),
  supplierEntityId: id,
  unitId: id,
  accountPlanId: id,
  referenceResultCenterId: id,
  competenceMonth: financialCompetenceMonthSchema,
  totalCents: z.number().int().positive().max(100_000_000),
  installments: z.array(z.object({
    number: z.number().int().positive().max(1000),
    dueDate: date,
    amountCents: z.number().int().positive().max(100_000_000),
  }).strict()).min(1).max(100),
}).strict();
const validateInstallments = (input: z.infer<typeof cliExpenseCreateBaseSchema>, context: z.RefinementCtx) => {
  if (input.installments.reduce((sum, item) => sum + item.amountCents, 0) !== input.totalCents
    || input.installments.some((item, index) => item.number !== index + 1)) {
    context.addIssue({ code: "custom", message: "As parcelas devem ser sequenciais e somar o total exato em centavos." });
  }
};
export const cliExpenseCreateSchema = cliExpenseCreateBaseSchema.superRefine(validateInstallments);
export type CliExpenseCreateInput = z.infer<typeof cliExpenseCreateSchema>;
export const cliExpenseCreateRequestSchema = cliExpenseCreateBaseSchema.extend({
  dryRun: z.boolean().optional(), preflightToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).superRefine(validateInstallments);
export type CliExpenseCreateRequest = z.infer<typeof cliExpenseCreateRequestSchema>;
