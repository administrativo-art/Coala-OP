import 'server-only';
import { createHash } from 'node:crypto';

import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { WORKSPACE_ID } from '@/lib/workspace';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { payrollSemanticHash } from '@/features/dp/payroll-cycle/semantic-hash';

import { PaymentRequestRuleError, paymentRequestError } from './business-error';
import { assertSalaryPaymentTarget, type SalaryPaymentInput } from './salary-payment';

type PayrollExpense = Record<string, unknown>;
type PayrollRequest = SalaryPaymentInput & { id?: string; sourceType?: string; workspaceId?: string };
const validHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export class PayrollSalarySourceStaleError extends PaymentRequestRuleError {}
const stale = (message: string) => new PayrollSalarySourceStaleError(message);
export type PayrollClosurePart = { key: string; version: number; manifestHash: string };

/** Exact frozen participation, without a Ponto grant on the financial operator. */
export function verifiedPayrollClosureParts(raw: Record<string, unknown> | undefined, organizationKey: string,
  uid: string, cycleVersion: number, cycleManifestHash: string): PayrollClosurePart[] | null {
  const organizations = raw?.organizations as Record<string, { status?: unknown; version?: unknown;
    manifestHash?: unknown; frozenDays?: Record<string, unknown> }> | undefined;
  const regional = organizations?.[organizationKey];
  if (!regional || regional.status !== 'closed' || regional.version !== cycleVersion
    || regional.manifestHash !== cycleManifestHash || !regional.frozenDays?.[uid]) return null;
  const completion = (raw?.completions as Record<string, { parts?: Record<string, unknown> } | null> | undefined)?.[uid];
  const participating = Object.entries(organizations ?? {}).filter(([, entry]) => Boolean(entry?.frozenDays?.[uid]))
    .map(([key]) => key).sort();
  if (!completion || !participating.length) return null;
  const parts = completion.parts ?? {};
  const keys = Object.keys(parts).sort();
  if (!keys.length || !keys.includes(organizationKey) || keys.length !== participating.length
    || keys.some((key, index) => key !== participating[index])) return null;
  const result: PayrollClosurePart[] = [];
  for (const key of keys) {
    const entry = organizations?.[key], version = parts[key];
    if (!entry || entry.status !== 'closed' || !Number.isSafeInteger(version) || version !== entry.version
      || typeof entry.manifestHash !== 'string' || !entry.manifestHash || !entry.frozenDays?.[uid]) return null;
    result.push({ key, version: version as number, manifestHash: entry.manifestHash });
  }
  return result;
}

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
  const [cycle, receipt, statement, artifact] = await Promise.all([
    hrDbAdmin.collection('dp_payrollCycles').doc(cycleId).get(),
    hrDbAdmin.collection('dp_payrollReceipts').doc(receiptId).get(),
    hrDbAdmin.collection('dp_payrollStatementVersions').doc(statementId).get(),
    hrDbAdmin.collection('employeeDocuments').doc(artifactId).get(),
  ]);
  const workspaceId = String(expense.workspaceId ?? '');
  const uid = String(expense.employeeUserId ?? '');
  const closure = cycle.exists && typeof cycle.get('competence') === 'string'
    ? await competenceDocument(hrDbAdmin, workspaceId, String(cycle.get('competence'))).get() : null;
  const closureParts = closure?.exists && closure.get('workspaceId') === workspaceId
    ? verifiedPayrollClosureParts(closure.data(), String(cycle.get('organizationKey') ?? ''), uid,
      Number(cycle.get('closureVersion')), String(cycle.get('closureManifestHash') ?? '')) : null;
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
