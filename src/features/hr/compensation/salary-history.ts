import { z } from 'zod';
import type { PermissionSet } from '@/types';
import { resolveConfiguredMonthlySalary } from './job-function-salary';

export const salaryIdSchema = z.string().trim().min(1).max(150).regex(/^[A-Za-z0-9_-]+$/);
export const civilDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'Data inválida.');
const amountSchema = z.number().positive().max(100_000_000).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < .00001, 'Use até duas casas decimais.');
export const salaryAdjustmentSchema = z.object({
  operationId: z.string().uuid(),
  effectiveFrom: civilDateSchema,
  reason: z.string().trim().min(3).max(500),
  sourceLabel: z.string().trim().min(3).max(250),
  expectedUpdatedAt: z.string().min(1).max(100),
  configuration: z.discriminatedUnion('type', [
    z.object({ type: z.literal('fixed'), amount: amountSchema }).strict(),
    z.object({ type: z.literal('base_plus_percentage'), baseFunctionId: salaryIdSchema, additionalPercentage: z.number().positive().max(1000) }).strict(),
  ]),
}).strict();
export type SalaryAdjustmentInput = z.infer<typeof salaryAdjustmentSchema>;
export type SalaryActor = { permissions: PermissionSet; isDefaultAdmin: boolean; viewAs?: unknown };

export function canReadSalaryHistory(actor: SalaryActor, ownProfile = false) {
  if (actor.viewAs) return false;
  if (actor.isDefaultAdmin) return true;
  const permissions = actor.permissions;
  return permissions.dp?.rh?.can_view_salary === true
    && (ownProfile || permissions.dp?.collaborators?.ownProfileOnly !== true)
    && Boolean(ownProfile || permissions.dp?.collaborators?.view || permissions.dp?.collaborators?.edit || permissions.settings?.manageUsers);
}
export function canAdjustSalaryHistory(actor: SalaryActor) {
  return canReadSalaryHistory(actor) && Boolean(actor.isDefaultAdmin || actor.permissions.dp?.collaborators?.edit || actor.permissions.settings?.manageUsers || actor.permissions.recruitment?.manage || actor.permissions.recruitment?.pipeline?.manage);
}
export function businessDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Belem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export type SalarySnapshot = {
  amount: number | null;
  currency: 'BRL';
  calculation: { type: 'fixed' } | { type: 'base_plus_percentage'; baseFunctionId: string; baseAmount: number; additionalPercentage: number };
};
export function salarySnapshot(fn: Record<string, unknown>, base?: Record<string, unknown> | null): SalarySnapshot {
  const range = fn.salaryRange as { currency?: string } | undefined;
  const publicRange = fn.publicSalaryRange as { currency?: string } | undefined;
  if ((range?.currency && range.currency !== 'BRL') || (!range && publicRange?.currency && publicRange.currency !== 'BRL')) throw new Error('Moeda salarial incompatível.');
  const amount = resolveConfiguredMonthlySalary({ jobFunction: fn, baseFunction: base });
  const rule = fn.salaryCalculation as { type?: string; baseFunctionId?: string; additionalPercentage?: number } | undefined;
  if (rule?.type === 'base_plus_percentage') {
    if (amount == null || !rule.baseFunctionId || !Number.isFinite(rule.additionalPercentage)) throw new Error('Regra salarial incompleta.');
    const baseAmount = resolveConfiguredMonthlySalary({ jobFunction: base });
    const baseRange = (base?.salaryRange ?? base?.publicSalaryRange) as { currency?: string } | undefined;
    if (baseRange?.currency && baseRange.currency !== 'BRL') throw new Error('Moeda salarial incompatível.');
    if (baseAmount == null || base?.salaryCalculation) throw new Error('A função-base precisa ter salário fixo.');
    return { amount, currency: 'BRL', calculation: { type: 'base_plus_percentage', baseFunctionId: rule.baseFunctionId, baseAmount, additionalPercentage: rule.additionalPercentage! } };
  }
  return { amount, currency: 'BRL', calculation: { type: 'fixed' } };
}
export type SalaryHistoryEvent = {
  id: string; schemaVersion: 1; workspaceId: string; functionId: string; functionName: string;
  before: SalarySnapshot; after: SalarySnapshot; effectiveFrom: string;
  occurredAt: string; recordedAt: string; reason: string; sourceLabel: string;
  actorUserId: string | null; actorNamespace: 'main.users' | 'system:migration'; actorName: string;
  operationId: string; fingerprint: string; triggerFunctionId: string | null;
  provenance?: { kind: 'recovered'; evidenceSha256: string; sourceSha256: string };
};
export type SalaryHistoryPage = { entries: SalaryHistoryEvent[]; nextCursor: string | null };
export function formatCivilDate(value: string) {
  const parsed = civilDateSchema.safeParse(value);
  return parsed.success ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : 'Data não informada';
}
export function civilDateFromBrlInput(value: string) {
  const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!parts) return null;
  const iso = `${parts[3]}-${parts[2]}-${parts[1]}`;
  return civilDateSchema.safeParse(iso).success ? iso : null;
}
