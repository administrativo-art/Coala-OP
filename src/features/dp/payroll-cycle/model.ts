import { z } from 'zod';

import { ORGANIZATION_KEY } from '@/features/dp/time-adjustments/closure-organization';
import { isCivilDate } from '@/features/dp/employment-reference/resolve';

const competence = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const organizationKey = z.string().regex(ORGANIZATION_KEY);
export const payrollCycleQuerySchema = z.object({ competence, organizationKey, closureVersion: z.coerce.number().int().positive() }).strict();
export const payrollCycleContextSchema = z.object({ competence, limit: z.coerce.number().int().min(1).max(20).default(20),
  cursor: z.string().min(1).max(1024).optional() }).strict();
export const preparePayrollCycleSchema = z.object({ action: z.literal('prepare'), competence, organizationKey,
  closureVersion: z.number().int().positive(), operationId: z.string().uuid() }).strict();
const deliveryHash = z.string().regex(/^[a-f0-9]{64}$/);
export const deliveryConfirmationSchema = z.object({
  uid: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/),
  antecedentHash: deliveryHash, launched: z.boolean(),
  reference: z.string().trim().min(3).max(160), reason: z.string().trim().min(10).max(450),
}).strict();
export const deliveryConfirmationsSchema = z.array(deliveryConfirmationSchema).max(500)
  .refine((items) => new Set(items.map((item) => item.uid)).size === items.length);
export const sendPayrollPreviewSchema = z.object({ cycleId: deliveryHash }).strict();
export const sendPayrollCycleSchema = z.object({ cycleId: deliveryHash,
  previewHash: deliveryHash.optional(), confirmations: deliveryConfirmationsSchema.optional(),
  expectedRevision: z.number().int().positive(), operationId: z.string().uuid() }).strict();
export const payrollContactQuerySchema = z.object({ organizationKey }).strict();
export const payrollContactOptionsSchema = z.object({ organizationKey, limit: z.coerce.number().int().min(1).max(25).default(25),
  cursor: z.string().min(1).max(1024).optional() }).strict();
export const savePayrollContactSchema = z.object({ organizationKey, accountantEntityId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  responseReminderHours: z.number().int().min(1).max(720).nullable().optional(),
  expectedVersion: z.number().int().min(0), operationId: z.string().uuid() }).strict();
const cycleId = z.string().regex(/^[a-f0-9]{64}$/);
export const statementPersonReviewSchema = z.object({ cycleId, version: z.number().int().positive(),
  entryId: z.string().regex(/^[a-f0-9]{64}$/), identityBindingVersion: z.number().int().positive(),
  statementHash: z.string().regex(/^[a-f0-9]{64}$/), acknowledged: z.literal(true),
  explanation: z.string().trim().min(1).max(2000),
  expectedReviewVersion: z.number().int().min(0).default(0),
  goalBonus: z.object({ referenceHash: z.string().regex(/^[a-f0-9]{64}$/),
    lineIndices: z.array(z.number().int().min(0).max(99)).max(100)
      .refine((indices) => new Set(indices).size === indices.length, 'Indique cada linha uma vez.'),
    justification: z.string().trim().min(20).max(2000).optional() }).strict().optional(),
  manualEvidence: z.object({ findingIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(100),
    justification: z.string().trim().min(20).max(2000), accountantConfirmed: z.literal(true),
    channel: z.enum(['email', 'phone', 'meeting', 'other']), confirmedAt: z.string().datetime({ offset: true }),
    confirmationReference: z.string().trim().min(8).max(500),
    sourceId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict()
    .refine((value) => Boolean(value.sourceId) === Boolean(value.sourceHash), 'Fonte/hash devem acompanhar um ao outro.').optional(),
  operationId: z.string().uuid() }).strict();
export const approveStatementSchema = z.object({ cycleId, version: z.number().int().positive(), statementHash: z.string().regex(/^[a-f0-9]{64}$/),
  expectedRevision: z.number().int().positive(), operationId: z.string().uuid() }).strict();
export const bindStatementIdentitySchema = z.object({ cycleId, statementVersion: z.number().int().positive(),
  statementHash: z.string().regex(/^[a-f0-9]{64}$/), employerCnpj: z.string().regex(/^\d{14}$/),
  accountantRegistration: z.string().trim().min(1).max(240), uid: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/),
  employeeId: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/), sourcePage: z.number().int().min(1).max(1000),
  sourcePageTextHash: z.string().regex(/^[a-f0-9]{64}$/), expectedVersion: z.number().int().min(0),
  explanation: z.string().trim().min(1).max(2000), operationId: z.string().uuid() }).strict();
export const statementPageQuerySchema = z.object({ cycleId, version: z.coerce.number().int().positive(),
  page: z.coerce.number().int().min(1).max(1000) }).strict();
export const statementSourceListSchema = z.object({ cycleId,
  view: z.enum(['list', 'page']).default('list'),
  limit: z.coerce.number().int().min(1).max(25).default(25), cursor: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  triageCursor: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  versionCursor: z.coerce.number().int().positive().optional(),
  sourceId: z.string().regex(/^[a-f0-9]{64}$/).optional(), page: z.coerce.number().int().min(1).max(1000).optional() }).strict()
  .superRefine((value, context) => {
    if (value.view === 'page' && (!value.sourceId || !value.page || value.cursor || value.versionCursor)
      || value.view === 'list' && (value.sourceId || value.page))
      context.addIssue({ code: 'custom', message: 'Consulta de origem inválida.' });
  });
export const composeStatementSchema = z.object({ cycleId,
  sourceIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(6)
    .refine((values) => new Set(values).size === values.length, 'Fonte repetida.'),
  expectedRevision: z.number().int().positive(), operationId: z.string().uuid() }).strict();
const rubricSource = { cycleId, version: z.number().int().positive(), statementHash: z.string().regex(/^[a-f0-9]{64}$/),
  entryId: z.string().regex(/^[a-f0-9]{64}$/), lineIndex: z.number().int().min(0).max(99) };
export const rubricQuerySchema = z.object(rubricSource).strict();
export const confirmRubricSchema = z.object({ ...rubricSource, expectedVersion: z.number().int().min(0),
  explanation: z.string().trim().min(20).max(1200).nullable(), accountantConfirmed: z.literal(true),
  reconfirmationReason: z.string().trim().min(20).max(1200).optional(),
  channel: z.enum(['email', 'phone', 'meeting', 'other']), confirmedAt: z.string().datetime({ offset: true }),
  confirmationReference: z.string().trim().min(8).max(500), operationId: z.string().uuid() }).strict();
export const statementIdentityCandidatesSchema = z.object({ cycleId,
  limit: z.coerce.number().int().min(1).max(50).default(50), cursor: z.string().min(1).max(1024).optional() }).strict();
export const sendStatementCorrectionsSchema = z.object({ cycleId, version: z.number().int().positive(),
  statementHash: z.string().regex(/^[a-f0-9]{64}$/), expectedRevision: z.number().int().positive(),
  entryIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(20), message: z.string().trim().min(20).max(5000),
  operationId: z.string().uuid() }).strict();
export const receiptRequestQuerySchema = z.object({ cycleId }).strict();
/** The recipient is never part of the request: the server derives it from the registered regional contact. */
export const sendReceiptRequestSchema = z.object({ cycleId, version: z.number().int().positive(),
  statementHash: z.string().regex(/^[a-f0-9]{64}$/), approvalHash: z.string().regex(/^[a-f0-9]{64}$/),
  expectedRevision: z.number().int().positive(), expectedContactVersion: z.number().int().positive(),
  message: z.string().trim().min(20).max(5000), confirmed: z.literal(true), operationId: z.string().uuid() }).strict();
export const receiptPageQuerySchema = z.object({ cycleId, version: z.coerce.number().int().positive(),
  page: z.coerce.number().int().min(1).max(1000) }).strict();
export const receiptListSchema = z.object({ cycleId, view: z.enum(['people', 'pages', 'versions']),
  version: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(25).default(25),
  cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().superRefine((value, context) => {
    if (value.view === 'pages' && !value.version || value.view !== 'pages' && value.version)
      context.addIssue({ code: 'custom', message: 'Selecione versão somente para páginas.' });
  });
export const reviewReceiptSchema = z.object({ cycleId, version: z.number().int().positive(),
  page: z.number().int().min(1).max(1000), receiptHash: z.string().regex(/^[a-f0-9]{64}$/),
  pageTextHash: z.string().regex(/^[a-f0-9]{64}$/), visualHash: z.string().regex(/^[a-f0-9]{64}$/),
  analysisHash: z.string().regex(/^[a-f0-9]{64}$/),
  uid: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/), employeeId: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/),
  attestedSinglePersonPage: z.literal(true), attestedPrintedCompetence: competence,
  attestedPrintedValues: z.literal(true),
  operationId: z.string().uuid() }).strict();
const receiptCorrectionSource = { cycleId, version: z.number().int().positive(),
  receiptHash: z.string().regex(/^[a-f0-9]{64}$/),
  pageIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(20)
    .refine((ids) => new Set(ids).size === ids.length, 'Página repetida.') };
export const receiptCorrectionPreviewSchema = z.object(receiptCorrectionSource).strict();
export const sendReceiptCorrectionsSchema = z.object({ ...receiptCorrectionSource,
  expectedRevision: z.number().int().positive(), message: z.string().trim().min(20).max(5000),
  confirmed: z.literal(true), operationId: z.string().uuid() }).strict();
export const releasePayrollPreviewSchema = z.object({ cycleId,
  uid: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/), receiptVersionId: z.string().regex(/^[a-f0-9]{64}$/),
  receiptHash: z.string().regex(/^[a-f0-9]{64}$/), visualHash: z.string().regex(/^[a-f0-9]{64}$/),
  closureVersion: z.number().int().positive(), expectedCycleRevision: z.number().int().positive(),
  expectedPreviewRevision: z.number().int().nonnegative().optional(),
  operationId: z.string().uuid() }).strict();
export const releaseReadinessSchema = z.object({ cycleId,
  uid: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/) }).strict();
const previewId = z.string().regex(/^[a-f0-9]{64}$/);
export const ownPayrollPreviewQuerySchema = z.object({ competence: competence.optional(), previewId: previewId.optional(), year: z.coerce.number().int().min(2000).max(2100).optional(),
  view: z.enum(['list', 'detail', 'notices']).default('detail'),
  limit: z.coerce.number().int().min(1).max(20).default(20),
  cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().superRefine((value, context) => {
    if (value.view === 'detail' && (!value.competence || value.year || value.cursor)
      || value.view === 'list' && (!value.year || value.competence || value.previewId)
      || value.view === 'notices' && (value.year || value.competence || value.previewId))
      context.addIssue({ code: 'custom', message: 'Escolha ano para lista, competência para detalhe ou avisos sem filtro.' });
  });
export const payrollConversationReadSchema = z.object({ competence, previewId: previewId.optional(), conversationId: previewId.optional(),
  limit: z.coerce.number().int().min(1).max(30).default(30), cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
/** Código da linha do recibo congelado na prévia; o servidor confere que ele existe no recibo. */
const rubricCode = z.string().trim().min(1).max(40);
const conversationId = z.string().regex(/^[a-f0-9]{64}$/);
export const payrollConversationActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('open'), competence, expectedPreviewHash: z.string().regex(/^[a-f0-9]{64}$/),
    message: z.string().trim().min(10).max(4000), rubricCodes: z.array(rubricCode).max(20).default([]),
    operationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('addRubric'), competence, conversationId, expectedRevision: z.number().int().positive(),
    rubricCode, operationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('confirmSummary'), competence, conversationId, expectedRevision: z.number().int().positive(),
    summaryId: z.string().regex(/^[a-f0-9]{64}$/), operationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('requestReview'), competence, conversationId, expectedRevision: z.number().int().positive(),
    summaryId: z.string().regex(/^[a-f0-9]{64}$/), message: z.string().trim().min(1).max(4000),
    operationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('message'), competence, conversationId: z.string().regex(/^[a-f0-9]{64}$/),
    expectedRevision: z.number().int().positive(), message: z.string().trim().min(1).max(4000),
    operationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('close'), competence, conversationId: z.string().regex(/^[a-f0-9]{64}$/),
    expectedRevision: z.number().int().positive(), result: z.enum(['resolved', 'unresolved']),
    reason: z.string().trim().min(10).max(2000), operationId: z.string().uuid() }).strict(),
]);
export const payrollStaffConversationSchema = z.object({ conversationId: z.string().regex(/^[a-f0-9]{64}$/),
  expectedRevision: z.number().int().positive(), message: z.string().trim().min(1).max(4000),
  operationId: z.string().uuid() }).strict();
/** Atendimento: resposta simples (sem `action`), decisão por rubrica e envio do resumo. */
export const payrollStaffRubricActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('decide'), conversationId, expectedRevision: z.number().int().positive(), rubricCode,
    status: z.enum(['clarified', 'rectify']), conclusion: z.string().trim().min(5).max(1000), operationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('sendSummary'), conversationId, expectedRevision: z.number().int().positive(),
    operationId: z.string().uuid() }).strict(),
]);
/** "Manter como está": encerra o pedido de correção de uma rubrica sem recibo corrigido. O motivo é obrigatório e fica guardado. */
export const payrollStaffKeepAsIsSchema = z.object({ action: z.literal('keepAsIs'), requestId: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().trim().min(5).max(500), operationId: z.string().uuid() }).strict();
export const payrollStaffActionSchema = z.union([payrollStaffConversationSchema, payrollStaffRubricActionSchema, payrollStaffKeepAsIsSchema]);
export const payrollStaffQueueSchema = z.object({ limit: z.coerce.number().int().min(1).max(25).default(25),
  cycleId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  unitCursor: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  conversationId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  conversationCursor: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  messageCursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().superRefine((value, context) => {
    if (value.conversationId && value.conversationCursor || !value.conversationId && value.messageCursor)
      context.addIssue({ code: 'custom', message: 'Cursor incompatível com a leitura escolhida.' });
  });
/**
 * O motivo vai inteiro para o documento da recusa, que usa fonte padrão do PDF. Caractere que ela não reproduz (emoji,
 * outros alfabetos) viraria "?" e o registro deixaria de ser fiel ao que foi dito: recusa na entrada, com mensagem clara.
 * Mantém as mesmas faixas de `pdfSafe`, acrescidas da quebra de linha, que o documento trata como parágrafo.
 */
const refusalReason = z.string().transform((value) => value.normalize('NFC').replace(/\r\n?/g, '\n').trim())
  // Decisão de 15/12/2026 (J-A): sem tamanho mínimo; a colaboradora pode recusar sem informar o motivo.
  .pipe(z.string().max(2000).refine((value) => /^[\n\x20-\x7E -ÿ–—‘’“”•…€]*$/u.test(value),
    { message: 'O motivo usa caracteres que o documento não reproduz (como emojis). Reescreva com letras, números e pontuação comuns.' }));
export const ownPayrollSignatureActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('sign'), competence, expectedPreviewHash: z.string().regex(/^[a-f0-9]{64}$/),
    operationId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('refuse'), competence, expectedPreviewHash: z.string().regex(/^[a-f0-9]{64}$/),
    reason: refusalReason, operationId: z.string().uuid() }).strict(),
]);
export const ownPayrollSignatureQuerySchema = z.object({ competence, previewId: previewId.optional(), view: z.enum(['status', 'link', 'signed', 'refusal']).default('status') }).strict();
export const payrollFinanceHandoffSchema = z.object({ cycleId, uid: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/),
  employeeId: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/), receiptVersionId: z.string().regex(/^[a-f0-9]{64}$/),
  receiptHash: z.string().regex(/^[a-f0-9]{64}$/), approvedStatementHash: z.string().regex(/^[a-f0-9]{64}$/),
  provisionId: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/), scheduledFor: z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine(isCivilDate),
  scheduledForConfirmed: z.literal(true), expectedCycleRevision: z.number().int().positive(),
  operationId: z.string().uuid() }).strict();
export const payrollFinanceReleaseSchema = z.object({ cycleId, expectedCycleRevision: z.number().int().positive() }).strict();
export const payrollFinanceStatusSchema = z.object({ cycleId, view: z.literal('status').default('status'),
  limit: z.coerce.number().int().min(1).max(25).default(25), cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export const payrollFinanceSummarySchema = z.object({ cycleId, view: z.literal('summary') }).strict();
export const payrollFinancePreviewSchema = z.object({ cycleId, view: z.literal('preview'),
  uid: z.string().regex(/^[A-Za-z0-9_-]{1,180}$/) }).strict();
export const ownerPayrollPaymentQuerySchema = z.object({ competence,
  view: z.enum(['list', 'status', 'proof']), source: z.enum(['current', 'previous']).default('current'),
  cycleId: cycleId.optional(), cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict().superRefine((value, context) => {
    if (value.view === 'list' && value.cycleId || value.view !== 'list' && !value.cycleId
      || value.view !== 'list' && value.cursor) context.addIssue({ code: 'custom', message: 'Selecione um ciclo da própria lista.' });
  });

/** Each payroll cycle is tied to one immutable point closure version, regardless of employer count. */
export type RegionalPayrollCycle = {
  id: string; workspaceId: string; competence: string; organizationKey: string; closureVersion: number;
  closureManifestHash: string; unitIds: string[]; personCount: number; subjectKeys: string[];
  status: 'prepared' | 'preparing_send' | 'send_uncertain' | 'awaiting_statement' | 'statement_review' | 'preparing_correction' | 'correction_uncertain' | 'awaiting_receipts' | 'receipt_review' | 'financial_handoff' | 'documents_available';
  macro: 'payroll'; micro: 'ready_to_send' | 'awaiting_statement' | 'review_statement' | 'awaiting_receipts' | 'review_receipts' | 'handoff_finance' | 'complete';
  revision: number; preparedAt: string; preparedBy: string; actorKeys: string[]; operationId: string; operationHash: string;
  latestStatementVersionId?: string;
  /** Existing recipient explicitly enabled by RH; these references never grant portal access. */
  portalMemberId?: string; portalOfficeId?: string; portalEnabledAt?: string; portalEnableId?: string;
  /** Projection of the receipt request outbox for the approved version; absent means no request was recorded. */
  receiptRequest?: { versionId: string; status: 'sending' | 'uncertain' | 'sent' | 'needs_reconciliation';
    leaseUntil: string | null; sentAt: string | null };
};
