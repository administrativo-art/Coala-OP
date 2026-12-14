import 'server-only';
import { createHash } from 'node:crypto';

import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { WORKSPACE_ID } from '@/lib/workspace';
import { assertCurrentPayrollTeam } from '@/features/dp/payroll-cycle/launch-team.server';
import type { RegionalPayrollCycle } from '@/features/dp/payroll-cycle/model';
import { matchesPayrollOperation, type PayrollFinanceOperation } from '@/features/dp/payroll-cycle/finance-operation';
import { payrollSemanticHash } from '@/features/dp/payroll-cycle/semantic-hash';

import { PaymentRequestRuleError, paymentRequestError } from './business-error';
import { assertSalaryPaymentTarget, type SalaryPaymentInput } from './salary-payment';

type PayrollExpense = Record<string, unknown>;
type PayrollRequest = SalaryPaymentInput & { id?: string; sourceType?: string; workspaceId?: string; payrollFinanceOperation?: PayrollFinanceOperation };
const validHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export class PayrollSalarySourceStaleError extends PaymentRequestRuleError {}
const stale = (message: string) => new PayrollSalarySourceStaleError(message);
/** HR proof is read by exact ID before each financial transition; the financial expense is reread in its own transaction. */
export async function assertPayrollSalarySourceCurrent(request: PayrollRequest, expense: PayrollExpense | null,
  options: { requireOrderLink: boolean } = { requireOrderLink: true }) {
  if (!expense) throw paymentRequestError('A despesa salarial não foi encontrada.');
  const marker = [expense.payrollCycleId, expense.payrollReceiptId, expense.payrollReceiptVersionId,
    expense.payrollReceiptHash, expense.payrollStatementVersionId, expense.payrollStatementHash,
    expense.payrollDerivedDocumentId, expense.payrollDerivedHash];
  const hasPayrollOrigin = marker.some((value) => value !== undefined && value !== null);
  const employeeId = request.beneficiaryReference.sourceType === 'employee'
    ? request.beneficiaryReference.sourceId : '';
  const employee = employeeId ? await hrDbAdmin.collection('employees').doc(employeeId).get() : null;
  const employeeTarget = employee?.exists ? { id: employee.id,
    authUid: employee.get('auth_uid'), sourceUserId: employee.get('source_user_id') } : null;
  try { assertSalaryPaymentTarget(request, expense, employeeTarget, request.workspaceId ?? WORKSPACE_ID); }
  catch (cause) {
    if (hasPayrollOrigin && cause instanceof PaymentRequestRuleError) throw stale(cause.message);
    throw cause;
  }
  if (marker.every((value) => value === undefined || value === null)) return employeeTarget;
  if (marker.some((value) => value === undefined || value === null || value === ''))
    throw stale('A origem da folha está incompleta.');
  const cycleId = String(expense.payrollCycleId), receiptId = String(expense.payrollReceiptId);
  const statementId = String(expense.payrollStatementVersionId), artifactId = String(expense.payrollDerivedDocumentId);
  if (!validHash(cycleId) || !validHash(receiptId) || !validHash(statementId)
    || !validHash(expense.payrollReceiptVersionId) || !validHash(expense.payrollReceiptHash)
    || !validHash(expense.payrollStatementHash) || !validHash(expense.payrollDerivedHash)
    || !artifactId.startsWith('payroll-receipt-'))
    throw stale('A origem da folha não tem IDs e hashes íntegros.');
  const workspaceId = String(expense.workspaceId ?? '');
  const uid = String(expense.employeeUserId ?? '');
  const operation = expense.payrollFinanceOperation as PayrollFinanceOperation | null | undefined;
  const handoffId = payrollSemanticHash([cycleId, uid, expense.payrollReceiptVersionId]);
  if (operation != null && (operation.handoffId !== handoffId || !validHash(operation.operationHash)
    || typeof operation.operationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(operation.operationId)))
    throw stale('A fonte aprovada da folha mudou; a operação de encaminhamento diverge.');
  const { cycle, receipt, statement, artifact, closureParts, handoff, preparation } = await hrDbAdmin.runTransaction(async (tx) => {
    const [cycle, receipt, statement, artifact, handoff, preparation] = await Promise.all([
      tx.get(hrDbAdmin.collection('dp_payrollCycles').doc(cycleId)),
      tx.get(hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId)),
      tx.get(hrDbAdmin.collection('dp_payrollStatementVersions').doc(statementId)),
      tx.get(hrDbAdmin.collection('employeeDocuments').doc(artifactId)),
      operation ? tx.get(hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(handoffId)) : null,
      operation ? tx.get(hrDbAdmin.collection('dp_payrollFinanceHandoffEvents').doc(`${handoffId}_prepared`)) : null,
    ]);
    const payrollCycle = cycle.data() as RegionalPayrollCycle | undefined;
    let closureParts;
    if (payrollCycle?.workspaceId === workspaceId && payrollCycle.id === cycleId) {
      try { closureParts = (await assertCurrentPayrollTeam(hrDbAdmin, payrollCycle, tx)).partsByUid.get(uid); }
      catch (cause) {
        if (!(cause instanceof AppError) || cause.code !== 'DP_PAYROLL_CLOSURE_STALE') throw cause;
      }
    }
    return { cycle, receipt, statement, artifact, closureParts, handoff, preparation };
  }, { readOnly: true });
  const frozenParts = expense.payrollClosureParts;
  if (!cycle.exists || cycle.get('workspaceId') !== workspaceId || !uid
    || !Array.isArray(frozenParts) || !closureParts
    || payrollSemanticHash(frozenParts) !== payrollSemanticHash(closureParts)
    || cycle.get('approvedStatementVersionId') !== statementId
    || cycle.get('approvedStatementHash') !== expense.payrollStatementHash
    || receipt.get('workspaceId') !== workspaceId || receipt.get('cycleId') !== cycleId
    || receipt.get('status') !== 'approved' || receipt.get('versionId') !== expense.payrollReceiptVersionId
    || receipt.get('receiptHash') !== expense.payrollReceiptHash
    || receipt.get('approvedStatementVersionId') !== statementId
    || receipt.get('approvedStatementHash') !== expense.payrollStatementHash
    || receipt.get('derivedDocumentId') !== artifactId || receipt.get('derivedHash') !== expense.payrollDerivedHash
    || receipt.get('employeeId') !== request.beneficiaryReference.sourceId
    || statement.get('workspaceId') !== workspaceId || statement.get('cycleId') !== cycleId
    || statement.get('status') !== 'approved' || statement.get('statementHash') !== expense.payrollStatementHash
    || artifact.get('workspaceId') !== workspaceId || artifact.get('payrollCycleId') !== cycleId
    || artifact.get('payrollReceiptVersionId') !== expense.payrollReceiptVersionId
    || artifact.get('accessPolicyId') !== 'ADMIN_ONLY' || artifact.get('status') !== 'stored'
    || artifact.get('contentHash') !== expense.payrollDerivedHash
    || operation && (receipt.get('financialIntentId') !== handoffId || handoff?.get('id') !== handoffId
      || handoff.get('workspaceId') !== workspaceId || handoff.get('cycleId') !== cycleId || handoff.get('uid') !== uid
      || handoff.get('competence') !== cycle.get('competence') || handoff.get('employeeId') !== expense.employeeId
      || handoff.get('receiptId') !== receiptId || handoff.get('receiptVersionId') !== expense.payrollReceiptVersionId
      || handoff.get('receiptHash') !== expense.payrollReceiptHash || handoff.get('derivedHash') !== expense.payrollDerivedHash
      || handoff.get('statementHash') !== expense.payrollStatementHash || handoff.get('expenseId') !== request.expenseId
      || handoff.get('provisionId') !== expense.sourceProvisionId || expense.sourceProvisionId !== expense.reconciledProvisionId
      || handoff.get('operationId') !== operation.operationId || handoff.get('operationHash') !== operation.operationHash
      || handoff.get('scheduledFor') !== request.scheduledFor || handoff.get('scheduledForConfirmed') !== true
      || !['expense_ready', 'order_created'].includes(handoff.get('status'))
      || preparation?.get('handoffId') !== handoffId || preparation.get('workspaceId') !== workspaceId
      || preparation.get('action') !== 'prepared'
      || options.requireOrderLink && (handoff.get('status') !== 'order_created' || handoff.get('paymentRequestId') !== request.id))
    || options.requireOrderLink && expense.payrollFinanceOperation != null
      && !matchesPayrollOperation(expense.payrollFinanceOperation, request.payrollFinanceOperation)
    || options.requireOrderLink && (receipt.get('paymentRequestId') !== request.id
      || expense.paymentRequestId !== request.id))
    throw stale('A fonte aprovada da folha mudou; tratamento financeiro necessário antes de autorizar ou enviar.');
  return employeeTarget;
}

/** Best-effort cross-DB observation after a blocked transition; it never changes the bank request. */
export async function recordStalePayrollSalarySource(request: PayrollRequest, expense: PayrollExpense | null, actorUid: string) {
  if (!expense || !request.id || !validHash(expense.payrollCycleId) || !validHash(expense.payrollReceiptId)
    || !validHash(expense.payrollReceiptVersionId) || typeof expense.employeeUserId !== 'string'
    || typeof expense.employeeId !== 'string') return;
  const cycleId = String(expense.payrollCycleId), receiptId = String(expense.payrollReceiptId);
  const intentId = createHash('sha256').update(JSON.stringify([cycleId, expense.employeeUserId,
    expense.payrollReceiptVersionId])).digest('hex');
  const receiptRef = hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId);
  const intentRef = hrDbAdmin.collection('dp_payrollFinanceHandoffs').doc(intentId);
  const eventRef = hrDbAdmin.collection('dp_payrollFinanceHandoffEvents').doc(`${intentId}_source_stale_${request.id}`);
  await hrDbAdmin.runTransaction(async (tx) => {
    const [receipt, intent, event] = await Promise.all([tx.get(receiptRef), tx.get(intentRef), tx.get(eventRef)]);
    if (!intent.exists || intent.get('workspaceId') !== expense.workspaceId || intent.get('expenseId') !== request.expenseId
      || intent.get('paymentRequestId') !== request.id || intent.get('receiptId') !== receiptId || event.exists) return;
    const at = new Date().toISOString();
    tx.update(intentRef, { status: 'needs_financial_treatment', sourceStaleAt: at });
    if (receipt.exists && receipt.get('workspaceId') === expense.workspaceId
      && (receipt.get('paymentRequestId') === request.id || receipt.get('previousPaymentRequestId') === request.id))
      tx.update(receiptRef, { financialStatus: 'needs_financial_treatment', updatedAt: at });
    tx.create(eventRef, { workspaceId: expense.workspaceId, handoffId: intentId, action: 'source_stale_before_payment',
      at, paymentRequestId: request.id,
      subjectKeys: [`main.users:${expense.employeeUserId}`, `hr.employees:${expense.employeeId}`],
      actorKeys: [`main.users:${actorUid}`] });
  });
}
