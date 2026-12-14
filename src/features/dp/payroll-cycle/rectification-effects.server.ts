import 'server-only';

import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { AppError } from '@/lib/observability/app-error';
import { financialDbAdmin } from '@/lib/firebase-financial-admin';
import { payrollExpenseDocumentId } from '@/features/financial/lib/payroll-provisions';
import { hasPriorClosingPackageEffect } from '@/features/dp/time-adjustments/closing-package-evidence.server';
import { matchesPayrollExpense, matchesPayrollOrder, type CurrentPayrollFinanceChain } from './finance-operation';
import { payrollSemanticHash } from './semantic-hash';

export function payrollMaterialTreatment() {
  return new AppError({ code: 'DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT', kind: 'CONFLICT',
    safeMessage: 'Pendência de tratamento do efeito anterior. RH, Financeiro, contador e advogado devem documentar a solução para pagamento ou assinatura registrada ou em confirmação. A conferência técnica pode continuar.' });
}

type PriorPayrollSource = { workspaceId: string; competence: string; closureVersion: number; cycleId: string; uid: string; employeeId?: string };

export async function assertNoPriorPayrollEffect(db: Firestore, tx: Transaction, source: PriorPayrollSource,
  { previewId, financialDb = financialDbAdmin, chargeRead = () => {}, currentChain }:
  { previewId?: string; financialDb?: Firestore; chargeRead?: () => void; currentChain?: CurrentPayrollFinanceChain } = {}) {
  const { workspaceId, competence, closureVersion, cycleId, uid } = source;
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(competence) || !Number.isSafeInteger(closureVersion) || closureVersion < 1
    || !/^[a-f0-9]{64}$/.test(cycleId) || !/^[A-Za-z0-9_-]{1,180}$/.test(uid)) throw payrollMaterialTreatment();
  if (await hasPriorClosingPackageEffect(db, tx, { workspaceId, competence, uid, version: closureVersion }, chargeRead))
    throw payrollMaterialTreatment();
  const receiptId = payrollSemanticHash([cycleId, uid]);
  chargeRead();
  if (previewId) { chargeRead(); chargeRead(); }
  const [receipt, preview, request] = await Promise.all([
    tx.get(db.collection('dp_payrollReceipts').doc(receiptId)),
    previewId ? tx.get(db.collection('dp_payrollPersonPreviews').doc(previewId)) : null,
    previewId ? tx.get(db.collection('hrSignatureRequests').doc(`payroll_${previewId}`)) : null,
  ]);
  if (preview?.exists && (preview.get('receiptId') !== receiptId || preview.get('workspaceId') !== workspaceId
    || preview.get('cycleId') !== cycleId || preview.get('competence') !== competence || preview.get('closureVersion') !== closureVersion
    || preview.get('uid') !== uid || preview.get('signedDocumentId')
    || !['not_started', 'refused', undefined].includes(preview.get('signatureStatus')))) throw payrollMaterialTreatment();
  if (request?.exists && request.get('status') !== 'refused') throw payrollMaterialTreatment();
  if (!receipt.exists && (preview?.exists || request?.exists)) throw payrollMaterialTreatment();
  const employeeId = receipt.exists ? receipt.get('employeeId') : source.employeeId;
  if (receipt.exists) {
    if (receipt.get('workspaceId') !== workspaceId || receipt.get('uid') !== uid
      || receipt.get('competence') !== competence || receipt.get('cycleId') !== cycleId
      || source.employeeId && employeeId !== source.employeeId
      || typeof employeeId !== 'string' || !employeeId) throw payrollMaterialTreatment();
    // An explicit old pointer remains evidence even when the target is missing or shares the canonical monthly ID.
    if (['financialIntentId', 'previousFinancialIntentId', 'expenseId', 'paymentRequestId', 'previousPaymentRequestId']
      .some((field) => receipt.get(field))) throw payrollMaterialTreatment();
    const intentId = payrollSemanticHash([cycleId, uid, receipt.get('versionId')]);
    chargeRead();
    if ((await tx.get(db.collection('dp_payrollFinanceHandoffs').doc(intentId))).exists) throw payrollMaterialTreatment();
  }
  if (!employeeId) return;
  const canonicalExpense = payrollExpenseDocumentId(employeeId, competence, 'salary');
  chargeRead();
  const expense = await financialDb.collection('expenses').doc(canonicalExpense).get();
  if (!expense.exists) return;
  if (!currentChain || currentChain.source.payrollReceiptId === receiptId || currentChain.source.employeeId !== employeeId
    || currentChain.source.employeeUserId !== uid || currentChain.source.workspaceId !== workspaceId
    || currentChain.source.provisionCompetence !== competence || !matchesPayrollExpense(expense, currentChain)) throw payrollMaterialTreatment();
  const requestId = expense.get('paymentRequestId');
  if (requestId == null && (expense.get('status') !== 'pending' || expense.get('linkedBankTransactionId'))
    || currentChain.paymentRequestId && currentChain.paymentRequestId !== requestId) throw payrollMaterialTreatment();
  if (requestId != null) {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(requestId)) throw payrollMaterialTreatment();
    chargeRead();
    const order = await financialDb.collection('bankPaymentRequests').doc(requestId).get();
    if (!matchesPayrollOrder(order, currentChain)) throw payrollMaterialTreatment();
  }
}
