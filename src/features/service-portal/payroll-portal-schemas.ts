import { z } from 'zod';
import { deliveryConfirmationsSchema } from '@/features/dp/payroll-cycle/model';

export const payrollId = z.string().regex(/^[a-f0-9]{64}$/);
const uid = z.string().regex(/^[A-Za-z0-9_-]{1,180}$/);
const competence = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const cursor = z.string().regex(/^[A-Za-z0-9_-]{1,800}$/).optional();
const page = { cursor, limit: z.coerce.number().int().min(1).max(25).default(15) };
const person = { cycleId: payrollId, uid };
export const portalFileKind = z.enum(['statement', 'receipt']);
export const portalPayrollQuery = z.discriminatedUnion('view', [
  z.object({ view: z.literal('cycles'), competence, ...page }).strict(),
  z.object({ view: z.literal('people'), cycleId: payrollId, ...page }).strict(),
  z.object({ view: z.literal('person'), ...person }).strict(),
  z.object({ view: z.literal('messages'), ...person, ...page }).strict(),
  z.object({ view: z.literal('files'), cycleId: payrollId, kind: portalFileKind, ...page }).strict(),
]);
export const operatorPayrollQuery = z.discriminatedUnion('view', [
  z.object({ view: z.literal('options'), cycleId: payrollId, ...page, limit: z.coerce.number().int().min(1).max(10).default(5) }).strict(),
  z.object({ view: z.literal('preview'), cycleId: payrollId, memberId: uid }).strict(),
  z.object({ view: z.literal('messages'), ...person, ...page }).strict(),
]);
const operationId = z.string().uuid();
const finding = z.object({ versionId: payrollId, statementHash: payrollId, entryId: payrollId, analysisHash: payrollId,
  findingId: payrollId }).strict();
const message = { ...person, operationId, text: z.string().trim().min(1).max(2000),
  replyToMessageId: payrollId.optional(), finding: finding.optional() };
export const portalPayrollMessage = z.object(message).omit({ finding: true }).strict();
export const operatorPayrollMessage = z.object({ action: z.literal('message'), ...message, memberId: uid }).strict();
export const operatorPayrollEnable = z.object({ action: z.literal('enable'), cycleId: payrollId, memberId: uid, operationId,
  expectedRevision: z.number().int().positive(), previewHash: payrollId, confirmations: deliveryConfirmationsSchema.optional() }).strict();
export const operatorPayrollWrite = z.discriminatedUnion('action', [operatorPayrollMessage, operatorPayrollEnable]);
export const portalPayrollUpload = z.object({ cycleId: payrollId, kind: portalFileKind, operationId,
  filename: z.string().trim().min(5).max(160).regex(/^[^/\\\x00-\x1f\x7f]+\.pdf$/i) }).strict();
