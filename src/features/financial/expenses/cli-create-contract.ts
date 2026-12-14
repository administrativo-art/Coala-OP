import { z } from "zod";
import { financialCompetenceMonthSchema } from "../lib/expense-accounting-contract";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,150}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const cents = z.number().int().positive().max(100_000_000);

const apportionments = z.array(z.object({
  resultCenterId: id,
  percentageBasisPoints: z.number().int().positive().max(10_000),
}).strict()).min(2).max(20).refine(rows => (
  new Set(rows.map(row => row.resultCenterId)).size === rows.length
  && rows.reduce((sum, row) => sum + row.percentageBasisPoints, 0) === 10_000
), "O rateio deve ter centros distintos e somar exatamente 100%.");
const requestControls = {
  dryRun: z.boolean().optional(),
  preflightToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
};

const cliExpenseCreateBaseSchema = z.object({
  idempotencyKey: id,
  overrideDuplicate: z.object({ expenseId: id, reason: z.string().trim().min(10).max(300) }).strict().optional(),
  description: z.string().trim().min(3).max(140),
  supplierEntityId: id,
  operatorDeclaredPerson: z.object({
    declarationFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    destinationHash: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict().optional(),
  unitId: id,
  accountPlanId: id,
  referenceResultCenterId: id,
  competenceMonth: financialCompetenceMonthSchema,
  totalCents: cents,
  installments: z.array(z.object({
    number: z.number().int().positive().max(1000),
    dueDate: date,
    amountCents: cents,
  }).strict()).min(1).max(100),
  apportionments: apportionments.optional(),
  forecast: z.object({
    seriesKey: z.string().max(180).regex(/^recurring:[a-z0-9-]+(?::[a-z0-9-]+)+$/),
  }).strict().optional(),
}).strict();
const validateInstallments = (input: z.infer<typeof cliExpenseCreateBaseSchema>, context: z.RefinementCtx) => {
  if (input.installments.reduce((sum, item) => sum + item.amountCents, 0) !== input.totalCents
    || input.installments.some((item, index) => item.number !== index + 1)) {
    context.addIssue({ code: "custom", message: "As parcelas devem ser sequenciais e somar o total exato em centavos." });
  }
  if (input.forecast && (input.overrideDuplicate || input.installments.length !== 1)) {
    context.addIssue({ code: "custom", message: "A previsão mensal exige parcela única e não admite duplicata." });
  }
  if (input.operatorDeclaredPerson && (input.forecast || input.installments.length !== 1)) {
    context.addIssue({ code: "custom", message: "Pessoa declarada exige despesa efetiva e pagamento único." });
  }
};
export const cliExpenseCreateSchema = cliExpenseCreateBaseSchema.superRefine(validateInstallments);
export type CliExpenseCreateInput = z.infer<typeof cliExpenseCreateSchema>;
export const cliExpenseCreateRequestSchema = cliExpenseCreateBaseSchema.extend(requestControls).superRefine(validateInstallments);
export type CliExpenseCreateRequest = z.infer<typeof cliExpenseCreateRequestSchema>;

export const cliExpenseRateioSchema = z.object({
  expenseId: id,
  unitId: id,
  accountPlanId: id,
  referenceResultCenterId: id,
  competenceMonth: financialCompetenceMonthSchema,
  totalCents: cents,
  apportionments,
}).strict();
export const cliExpenseRateioRequestSchema = cliExpenseRateioSchema.extend(requestControls);
export type CliExpenseRateioInput = z.infer<typeof cliExpenseRateioSchema>;
export type CliExpenseRateioRequest = z.infer<typeof cliExpenseRateioRequestSchema>;
