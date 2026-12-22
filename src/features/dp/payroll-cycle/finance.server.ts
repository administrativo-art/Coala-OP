import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { readEmploymentHeadVersionForSystem } from '@/features/dp/employment-reference/service.server';
import type { reconcileExpenseProvisionOnServer } from '@/features/financial/expense-provision-reconciliation.server';
import { payrollExpenseDocumentId, payrollExpenseIdentityKey, payrollSalaryProvisionSeriesKey } from '@/features/financial/lib/payroll-provisions';
import type { authorizePaymentRequest, createPaymentRequest, submitPaymentRequest } from '@/features/financial/payment-requests/service.server';
import { assertSalaryPaymentTarget } from '@/features/financial/payment-requests/salary-payment';
import { assertCurrentPayrollTeam, isCurrentPayrollTeam, type PayrollClosurePart } from './launch-team.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { financialDbAdmin } from '@/lib/firebase-financial-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { isInterConfigured } from '@/lib/integrations/inter/config.server';
import { AppError } from '@/lib/observability/app-error';
import { WORKSPACE_ID } from '@/lib/workspace';

import { payrollFinanceHandoffSchema, payrollFinancePreviewSchema, payrollFinanceReleaseSchema, payrollFinanceStatusSchema, payrollFinanceSummarySchema, type RegionalPayrollCycle } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { payrollSemanticHash } from './semantic-hash';
import { payrollPaymentDeadline } from './payment-deadline';
import { currentPayrollPreview } from './preview-head.server';
import { ownerPayrollPaidAt } from './owner-payment-date';
import { trackingPhase, trackingTimeline, type TrackingInput } from './payroll-tracking';
import { summarizeCases, summarizePreviews, type SummaryCase } from './payroll-summary';
import { sealedPayrollAntecedent } from './delivery.server';
import { matchesPayrollExpense, matchesPayrollOrder, type CurrentPayrollFinanceChain } from './finance-operation';
import { assertNoPriorPayrollEffect, payrollMaterialTreatment } from './rectification-effects.server';

const hash = payrollSemanticHash;
const fail = (code: string, safeMessage: string, kind: 'CONFLICT' | 'AUTHORIZATION' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage });
const receiptId = (cycleId: string, uid: string) => hash([cycleId, uid]);
const handoffId = (cycleId: string, uid: string, versionId: string) => hash([cycleId, uid, versionId]);
type Dependencies = { mainDb: Firestore; hrDb: Firestore; financialDb: Firestore; now: () => Date;
  reconcile: typeof reconcileExpenseProvisionOnServer; createOrder: typeof createPaymentRequest;
  authorize: typeof authorizePaymentRequest; submit: typeof submitPaymentRequest; interConfigured: () => boolean };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, financialDb: financialDbAdmin,
  now: () => new Date(),
  reconcile: async (...args) => { assertPayrollExternalProvider('financial'); return (await import('@/features/financial/expense-provision-reconciliation.server')).reconcileExpenseProvisionOnServer(...args); },
  createOrder: async (...args) => { assertPayrollExternalProvider('financial'); return (await import('@/features/financial/payment-requests/service.server')).createPaymentRequest(...args); },
  authorize: async (...args) => { assertPayrollExternalProvider('financial'); return (await import('@/features/financial/payment-requests/service.server')).authorizePaymentRequest(...args); },
  submit: async (...args) => { assertPayrollExternalProvider('financial'); return (await import('@/features/financial/payment-requests/service.server')).submitPaymentRequest(...args); },
  interConfigured: isInterConfigured };

function canonicalProvision(row: Record<string, unknown>, workspaceId: string, uid: string, employeeId: string,
  competence: string, employerCnpj: string, employerUnitId: string) {
  const alias = String(row.employeeId ?? '');
  return row.workspaceId === workspaceId && row.provisionType === 'forecast' && row.status === 'provisioned'
    && row.payrollEarningType === 'salary' && (alias === uid || alias === employeeId)
    && row.provisionSeriesKey === payrollSalaryProvisionSeriesKey(alias)
    && row.provisionCompetence === competence
    && (!row.payrollIdentityKey || row.payrollIdentityKey === payrollExpenseIdentityKey(alias, competence, 'salary'))
    && (!row.employeeUserId || row.employeeUserId === uid)
    && (!row.employerCnpj || String(row.employerCnpj).replace(/\D/g, '') === employerCnpj)
    && (!row.employerUnitId || row.employerUnitId === employerUnitId)
    && Number.isFinite(row.totalValue) && Number(row.totalValue) >= 0
    && typeof row.description === 'string' && row.description.trim().length > 0 && row.description.length <= 140
    && typeof row.resultCenter === 'string' && row.resultCenter.length > 0
    && (typeof row.accountId === 'string' && row.accountId.length > 0
      || typeof row.accountPlan === 'string' && row.accountPlan.length > 0)
    && row.plannedPaymentMethodType === 'pix'
    && (!row.beneficiaryReference || typeof row.beneficiaryReference === 'object'
      && (row.beneficiaryReference as { sourceType?: unknown; sourceId?: unknown }).sourceType === 'employee'
      && (row.beneficiaryReference as { sourceId?: unknown }).sourceId === employeeId)
    && !row.paymentRequestId && !row.linkedBankTransactionId && !row.deletedAt;
}

function belemToday(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Belem', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function holidayDate(value: unknown) {
  if (typeof value === 'string') return value.slice(0, 10);
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function')
    return (value.toDate() as Date).toISOString().slice(0, 10);
  return null;
}

/** 5º dia útil do mês seguinte, com os feriados dos calendários das escalas das unidades da regional. */
export async function regionalPaymentDeadline(db: Firestore, cycle: Pick<RegionalPayrollCycle, 'competence' | 'unitIds'>) {
  const year = Number(cycle.competence.slice(0, 4)) + (cycle.competence.endsWith('-12') ? 1 : 0);
  const calendarIds = new Set<string>();
  let withoutCalendar = false;
  for (let index = 0; index < cycle.unitIds.length; index += 30) {
    const schedules = await db.collection('dp_schedules').where('year', '==', year)
      .where('unitId', 'in', cycle.unitIds.slice(index, index + 30)).select('calendarId').get();
    for (const schedule of schedules.docs) { const id = schedule.get('calendarId'); if (typeof id === 'string' && id) calendarIds.add(id); else withoutCalendar = true; }
  }
  const snapshots = await Promise.all([...calendarIds]
    .map((id) => db.collection('dp_calendars').doc(id).collection('holidays').limit(400).get()));
  // Ponto facultativo não é feriado. Sem calendário, só os domingos ficam de fora (resultado mais cedo, seguro).
  // Calendários não se somam: com mais de um, vale o menor prazo, para o feriado de um não atrasar o outro.
  const deadlines = snapshots.map((snapshot) => payrollPaymentDeadline(cycle.competence, snapshot.docs
    .filter((doc) => doc.get('type') !== 'optional').map((doc) => holidayDate(doc.get('date')))
    .filter((date): date is string => Boolean(date))));
  // Escala sem calendário também concorre, sem feriados: o prazo nunca sai depois do dela.
  if (withoutCalendar || !deadlines.length) deadlines.push(payrollPaymentDeadline(cycle.competence));
  return deadlines.sort()[0];
}

async function salaryProvision(deps: Dependencies, cycle: RegionalPayrollCycle, uid: string, employeeId: string,
  employerCnpj: string, employerUnitId: string, expenseId: string, existingActual: FirebaseFirestore.DocumentSnapshot) {
  const aliases = [...new Set([uid, employeeId])], series = aliases.map(payrollSalaryProvisionSeriesKey);
  const [byEmployee, ...bySeries] = await Promise.all([
    deps.financialDb.collection('expenses').where('workspaceId', '==', cycle.workspaceId)
      .where('employeeId', 'in', aliases).where('provisionCompetence', '==', cycle.competence)
      .where('payrollEarningType', '==', 'salary').limit(11).get(),
    ...series.map((key) => deps.financialDb.collection('expenses').where('provisionSeriesKey', '==', key)
      .where('provisionCompetence', '==', cycle.competence).limit(11).get()),
  ]);
  if ([byEmployee, ...bySeries].some((result) => result.size >= 11))
    throw fail('DP_PAYROLL_FINANCE_PROVISION_LIMIT', 'Há lançamentos demais para conferir esta pessoa.');
  const all = new Map([byEmployee, ...bySeries].flatMap((result) => result.docs.map((doc) => [doc.id, doc])));
  const relevant = [...all.values()].filter((doc) => doc.get('provisionType') === 'forecast'
    && !doc.get('deletedAt') && (aliases.includes(String(doc.get('employeeId') ?? ''))
      || series.includes(String(doc.get('provisionSeriesKey') ?? ''))));
  const candidates = relevant.filter((doc) => doc.get('status') === 'provisioned'
    || existingActual.exists && doc.get('status') === 'reconciled' && doc.get('replacedByExpenseId') === expenseId);
  if (relevant.length !== 1 || candidates.length !== 1
    || !canonicalProvision({ id: candidates[0].id, ...candidates[0].data(), status: 'provisioned' },
      cycle.workspaceId, uid, employeeId, cycle.competence, employerCnpj, employerUnitId))
    throw fail('DP_PAYROLL_FINANCE_PROVISION_UNPROVEN', 'Provisão salarial única e completa não comprovada; confira o cadastro financeiro.');
  const alias = String(candidates[0].get('employeeId'));
  const [asUser, asEmployee] = await Promise.all([
    deps.mainDb.collection('users').doc(alias).get(), deps.hrDb.collection('employees').doc(alias).get(),
  ]);
  if (asUser.exists && (asUser.id !== uid || asUser.get('hrEmployeeId') !== employeeId)
    || asEmployee.exists && (asEmployee.id !== employeeId || asEmployee.get('auth_uid') !== uid))
    throw fail('DP_PAYROLL_FINANCE_ALIAS_COLLISION', 'ID legado da provisão colide com outra pessoa; resolva no Financeiro.');
  return { id: candidates[0].id, row: { ...candidates[0].data(), id: candidates[0].id } as Record<string, unknown>,
    seriesKey: String(candidates[0].get('provisionSeriesKey')), alias };
}

async function scope(actor: ServerUserContext, cycleId: string, permission: 'view' | 'handoffFinance', deps: Dependencies) {
  assertPayrollCyclePermission(actor, permission);
  if (actor.workspace_id !== WORKSPACE_ID) throw fail('DP_PAYROLL_FINANCE_WORKSPACE', 'Folha fora do workspace financeiro.', 'AUTHORIZATION');
  const ref = deps.hrDb.collection('dp_payrollCycles').doc(cycleId), snap = await ref.get();
  const cycle = snap.data() as RegionalPayrollCycle & { approvedStatementVersionId?: string; approvedStatementHash?: string;
    latestReceiptVersionId?: string } | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  const closureRef = competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence);
  const closure = await closureRef.get();
  const stale = !await isCurrentPayrollTeam(deps.hrDb, cycle, undefined, closure);
  if (permission === 'handoffFinance' && stale)
    throw fail('DP_PAYROLL_CLOSURE_STALE', 'O fechamento mudou.');
  return { cycle, ref, closureRef, stale };
}

function expenseFields(provision: Record<string, unknown>, cycle: RegionalPayrollCycle, uid: string, employeeId: string,
  netCents: number, employerCnpj: string, employerUnitId: string, receipt: FirebaseFirestore.DocumentSnapshot,
  closureParts: PayrollClosurePart[]) {
  return { workspaceId: cycle.workspaceId, status: 'pending', provisionType: 'actual', payrollEarningType: 'salary',
    employeeId, employeeUserId: uid, payrollIdentityKey: payrollExpenseIdentityKey(employeeId, cycle.competence, 'salary'),
    provisionSeriesKey: String(provision.provisionSeriesKey), provisionCompetence: cycle.competence,
    competenceMonth: cycle.competence, totalValue: netCents / 100, netPayableValue: netCents / 100,
    description: String(provision.description).trim(), dueDate: provision.dueDate ?? null,
    competenceDate: provision.competenceDate ?? null, resultCenter: provision.resultCenter,
    accountId: provision.accountId ?? null, accountPlan: provision.accountPlan ?? null,
    accountPlanName: provision.accountPlanName ?? null, plannedPaymentMethodType: 'pix',
    plannedPaymentMethodLabel: provision.plannedPaymentMethodLabel ?? null,
    beneficiaryReference: { sourceType: 'employee', sourceId: employeeId },
    employerCnpj, employerUnitId, payrollCycleId: cycle.id, payrollReceiptId: receipt.id,
    payrollClosureParts: closureParts,
    payrollReceiptVersionId: receipt.get('versionId'), payrollReceiptHash: receipt.get('receiptHash'),
    payrollStatementVersionId: receipt.get('approvedStatementVersionId'),
    payrollStatementHash: receipt.get('approvedStatementHash'),
    payrollDerivedDocumentId: receipt.get('derivedDocumentId'), payrollDerivedHash: receipt.get('derivedHash'),
    sourceProvisionId: provision.id ?? null };
}

/** Narrow read for the handoff button; every POST identifier comes from this verified projection. */
export async function readPayrollFinancePreview(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollFinancePreviewSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await scope(actor, input.cycleId, 'handoffFinance', deps);
  const receiptRef = deps.hrDb.collection('dp_payrollReceipts').doc(receiptId(cycle.id, input.uid));
  const [receipt, user] = await Promise.all([receiptRef.get(), deps.mainDb.collection('users').doc(input.uid).get()]);
  const employeeId = String(receipt.get('employeeId') ?? '');
  if (!cycle.subjectKeys.includes(`main.users:${input.uid}`) || receipt.get('workspaceId') !== cycle.workspaceId
    || receipt.get('cycleId') !== cycle.id || receipt.get('uid') !== input.uid || receipt.get('status') !== 'approved'
    || !employeeId || user.get('hrEmployeeId') !== employeeId || receipt.get('approvedStatementHash') !== cycle.approvedStatementHash
    || receipt.get('approvedStatementVersionId') !== cycle.approvedStatementVersionId
    || receipt.get('previousFinancialIntentId') || receipt.get('previousPaymentRequestId')
    || !Number.isSafeInteger(receipt.get('netCents')) || receipt.get('netCents') <= 0)
    throw fail('DP_PAYROLL_FINANCE_PREVIEW_UNAVAILABLE', 'Recibo conferido atual indisponível ou exige tratamento financeiro.');
  const [employee, statement, artifact, binding] = await Promise.all([
    deps.hrDb.collection('employees').doc(employeeId).get(),
    deps.hrDb.collection('dp_payrollStatementVersions').doc(String(cycle.approvedStatementVersionId ?? '')).get(),
    deps.hrDb.collection('employeeDocuments').doc(String(receipt.get('derivedDocumentId') ?? '')).get(),
    deps.hrDb.collection('dp_payrollIdentityBindings').doc(String(receipt.get('bindingId') ?? '')).get(),
  ]);
  const head = await readEmploymentHeadVersionForSystem({ workspaceId: cycle.workspaceId, userId: input.uid, database: deps.mainDb });
  const employerCnpj = String(binding.get('employerCnpj') ?? ''), employerUnitId = String(binding.get('fiscalEmployerUnitId') ?? '');
  if (employee.get('auth_uid') !== input.uid || statement.get('status') !== 'approved'
    || statement.get('statementHash') !== cycle.approvedStatementHash
    || artifact.get('workspaceId') !== cycle.workspaceId || artifact.get('status') !== 'stored'
    || artifact.get('accessPolicyId') !== 'ADMIN_ONLY' || artifact.get('contentHash') !== receipt.get('derivedHash')
    || artifact.get('payrollReceiptVersionId') !== receipt.get('versionId')
    || binding.get('uid') !== input.uid || binding.get('employeeId') !== employeeId
    || binding.get('version') !== receipt.get('bindingVersion')
    || head?.historyId !== binding.get('employmentHistoryId') || head?.revision !== binding.get('employmentRevision')
    || !/^\d{14}$/.test(employerCnpj) || !employerUnitId)
    throw fail('DP_PAYROLL_FINANCE_PREVIEW_STALE', 'Vínculo fiscal, arquivo ou extrato mudou.');
  const expenseId = payrollExpenseDocumentId(employeeId, cycle.competence, 'salary');
  const existingActual = await deps.financialDb.collection('expenses').doc(expenseId).get();
  if (existingActual.exists && (existingActual.get('payrollReceiptId') !== receipt.id
    || existingActual.get('payrollReceiptVersionId') !== receipt.get('versionId')
    || existingActual.get('payrollReceiptHash') !== receipt.get('receiptHash')))
    throw fail('DP_PAYROLL_FINANCE_ACTUAL_CONFLICT', 'Já existe despesa salarial de outra fonte.');
  const provision = await salaryProvision(deps, cycle, input.uid, employeeId,
    employerCnpj, employerUnitId, expenseId, existingActual);
  const intentRef = deps.hrDb.collection('dp_payrollFinanceHandoffs').doc(handoffId(cycle.id, input.uid, String(receipt.get('versionId'))));
  const intent = await intentRef.get();
  if (intent.exists && (intent.get('workspaceId') !== cycle.workspaceId || intent.get('receiptId') !== receipt.id
    || intent.get('receiptHash') !== receipt.get('receiptHash') || intent.get('provisionId') !== provision.id))
    throw fail('DP_PAYROLL_FINANCE_INTENT_CONFLICT', 'Encaminhamento anterior usa outra fonte.');
  const paymentDeadline = await regionalPaymentDeadline(deps.mainDb, cycle);
  // Folha fechada depois do prazo: a data passa a ser hoje e o atraso fica explícito.
  const paymentLate = paymentDeadline < belemToday(deps.now());
  const suggestedScheduledFor = paymentLate ? belemToday(deps.now()) : paymentDeadline;
  return { status: intent.exists ? 'pending_or_ordered' : 'eligible', cycleId: cycle.id, uid: input.uid,
    employeeId, receiptId: receipt.id, receiptVersionId: receipt.get('versionId'),
    receiptHash: receipt.get('receiptHash'), approvedStatementHash: cycle.approvedStatementHash,
    netCents: receipt.get('netCents'), provision: { id: provision.id, description: provision.row.description,
      dueDate: provision.row.dueDate ?? null, resultCenter: provision.row.resultCenter,
      accountPlanName: provision.row.accountPlanName ?? null, employerCnpj,
      identitySource: provision.alias === input.uid ? 'main.users' : 'hr.employees' },
    suggestedScheduledFor, paymentDeadline, paymentLate, dateSource: paymentLate ? 'payment_late_today' : 'payment_deadline',
    dateConfirmationRequired: true,
    expectedCycleRevision: intent.exists ? intent.get('expectedCycleRevision') : cycle.revision,
    pendingHandoff: intent.exists ? { handoffId: intent.id, status: intent.get('status'),
      operationId: intent.get('operationId'), expectedCycleRevision: intent.get('expectedCycleRevision'),
      scheduledFor: intent.get('scheduledFor'), initiatedBy: intent.get('createdBy') } : null };
}

/** HR intent -> financial actual -> payment request -> HR completion; retries recover each partial stage. */
export async function handoffPayrollReceiptToFinance(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollFinanceHandoffSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, ref: cycleRef, closureRef } = await scope(actor, input.cycleId, 'handoffFinance', deps);
  if (input.scheduledFor < belemToday(deps.now()))
    throw fail('DP_PAYROLL_FINANCE_DATE_PAST', 'A data programada passou; confirme uma data atual ou futura antes de encaminhar.');
  if (!cycle.subjectKeys.includes(`main.users:${input.uid}`) || !cycle.approvedStatementVersionId
    || cycle.approvedStatementHash !== input.approvedStatementHash) throw fail('DP_PAYROLL_FINANCE_SOURCE_STALE', 'Extrato ou titular mudou.');
  const ownerRef = deps.hrDb.collection('dp_payrollReceipts').doc(receiptId(cycle.id, input.uid));
  const intentRef = deps.hrDb.collection('dp_payrollFinanceHandoffs').doc(handoffId(cycle.id, input.uid, input.receiptVersionId));
  // A data é o 5º dia útil da regional. Uma tentativa repetida com a data já gravada segue sem recalcular.
  const [paymentDeadline, priorIntent] = await Promise.all([regionalPaymentDeadline(deps.mainDb, cycle), intentRef.get()]);
  const allowedDate = paymentDeadline < belemToday(deps.now()) ? belemToday(deps.now()) : paymentDeadline;
  if (input.scheduledFor !== allowedDate && !(priorIntent.exists && priorIntent.get('scheduledFor') === input.scheduledFor))
    throw fail('DP_PAYROLL_FINANCE_DATE_DEADLINE', `A data do pagamento é o 5º dia útil da regional (${paymentDeadline}), ou hoje se o prazo já passou.`);
  const [receipt, user, employee, approvedStatement] = await Promise.all([
    ownerRef.get(), deps.mainDb.collection('users').doc(input.uid).get(),
    deps.hrDb.collection('employees').doc(input.employeeId).get(),
    deps.hrDb.collection('dp_payrollStatementVersions').doc(cycle.approvedStatementVersionId).get(),
  ]);
  if (!receipt.exists || receipt.get('workspaceId') !== cycle.workspaceId || receipt.get('status') !== 'approved'
    || receipt.get('cycleId') !== cycle.id || receipt.get('uid') !== input.uid || receipt.get('competence') !== cycle.competence
    || receipt.get('versionId') !== input.receiptVersionId || receipt.get('receiptHash') !== input.receiptHash
    || receipt.get('approvedStatementHash') !== input.approvedStatementHash
    || receipt.get('approvedStatementVersionId') !== cycle.approvedStatementVersionId
    || receipt.get('employeeId') !== input.employeeId || receipt.get('previousFinancialIntentId')
    || receipt.get('previousPaymentRequestId') || !Number.isSafeInteger(receipt.get('netCents')) || receipt.get('netCents') <= 0
    || !user.exists || user.get('hrEmployeeId') !== input.employeeId || user.get('workspaceId') && user.get('workspaceId') !== cycle.workspaceId
    || !employee.exists || employee.get('auth_uid') !== input.uid || employee.get('workspaceId') && employee.get('workspaceId') !== cycle.workspaceId
    || approvedStatement.get('workspaceId') !== cycle.workspaceId || approvedStatement.get('cycleId') !== cycle.id
    || approvedStatement.get('status') !== 'approved' || approvedStatement.get('statementHash') !== input.approvedStatementHash)
    throw fail('DP_PAYROLL_FINANCE_SOURCE_STALE', 'Recibo conferido, identidade ou extrato não corresponde à fonte vigente.');
  const artifact = await deps.hrDb.collection('employeeDocuments').doc(String(receipt.get('derivedDocumentId') ?? '')).get();
  if (artifact.get('status') !== 'stored' || artifact.get('accessPolicyId') !== 'ADMIN_ONLY'
    || artifact.get('workspaceId') !== cycle.workspaceId || artifact.get('payrollCycleId') !== cycle.id
    || artifact.get('contentHash') !== receipt.get('derivedHash') || artifact.get('payrollReceiptVersionId') !== input.receiptVersionId)
    throw fail('DP_PAYROLL_FINANCE_DOCUMENT_STALE', 'Derivado individual do recibo não está íntegro.');
  const binding = await deps.hrDb.collection('dp_payrollIdentityBindings').doc(String(receipt.get('bindingId') ?? '')).get();
  const head = await readEmploymentHeadVersionForSystem({ workspaceId: cycle.workspaceId, userId: input.uid, database: deps.mainDb });
  const employerCnpj = String(binding.get('employerCnpj') ?? ''), employerUnitId = String(binding.get('fiscalEmployerUnitId') ?? '');
  if (binding.get('workspaceId') !== cycle.workspaceId || binding.get('competence') !== cycle.competence
    || binding.get('uid') !== input.uid || binding.get('employeeId') !== input.employeeId
    || binding.get('version') !== receipt.get('bindingVersion') || head?.historyId !== binding.get('employmentHistoryId')
    || head?.revision !== binding.get('employmentRevision') || !/^\d{14}$/.test(employerCnpj) || !employerUnitId)
    throw fail('DP_PAYROLL_FINANCE_EMPLOYER_STALE', 'Vínculo fiscal ou contábil mudou.');
  const expenseId = payrollExpenseDocumentId(input.employeeId, cycle.competence, 'salary');
  const existingActual = await deps.financialDb.collection('expenses').doc(expenseId).get();
  if (existingActual.exists && (existingActual.get('workspaceId') !== cycle.workspaceId
    || existingActual.get('payrollReceiptId') !== ownerRef.id
    || existingActual.get('payrollReceiptVersionId') !== input.receiptVersionId
    || existingActual.get('payrollReceiptHash') !== input.receiptHash
    || existingActual.get('sourceProvisionId') !== input.provisionId
    || existingActual.get('employeeId') !== input.employeeId
    || existingActual.get('provisionType') !== 'actual'
    || existingActual.get('payrollEarningType') !== 'salary')) {
    throw fail('DP_PAYROLL_FINANCE_ACTUAL_CONFLICT', 'Já há despesa salarial diferente para a pessoa e competência.');
  }
  const resolvedProvision = await salaryProvision(deps, cycle, input.uid, input.employeeId,
    employerCnpj, employerUnitId, expenseId, existingActual);
  if (resolvedProvision.id !== input.provisionId)
    throw fail('DP_PAYROLL_FINANCE_PROVISION_CHANGED', 'Provisão da prévia mudou. Atualize antes de encaminhar.');
  const { row: provision, seriesKey } = resolvedProvision;
  const amount = Number(receipt.get('netCents')) / 100;
  const closureParts = (await assertCurrentPayrollTeam(deps.hrDb, cycle)).partsByUid.get(input.uid);
  if (!closureParts) throw fail('DP_PAYROLL_FINANCE_SOURCE_STALE', 'Partes congeladas do ponto mudaram antes do encaminhamento.');
  const operationHash = hash({ input, expenseId, provisionId: input.provisionId,
    netCents: receipt.get('netCents'), derivedHash: receipt.get('derivedHash') });
  const operation = { handoffId: intentRef.id, operationId: input.operationId, operationHash };
  const actual = { ...expenseFields(provision, cycle, input.uid, input.employeeId, Number(receipt.get('netCents')),
    employerCnpj, employerUnitId, receipt, closureParts), payrollFinanceOperation: operation };
  const { workspaceId, provisionType, payrollEarningType, employeeId, employeeUserId, payrollIdentityKey, provisionSeriesKey,
    provisionCompetence, totalValue, employerUnitId: fiscalUnit, payrollCycleId, payrollReceiptId, payrollReceiptVersionId,
    payrollReceiptHash, payrollStatementVersionId, payrollStatementHash, payrollDerivedDocumentId, payrollDerivedHash,
    payrollClosureParts, sourceProvisionId } = actual;
  const chain: CurrentPayrollFinanceChain = { expenseId, operation, amount, scheduledFor: input.scheduledFor,
    source: { workspaceId, provisionType, payrollEarningType, employeeId, employeeUserId, payrollIdentityKey,
      provisionSeriesKey, provisionCompetence, totalValue, employerCnpj, employerUnitId: fiscalUnit, payrollCycleId,
      payrollReceiptId, payrollReceiptVersionId, payrollReceiptHash, payrollStatementVersionId, payrollStatementHash,
      payrollDerivedDocumentId, payrollDerivedHash, payrollClosureParts, sourceProvisionId, reconciledProvisionId: input.provisionId } };
  const expectedIntent = { id: intentRef.id, workspaceId, cycleId: cycle.id, competence: cycle.competence, uid: input.uid, employeeId,
    operationId: input.operationId, operationHash, receiptId: ownerRef.id, receiptVersionId: input.receiptVersionId,
    receiptHash: input.receiptHash, statementHash: input.approvedStatementHash, derivedHash: payrollDerivedHash, netCents: receipt.get('netCents'),
    provisionId: input.provisionId, expenseId, scheduledFor: input.scheduledFor, scheduledForConfirmed: true,
    expectedCycleRevision: input.expectedCycleRevision };
  const conflict = () => fail('DP_PAYROLL_FINANCE_HANDOFF_CONFLICT', 'O encaminhamento financeiro não corresponde à operação aprovada.');
  const preparedRef = deps.hrDb.collection('dp_payrollFinanceHandoffEvents').doc(`${intentRef.id}_prepared`);
  const orderAudit = preparedRef.parent.doc(`${intentRef.id}_order`);
  const matchesIntent = (current: FirebaseFirestore.DocumentSnapshot) =>
    current.exists && Object.entries(expectedIntent).every(([key, value]) => current.get(key) === value)
    && ['prepared', 'expense_ready', 'order_created'].includes(current.get('status'));
  const pinned = [approvedStatement, artifact, binding, employee];
  const receiptFields = ['workspaceId', 'cycleId', 'competence', 'uid', 'employeeId', 'status', 'receiptHash', 'versionId',
    'bindingId', 'bindingVersion', 'derivedDocumentId', 'derivedHash', 'netCents', 'approvedStatementVersionId',
    'approvedStatementHash', 'supersedesReceipt', 'previousFinancialIntentId', 'previousPaymentRequestId'];
  function currentReceipt(fresh: FirebaseFirestore.DocumentSnapshot) {
    return receiptFields.every((key) => hash(fresh.get(key)) === hash(receipt.get(key)));
  }
  async function currentSource(tx: FirebaseFirestore.Transaction, freshCycle: FirebaseFirestore.DocumentSnapshot,
    freshReceipt: FirebaseFirestore.DocumentSnapshot, closure?: FirebaseFirestore.DocumentSnapshot) {
    const launch = await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx, closure);
    const [hrSources, currentUser, employment] = await Promise.all([tx.getAll(...pinned.map((doc) => doc.ref)),
      user.ref.get(), readEmploymentHeadVersionForSystem({ workspaceId, userId: input.uid, database: deps.mainDb })]);
    return freshCycle.get('approvedStatementHash') === input.approvedStatementHash
      && freshCycle.get('approvedStatementVersionId') === approvedStatement.id && currentReceipt(freshReceipt)
      && currentUser.get('hrEmployeeId') === employeeId && (!currentUser.get('workspaceId') || currentUser.get('workspaceId') === workspaceId)
      && employment?.historyId === head?.historyId && employment?.revision === head?.revision
      && hrSources.every((doc, index) => doc.updateTime?.isEqual(pinned[index].updateTime!))
      && hash(launch.partsByUid.get(input.uid)) === hash(closureParts);
  }
  async function verifyAntecedent(tx: FirebaseFirestore.Transaction, freshCycle: FirebaseFirestore.DocumentSnapshot,
    freshReceipt: FirebaseFirestore.DocumentSnapshot, currentChain?: CurrentPayrollFinanceChain) {
    const predecessor = freshReceipt.get('supersedesReceipt');
    const sealed = await sealedPayrollAntecedent(deps.hrDb, tx, freshCycle, input.uid);
    if (sealed || predecessor) {
      const priorCycle = sealed?.cycleId ?? predecessor.cycleId;
      if (typeof priorCycle !== 'string' || !/^[a-f0-9]{64}$/.test(priorCycle)) throw payrollMaterialTreatment();
      const priorId = receiptId(priorCycle, input.uid);
      const original = await tx.get(deps.hrDb.collection('dp_payrollReceipts').doc(priorId));
      if (predecessor && (predecessor.id !== priorId || predecessor.cycleId !== priorCycle
        || original.get('receiptHash') !== predecessor.receiptHash || original.get('versionId') !== predecessor.versionId
        || original.get('employeeId') !== input.employeeId || original.get('status') !== 'approved')) throw payrollMaterialTreatment();
      const historicalCycle = sealed ? null : await tx.get(deps.hrDb.collection('dp_payrollCycles').doc(priorCycle));
      if (historicalCycle && (historicalCycle.get('workspaceId') !== workspaceId || historicalCycle.get('competence') !== cycle.competence
        || historicalCycle.get('id') !== priorCycle || !Array.isArray(historicalCycle.get('subjectKeys')) || !historicalCycle.get('subjectKeys').includes(`main.users:${input.uid}`)
        || historicalCycle.get('closureVersion') >= cycle.closureVersion)) throw payrollMaterialTreatment();
      const { preview } = await currentPayrollPreview(deps.hrDb, workspaceId, cycle.competence, input.uid, tx);
      if (preview.exists && preview.get('cycleId') !== cycle.id && preview.get('receiptId') !== priorId) throw payrollMaterialTreatment();
      await assertNoPriorPayrollEffect(deps.hrDb, tx, { workspaceId, competence: cycle.competence, uid: input.uid, employeeId,
        cycleId: priorCycle, closureVersion: sealed?.closureVersion ?? historicalCycle?.get('closureVersion') },
      { previewId: preview.get('receiptId') === priorId ? preview.id : undefined, financialDb: deps.financialDb,
        currentChain });
    }
  }
  const readOrder = async (requestId: unknown) => {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(requestId)) throw conflict();
    const doc = await deps.financialDb.collection('bankPaymentRequests').doc(requestId).get();
    if (!matchesPayrollOrder(doc, chain)) throw fail('DP_PAYROLL_FINANCE_ORDER_INCONSISTENT', 'A ordem existente diverge da fonte aprovada.');
    return { id: doc.id, status: String(doc.get('status')) };
  };
  const assertCanonicalOrder = async (expense: FirebaseFirestore.DocumentSnapshot) => {
    const orders = await deps.financialDb.collection('bankPaymentRequests')
      // Discover the exact canonical origin, including malformed legacy rows
      // without workspaceId. They must conflict rather than permit a duplicate.
      .where('sourceType', '==', 'salary').where('sourceId', '==', expenseId).limit(2).get();
    const linked = expense.get('paymentRequestId');
    if (orders.size > 1 || linked != null && (typeof linked !== 'string' || orders.docs[0]?.id !== linked))
      throw fail('DP_PAYROLL_FINANCE_ORDER_INCONSISTENT', 'A origem salarial possui ordem ambígua ou incompatível.');
    const order = orders.docs[0];
    if (order && (!matchesPayrollOrder(order, chain) || !matchesPayrollExpense(expense, chain)
      || order.get('paymentRail') != null && order.get('paymentRail') !== 'pix'))
      throw fail('DP_PAYROLL_FINANCE_ORDER_INCONSISTENT', 'A ordem existente diverge da fonte aprovada.');
  };
  const requestInput = { sourceType: 'salary' as const, sourceId: expenseId, expenseId,
    beneficiaryReference: { sourceType: 'employee' as const, sourceId: input.employeeId },
    amount, description: actual.description, scheduledFor: input.scheduledFor };
  assertSalaryPaymentTarget(requestInput, actual, { id: employee.id, authUid: employee.get('auth_uid') }, cycle.workspaceId);
  await assertCanonicalOrder(existingActual);
  const replay = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshReceipt, existing, closure, prepared, recordedOrder] = await Promise.all([
      tx.get(cycleRef), tx.get(ownerRef), tx.get(intentRef), tx.get(closureRef), tx.get(preparedRef), tx.get(orderAudit)]);
    if (!await currentSource(tx, freshCycle, freshReceipt, closure))
      throw fail('DP_PAYROLL_FINANCE_SOURCE_STALE', 'Fonte da folha mudou durante o encaminhamento.');
    if (existing.exists && (!matchesIntent(existing) || freshReceipt.get('financialIntentId') !== intentRef.id
      || prepared.get('action') !== 'prepared' || prepared.get('workspaceId') !== workspaceId
      || prepared.get('handoffId') !== intentRef.id || hash(prepared.get('subjectKeys')) !== hash(existing.get('subjectKeys'))
      || hash(prepared.get('actorKeys')) !== hash([`main.users:${existing.get('createdBy')}`]))) throw conflict();
    const finalId = existing.get('paymentRequestId');
    if (existing.get('status') === 'order_created') {
      if (!finalId || freshReceipt.get('expenseId') !== expenseId || freshReceipt.get('paymentRequestId') !== finalId
        || recordedOrder.get('action') !== 'order_created' || recordedOrder.get('workspaceId') !== workspaceId
        || recordedOrder.get('handoffId') !== intentRef.id || recordedOrder.get('paymentRequestId') !== finalId
        || hash(recordedOrder.get('subjectKeys')) !== hash(existing.get('subjectKeys'))) throw conflict();
    } else if (finalId || freshReceipt.get('expenseId') || freshReceipt.get('paymentRequestId') || recordedOrder.exists) throw conflict();
    const freshActual = await existingActual.ref.get();
    if (freshActual.exists) {
      const forecast = await deps.financialDb.collection('expenses').doc(input.provisionId).get();
      if (!existing.exists || !matchesPayrollExpense(freshActual, chain)
        || forecast.get('workspaceId') !== workspaceId || forecast.get('status') !== 'reconciled'
        || forecast.get('replacedByExpenseId') !== expenseId || forecast.get('provisionSeriesKey') !== seriesKey
        || !canonicalProvision({ ...forecast.data(), status: 'provisioned' }, workspaceId, input.uid,
          input.employeeId, cycle.competence, employerCnpj, employerUnitId)) throw conflict();
    } else if (finalId || existing.get('status') === 'expense_ready') throw conflict();
    await assertCanonicalOrder(freshActual);
    await verifyAntecedent(tx, freshCycle, freshReceipt, freshActual.exists ? { ...chain, paymentRequestId: finalId } : undefined);
    if (existing.exists) {
      const linked = freshActual.get('paymentRequestId');
      if (finalId && finalId !== linked) throw conflict();
      const existingOrder = linked != null ? await readOrder(linked) : null;
      if (existing.get('createdBy') !== actor.decoded.uid) {
        const resumeRef = deps.hrDb.collection('dp_payrollFinanceHandoffEvents')
          .doc(`${intentRef.id}_resume_${hash(actor.decoded.uid)}`);
        const priorResume = await tx.get(resumeRef);
        if (!priorResume.exists) tx.create(resumeRef, { workspaceId: cycle.workspaceId, handoffId: intentRef.id,
          action: 'resumed_by_other_dp', at: deps.now().toISOString(),
          subjectKeys: [`main.users:${input.uid}`, `hr.employees:${input.employeeId}`],
          actorKeys: [`main.users:${actor.decoded.uid}`] });
      }
      return finalId ? existingOrder : null;
    }
    if (prepared.exists || freshReceipt.get('financialIntentId') || freshReceipt.get('previousFinancialIntentId') || freshReceipt.get('paymentRequestId'))
      throw fail('DP_PAYROLL_FINANCE_HANDOFF_CONFLICT', 'Já há encaminhamento ou pagamento para este titular/competência.');
    if (freshCycle.get('revision') !== input.expectedCycleRevision)
      throw fail('DP_PAYROLL_FINANCE_CYCLE_REVISION', 'O ciclo mudou. Atualize a tela.');
    const at = deps.now().toISOString();
    tx.create(intentRef, { ...expectedIntent, subjectKeys: [`main.users:${input.uid}`, `hr.employees:${input.employeeId}`],
      actorKeys: [`main.users:${actor.decoded.uid}`], createdBy: actor.decoded.uid, status: 'prepared', createdAt: at, updatedAt: at });
    tx.update(ownerRef, { financialIntentId: intentRef.id, updatedAt: at });
    tx.create(preparedRef, {
      workspaceId: cycle.workspaceId, handoffId: intentRef.id, action: 'prepared', at,
      subjectKeys: [`main.users:${input.uid}`, `hr.employees:${input.employeeId}`], actorKeys: [`main.users:${actor.decoded.uid}`] });
    return null;
  });
  if (replay) return { handoffId: intentRef.id, expenseId, paymentRequestId: replay.id, paymentRequestStatus: replay.status, replayed: true };

  const beforeExpense = await existingActual.ref.get();
  await assertCanonicalOrder(beforeExpense);
  if (beforeExpense.exists && !matchesPayrollExpense(beforeExpense, chain)) throw conflict();
  if (!beforeExpense.exists) {
    const reconciliation = await deps.reconcile(expenseId, { uid: actor.decoded.uid }, {
      identity: { provisionSeriesKey: seriesKey, provisionCompetence: cycle.competence, provisionType: 'actual' },
      requiredProvisionId: input.provisionId, allowApprovedPayrollVariance: true,
      approvedPayrollIdentity: { employeeUid: input.uid, hrEmployeeId: input.employeeId },
      createIfMissing: actual, expensePatch: actual,
      assertRequiredProvisionAccess: (fresh) => {
        if (!canonicalProvision(fresh, workspaceId, input.uid, employeeId, cycle.competence, employerCnpj, employerUnitId)
          || fresh.provisionSeriesKey !== seriesKey || fresh.totalValue !== provision.totalValue) throw conflict();
      } });
    if (!('provisionId' in reconciliation) || reconciliation.provisionId !== input.provisionId
      || !['reconciled', 'already_reconciled'].includes(reconciliation.status)) {
      throw fail('DP_PAYROLL_FINANCE_RECONCILIATION_INCOMPLETE', 'A previsão não foi convertida de modo inequívoco.');
    }
  }
  const ready = await deps.hrDb.runTransaction(async (tx) => {
    const [freshReceipt, intent, freshCycle] = await Promise.all([tx.get(ownerRef), tx.get(intentRef), tx.get(cycleRef)]);
    if (!matchesIntent(intent) || freshReceipt.get('financialIntentId') !== intentRef.id) throw conflict();
    await assertCanonicalOrder(await existingActual.ref.get());
    let current = false;
    try { current = await currentSource(tx, freshCycle, freshReceipt); }
    catch (cause) {
      if (!(cause instanceof AppError) || cause.code !== 'DP_PAYROLL_CLOSURE_STALE') throw cause;
    }
    if (!current) {
      if (intent.get('status') !== 'order_created') tx.update(intentRef, { status: 'stale_after_expense', updatedAt: deps.now().toISOString() });
      return false;
    }
    await verifyAntecedent(tx, freshCycle, freshReceipt, { ...chain, paymentRequestId: intent.get('paymentRequestId') });
    if (intent.get('status') === 'prepared') tx.update(intentRef, { status: 'expense_ready', updatedAt: deps.now().toISOString() });
    return true;
  });
  if (!ready) throw fail('DP_PAYROLL_FINANCE_SOURCE_STALE', 'A fonte mudou após criar a despesa; tratamento financeiro necessário.');
  const actualAfter = await existingActual.ref.get();
  await assertCanonicalOrder(actualAfter);
  if (!matchesPayrollExpense(actualAfter, chain)) throw conflict();
  const priorRequestId = actualAfter.get('paymentRequestId');
  const submitted = priorRequestId != null ? await readOrder(priorRequestId)
    : await deps.createOrder(requestInput, { uid: actor.decoded.uid,
      email: typeof actor.userDoc?.email === 'string' ? actor.userDoc.email : null });
  const [order, linkedExpense] = await Promise.all([readOrder(submitted.id), existingActual.ref.get()]);
  if (!matchesPayrollExpense(linkedExpense, chain) || linkedExpense.get('paymentRequestId') !== order.id) throw conflict();
  if (order.status !== 'awaiting_financial_authorization' && order.status !== 'paid' && order.status !== 'scheduled'
    && order.status !== 'processing' && order.status !== 'awaiting_bank_approval') {
    throw fail('DP_PAYROLL_FINANCE_ORDER_STATE', 'A ordem salarial retornou estado incompatível.');
  }
  const finalized = await deps.hrDb.runTransaction(async (tx) => {
    const [freshReceipt, intent, freshCycle] = await Promise.all([tx.get(ownerRef), tx.get(intentRef), tx.get(cycleRef)]);
    if (intent.get('status') === 'order_created') {
      const audit = await tx.get(orderAudit);
      if (!matchesIntent(intent) || intent.get('paymentRequestId') !== order.id
        || freshReceipt.get('financialIntentId') !== intentRef.id || freshReceipt.get('paymentRequestId') !== order.id
        || audit.get('handoffId') !== intentRef.id || audit.get('paymentRequestId') !== order.id) throw conflict();
      return true;
    }
    if (!matchesIntent(intent) || freshReceipt.get('financialIntentId') !== intentRef.id) throw conflict();
    let current = false;
    try { current = await currentSource(tx, freshCycle, freshReceipt); }
    catch (cause) {
      if (!(cause instanceof AppError) || cause.code !== 'DP_PAYROLL_CLOSURE_STALE') throw cause;
    }
    if (!current) {
      tx.update(intentRef, { status: 'order_created_source_changed', paymentRequestId: order.id, updatedAt: deps.now().toISOString() });
      return false;
    }
    const at = deps.now().toISOString();
    tx.update(intentRef, { status: 'order_created', paymentRequestId: order.id, paymentRequestStatus: order.status,
      updatedAt: at });
    tx.update(ownerRef, { financialStatus: 'order_created', expenseId, paymentRequestId: order.id, updatedAt: at });
    tx.create(orderAudit, {
      workspaceId: cycle.workspaceId, handoffId: intentRef.id, action: 'order_created', at, paymentRequestId: order.id,
      subjectKeys: [`main.users:${input.uid}`, `hr.employees:${input.employeeId}`], actorKeys: [`main.users:${actor.decoded.uid}`] });
    return true;
  });
  if (!finalized) throw fail('DP_PAYROLL_FINANCE_SOURCE_STALE', 'A fonte mudou após criar a ordem; tratamento financeiro necessário.');
  return { handoffId: intentRef.id, expenseId, paymentRequestId: order.id, paymentRequestStatus: order.status };
}

/** Regional RH projection: no bank account, Pix key, balance or approval action. */
const SUMMARY_LIMIT = 300;
/**
 * Resumo do mês da regional (P9): contagem por fase do documento vigente, recusas com motivo e desfecho dos casos encerrados.
 * Duas consultas por igualdade no ciclo (sem índice composto), com teto de 300 documentos cada e uma contagem dos recibos,
 * só sob demanda. Quando algum teto é atingido, `complete` vem falso e a tela avisa que o resumo é parcial.
 */
export async function readRegionalPayrollSummary(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollFinanceSummarySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, stale } = await scope(actor, input.cycleId, 'view', deps);
  const [previewDocs, caseDocs, receiptCount, pendingDocs] = await Promise.all([
    deps.hrDb.collection('dp_payrollPersonPreviews').where('cycleId', '==', cycle.id).limit(SUMMARY_LIMIT + 1).get(),
    deps.hrDb.collection('dp_payrollCaseRecords').where('cycleId', '==', cycle.id).limit(SUMMARY_LIMIT + 1).get(),
    deps.hrDb.collection('dp_payrollReceipts').where('cycleId', '==', cycle.id).count().get(),
    deps.hrDb.collection('dp_payrollRubricRequests').where('cycleId', '==', cycle.id).where('state', '==', 'open').limit(SUMMARY_LIMIT + 1).get(),
  ]);
  const complete = previewDocs.size <= SUMMARY_LIMIT && caseDocs.size <= SUMMARY_LIMIT && pendingDocs.size <= SUMMARY_LIMIT;
  const mine = (doc: FirebaseFirestore.QueryDocumentSnapshot) => doc.get('workspaceId') === cycle.workspaceId;
  // Só o documento vigente de cada pessoa da equipe do ciclo; versões anteriores e fontes fora do ciclo não entram na conta.
  const current = previewDocs.docs.slice(0, SUMMARY_LIMIT).filter((doc) => mine(doc) && !doc.get('supersededBy')
    && cycle.subjectKeys.includes(`main.users:${String(doc.get('uid'))}`));
  const refusedDocs = current.filter((doc) => doc.get('signatureStatus') === 'refused');
  // Pedidos de correção ainda abertos (o RH ainda não mandou o recibo corrigido nem decidiu manter como está), só de quem é da equipe do ciclo.
  const pendingRequests = pendingDocs.docs.slice(0, SUMMARY_LIMIT).filter((doc) => mine(doc) && cycle.subjectKeys.includes(`main.users:${String(doc.get('uid'))}`));
  const nameUids = [...new Set([...refusedDocs, ...pendingRequests].map((doc) => String(doc.get('uid'))))];
  const users = nameUids.length ? await deps.mainDb.getAll(...nameUids.map((uid) => deps.mainDb.collection('users').doc(uid))) : [];
  const nameOf = new Map(users.map((doc) => [doc.id, doc.exists && (!doc.get('workspaceId') || doc.get('workspaceId') === cycle.workspaceId)
    ? String(doc.get('username') ?? 'Pessoa da equipe').slice(0, 120) : 'Pessoa da equipe']));
  const cases = caseDocs.docs.slice(0, SUMMARY_LIMIT).filter(mine).map((doc) => ({ outcome: String(doc.get('outcome')),
    items: (doc.get('items') ?? []) as SummaryCase['items'] }));
  return { cycleId: cycle.id, stale, complete, receipts: receiptCount.data().count, documents: current.length,
    phases: summarizePreviews(current.map((doc) => ({ signatureStatus: String(doc.get('signatureStatus') ?? 'not_started'),
      conversationStatus: String(doc.get('conversationStatus') ?? 'none'), rectificationPending: Boolean(doc.get('rectificationPending')) }))),
    // O motivo é texto escrito pela colaboradora: lido da prévia agora, sob a mesma permissão do acompanhamento, e nunca guardado em agregado.
    refused: refusedDocs.map((doc) => ({ uid: String(doc.get('uid')), displayName: nameOf.get(String(doc.get('uid'))) ?? 'Pessoa da equipe',
      refusedAt: (doc.get('refusedAt') as string | undefined) ?? null, reason: String(doc.get('refusalReason') ?? '').slice(0, 1000) }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR')),
    pendingRequests: pendingRequests.map((doc) => ({ id: doc.id, uid: String(doc.get('uid')), displayName: nameOf.get(String(doc.get('uid'))) ?? 'Pessoa da equipe',
      code: String(doc.get('code')), name: String(doc.get('name')), openedAt: String(doc.get('openedAt')) }))
      .sort((a, b) => a.openedAt.localeCompare(b.openedAt)),
    cases: summarizeCases(cases) };
}

export async function readRegionalPayrollPaymentStatus(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollFinanceStatusSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, stale } = await scope(actor, input.cycleId, 'view', deps);
  const cursor = input.cursor ? await deps.hrDb.collection('dp_payrollReceipts').doc(input.cursor).get() : null;
  if (cursor && (!cursor.exists || cursor.get('workspaceId') !== cycle.workspaceId || cursor.get('cycleId') !== cycle.id))
    throw fail('DP_PAYROLL_FINANCE_CURSOR_INVALID', 'Atualize a lista de pagamentos.');
  let query = deps.hrDb.collection('dp_payrollReceipts').where('cycleId', '==', cycle.id)
    .orderBy('__name__').limit(input.limit + 1);
  if (cursor) query = query.startAfter(cursor);
  const receipts = await query.get();
  if (receipts.docs.some((doc) => doc.get('workspaceId') !== cycle.workspaceId))
    throw fail('DP_PAYROLL_FINANCE_SCOPE_INVALID', 'Origem dos pagamentos inconsistente.');
  const page = receipts.docs.slice(0, input.limit);
  const uids = page.map((doc) => String(doc.get('uid') ?? ''));
  if (uids.some((uid, index) => {
    const keys = page[index].get('subjectKeys');
    return !uid || !cycle.subjectKeys.includes(`main.users:${uid}`)
      || !Array.isArray(keys) || !keys.includes(`main.users:${uid}`);
  }))
    throw fail('DP_PAYROLL_FINANCE_SCOPE_INVALID', 'Origem dos pagamentos inconsistente.');
  // Apenas os titulares desta página autorizada; sem diretório nem dependência da página de recibos.
  const users = page.length ? await deps.mainDb.getAll(...uids.map((uid) => deps.mainDb.collection('users').doc(uid))) : [];
  const nameOf = new Map(users.map((doc) => [doc.id,
    doc.exists && (!doc.get('workspaceId') || doc.get('workspaceId') === cycle.workspaceId)
      ? String(doc.get('username') ?? 'Pessoa da equipe').slice(0, 120) : 'Pessoa da equipe']));
  // Documento vigente de cada pessoa (acompanhamento): uma leitura de cabeça e prévia por pessoa da página, só sob demanda.
  const previews = await Promise.all(uids.map(async (uid) => {
    try {
      const { preview } = await currentPayrollPreview(deps.hrDb, cycle.workspaceId, cycle.competence, uid);
      if (!preview.exists) return { found: false as const };
      if (preview.get('workspaceId') !== cycle.workspaceId || preview.get('uid') !== uid || preview.get('competence') !== cycle.competence) return { inconsistent: true as const };
      return { found: true as const, previewId: preview.id, value: { releasedAt: (preview.get('createdAt') as string | undefined) ?? null,
        signatureStatus: String(preview.get('signatureStatus') ?? 'not_started'), conversationStatus: String(preview.get('conversationStatus') ?? 'none'),
        sentAt: (preview.get('sentAt') as string | undefined) ?? null, signedAt: (preview.get('signedAt') as string | undefined) ?? null,
        refusedAt: (preview.get('refusedAt') as string | undefined) ?? null, rectificationPending: Boolean(preview.get('rectificationPending')) } };
    } catch { return { inconsistent: true as const }; }
  }));
  const results = [];
  for (const [index, receipt] of page.entries()) {
    const uid = String(receipt.get('uid'));
    const displayName = nameOf.get(uid) ?? 'Pessoa da equipe';
    const found = previews[index];
    const trackingOf = (paymentStatus: string, request?: FirebaseFirestore.DocumentSnapshot) => {
      const input: TrackingInput = { paymentStatus: 'inconsistent' in found ? 'source_inconsistent' : paymentStatus,
        orderSentAt: (request?.get('submittedAt') as string | undefined) ?? null,
        scheduledAcceptedAt: (request?.get('bankSchedulingObservedAt') as string | undefined) ?? null,
        paidAt: request ? ownerPayrollPaidAt(paymentStatus, request.get('paidAt')) : null,
        preview: 'value' in found && found.value ? found.value : null };
      return { phase: trackingPhase(input), steps: trackingTimeline(input), previewId: 'previewId' in found ? found.previewId : null };
    };
    const expenseId = String(receipt.get('expenseId') ?? ''), requestId = String(receipt.get('paymentRequestId') ?? '');
    if (!expenseId || !requestId) {
      results.push({ uid, displayName, receiptStatus: receipt.get('status'), paymentStatus: 'not_ordered', tracking: trackingOf('not_ordered') });
      continue;
    }
    const [expense, request] = await Promise.all([
      deps.financialDb.collection('expenses').doc(expenseId).get(),
      deps.financialDb.collection('bankPaymentRequests').doc(requestId).get(),
    ]);
    const valid = expense.get('workspaceId') === cycle.workspaceId && expense.get('payrollReceiptId') === receipt.id
      && expense.get('payrollReceiptHash') === receipt.get('receiptHash')
      && expense.get('paymentRequestId') === request.id && request.get('sourceType') === 'salary'
      && request.get('sourceId') === expense.id && request.get('expenseId') === expense.id
      && request.get('beneficiaryReference.sourceId') === receipt.get('employeeId');
    const paymentStatus = valid ? String(request.get('status')) : 'source_inconsistent';
    results.push({ uid, displayName, receiptStatus: receipt.get('status'), paymentStatus,
      tracking: trackingOf(paymentStatus, valid ? request : undefined),
      ...(valid ? { amount: request.get('amount'), scheduledFor: request.get('scheduledFor') ?? null } : {}) });
  }
  return { cycleId: cycle.id, stale, people: results,
    nextCursor: receipts.size > input.limit ? receipts.docs[input.limit - 1].id : null };
}

export type PayrollReleaseResult = { uid: string; status: 'submitted' | 'authorized_not_submitted' | 'failed'; paymentRequestId?: string; code?: string };

const operationUuid = (cycleId: string, uid: string, receiptVersionId: string) => {
  const hex = hash(['release', cycleId, uid, receiptVersionId]);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/**
 * Libera a folha de uma vez: só com todos os recibos conferidos, cria a ordem, autoriza e envia ao Inter, na ordem do
 * fluxo de hoje. Nunca aprova no banco; a aprovação final é do operador no app do Inter. Repetir é seguro: cada pessoa
 * usa a mesma operação e o mesmo encaminhamento.
 */
export async function releasePayrollPaymentsToBank(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollFinanceReleaseSchema.parse(raw), deps = { ...defaults, ...injected };
  const financial = actor.permissions.financial?.paymentRequests;
  if (!actor.isDefaultAdmin && (!actor.permissions.financial?.view || !financial?.view || !financial.authorize || !financial.submit))
    throw fail('DP_PAYROLL_RELEASE_FORBIDDEN', 'Liberar o pagamento exige permissão de encaminhar ao Financeiro, autorizar e enviar pagamentos.', 'AUTHORIZATION');
  const { cycle } = await scope(actor, input.cycleId, 'handoffFinance', deps);
  if (cycle.revision !== input.expectedCycleRevision) throw fail('DP_PAYROLL_RELEASE_STALE', 'A folha mudou; atualize a tela antes de liberar.');
  const uids = cycle.subjectKeys.filter((key) => key.startsWith('main.users:')).map((key) => key.slice('main.users:'.length));
  const receipts = uids.length ? await deps.hrDb.getAll(...uids.map((uid) => deps.hrDb.collection('dp_payrollReceipts').doc(receiptId(cycle.id, uid)))) : [];
  if (!uids.length || receipts.some((receipt) => !receipt.exists || receipt.get('status') !== 'approved' || receipt.get('previousPaymentRequestId')))
    throw fail('DP_PAYROLL_RELEASE_INCOMPLETE', 'Só é possível liberar quando todos os recibos da regional estiverem conferidos.');
  const paymentActor = { uid: actor.decoded.uid, email: actor.decoded.email, name: actor.userDoc.username };
  const results: PayrollReleaseResult[] = [];
  for (const uid of uids) {
    try {
      const preview = await readPayrollFinancePreview(actor, { cycleId: cycle.id, view: 'preview', uid }, deps) as Awaited<ReturnType<typeof readPayrollFinancePreview>>;
      const scheduledFor = preview.pendingHandoff?.scheduledFor ?? preview.suggestedScheduledFor;
      if (!scheduledFor) throw fail('DP_PAYROLL_FINANCE_DATE_PAST', 'Sem data de pagamento válida.');
      const done = await handoffPayrollReceiptToFinance(actor, { cycleId: cycle.id, uid, employeeId: preview.employeeId,
        receiptVersionId: preview.receiptVersionId, receiptHash: preview.receiptHash, approvedStatementHash: preview.approvedStatementHash,
        provisionId: preview.provision.id, scheduledFor, scheduledForConfirmed: true, expectedCycleRevision: preview.expectedCycleRevision,
        operationId: preview.pendingHandoff?.operationId ?? operationUuid(cycle.id, uid, preview.receiptVersionId) }, deps);
      let status = done.paymentRequestStatus;
      if (status === 'awaiting_financial_authorization') status = (await deps.authorize(done.paymentRequestId, paymentActor)).status;
      if (status === 'ready_to_submit') {
        if (!deps.interConfigured()) { results.push({ uid, status: 'authorized_not_submitted', paymentRequestId: done.paymentRequestId }); continue; }
        status = (await deps.submit(done.paymentRequestId, paymentActor)).status;
      }
      results.push({ uid, status: 'submitted', paymentRequestId: done.paymentRequestId });
    } catch (cause) {
      results.push({ uid, status: 'failed', code: cause instanceof AppError ? cause.code : 'DP_PAYROLL_RELEASE_FAILED' });
    }
  }
  return { cycleId: cycle.id, results };
}
