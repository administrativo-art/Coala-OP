import { z } from 'zod';
import { isValidCpf, normalizeCpf } from '@/lib/hr/employee-document-match';

export const DIARIST_PAGE_SIZE = 50;
export const DIARIST_HISTORY_LIMIT = 50;
export const DIARIST_INACTIVATION_LIMIT = 200;

export const diaristDocumentIdSchema = z.string().min(1).max(180).refine((value) =>
  value.trim() === value && !value.includes('/') && value !== '.' && value !== '..' && !/^__.*__$/.test(value));

export const diaristDateSchema = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'Informe uma data válida.');

const requestId = z.string().uuid();
const expectedVersion = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const reason = z.string().trim().min(3, 'Informe um motivo.').max(500);
const cursor = z.string().min(1).max(1024).optional();

const availability = z.object({
  from: diaristDateSchema, to: diaristDateSchema, reason,
}).strict().refine(({ from, to }) => from <= to, { message: 'A data final precisa ser igual ou posterior à inicial.' });
const cpf = z.string().trim().refine((value) => /^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(value)
  && isValidCpf(value), 'Informe um CPF válido.').transform(normalizeCpf);

const profile = z.object({
  fullName: z.string().trim().max(180).transform((name) => name.replace(/\s+/g, ' '))
    .refine((name) => /\p{L}.* \p{L}/u.test(name), 'Informe o nome completo.'),
  cpf,
  phone: z.string().trim().max(32).refine((value) => !value || (/^[+()\d .-]+$/.test(value)
    && /^\d{8,15}$/.test(value.replace(/\D/g, ''))), 'Informe um telefone válido.').nullable().optional(),
  pixKey: z.string().trim().max(180).nullable().optional(),
  defaultAmount: z.number().finite().min(0).max(9_999_999.99)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, 'Use até duas casas decimais.')
    .nullable().optional(),
  availability: availability.nullable().optional(),
}).strict();

const directoryChange = { requestId, expectedVersion, diaristId: diaristDocumentIdSchema };
export const diaristDirectoryMutationSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), requestId, profile }).strict(),
  z.object({ action: z.literal('update'), ...directoryChange, profile, reason: reason.optional() }).strict(),
  z.object({ action: z.literal('reactivate'), ...directoryChange, reason }).strict(),
  z.object({
    action: z.literal('inactivate'), ...directoryChange, reason,
    mode: z.enum(['keep', 'cancel_all', 'cancel_selected']),
    previewToken: z.string().regex(/^[0-9a-f]{64}$/),
    coverageIds: z.array(diaristDocumentIdSchema).max(DIARIST_INACTIVATION_LIMIT).optional(),
  }).strict(),
]).superRefine((input, ctx) => {
  if (input.action !== 'inactivate') return;
  const ids = input.coverageIds ?? [];
  if ((input.mode === 'cancel_selected') !== (ids.length > 0) || new Set(ids).size !== ids.length) {
    ctx.addIssue({ code: 'custom', path: ['coverageIds'], message: 'Revise a seleção de coberturas a cancelar.' });
  }
});

export const diaristDirectoryPostSchema = z.union([
  z.object({ action: z.literal('lookup_cpf'), cpf }).strict(),
  diaristDirectoryMutationSchema,
]);

const coverageFields = {
  diaristId: diaristDocumentIdSchema, shiftDefinitionId: diaristDocumentIdSchema, reason,
  replacedUserId: diaristDocumentIdSchema.nullable().optional(),
};
const coverageChange = { requestId, expectedVersion, coverageId: diaristDocumentIdSchema };
export const diaristCoverageMutationSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create'), requestId, ...coverageFields,
    dates: z.array(diaristDateSchema).min(1).max(31).refine((dates) => new Set(dates).size === dates.length, 'Remova as datas duplicadas.'),
  }).strict(),
  z.object({ action: z.literal('update'), ...coverageChange, ...coverageFields, date: diaristDateSchema }).strict(),
  z.object({ action: z.literal('cancel'), ...coverageChange, reason }).strict(),
]);

export const diaristDirectoryQuerySchema = z.union([
  z.object({ diaristId: diaristDocumentIdSchema, preview: z.literal('inactivation').optional() }).strict(),
  z.object({ status: z.enum(['all', 'active', 'unavailable', 'inactive']).default('all'), cursor }).strict(),
]);
export const diaristCoveragesQuerySchema = z.union([
  z.object({ candidates: z.literal('1'), cursor }).strict(),
  z.object({ candidateId: diaristDocumentIdSchema }).strict(),
  z.object({ coverageId: diaristDocumentIdSchema }).strict(),
  z.object({ cursor }).strict(),
]);
export const diaristTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
