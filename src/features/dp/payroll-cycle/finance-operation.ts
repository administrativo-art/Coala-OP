import type { DocumentSnapshot } from 'firebase-admin/firestore';

import { payrollSemanticHash as hash } from './semantic-hash';

export type PayrollFinanceOperation = {
  handoffId: string; operationId: string; operationHash: string;
};

export type CurrentPayrollFinanceChain = {
  expenseId: string;
  operation: PayrollFinanceOperation;
  source: Record<string, unknown>;
  amount: number;
  scheduledFor: string;
  paymentRequestId?: string;
};

export function matchesPayrollOperation(value: unknown, operation: PayrollFinanceOperation | undefined) {
  return operation != null && value != null && hash(value) === hash(operation);
}

export function matchesPayrollExpense(doc: DocumentSnapshot, chain: CurrentPayrollFinanceChain) {
  return doc.exists && doc.id === chain.expenseId
    && Object.entries(chain.source).every(([key, value]) => doc.get(key) != null && hash(doc.get(key)) === hash(value))
    && matchesPayrollOperation(doc.get('payrollFinanceOperation'), chain.operation);
}

export function matchesPayrollOrder(doc: DocumentSnapshot, chain: CurrentPayrollFinanceChain) {
  return doc.exists && (!chain.paymentRequestId || doc.id === chain.paymentRequestId)
    && doc.get('workspaceId') === chain.source.workspaceId && doc.get('sourceType') === 'salary'
    && doc.get('sourceId') === chain.expenseId && doc.get('expenseId') === chain.expenseId
    && doc.get('beneficiaryReference.sourceType') === 'employee' && doc.get('beneficiaryReference.sourceId') === chain.source.employeeId
    && doc.get('amount') === chain.amount && doc.get('scheduledFor') === chain.scheduledFor
    && matchesPayrollOperation(doc.get('payrollFinanceOperation'), chain.operation);
}
