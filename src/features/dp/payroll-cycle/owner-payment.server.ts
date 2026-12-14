import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

import type { ServerUserContext } from '@/lib/auth-server';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { financialDbAdmin } from '@/lib/firebase-financial-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { ownerPayrollPaymentQuerySchema } from './model';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { ownerPayrollPaidAt } from './owner-payment-date';

const fail = (code: string, safeMessage: string, kind: 'AUTHORIZATION' | 'CONFLICT' | 'NOT_FOUND' = 'AUTHORIZATION') =>
  new AppError({ code, kind, safeMessage });
const receiptId = (cycleId: string, uid: string) => createHash('sha256').update(JSON.stringify([cycleId, uid])).digest('hex');
type Dependencies = { mainDb: Firestore; hrDb: Firestore; financialDb: Firestore;
  readProof: (path: string, generation: string) => Promise<{ bytes: Buffer; generation: string }> };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, financialDb: financialDbAdmin,
  async readProof(path, generation) {
    assertPayrollExternalProvider('storage');
    const file = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path, { generation });
    const [metadata] = await file.getMetadata();
    if (String(metadata.generation ?? '') !== generation) throw fail('DP_PAYROLL_OWNER_PROOF_INVALID', 'Versão do comprovante mudou.', 'CONFLICT');
    return { bytes: (await file.download())[0], generation: String(metadata.generation) };
  } };

/** Token UID is the only owner selector. No employee UID, expense ID or request ID is accepted from the caller. */
export async function readOwnPayrollPayment(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = ownerPayrollPaymentQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const uid = actor.decoded.uid;
  if (actor.viewAs || !/^[A-Za-z0-9_-]{1,180}$/.test(uid)) throw fail('DP_PAYROLL_OWNER_CONTEXT_DENIED', 'Consulta disponível somente ao próprio titular.');
  const user = await deps.mainDb.collection('users').doc(uid).get();
  const employeeId = String(user.get('hrEmployeeId') ?? '');
  const employee = employeeId && /^[A-Za-z0-9_-]{1,180}$/.test(employeeId)
    ? await deps.hrDb.collection('employees').doc(employeeId).get() : null;
  if (!user.exists || user.get('workspaceId') && user.get('workspaceId') !== actor.workspace_id
    || !employee?.exists || employee.get('auth_uid') !== uid)
    throw fail('DP_PAYROLL_OWNER_LINK_MISSING', 'Vínculo do titular indisponível.');
  if (input.view === 'list') {
    const isOwnedReceipt = (doc: FirebaseFirestore.DocumentSnapshot) => doc.get('workspaceId') === actor.workspace_id
      && doc.get('uid') === uid && doc.get('employeeId') === employeeId
      && Array.isArray(doc.get('subjectKeys'))
      && (doc.get('subjectKeys') as string[]).includes(`main.users:${uid}`)
      && (doc.get('subjectKeys') as string[]).includes(`hr.employees:${employeeId}`);
    const cursor = input.cursor ? await deps.hrDb.collection('dp_payrollReceipts').doc(input.cursor).get() : null;
    if (cursor && (!cursor.exists || cursor.get('uid') !== uid || cursor.get('competence') !== input.competence
      || cursor.get('workspaceId') !== actor.workspace_id)) throw fail('DP_PAYROLL_OWNER_CURSOR_INVALID', 'Atualize a lista de comprovantes.');
    let query = deps.hrDb.collection('dp_payrollReceipts').where('workspaceId', '==', actor.workspace_id)
      .where('uid', '==', uid).where('competence', '==', input.competence)
      .orderBy('__name__').limit(21);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    return { items: page.docs.slice(0, 20).filter(isOwnedReceipt).map((doc) => ({ cycleId: doc.get('cycleId'),
      receiptStatus: doc.get('status'), paymentAvailable: Boolean(doc.get('paymentRequestId')),
      previousPaymentAvailable: Boolean(doc.get('previousFinancialIntentId')) })),
    nextCursor: page.size > 20 ? page.docs[19].id : null };
  }
  const receipt = await deps.hrDb.collection('dp_payrollReceipts').doc(receiptId(input.cycleId!, uid)).get();
  if (!receipt.exists || receipt.get('cycleId') !== input.cycleId || receipt.get('competence') !== input.competence)
    return { status: 'not_available' as const };
  if (receipt.get('workspaceId') !== actor.workspace_id || receipt.get('employeeId') !== employeeId
    || !Array.isArray(receipt.get('subjectKeys'))
    || !(receipt.get('subjectKeys') as string[]).includes(`main.users:${uid}`)
    || !(receipt.get('subjectKeys') as string[]).includes(`hr.employees:${employeeId}`))
    throw fail('DP_PAYROLL_OWNER_SOURCE_INVALID', 'Fonte do comprovante não corresponde ao titular.');
  let expenseId: string, requestId: string, sourceHash: string;
  if (input.source === 'previous') {
    const intentId = String(receipt.get('previousFinancialIntentId') ?? '');
    const intent = intentId ? await deps.hrDb.collection('dp_payrollFinanceHandoffs').doc(intentId).get() : null;
    if (!intent?.exists || intent.get('workspaceId') !== actor.workspace_id || intent.get('uid') !== uid
      || intent.get('employeeId') !== employeeId || intent.get('cycleId') !== receipt.get('cycleId'))
      return { status: 'not_available' as const };
    expenseId = String(intent.get('expenseId') ?? '');
    requestId = String(intent.get('paymentRequestId') ?? '');
    sourceHash = String(intent.get('receiptHash') ?? '');
  } else {
    expenseId = String(receipt.get('expenseId') ?? '');
    requestId = String(receipt.get('paymentRequestId') ?? '');
    sourceHash = String(receipt.get('receiptHash') ?? '');
  }
  if (!expenseId || !requestId || !/^[a-f0-9]{64}$/.test(sourceHash)) return { status: 'not_available' as const };
  const [expense, request] = await Promise.all([
    deps.financialDb.collection('expenses').doc(expenseId).get(),
    deps.financialDb.collection('bankPaymentRequests').doc(requestId).get(),
  ]);
  if (!expense.exists || !request.exists || expense.get('workspaceId') !== actor.workspace_id
    || expense.get('employeeId') !== employeeId || expense.get('employeeUserId') !== uid
    || expense.get('payrollCycleId') !== receipt.get('cycleId') || expense.get('payrollReceiptHash') !== sourceHash
    || expense.get('paymentRequestId') !== requestId || expense.get('provisionType') !== 'actual'
    || expense.get('payrollEarningType') !== 'salary' || request.get('workspaceId') !== actor.workspace_id
    || request.get('sourceType') !== 'salary' || request.get('sourceId') !== expenseId
    || request.get('expenseId') !== expenseId || request.get('beneficiaryReference.sourceType') !== 'employee'
    || request.get('beneficiaryReference.sourceId') !== employeeId
    || Math.round(Number(request.get('amount')) * 100) !== Math.round(Number(expense.get('totalValue')) * 100)) {
    throw fail('DP_PAYROLL_OWNER_PROOF_MISMATCH', 'Comprovante não corresponde à ordem deste titular.');
  }
  const status = String(request.get('status') ?? 'unknown');
  const proofPath = `financial/payment-proofs/${request.id}/comprovante-pagamento.pdf`;
  const proofHash = String(request.get('proofSha256') ?? '');
  const proofGeneration = String(request.get('proofGeneration') ?? '');
  const proofAvailable = status === 'paid' && expense.get('status') === 'paid'
    && request.get('proofStoragePath') === proofPath && expense.get('paymentProofStoragePath') === proofPath
    && /^[a-f0-9]{64}$/.test(proofHash) && /^[1-9][0-9]*$/.test(proofGeneration)
    && expense.get('paymentProofSha256') === proofHash && String(expense.get('paymentProofGeneration') ?? '') === proofGeneration;
  if (input.view === 'status') return { status, amount: request.get('amount'),
    scheduledFor: request.get('scheduledFor') ?? null, paidAt: ownerPayrollPaidAt(status, request.get('paidAt')),
    proofAvailable };
  if (!proofAvailable) {
    throw fail('DP_PAYROLL_OWNER_PROOF_NOT_PAID', 'Comprovante ainda não disponível.', 'NOT_FOUND');
  }
  const { bytes, generation } = await deps.readProof(proofPath, proofGeneration);
  if (generation !== proofGeneration || createHash('sha256').update(bytes).digest('hex') !== proofHash)
    throw fail('DP_PAYROLL_OWNER_PROOF_INVALID', 'Comprovante armazenado mudou.', 'CONFLICT');
  if (bytes.length < 5 || bytes.length > 20 * 1024 * 1024 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-')
    throw fail('DP_PAYROLL_OWNER_PROOF_INVALID', 'Comprovante armazenado inválido.', 'CONFLICT');
  return { status: 'paid' as const, bytes, filename: `comprovante-salario-${input.competence}.pdf` };
}
