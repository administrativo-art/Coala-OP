/** Client-safe view of the "request receipts" step. The server derives every value; nothing here proves delivery. */
export type ReceiptRequestStatus = 'sending' | 'uncertain' | 'sent' | 'needs_reconciliation';

export type ReceiptRequestState = 'not_approved' | 'not_requested' | 'sending' | 'uncertain' | 'expired'
  | 'needs_reconciliation' | 'sent';

export type ReceiptRequestView = {
  state: ReceiptRequestState;
  cycleRevision: number;
  statement: { version: number; statementHash: string; approvalHash: string } | null;
  recipient: { companyName: string; department: string; email: string } | null;
  contactVersion: number | null;
  /** Safe reason that currently prevents sending or resuming. */
  blocker: string | null;
  sentAt: string | null;
  receiptsReceived: boolean;
  /** Frozen operation, returned only to whoever started it, so a reload can resume exactly the same send. */
  resume: { operationId: string; expectedRevision: number; expectedContactVersion: number; message: string } | null;
};

/** Status for the current statement version only. A lease that ran out without confirmation reads as uncertain. */
export function receiptRequestStatusOf(cycle: { latestStatementVersionId?: string; receiptRequest?: {
  versionId: string; status: ReceiptRequestStatus; leaseUntil: string | null } }, now = new Date()): ReceiptRequestStatus | null {
  const request = cycle.receiptRequest;
  if (!request || request.versionId !== cycle.latestStatementVersionId) return null;
  if (request.status === 'sending' && !(Date.parse(request.leaseUntil ?? '') > now.getTime())) return 'uncertain';
  return request.status;
}

/**
 * The cycle stays in `awaiting_receipts` from approval until receipts arrive. This splits that wait for display:
 * approving never sends anything, so "approved" alone must not read as "waiting for the accountant".
 */
export function payrollStageStatus(cycle: { status: string; receiptRequestStatus?: string | null }): string {
  if (cycle.status !== 'awaiting_receipts') return cycle.status;
  if (cycle.receiptRequestStatus === 'sent') return 'awaiting_receipts';
  if (cycle.receiptRequestStatus === 'sending') return 'receipt_request_sending';
  return cycle.receiptRequestStatus ? 'receipt_request_unconfirmed' : 'receipts_not_requested';
}

export function receiptRequestDraft(input: { competenceLabel: string; regionName: string; version: number }): string {
  return `Olá! O extrato da folha de ${input.competenceLabel} da regional ${input.regionName} (versão ${input.version}) foi conferido e aprovado.\n\n`
    + 'Pode emitir os recibos e responder a esta mensagem com um único arquivo PDF, por favor?\n\nObrigado.';
}
