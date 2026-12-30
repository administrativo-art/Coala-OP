import 'server-only';
import { buildSignatureDocumentName, buildSignatureFileName } from '@/features/hr/documents/signature-document-name';
import { signaturePersonFields } from '@/features/privacy/signature-person-fields';

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import type { NextRequest } from 'next/server';

import { createPaymentRequest, refreshPaymentRequest } from '@/features/financial/payment-requests/service.server';
import { getPaymentRequest } from '@/features/financial/payment-requests/repository.server';
import { financialExpenseAccountingFields } from '@/features/financial/lib/expense-accounting-contract';
import { resolveDocumentLegalEntitySnapshot } from '@/features/hr/documents/legal-entity-snapshot.server';
import { activeVacationReceiptDocuments, completeVacationAccountantReceipt, supersedeVacationReceiptDocuments, vacationReceiptDocuments } from '@/features/hr/vacations/receipt-documents';
import { guardOccupancyWrite, operationalGuardRequested, vacationOccupancySlices } from '@/features/dp/absences/operational/occupancy-guard.server';
import { preparePublicationFenceAdvance } from '@/features/dp/schedules/publication-fence.server';
import { canAccessUserByUnit, type UnitAccessUser } from '@/lib/unit-access';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { financialDbAdmin } from '@/lib/firebase-financial-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError, reportSystemError } from '@/lib/observability';
import { CnpjValidator } from '@/lib/company/cnpj-validator';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { EMAIL_SENDERS, ResendHttpError, sendEmail } from '@/lib/email/resend';
import { getHrEmployeeId } from '@/lib/hr/person-link';
import {
  autentiqueSandboxEnabled,
  createAutentiqueDocument,
  getAutentiqueDocumentSignatures,
} from '@/lib/autentique.server';
import {
  analyzeVacationScheduling,
  advanceVacationWorkflowToNotice,
  cancelVacationWorkflow,
  createInitialVacationWorkflow,
  vacationEntitlementDays,
} from '@/lib/dp-vacation-workflow';
import type {
  DPVacationRecord,
  DPVacationReceiptDocument,
  DPVacationSignatureParticipant,
  DPVacationWorkflow,
  User,
} from '@/types';

import type {
  CreateVacationInput,
  ReviewVacationReceiptInput,
  UpdateVacationInput,
  VacationCoreInput,
} from './schemas';
import { vacationAccountantEmailContent } from './emails';
import { downloadVacationAutentiqueSignedPdf } from './autentique-signed-pdf.server';
import { saveImmutableVacationPdf } from './immutable-pdf.server';
import { vacationParticipantsFromProvider, type VacationSigner } from './autentique-participants.server';
import {
  retryVacationReceiptSignature,
  refreshVacationReceiptSignatureFromProvider,
} from './payment-completion.server';
import { buildVacationNoticePdf } from './vacation-notice-pdf.server';
import { uploadDpVacationReceiptFiles } from './receipt-upload.server';
import { currentWorkspaceMember, localWorkspaceRecord } from '@/lib/security/workspace-membership.server';
import { sessionVersionsMatch } from '@/lib/session-version';

const VACATION_QUERY_LIMIT = 200;
const VACATION_CYCLE_QUERY_LIMIT = 31;
const VACATION_NOTICE_TEMPLATE_VERSION = '2.1';
// Override temporário solicitado pelo RH: o aviso de férias deve sair pela matriz.
const VACATION_NOTICE_COMPANY_CNPJ = '14276603000125';
const VACATION_ACCOUNT_ID = 'folha-ferias-terco-constitucional';
const VACATION_ACCOUNT_NAME = 'Férias e 1/3 constitucional';
const PUBLIC_RECRUITMENT_URL = process.env.NEXT_PUBLIC_RECRUITMENT_URL?.trim()
  || 'https://vagas.coalashakes.com';

function belemDateOnly(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Belem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateLength(startDate: string, endDate: string) {
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

function returnDate(endDate: string) {
  const [year, month, day] = endDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function actorName(context: ServerUserContext) {
  return String(context.userDoc.username ?? context.decoded.email ?? context.decoded.uid);
}

function canManageVacation(context: ServerUserContext, action: 'request' | 'approve' | 'view') {
  if (context.isDefaultAdmin) return true;
  if (action === 'request') return context.permissions.dp?.vacation?.request === true;
  if (action === 'approve') return context.permissions.dp?.vacation?.approve === true;
  return context.permissions.dp?.vacation?.viewAll === true;
}

function forbidden() {
  return new AppError({
    code: 'DP_VACATION_FORBIDDEN',
    kind: 'AUTHORIZATION',
    safeMessage: 'Sem permissão para alterar estas férias.',
    httpStatus: 403,
  });
}

function notFound() {
  return new AppError({
    code: 'DP_VACATION_NOT_FOUND',
    kind: 'NOT_FOUND',
    safeMessage: 'Registro de férias não encontrado.',
    httpStatus: 404,
  });
}

function conflict(code: string, safeMessage: string) {
  return new AppError({ code, kind: 'CONFLICT', safeMessage, httpStatus: 409 });
}

function cleanedCore(input: VacationCoreInput) {
  const unjustifiedAbsences = input.unjustifiedAbsences;
  const entitledDays = vacationEntitlementDays(unjustifiedAbsences);
  const compliance = {
    unjustifiedAbsences,
    entitledDays,
    calendarId: input.calendarId ?? null,
    weeklyRestDay: input.weeklyRestDay,
    employeeAgreedToSplit: input.employeeAgreedToSplit,
    allowanceRequestedAt: input.allowanceRequestedAt ?? null,
    thirteenthAdvanceRequested: input.thirteenthAdvanceRequested,
  };
  if (input.recordType === 'venda') {
    return {
      cycleId: input.cycleId,
      recordType: input.recordType,
      days: input.days,
      startDate: null,
      endDate: null,
      returnDate: null,
      ...compliance,
    } as const;
  }
  const startDate = input.startDate!;
  const endDate = input.endDate!;
  return {
    cycleId: input.cycleId,
    recordType: input.recordType,
    startDate,
    endDate,
    days: dateLength(startDate, endDate),
    returnDate: input.returnDate ?? returnDate(endDate),
    ...compliance,
  } as const;
}

function coreFromStoredVacation(current: Record<string, unknown>) {
  return cleanedCore({
    cycleId: String(current.cycleId ?? ''),
    recordType: current.recordType === 'venda' ? 'venda' : 'gozo',
    startDate: typeof current.startDate === 'string' ? current.startDate : undefined,
    endDate: typeof current.endDate === 'string' ? current.endDate : undefined,
    days: Number(current.days ?? 0),
    returnDate: typeof current.returnDate === 'string' ? current.returnDate : undefined,
    unjustifiedAbsences: Number(current.unjustifiedAbsences ?? 0),
    calendarId: typeof current.calendarId === 'string' ? current.calendarId : undefined,
    weeklyRestDay: Number(current.weeklyRestDay ?? 0),
    employeeAgreedToSplit: current.employeeAgreedToSplit === true,
    allowanceRequestedAt: typeof current.allowanceRequestedAt === 'string' ? current.allowanceRequestedAt : undefined,
    thirteenthAdvanceRequested: current.thirteenthAdvanceRequested === true,
  });
}

function overlapping(left: Record<string, unknown>, right: ReturnType<typeof cleanedCore>) {
  if (right.recordType !== 'gozo' || left.recordType !== 'gozo') return false;
  if (left.status === 'REJECTED') return false;
  const leftStart = typeof left.startDate === 'string' ? left.startDate : '';
  const leftEnd = typeof left.endDate === 'string' ? left.endDate : '';
  return Boolean(leftStart && leftEnd && leftStart <= right.endDate && leftEnd >= right.startDate);
}

function serialize(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(serialize);
  if (value instanceof Date) return value.toISOString();
  if (typeof (value as { toDate?: unknown })?.toDate === 'function') {
    return (value as { toDate(): Date }).toDate().toISOString();
  }
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, serialize(entry)]));
  }
  return value;
}

function vacationEvent(
  context: ServerUserContext,
  vacationId: string,
  type: string,
  message: string,
  now: string,
  data: Record<string, unknown> = {},
) {
  return {
    vacationId,
    type,
    message,
    at: now,
    actorId: context.decoded.uid,
    actorEmail: context.decoded.email ?? null,
    actorName: actorName(context),
    data,
  };
}

async function assertTargetAccess(
  transaction: FirebaseFirestore.Transaction,
  context: { isDefaultAdmin: boolean; userDoc: UnitAccessUser },
  userId: string,
) {
  const userSnapshot = await transaction.get(dbAdmin.collection('users').doc(userId));
  if (!userSnapshot.exists) {
    throw new AppError({
      code: 'DP_VACATION_USER_NOT_FOUND',
      kind: 'NOT_FOUND',
      safeMessage: 'Colaborador não encontrado.',
      httpStatus: 404,
    });
  }
  const target = userSnapshot.data() ?? {};
  const legacyUnitId = typeof target.unitId === 'string' ? target.unitId.trim() : '';
  const targetUnitIds = Array.isArray(target.unitIds)
    ? target.unitIds.filter((value): value is string => typeof value === 'string')
    : [];
  if (!canAccessUserByUnit(context.userDoc, {
    ...target,
    unitIds: legacyUnitId ? [...targetUnitIds, legacyUnitId] : targetUnitIds,
  }, {
    isDefaultAdmin: context.isDefaultAdmin,
  })) {
    throw forbidden();
  }
  return {
    id: userSnapshot.id,
    ...target,
  } as User;
}

async function assertCurrentVacationReceiptAccess(
  transaction: FirebaseFirestore.Transaction,
  context: ServerUserContext,
  employeeId: string,
  action: 'approve' | 'view',
) {
  const actor = await transaction.get(dbAdmin.collection('users').doc(context.decoded.uid));
  const currentActor = actor.data();
  if (!currentActor || !localWorkspaceRecord(currentActor) || currentActor.isActive === false
    || (!context.viewAs && !sessionVersionsMatch(context.decoded.sessionVersion, currentActor.sessionVersion))) throw forbidden();
  const profileId = typeof currentActor.profileId === 'string' && currentActor.profileId ? currentActor.profileId : null;
  if (profileId !== context.profileId) throw forbidden();
  const profile = profileId ? await transaction.get(dbAdmin.collection('profiles').doc(profileId)) : null;
  if (profile && !localWorkspaceRecord(profile.data())) throw forbidden();
  const isDefaultAdmin = profileId ? profile?.get('isDefaultAdmin') === true : context.isDefaultAdmin;
  const approves = profile?.get('permissions.dp.vacation.approve') === true;
  const canView = action === 'view' && profile?.get('permissions.dp.vacation.viewAll') === true;
  if (!isDefaultAdmin && !approves && !canView) throw forbidden();
  const target = await assertTargetAccess(transaction, { isDefaultAdmin, userDoc: currentActor }, employeeId);
  if (!localWorkspaceRecord(target)) throw forbidden();
}

export async function uploadDpVacationReceipt(context: ServerUserContext, vacationId: string, file: File) {
  if (!canManageVacation(context, 'approve') || !currentWorkspaceMember(context) || context.viewAs) throw forbidden();
  return uploadDpVacationReceiptFiles({ files: [file] }, {
    source: 'dp_operator',
    vacationId,
    actor: { id: context.decoded.uid, email: context.decoded.email ?? null, name: actorName(context) },
    authorize: (transaction, employeeId) => assertCurrentVacationReceiptAccess(transaction, context, employeeId, 'approve'),
  });
}

async function relatedVacations(
  transaction: FirebaseFirestore.Transaction,
  userId: string,
) {
  const snapshot = await transaction.get(
    dbAdmin.collection('dp_vacations')
      .where('userId', '==', userId)
      .limit(VACATION_QUERY_LIMIT),
  );
  if (snapshot.size >= VACATION_QUERY_LIMIT) {
    throw conflict(
      'DP_VACATION_HISTORY_LIMIT',
      'Há registros demais para validar o histórico com segurança.',
    );
  }
  return snapshot.docs;
}

function validateAgainstHistory(
  documents: FirebaseFirestore.QueryDocumentSnapshot[],
  core: ReturnType<typeof cleanedCore>,
  options: { ignoreId?: string } = {},
) {
  const current = documents
    .filter((document) => document.id !== options.ignoreId)
    .map((document) => document.data())
    .filter((record) => record.status !== 'REJECTED');
  if (current.some((record) => overlapping(record, core))) {
    throw conflict('DP_VACATION_OVERLAP', 'Já existem férias sobrepostas para esta colaboradora.');
  }
  const usedDays = current
    .filter((record) => record.cycleId === core.cycleId)
    .reduce((total, record) => total + (Number(record.days) || 0), 0);
  if (usedDays + core.days > 30) {
    throw conflict('DP_VACATION_CYCLE_BALANCE', 'Os registros deste ciclo ultrapassariam 30 dias.');
  }
}

function safeFilePart(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 70) || 'colaborador';
}

function requiredText(value: unknown, code: string, safeMessage: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) throw conflict(code, safeMessage);
  return normalized;
}

function asIsoDate(value: unknown) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : '';
  if (typeof value === 'object' && value !== null) {
    const candidate = value as { toDate?: unknown; seconds?: unknown; _seconds?: unknown };
    if (typeof candidate.toDate === 'function') {
      const date = (candidate.toDate as () => Date)();
      return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : '';
    }
    const seconds = Number(candidate.seconds ?? candidate._seconds);
    if (Number.isFinite(seconds)) return new Date(seconds * 1_000).toISOString().slice(0, 10);
  }
  return '';
}

function fieldText(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const data = snapshot.data() ?? {};
  return typeof data.value_text === 'string' ? data.value_text.trim() : '';
}

function fieldDate(snapshot: FirebaseFirestore.DocumentSnapshot) {
  const data = snapshot.data() ?? {};
  return asIsoDate(data.value_date ?? data.value_text);
}

function formattedCpf(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.length === 11
    ? digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
    : value;
}

function normalizedIdentityText(value: unknown) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function sameMoney(left: unknown, right: unknown) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  return Number.isFinite(leftNumber) && Number.isFinite(rightNumber)
    && Math.abs(leftNumber - rightNumber) <= 0.01;
}

function vacationReceiptMismatches(params: {
  current: Record<string, unknown>;
  user: User;
  employerCnpj: string;
  workflow: DPVacationWorkflow;
  values: NonNullable<ReviewVacationReceiptInput['values']>;
}) {
  const analysis = params.workflow.receipt.analysis;
  if (!analysis) return ['O recibo não possui análise documental disponível.'];
  const extracted = analysis.extractedFields;
  const mismatches = [...analysis.issues];
  const expectedName = normalizedIdentityText(params.user.username);
  const receivedName = normalizedIdentityText(extracted.employeeName ?? analysis.identifiedEmployeeName);
  if (analysis.documentTypeCode !== 'VACATION_RECEIPT') mismatches.push('O documento não foi classificado como recibo de férias.');
  if (analysis.employeeMatchStatus !== 'MATCH') {
    mismatches.push('A identidade da colaboradora não foi confirmada pela análise documental.');
  }
  if (!receivedName) {
    mismatches.push('O nome da colaboradora não foi identificado no recibo.');
  } else if (expectedName && receivedName !== expectedName) {
    mismatches.push('O nome da colaboradora diverge do cadastro.');
  }
  const expectedCnpj = CnpjValidator.clean(params.employerCnpj);
  const receivedCnpj = CnpjValidator.clean(String(extracted.cnpj ?? ''));
  if (!receivedCnpj) {
    mismatches.push('O CNPJ da empregadora não foi identificado no recibo.');
  } else if (receivedCnpj !== expectedCnpj) {
    mismatches.push('O CNPJ do recibo diverge da empregadora.');
  }
  const admissionDate = asIsoDate(params.user.admissionDate);
  if (admissionDate && typeof params.current.cycleId === 'string') {
    const period = vacationCyclePeriod(params.current.cycleId, admissionDate);
    if (!extracted.acquisitionPeriodStart || !extracted.acquisitionPeriodEnd) {
      mismatches.push('O período aquisitivo não foi identificado por completo no recibo.');
    } else if (extracted.acquisitionPeriodStart !== period.acquisitionPeriodStart
      || extracted.acquisitionPeriodEnd !== period.acquisitionPeriodEnd) {
      mismatches.push('O período aquisitivo do recibo diverge do cadastro.');
    }
  }
  if (!extracted.vacationStartDate) {
    mismatches.push('A data inicial das férias não foi identificada no recibo.');
  } else if (extracted.vacationStartDate !== params.current.startDate) {
    mismatches.push('A data inicial do recibo diverge do agendamento.');
  }
  if (!extracted.vacationEndDate) {
    mismatches.push('A data final das férias não foi identificada no recibo.');
  } else if (extracted.vacationEndDate !== params.current.endDate) {
    mismatches.push('A data final do recibo diverge do agendamento.');
  }
  if (extracted.numberOfDays == null) {
    mismatches.push('A quantidade de dias não foi identificada no recibo.');
  } else if (Number(extracted.numberOfDays) !== Number(params.current.days)) {
    mismatches.push('A quantidade de dias do recibo diverge do agendamento.');
  }
  if (extracted.amountGross == null) {
    mismatches.push('O valor bruto não foi identificado no recibo.');
  } else if (!sameMoney(extracted.amountGross, params.values.grossAmount)) {
    mismatches.push('O valor bruto confirmado diverge da leitura do documento.');
  }
  if (extracted.amountDiscounts == null) {
    mismatches.push('Os descontos não foram identificados no recibo.');
  } else if (!sameMoney(extracted.amountDiscounts, params.values.discountAmount)) {
    mismatches.push('Os descontos confirmados divergem da leitura do documento.');
  }
  if (extracted.amountNet == null) {
    mismatches.push('O valor líquido não foi identificado no recibo.');
  } else if (!sameMoney(extracted.amountNet, params.values.netAmount)) {
    mismatches.push('O valor líquido confirmado diverge da leitura do documento.');
  }
  if (extracted.signatureDetected === false) mismatches.push('Não foi detectada assinatura no recibo original.');
  return [...new Set(mismatches.map((message) => message.trim()).filter(Boolean))];
}

function isoDateForYear(source: string, year: number) {
  const [, month, rawDay] = source.split('-').map(Number);
  if (!month || !rawDay || !Number.isInteger(year)) return '';
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(rawDay, lastDay))).toISOString().slice(0, 10);
}

function shiftIsoDate(value: string, days: number) {
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return '';
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function vacationCyclePeriod(cycleId: string, admissionDate: string) {
  const match = /^(\d{4})-(\d{4})$/.exec(cycleId);
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw conflict('DP_VACATION_CYCLE_INVALID', 'O período aquisitivo informado é inválido.');
  }
  const startYear = Number(match[1]);
  const acquisitionPeriodStart = isoDateForYear(admissionDate, startYear);
  const nextAnniversary = isoDateForYear(admissionDate, startYear + 1);
  const followingAnniversary = isoDateForYear(admissionDate, startYear + 2);
  if (!acquisitionPeriodStart || !nextAnniversary || !followingAnniversary) {
    throw conflict('DP_VACATION_ADMISSION_DATE_INVALID', 'A data de admissão da colaboradora é inválida.');
  }
  return {
    acquisitionPeriodStart,
    acquisitionPeriodEnd: shiftIsoDate(nextAnniversary, -1),
    concessiveDeadline: shiftIsoDate(followingAnniversary, -1),
  };
}

function formatBelemDateTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'data registrada no sistema';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Belem',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date).replace(',', ' às');
}

type VacationCycleRecord = Pick<
  DPVacationRecord,
  | 'id'
  | 'cycleId'
  | 'recordType'
  | 'startDate'
  | 'endDate'
  | 'days'
  | 'status'
  | 'unjustifiedAbsences'
  | 'entitledDays'
  | 'employeeAgreedToSplit'
  | 'allowanceRequestedAt'
  | 'thirteenthAdvanceRequested'
>;

function vacationCycleQuery(userId: string, cycleId: string) {
  return dbAdmin.collection('dp_vacations')
    .where('userId', '==', userId)
    .where('cycleId', '==', cycleId)
    .limit(VACATION_CYCLE_QUERY_LIMIT);
}

function vacationCycleRecords(snapshot: FirebaseFirestore.QuerySnapshot): VacationCycleRecord[] {
  if (snapshot.size >= VACATION_CYCLE_QUERY_LIMIT) {
    throw conflict(
      'DP_VACATION_CYCLE_RECORD_LIMIT',
      'Há registros demais neste ciclo para gerar o documento com segurança.',
    );
  }
  return snapshot.docs.map((document) => ({
    id: document.id,
    ...document.data(),
  } as VacationCycleRecord));
}

async function vacationComplianceAnalysis(
  transaction: FirebaseFirestore.Transaction,
  user: User,
  core: ReturnType<typeof cleanedCore>,
  history: FirebaseFirestore.QueryDocumentSnapshot[],
  asOfDate: string,
  options: { ignoreId?: string; candidateStatus?: DPVacationRecord['status'] } = {},
) {
  const admissionDate = requiredText(
    asIsoDate(user.admissionDate),
    'DP_VACATION_EMPLOYEE_ADMISSION_REQUIRED',
    'Informe a data de admissão da colaboradora antes de validar as férias.',
  );
  const cyclePeriod = vacationCyclePeriod(core.cycleId, admissionDate);
  const existing = history
    .filter((document) => document.id !== options.ignoreId)
    .map((document) => ({ id: document.id, ...document.data() } as VacationCycleRecord))
    .filter((record) => record.cycleId === core.cycleId && record.status !== 'REJECTED');
  const candidate: VacationCycleRecord = {
    id: options.ignoreId ?? 'candidate',
    cycleId: core.cycleId,
    recordType: core.recordType,
    startDate: core.startDate ?? undefined,
    endDate: core.endDate ?? undefined,
    days: core.days,
    status: options.candidateStatus ?? 'PLANNED',
    unjustifiedAbsences: core.unjustifiedAbsences,
    entitledDays: core.entitledDays,
    employeeAgreedToSplit: core.employeeAgreedToSplit,
    allowanceRequestedAt: core.allowanceRequestedAt ?? undefined,
  };
  const cycleRecords = [...existing, candidate];
  const unjustifiedAbsences = Math.max(
    core.unjustifiedAbsences,
    ...existing.map((record) => Number(record.unjustifiedAbsences ?? 0)),
  );
  const entitledDays = vacationEntitlementDays(unjustifiedAbsences);
  let calendarConfigured = core.recordType !== 'gozo';
  let holidays: string[] = [];
  if (core.recordType === 'gozo' && core.calendarId) {
    const calendarRef = dbAdmin.collection('dp_calendars').doc(core.calendarId);
    const [calendar, holidaySnapshot] = await Promise.all([
      transaction.get(calendarRef),
      transaction.get(calendarRef.collection('holidays').limit(367)),
    ]);
    if (holidaySnapshot.size > 366) {
      throw conflict('DP_VACATION_CALENDAR_LIMIT', 'O calendário possui feriados demais e precisa ser revisado.');
    }
    const startYear = Number(String(core.startDate).slice(0, 4));
    calendarConfigured = calendar.exists && Number(calendar.get('year')) === startYear;
    holidays = holidaySnapshot.docs.map((document) => asIsoDate(document.get('date'))).filter(Boolean);
  }

  const result = analyzeVacationScheduling({
    recordType: core.recordType,
    startDate: core.startDate,
    endDate: core.endDate,
    asOfDate,
    calendarConfigured,
    holidays,
    weeklyRestDay: core.weeklyRestDay,
    cycleRecords,
    entitledDays,
    employeeAgreedToSplit: core.employeeAgreedToSplit,
    acquisitionPeriodEnd: cyclePeriod.acquisitionPeriodEnd,
    concessiveDeadline: cyclePeriod.concessiveDeadline,
    allowanceRequestedAt: core.allowanceRequestedAt,
  });
  return { ...result, entitledDays, cyclePeriod };
}

function assertVacationCompliance(
  analysis: Awaited<ReturnType<typeof vacationComplianceAnalysis>>,
) {
  const blocking = analysis.checks.find((check) => check.blocking && check.code !== 'notice_lead_time');
  if (blocking) {
    throw conflict('DP_VACATION_LEGAL_BLOCK', blocking.message);
  }
}

function workflowWithLegalAnalysis(
  workflow: DPVacationWorkflow,
  analysis: Awaited<ReturnType<typeof vacationComplianceAnalysis>>,
  now: string,
  asOfDate: string,
) {
  return {
    ...workflow,
    legalAnalysis: {
      ...workflow.legalAnalysis,
      analyzedAt: now,
      asOfDate,
      noticeLeadDays: analysis.noticeLeadDays,
      checks: analysis.checks,
    },
    updatedAt: now,
  } satisfies DPVacationWorkflow;
}

async function loadVacationEmployeeDocumentData(user: User) {
  const employeeId = getHrEmployeeId(user);
  if (!employeeId) {
    throw conflict(
      'DP_VACATION_EMPLOYEE_LINK_REQUIRED',
      'Vincule a colaboradora ao cadastro do RH antes de gerar o aviso.',
    );
  }
  const fieldValues = hrDbAdmin.collection('employees').doc(employeeId).collection('field_values');
  const [cpfSnapshot, ctpsNumberSnapshot, ctpsSeriesSnapshot, admissionSnapshot] = await Promise.all([
    fieldValues.doc('employee.cpf').get(),
    fieldValues.doc('employee.ctps_number').get(),
    fieldValues.doc('employee.ctps_series').get(),
    fieldValues.doc('employee.admission_date').get(),
  ]);
  const employeeCpf = requiredText(
    fieldText(cpfSnapshot),
    'DP_VACATION_EMPLOYEE_CPF_REQUIRED',
    'Informe o CPF da colaboradora no cadastro do RH antes de gerar o aviso.',
  );
  const employeeAdmissionDate = requiredText(
    asIsoDate(user.admissionDate) || fieldDate(admissionSnapshot),
    'DP_VACATION_EMPLOYEE_ADMISSION_REQUIRED',
    'Informe a data de admissão da colaboradora antes de gerar o aviso.',
  );
  const employeeRole = requiredText(
    user.jobRoleName || user.jobFunctionNames?.[0],
    'DP_VACATION_EMPLOYEE_ROLE_REQUIRED',
    'Informe o cargo da colaboradora antes de gerar o aviso.',
  );
  const ctpsNumber = fieldText(ctpsNumberSnapshot);
  const ctpsSeries = fieldText(ctpsSeriesSnapshot);
  return {
    employeeCpf,
    employeeAdmissionDate,
    employeeRole,
    employeeRegistration: user.registrationIdBizneo?.trim()
      || user.registrationIdPdv?.trim()
      || 'Não informada',
    employeeCtps: ctpsNumber
      ? `${ctpsNumber}${ctpsSeries ? ` · série ${ctpsSeries}` : ''}`
      : `CTPS Digital · CPF ${formattedCpf(employeeCpf)}`,
  };
}

function vacationCycleDocumentSummary(records: VacationCycleRecord[]) {
  const active = records.filter((record) => record.status !== 'REJECTED');
  const allowanceDays = active
    .filter((record) => record.recordType === 'venda')
    .reduce((total, record) => total + Number(record.days || 0), 0);
  const statusLabels: Record<string, string> = {
    APPROVED: 'Aprovada',
    PLANNED: 'Planejada',
    PENDING: 'Pendente',
  };
  return {
    allowanceText: allowanceDays > 0 ? `${allowanceDays} dias requeridos` : 'Não requerido',
    installments: active
      .filter((record) => record.recordType === 'gozo' && record.startDate && record.endDate)
      .sort((left, right) => String(left.startDate).localeCompare(String(right.startDate)))
      .map((record) => ({
        startDate: record.startDate!,
        endDate: record.endDate!,
        days: Number(record.days),
        status: statusLabels[record.status] ?? record.status,
      })),
    thirteenthAdvanceText: active.some((record) => record.thirteenthAdvanceRequested === true)
      ? 'Requerida'
      : 'Não requerida',
  };
}

function vacationSourceFingerprint(input: Record<string, unknown>) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

async function resolveVacationEmployer(user: User) {
  const unitId = typeof user.employerUnitId === 'string' && user.employerUnitId.trim()
    ? user.employerUnitId.trim()
    : typeof user.unitId === 'string' && user.unitId.trim()
      ? user.unitId.trim()
      : null;
  const unit = unitId ? await dbAdmin.collection('dp_units').doc(unitId).get() : null;
  const rawCnpj = typeof user.employerCnpj === 'string' && user.employerCnpj.trim()
    ? user.employerCnpj
    : unit?.get('cnpj');
  const validation = CnpjValidator.validate(rawCnpj ?? '');
  if (!validation.valid) {
    throw conflict(
      'DP_VACATION_EMPLOYER_CNPJ_REQUIRED',
      'Defina o CNPJ da empregadora no cadastro da colaboradora antes de gerar o aviso.',
    );
  }
  const fallbackName = typeof user.employerUnitName === 'string' && user.employerUnitName.trim()
    ? user.employerUnitName.trim()
    : String(unit?.get('legalName') ?? unit?.get('name') ?? '').trim();
  const fallbackAddress = typeof user.employerAddress === 'string' && user.employerAddress.trim()
    ? user.employerAddress.trim()
    : String(unit?.get('address') ?? '').trim();
  const employer = await resolveDocumentLegalEntitySnapshot({
    cnpj: validation.clean,
    fallbackName,
    fallbackAddress,
  });
  if (!employer.legalName.trim()) {
    throw conflict(
      'DP_VACATION_EMPLOYER_NAME_REQUIRED',
      'Defina a razão social da empregadora antes de gerar o aviso.',
    );
  }
  return { ...employer, cnpj: validation.clean };
}

async function resolveVacationNoticeEmployer() {
  const employer = await resolveDocumentLegalEntitySnapshot({
    cnpj: VACATION_NOTICE_COMPANY_CNPJ,
    fallbackName: 'C T SORVETES LTDA',
    fallbackAddress: '',
  });
  if (!employer.legalName.trim() || !employer.address.trim()) {
    throw conflict(
      'DP_VACATION_NOTICE_COMPANY_REQUIRED',
      'Complete o nome e o endereço da matriz antes de gerar o aviso de férias.',
    );
  }
  return { ...employer, cnpj: VACATION_NOTICE_COMPANY_CNPJ };
}

async function finalizeVacationAccountantSend(
  vacationRef: FirebaseFirestore.DocumentReference,
  communicationId: string,
  tokenHash: string,
  providerEmailId: string,
  sentAt: string,
  emailStatus: NonNullable<DPVacationWorkflow['accountant']['emailStatus']> = 'accepted',
) {
  await dbAdmin.runTransaction(async (transaction) => {
    const fresh = await transaction.get(vacationRef);
    const workflow = fresh.get('workflow') as DPVacationWorkflow | undefined;
    if (!workflow || workflow.status !== 'active'
      || workflow.accountant.communicationId !== communicationId || workflow.accountant.tokenHash !== tokenHash) {
      throw conflict('DP_VACATION_ACCOUNTANT_SEND_STATE', 'A solicitação mudou durante a recuperação do envio.');
    }
    if (['sent', 'receipt_received', 'completed'].includes(workflow.accountant.status)) return;
    if (!['sending', 'failed'].includes(workflow.accountant.status)) {
      throw conflict('DP_VACATION_ACCOUNTANT_SEND_STATE', 'A solicitação mudou durante a recuperação do envio.');
    }
    const isCorrection = (workflow.accountant.correctionRound ?? 0) > 0;
    transaction.update(vacationRef, {
      'workflow.accountant.status': 'sent',
      'workflow.accountant.providerEmailId': providerEmailId,
      'workflow.accountant.emailStatus': emailStatus,
      'workflow.accountant.sentAt': sentAt,
      'workflow.accountant.lastError': null,
      'workflow.updatedAt': sentAt,
      updatedAt: new Date(sentAt),
      updatedBy: 'system:vacation-accountant-email',
    });
    transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), {
      vacationId: vacationRef.id,
      type: isCorrection ? 'VACATION_RECEIPT_CORRECTION_SENT' : 'VACATION_ACCOUNTANT_SENT',
      message: isCorrection ? 'Solicitação de correção enviada à contabilidade.' : 'Aviso assinado e link do recibo enviados à contabilidade.',
      at: sentAt,
      actorId: 'system:vacation-workflow',
      actorEmail: null,
      actorName: 'Sistema',
      data: { recipientEmail: workflow.accountant.recipientEmail ?? null, communicationId, providerEmailId },
    });
  });
}

async function ensureVacationAccountantRequestSent(vacationId: string) {
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const snapshot = await vacationRef.get();
  if (!snapshot.exists) throw notFound();
  const current = snapshot.data() ?? {};
  const workflow = current.workflow as DPVacationWorkflow | undefined;
  if (!workflow || workflow.status !== 'active') {
    throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
  }
  if (workflow.notice.status !== 'signed' || !workflow.notice.signedStoragePath || !workflow.notice.signedHashSha256) {
    throw conflict('DP_VACATION_ACCOUNTANT_NOTICE_REQUIRED', 'O aviso assinado ainda não está disponível para a contabilidade.');
  }
  if (['sent', 'receipt_received', 'completed'].includes(workflow.accountant.status)) {
    return { sent: true, idempotent: true, recipientEmail: workflow.accountant.recipientEmail ?? null };
  }
  const reserved = workflow.accountant;
  const emailCommunications = hrDbAdmin.collection('emailCommunications');
  const hasReservation = reserved.status === 'sending' || (reserved.status === 'failed' && reserved.emailStatus === 'failed');
  const reservedRound = reserved.correctionRound ?? 0;
  const reservedId = `vacation_accountant_${vacationId}_${reservedRound}`;
  let retryPermitted = false;
  if (hasReservation && reserved.communicationId === reservedId && reserved.tokenHash) {
    const journal = await emailCommunications.doc(reservedId).get();
    const providerId = journal.get('providerId');
    const acceptedAt = journal.get('acceptedAt');
    const journalStatus = journal.get('status');
    const matchesReservation = journal.get('attemptHash') === reserved.tokenHash
      && typeof reserved.recipientEmail === 'string' && Boolean(reserved.recipientEmail.trim())
      && journal.get('vacationId') === vacationId && journal.get('recipient') === reserved.recipientEmail;
    if (matchesReservation && typeof providerId === 'string' && providerId && typeof acceptedAt === 'string' && Number.isFinite(Date.parse(acceptedAt))) {
      const emailStatus = ['delivered', 'delayed', 'bounced', 'complained', 'suppressed'].includes(journalStatus)
        ? journalStatus as DPVacationWorkflow['accountant']['emailStatus']
        : 'accepted';
      await finalizeVacationAccountantSend(vacationRef, reservedId, reserved.tokenHash, providerId, acceptedAt, emailStatus ?? 'accepted');
      return { sent: true, idempotent: true, recipientEmail: reserved.recipientEmail ?? null };
    }
    retryPermitted = matchesReservation && journalStatus === 'failed' && journal.get('definitivelyFailed') === true && !providerId;
  }
  if (reserved.status === 'sending' && retryPermitted) {
    const failedAt = new Date().toISOString();
    const error = 'A tentativa anterior falhou. O envio pode ser solicitado novamente.';
    await dbAdmin.runTransaction(async (transaction) => {
      const fresh = await transaction.get(vacationRef);
      const currentWorkflow = fresh.get('workflow') as DPVacationWorkflow | undefined;
      if (currentWorkflow?.status !== 'active' || currentWorkflow.accountant.status !== 'sending'
        || currentWorkflow.accountant.communicationId !== reservedId || currentWorkflow.accountant.tokenHash !== reserved.tokenHash) {
        throw conflict('DP_VACATION_ACCOUNTANT_SEND_STATE', 'A solicitação mudou durante a conferência do envio.');
      }
      transaction.update(vacationRef, {
        'workflow.accountant.status': 'failed',
        'workflow.accountant.emailStatus': 'failed',
        'workflow.accountant.lastError': error,
        'workflow.updatedAt': failedAt,
        updatedAt: new Date(failedAt),
        updatedBy: 'system:vacation-accountant-email',
      });
    });
    return { sent: false, idempotent: true, recipientEmail: reserved.recipientEmail ?? null, error };
  }
  if (hasReservation && (reserved.status === 'sending' || !retryPermitted)) {
    throw conflict('DP_VACATION_ACCOUNTANT_CONFIRMATION_PENDING', 'O envio à contabilidade ainda aguarda confirmação do provedor.');
  }
  const userSnapshot = await dbAdmin.collection('users').doc(String(current.userId ?? '')).get();
  if (!userSnapshot.exists) throw conflict('DP_VACATION_EMPLOYEE_NOT_FOUND', 'A colaboradora vinculada às férias não foi encontrada.');
  const user = { id: userSnapshot.id, ...userSnapshot.data() } as User;
  const configuredContact = await resolveCompanyProcessContact('vacation')
    ?? await resolveCompanyProcessContact('onboarding');
  if (!configuredContact?.email) {
    throw conflict(
      'DP_VACATION_ACCOUNTANT_EMAIL_REQUIRED',
      'Cadastre no escritório de contabilidade um e-mail do Setor Pessoal marcado para férias ou integração.',
    );
  }
  const employeeName = requiredText(user.username, 'DP_VACATION_EMPLOYEE_NAME_REQUIRED', 'Informe o nome da colaboradora.');
  const startDate = requiredText(current.startDate, 'DP_VACATION_START_REQUIRED', 'Informe o início das férias.');
  const endDate = requiredText(current.endDate, 'DP_VACATION_END_REQUIRED', 'Informe o término das férias.');
  const expectedReturnDate = requiredText(current.returnDate, 'DP_VACATION_RETURN_REQUIRED', 'Informe a data de retorno.');
  const cycleId = requiredText(current.cycleId, 'DP_VACATION_CYCLE_REQUIRED', 'Informe o período aquisitivo.');
  const signedAt = requiredText(
    workflow.notice.signedAt,
    'DP_VACATION_NOTICE_SIGNED_AT_REQUIRED',
    'A data da assinatura do aviso ainda não está disponível.',
  );
  const [employee, cycleSnapshot] = await Promise.all([
    loadVacationEmployeeDocumentData(user),
    vacationCycleQuery(user.id, cycleId).get(),
  ]);
  const cyclePeriod = vacationCyclePeriod(cycleId, employee.employeeAdmissionDate);
  const cycleSummary = vacationCycleDocumentSummary(vacationCycleRecords(cycleSnapshot));
  const correctionReason = workflow.receipt.status === 'correction_requested'
    ? workflow.receipt.correctionReason ?? null
    : null;
  const correctionRound = reservedRound + Number(Boolean(correctionReason) && !hasReservation);
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  const tokenExpiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const communicationId = `vacation_accountant_${vacationId}_${correctionRound}`;
  const communicationRef = emailCommunications.doc(communicationId);
  const requestedAt = new Date().toISOString();
  await dbAdmin.runTransaction(async (transaction) => {
    const fresh = await transaction.get(vacationRef);
    if (!fresh.exists) throw notFound();
    const freshWorkflow = fresh.get('workflow') as DPVacationWorkflow;
    if (freshWorkflow.status !== 'active') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    const allowed = ['ready_to_send', 'failed'].includes(freshWorkflow.accountant.status)
      || (freshWorkflow.accountant.status === 'correction_requested' && freshWorkflow.receipt.status === 'correction_requested');
    if (!allowed || freshWorkflow.accountant.status !== reserved.status
      || freshWorkflow.accountant.communicationId !== reserved.communicationId
      || freshWorkflow.accountant.correctionRound !== reserved.correctionRound
      || (correctionReason && freshWorkflow.receipt.status !== 'correction_requested')
      || activeVacationReceiptDocuments(freshWorkflow.receipt).length) {
      throw conflict('DP_VACATION_ACCOUNTANT_SEND_STATE', 'A solicitação à contabilidade já foi iniciada ou não está disponível.');
    }
    transaction.update(vacationRef, {
      workflow: {
        ...freshWorkflow,
        accountant: {
          ...freshWorkflow.accountant,
          status: 'sending',
          recipientEmail: configuredContact.email,
          communicationId,
          sentAt: null,
          providerEmailId: null,
          emailStatus: 'pending',
          tokenHash,
          tokenExpiresAt,
          correctionRound,
          lastError: null,
        },
        updatedAt: requestedAt,
      },
      updatedAt: new Date(requestedAt),
      updatedBy: 'system:vacation-accountant-email',
    });
    transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), {
      vacationId,
      type: correctionReason ? 'VACATION_RECEIPT_CORRECTION_SEND_REQUESTED' : 'VACATION_ACCOUNTANT_SEND_REQUESTED',
      message: correctionReason ? 'Reenvio do recibo solicitado à contabilidade.' : 'Envio do aviso assinado à contabilidade iniciado.',
      at: requestedAt,
      actorId: 'system:vacation-workflow',
      actorEmail: null,
      actorName: 'Sistema',
      data: { recipientEmail: configuredContact.email, communicationId, correctionRound },
    });
  });

  let providerCallStarted = false;
  try {
    const [signedNotice] = await getStorage(adminApp)
      .bucket(firebaseClientConfig.storageBucket)
      .file(workflow.notice.signedStoragePath)
      .download();
    const actualHash = createHash('sha256').update(signedNotice).digest('hex');
    if (actualHash !== workflow.notice.signedHashSha256) {
      throw new AppError({
        code: 'DP_VACATION_SIGNED_NOTICE_INTEGRITY',
        kind: 'DATA_INTEGRITY',
        safeMessage: 'O aviso assinado falhou na conferência de integridade.',
        metadata: { vacationId },
      });
    }
    const uploadUrl = `${PUBLIC_RECRUITMENT_URL}/ferias/contabilidade/${token}`;
    const email = vacationAccountantEmailContent({
      employeeName,
      employeeCpf: formattedCpf(employee.employeeCpf),
      employeeRegistration: employee.employeeRegistration,
      acquisitionPeriodStart: cyclePeriod.acquisitionPeriodStart,
      acquisitionPeriodEnd: cyclePeriod.acquisitionPeriodEnd,
      vacationStartDate: startDate,
      vacationEndDate: endDate,
      vacationDays: Number(current.days),
      returnDate: expectedReturnDate,
      allowanceText: cycleSummary.allowanceText,
      thirteenthAdvanceText: cycleSummary.thirteenthAdvanceText,
      noticeSignedAt: formatBelemDateTime(signedAt),
      receiptUploadUrl: uploadUrl,
      correctionReason,
    });
    await communicationRef.set({
      vacationId,
      event: correctionReason ? 'vacation_receipt_correction' : 'vacation_accountant_request',
      category: correctionReason ? 'vacation_receipt_correction' : 'vacation_accountant_request',
      recipient: configuredContact.email,
      attemptHash: tokenHash,
      subject: email.subject,
      status: 'pending',
      providerId: null,
      acceptedAt: null,
      definitivelyFailed: false,
      attachmentHashSha256: actualHash,
      createdAt: requestedAt,
      updatedAt: requestedAt,
    }, { merge: true });

    const result = await sendEmail({
      idempotencyKey: tokenHash,
      onRequestStart: () => { providerCallStarted = true; },
      from: EMAIL_SENDERS.formalization,
      to: configuredContact.email,
      subject: email.subject,
      html: email.html,
      text: email.text,
      attachments: [{
        filename: `Aviso de férias assinado - ${employeeName}.pdf`,
        content: signedNotice.toString('base64'),
        contentType: 'application/pdf',
      }],
      tags: [
        { name: 'category', value: correctionReason ? 'vacation_receipt_correction' : 'vacation_accountant_request' },
        { name: 'vacation_id', value: vacationId.slice(0, 256) },
      ],
    });
    const sentAt = new Date().toISOString();
    await communicationRef.set({
      status: 'accepted',
      providerId: result.id,
      acceptedAt: sentAt,
      updatedAt: sentAt,
    }, { merge: true });
    await finalizeVacationAccountantSend(vacationRef, communicationId, tokenHash, result.id, sentAt);
    return { sent: true, idempotent: false, recipientEmail: configuredContact.email };
  } catch (error) {
    const rejected = error instanceof ResendHttpError && [400, 401, 403, 404, 422].includes(error.status);
    if (providerCallStarted && !rejected) {
      throw new AppError({
        code: 'DP_VACATION_ACCOUNTANT_CONFIRMATION_PENDING',
        kind: 'TRANSIENT_EXTERNAL',
        safeMessage: 'O envio à contabilidade aguarda confirmação. Consulte o envio antes de tentar novamente.',
        cause: error,
        metadata: { vacationId, communicationId },
      });
    }
    const failedAt = new Date().toISOString();
    const safeMessage = 'Não foi possível enviar a solicitação à contabilidade.';
    await communicationRef.set({
      vacationId, recipient: configuredContact.email, attemptHash: tokenHash,
      status: 'failed', definitivelyFailed: true, providerId: null, acceptedAt: null,
      lastError: safeMessage, failedAt, updatedAt: failedAt,
    }, { merge: true });
    await dbAdmin.runTransaction(async (transaction) => {
      const failedSnapshot = await transaction.get(vacationRef);
      if (!failedSnapshot.exists) return;
      const failedWorkflow = failedSnapshot.get('workflow') as DPVacationWorkflow | undefined;
      if (!failedWorkflow || failedWorkflow.status !== 'active' || failedWorkflow.accountant.status !== 'sending'
        || failedWorkflow.accountant.communicationId !== communicationId || failedWorkflow.accountant.tokenHash !== tokenHash) return;
      transaction.update(vacationRef, {
        workflow: {
          ...failedWorkflow,
          accountant: {
            ...failedWorkflow.accountant,
            status: 'failed',
            emailStatus: 'failed',
            lastError: safeMessage,
          },
          updatedAt: failedAt,
        },
        updatedAt: new Date(failedAt),
        updatedBy: 'system:vacation-accountant-email',
      });
    });
    throw new AppError({
      code: 'DP_VACATION_ACCOUNTANT_EMAIL_FAILED',
      kind: 'TRANSIENT_EXTERNAL',
      safeMessage,
      cause: error,
      metadata: { vacationId, communicationId },
    });
  }
}

async function attemptVacationAccountantDispatch(vacationId: string) {
  try {
    return await ensureVacationAccountantRequestSent(vacationId);
  } catch (error) {
    const failedAt = new Date().toISOString();
    const safeMessage = error instanceof AppError
      ? error.safeMessage
      : 'Não foi possível iniciar a solicitação à contabilidade.';
    const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
    await dbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(vacationRef);
      if (!snapshot.exists) return;
      const workflow = snapshot.get('workflow') as DPVacationWorkflow | undefined;
      if (!workflow || workflow.status !== 'active' || workflow.accountant.status !== 'ready_to_send'
        || activeVacationReceiptDocuments(workflow.receipt).length) return;
      transaction.update(vacationRef, {
        workflow: {
          ...workflow,
          accountant: { ...workflow.accountant, status: 'failed', lastError: safeMessage },
          updatedAt: failedAt,
        },
        updatedAt: new Date(failedAt),
        updatedBy: 'system:vacation-workflow',
      });
      transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), {
        vacationId,
        type: 'VACATION_ACCOUNTANT_SEND_FAILED',
        message: safeMessage,
        at: failedAt,
        actorId: 'system:vacation-workflow',
        actorEmail: null,
        actorName: 'Sistema',
        data: { errorCode: error instanceof AppError ? error.code : 'UNEXPECTED_ERROR' },
      });
    });
    return { sent: false, idempotent: false, recipientEmail: null, error: safeMessage };
  }
}

function workflowForStoredVacation(
  current: Record<string, unknown>,
  now: string,
  asOfDate: string,
) {
  return (current.workflow as DPVacationWorkflow | undefined)
    ?? createInitialVacationWorkflow({
      status: current.status as DPVacationRecord['status'],
      startDate: String(current.startDate ?? ''),
      endDate: String(current.endDate ?? ''),
      now,
      asOfDate,
    });
}

function participantMap(participants: DPVacationSignatureParticipant[]) {
  return Object.fromEntries(participants.map((participant) => [participant.providerSignatureId, participant]));
}

function participantsFromRequest(value: unknown): DPVacationSignatureParticipant[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.values(value as Record<string, unknown>).flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const participant = entry as Record<string, unknown>;
    const providerSignatureId = typeof participant.providerSignatureId === 'string'
      ? participant.providerSignatureId.trim()
      : '';
    const party = participant.party === 'company' ? 'company' : participant.party === 'employee' ? 'employee' : null;
    const email = typeof participant.email === 'string' ? participant.email.trim().toLowerCase() : '';
    const name = typeof participant.name === 'string' ? participant.name.trim() : '';
    const status = ['sent', 'viewed', 'signed', 'rejected', 'delivery_failed'].includes(String(participant.status))
      ? participant.status as DPVacationSignatureParticipant['status']
      : 'sent';
    if (!providerSignatureId || !party || !email || !name) return [];
    return [{
      ...participant,
      providerSignatureId,
      party,
      email,
      name,
      status,
    } as DPVacationSignatureParticipant];
  });
}

export async function createVacation(request: NextRequest, input: CreateVacationInput) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'request')) throw forbidden();
  if (input.status === 'APPROVED' && !canManageVacation(context, 'approve')) throw forbidden();

  const core = cleanedCore(input.vacation);
  const now = new Date().toISOString();
  const asOfDate = belemDateOnly();
  const vacationRef = dbAdmin.collection('dp_vacations').doc();
  const eventRef = dbAdmin.collection('dp_vacationEvents').doc();
  let created: Record<string, unknown> = {};

  await dbAdmin.runTransaction(async (transaction) => {
    const user = await assertTargetAccess(transaction, context, input.userId);
    const history = await relatedVacations(transaction, input.userId);
    validateAgainstHistory(history, core);
    const compliance = await vacationComplianceAnalysis(transaction, user, core, history, asOfDate, {
      candidateStatus: input.status,
    });
    if (input.status === 'APPROVED') assertVacationCompliance(compliance);
    const workflow = core.recordType === 'gozo'
      ? workflowWithLegalAnalysis(createInitialVacationWorkflow({
          status: input.status,
          startDate: core.startDate,
          endDate: core.endDate,
          now,
          asOfDate,
          actorId: context.decoded.uid,
        }), compliance, now, asOfDate)
      : undefined;
    const warnings = workflow?.legalAnalysis.checks
      .filter((check) => check.status === 'warning')
      .map((check) => check.message) ?? [];
    created = {
      userId: input.userId,
      ...core,
      entitledDays: compliance.entitledDays,
      status: input.status,
      warnings,
      ...(workflow ? { workflow } : {}),
      createdAt: new Date(now),
      updatedAt: new Date(now),
      createdBy: context.decoded.uid,
      updatedBy: context.decoded.uid,
    };
    if (input.status === 'APPROVED' && core.recordType === 'gozo') {
      const publicationFence = await preparePublicationFenceAdvance(transaction, context.workspace_id, [input.userId]);
      if (operationalGuardRequested()) await guardOccupancyWrite(transaction, context.workspace_id,
        vacationOccupancySlices({ beneficiaryUid: input.userId, startDate: core.startDate,
          endDate: core.endDate, addsOccupancy: true }), 2, 'any_absence');
      publicationFence.apply();
    }
    transaction.create(vacationRef, created);
    transaction.create(eventRef, vacationEvent(
      context,
      vacationRef.id,
      'VACATION_CREATED',
      core.recordType === 'gozo' ? 'Agendamento de férias registrado.' : 'Abono de férias registrado.',
      now,
      { cycleId: core.cycleId, status: input.status },
    ));
  });

  return { id: vacationRef.id, ...serialize(created) as Record<string, unknown> };
}

export async function generateVacationNotice(request: NextRequest, vacationId: string) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'approve')) throw forbidden();

  const now = new Date().toISOString();
  const asOfDate = belemDateOnly();
  const operationId = randomUUID();
  const documentId = randomUUID();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const requestedEventRef = dbAdmin.collection('dp_vacationEvents').doc();

  const source = await dbAdmin.runTransaction(async (transaction): Promise<{
    current: Record<string, unknown>;
    user: User;
    workflow: DPVacationWorkflow;
    cycleRecords: VacationCycleRecord[];
  }> => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    const user = await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    if (current.recordType !== 'gozo' || current.status !== 'APPROVED') {
      throw conflict('DP_VACATION_NOTICE_NOT_READY', 'Aprove o agendamento antes de gerar o aviso.');
    }
    const workflow = workflowForStoredVacation(current, now, asOfDate);
    if (workflow.status !== 'active') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (!['not_generated', 'failed', 'draft'].includes(workflow.notice.status)) {
      throw conflict(
        'DP_VACATION_NOTICE_GENERATION_STATE',
        workflow.notice.status === 'generating'
          ? 'O aviso já está sendo gerado.'
          : 'O aviso já foi gerado. Abra o documento para validá-lo.',
      );
    }
    const history = await relatedVacations(transaction, user.id);
    const compliance = await vacationComplianceAnalysis(
      transaction,
      user,
      coreFromStoredVacation(current),
      history,
      asOfDate,
      { ignoreId: vacationId, candidateStatus: 'APPROVED' },
    );
    assertVacationCompliance(compliance);
    const compliantWorkflow = workflowWithLegalAnalysis(workflow, compliance, now, asOfDate);
    const cycleId = requiredText(current.cycleId, 'DP_VACATION_CYCLE_REQUIRED', 'Informe o período aquisitivo.');
    const cycleSnapshot = await transaction.get(vacationCycleQuery(user.id, cycleId));
    const cycleRecords = vacationCycleRecords(cycleSnapshot);
    const nextWorkflow: DPVacationWorkflow = {
      ...compliantWorkflow,
      currentStage: 'notice',
      notice: {
        status: 'generating',
        documentId,
        generationOperationId: operationId,
        generationRequestedAt: now,
        generationErrorCode: null,
      },
      updatedAt: now,
    };
    transaction.update(vacationRef, {
      workflow: nextWorkflow,
      updatedAt: new Date(now),
      updatedBy: context.decoded.uid,
    });
    transaction.create(requestedEventRef, vacationEvent(
      context,
      vacationId,
      workflow.notice.status === 'draft'
        ? 'VACATION_NOTICE_REGENERATION_REQUESTED'
        : 'VACATION_NOTICE_GENERATION_REQUESTED',
      workflow.notice.status === 'draft'
        ? 'Nova geração do aviso de férias iniciada antes da validação.'
        : 'Geração do aviso de férias iniciada.',
      now,
      {
        operationId,
        documentId,
        ...(workflow.notice.status === 'draft' ? {
          replacedDocumentId: workflow.notice.documentId ?? null,
          replacedStoragePath: workflow.notice.storagePath ?? null,
        } : {}),
      },
    ));
    return { current, user, workflow: nextWorkflow, cycleRecords };
  });

  try {
    const current = source.current;
    const employeeName = requiredText(
      source.user.username,
      'DP_VACATION_EMPLOYEE_NAME_REQUIRED',
      'Informe o nome da colaboradora antes de gerar o aviso.',
    );
    const employeeEmail = requiredText(
      source.user.email,
      'DP_VACATION_EMPLOYEE_EMAIL_REQUIRED',
      'Informe o e-mail da colaboradora antes de gerar o aviso.',
    );
    const startDate = requiredText(current.startDate, 'DP_VACATION_START_REQUIRED', 'Informe o início das férias.');
    const endDate = requiredText(current.endDate, 'DP_VACATION_END_REQUIRED', 'Informe o término das férias.');
    const expectedReturnDate = requiredText(current.returnDate, 'DP_VACATION_RETURN_REQUIRED', 'Informe a data de retorno.');
    const cycleId = requiredText(current.cycleId, 'DP_VACATION_CYCLE_REQUIRED', 'Informe o período aquisitivo.');
    const [employer, employee] = await Promise.all([
      resolveVacationNoticeEmployer(),
      loadVacationEmployeeDocumentData(source.user),
    ]);
    const cyclePeriod = vacationCyclePeriod(cycleId, employee.employeeAdmissionDate);
    const cycleSummary = vacationCycleDocumentSummary(source.cycleRecords);
    const noticeLeadDays = source.workflow.legalAnalysis.noticeLeadDays;
    if (noticeLeadDays === null) {
      throw conflict('DP_VACATION_NOTICE_LEAD_TIME_REQUIRED', 'Não foi possível calcular a antecedência do aviso.');
    }
    const observations = noticeLeadDays < 30
      ? `Aviso emitido com ${noticeLeadDays} dias de antecedência. O prazo legal mínimo do art. 135 da CLT é de 30 dias.`
      : null;
    const fingerprintInput = {
      templateVersion: VACATION_NOTICE_TEMPLATE_VERSION,
      vacationId,
      userId: source.user.id,
      cycleId,
      startDate,
      endDate,
      returnDate: expectedReturnDate,
      days: Number(current.days),
      employeeName,
      employeeEmail,
      ...employee,
      ...cyclePeriod,
      ...cycleSummary,
      entitledDays: Number(current.entitledDays ?? vacationEntitlementDays(Number(current.unjustifiedAbsences ?? 0))),
      unjustifiedAbsences: Number(current.unjustifiedAbsences ?? 0),
      noticeLeadDays,
      observations,
      companyLegalName: employer.legalName,
      companyCnpj: VACATION_NOTICE_COMPANY_CNPJ,
      companyAddress: employer.address,
    };
    const sourceFingerprint = vacationSourceFingerprint(fingerprintInput);
    const buffer = await buildVacationNoticePdf({
      companyLegalName: employer.legalName,
      companyCnpj: VACATION_NOTICE_COMPANY_CNPJ,
      companyAddress: employer.address,
      employeeName,
      employeeCpf: employee.employeeCpf,
      employeeCtps: employee.employeeCtps,
      employeeRegistration: employee.employeeRegistration,
      employeeRole: employee.employeeRole,
      employeeAdmissionDate: employee.employeeAdmissionDate,
      employeeEmail,
      ...cyclePeriod,
      startDate,
      endDate,
      returnDate: expectedReturnDate,
      days: Number(current.days),
      entitledDays: Number(current.entitledDays ?? vacationEntitlementDays(Number(current.unjustifiedAbsences ?? 0))),
      allowanceText: cycleSummary.allowanceText,
      thirteenthAdvanceText: cycleSummary.thirteenthAdvanceText,
      unjustifiedAbsencesText: `${Number(current.unjustifiedAbsences ?? 0)} falta(s); direito calculado de ${Number(current.entitledDays ?? 30)} dias`,
      paymentDeadline: source.workflow.legalAnalysis.paymentDeadline ?? startDate,
      noticeLeadDays,
      observations,
      installments: cycleSummary.installments,
    });
    const hashSha256 = createHash('sha256').update(buffer).digest('hex');
    const fileName = `aviso-de-ferias-${safeFilePart(employeeName)}.pdf`;
    const storagePath = `hr/vacations/${vacationId}/notice/${operationId}.pdf`;
    await getStorage(adminApp)
      .bucket(firebaseClientConfig.storageBucket)
      .file(storagePath)
      .save(buffer, {
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: {
          contentType: 'application/pdf',
          cacheControl: 'private, max-age=0, no-store',
          metadata: { vacationId, operationId, documentId, hashSha256, sourceFingerprint },
        },
      });

    const generatedAt = new Date().toISOString();
    const generatedEventRef = dbAdmin.collection('dp_vacationEvents').doc();
    let generatedWorkflow: DPVacationWorkflow | null = null;
    await dbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(vacationRef);
      if (!snapshot.exists) throw notFound();
      const stored = snapshot.data() ?? {};
      await assertTargetAccess(transaction, context, String(stored.userId ?? ''));
      const workflow = workflowForStoredVacation(stored, generatedAt, asOfDate);
      if (workflow.status !== 'active'
        || workflow.notice.generationOperationId !== operationId
        || workflow.notice.status !== 'generating') {
        throw conflict('DP_VACATION_NOTICE_GENERATION_SUPERSEDED', 'A geração do aviso foi substituída por uma operação mais recente.');
      }
      generatedWorkflow = {
        ...workflow,
        notice: {
          status: 'draft',
          documentId,
          templateVersion: VACATION_NOTICE_TEMPLATE_VERSION,
          fileName,
          storagePath,
          hashSha256,
          sourceFingerprint,
          generationOperationId: operationId,
          generationRequestedAt: workflow.notice.generationRequestedAt ?? now,
          generatedAt,
          generatedBy: context.decoded.uid,
          generationErrorCode: null,
        },
        updatedAt: generatedAt,
      };
      transaction.update(vacationRef, {
        workflow: generatedWorkflow,
        updatedAt: new Date(generatedAt),
        updatedBy: context.decoded.uid,
      });
      transaction.create(generatedEventRef, vacationEvent(
        context,
        vacationId,
        'VACATION_NOTICE_GENERATED',
        'Aviso de férias gerado e aguardando validação do RH.',
        generatedAt,
        { documentId, hashSha256, sourceFingerprint, templateVersion: VACATION_NOTICE_TEMPLATE_VERSION },
      ));
    });
    return { id: vacationId, workflow: generatedWorkflow };
  } catch (error) {
    const failedAt = new Date().toISOString();
    const errorCode = error instanceof AppError ? error.code : 'DP_VACATION_NOTICE_GENERATION_FAILED';
    await dbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(vacationRef);
      if (!snapshot.exists) return;
      const stored = snapshot.data() ?? {};
      const workflow = workflowForStoredVacation(stored, failedAt, asOfDate);
      if (workflow.status !== 'active'
        || workflow.notice.generationOperationId !== operationId
        || workflow.notice.status !== 'generating') return;
      transaction.update(vacationRef, {
        workflow: {
          ...workflow,
          notice: {
            ...workflow.notice,
            status: 'failed',
            generationErrorCode: errorCode,
          },
          updatedAt: failedAt,
        },
        updatedAt: new Date(failedAt),
        updatedBy: context.decoded.uid,
      });
      transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
        context,
        vacationId,
        'VACATION_NOTICE_GENERATION_FAILED',
        'A geração do aviso de férias falhou.',
        failedAt,
        { operationId, errorCode },
      ));
    }).catch(() => undefined);
    if (error instanceof AppError) throw error;
    throw new AppError({
      code: 'DP_VACATION_NOTICE_GENERATION_FAILED',
      kind: 'UNEXPECTED_APPLICATION',
      safeMessage: 'Não foi possível gerar o aviso de férias.',
      cause: error,
      metadata: { vacationId, operationId },
    });
  }
}

export async function getVacationNoticeAsset(request: NextRequest, vacationId: string) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'view') && !canManageVacation(context, 'approve')) throw forbidden();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const asset = await dbAdmin.runTransaction(async (transaction): Promise<{
    storagePath: string;
    fileName: string;
    hashSha256: string;
  }> => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const notice = (current.workflow as DPVacationWorkflow | undefined)?.notice;
    const useSigned = notice?.status === 'signed'
      && Boolean(notice.signedStoragePath)
      && Boolean(notice.signedHashSha256);
    const storagePath = useSigned ? notice?.signedStoragePath : notice?.storagePath;
    const hashSha256 = useSigned ? notice?.signedHashSha256 : notice?.hashSha256;
    if (!storagePath || !notice?.fileName || !hashSha256) {
      throw new AppError({
        code: 'DP_VACATION_NOTICE_NOT_FOUND',
        kind: 'NOT_FOUND',
        safeMessage: 'O aviso ainda não está disponível.',
        httpStatus: 404,
      });
    }
    return {
      storagePath,
      fileName: useSigned
        ? notice.fileName.replace(/\.pdf$/i, '-assinado.pdf')
        : notice.fileName,
      hashSha256,
    };
  });
  const [buffer] = await getStorage(adminApp)
    .bucket(firebaseClientConfig.storageBucket)
    .file(asset.storagePath)
    .download();
  const actualHash = createHash('sha256').update(buffer).digest('hex');
  if (actualHash !== asset.hashSha256) {
    throw new AppError({
      code: 'DP_VACATION_NOTICE_INTEGRITY',
      kind: 'DATA_INTEGRITY',
      safeMessage: 'O arquivo do aviso falhou na conferência de integridade.',
      metadata: { vacationId },
    });
  }
  return { buffer, fileName: asset.fileName, hashSha256: actualHash };
}

export async function validateVacationNotice(request: NextRequest, vacationId: string) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'approve')) throw forbidden();
  const asOfDate = belemDateOnly();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);

  const draft = await dbAdmin.runTransaction(async (transaction): Promise<{
    storagePath: string;
    hashSha256: string;
    operationId: string;
  }> => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = workflowForStoredVacation(current, new Date().toISOString(), asOfDate);
    if (workflow.status !== 'active' || current.status !== 'APPROVED') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (workflow.notice.status !== 'draft'
      || !workflow.notice.storagePath
      || !workflow.notice.hashSha256
      || !workflow.notice.generationOperationId) {
      throw conflict('DP_VACATION_NOTICE_NOT_DRAFT', 'Gere e abra o aviso antes de validá-lo.');
    }
    return {
      storagePath: workflow.notice.storagePath,
      hashSha256: workflow.notice.hashSha256,
      operationId: workflow.notice.generationOperationId,
    };
  });

  const [buffer] = await getStorage(adminApp)
    .bucket(firebaseClientConfig.storageBucket)
    .file(draft.storagePath)
    .download();
  const actualHash = createHash('sha256').update(buffer).digest('hex');
  if (actualHash !== draft.hashSha256) {
    throw new AppError({
      code: 'DP_VACATION_NOTICE_INTEGRITY',
      kind: 'DATA_INTEGRITY',
      safeMessage: 'O arquivo do aviso falhou na conferência de integridade.',
      metadata: { vacationId },
    });
  }

  const validatedAt = new Date().toISOString();
  const eventRef = dbAdmin.collection('dp_vacationEvents').doc();
  let validatedWorkflow: DPVacationWorkflow | null = null;
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = workflowForStoredVacation(current, validatedAt, asOfDate);
    if (workflow.status !== 'active' || current.status !== 'APPROVED') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (workflow.notice.status !== 'draft'
      || workflow.notice.generationOperationId !== draft!.operationId
      || workflow.notice.hashSha256 !== actualHash) {
      throw conflict('DP_VACATION_NOTICE_CHANGED', 'O aviso foi alterado durante a conferência. Abra-o novamente.');
    }
    validatedWorkflow = {
      ...workflow,
      notice: {
        ...workflow.notice,
        status: 'validated',
        validatedAt,
        validatedBy: context.decoded.uid,
      },
      updatedAt: validatedAt,
    };
    transaction.update(vacationRef, {
      workflow: validatedWorkflow,
      updatedAt: new Date(validatedAt),
      updatedBy: context.decoded.uid,
    });
    transaction.create(eventRef, vacationEvent(
      context,
      vacationId,
      'VACATION_NOTICE_VALIDATED',
      'Aviso de férias validado pelo RH e liberado para envio.',
      validatedAt,
      { documentId: workflow.notice.documentId, hashSha256: actualHash },
    ));
  });
  return { id: vacationId, workflow: validatedWorkflow };
}

export async function sendVacationNotice(
  request: NextRequest,
  vacationId: string,
  input: { complianceOverrideReason?: string } = {},
) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'approve')) throw forbidden();
  if (autentiqueSandboxEnabled()) {
    throw conflict(
      'DP_VACATION_NOTICE_SANDBOX_BLOCKED',
      'O envio pela tela está bloqueado no ambiente local. Use a aplicação em produção para enviar o aviso definitivo.',
    );
  }
  const asOfDate = belemDateOnly();
  const requestedAt = new Date().toISOString();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const prepared = await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    const user = await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = workflowForStoredVacation(current, requestedAt, asOfDate);
    if (workflow.status !== 'active' || current.status !== 'APPROVED') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (workflow.notice.status !== 'validated'
      || !workflow.notice.storagePath
      || !workflow.notice.fileName
      || !workflow.notice.hashSha256
      || !workflow.notice.documentId) {
      throw conflict('DP_VACATION_NOTICE_NOT_VALIDATED', 'Valide o aviso antes de enviá-lo.');
    }
    if (workflow.notice.templateVersion !== VACATION_NOTICE_TEMPLATE_VERSION) {
      throw conflict(
        'DP_VACATION_NOTICE_TEMPLATE_OUTDATED',
        'O modelo do aviso foi atualizado. Gere e valide o documento novamente antes do envio.',
      );
    }
    const history = await relatedVacations(transaction, user.id);
    const compliance = await vacationComplianceAnalysis(
      transaction,
      user,
      coreFromStoredVacation(current),
      history,
      asOfDate,
      { ignoreId: vacationId, candidateStatus: 'APPROVED' },
    );
    assertVacationCompliance(compliance);
    if ((compliance.noticeLeadDays ?? -1) < 30 && !input.complianceOverrideReason) {
      throw conflict(
        'DP_VACATION_NOTICE_EXCEPTION_REASON_REQUIRED',
        'O aviso está fora da antecedência legal. Informe uma justificativa formal para registrar a exceção.',
      );
    }
    const complianceStatus = (compliance.noticeLeadDays ?? -1) >= 30 ? 'compliant' as const : 'exception' as const;
    const updatedWorkflow = workflowWithLegalAnalysis(workflow, compliance, requestedAt, asOfDate);
    updatedWorkflow.legalAnalysis = {
      ...updatedWorkflow.legalAnalysis,
      noticeReferenceAt: requestedAt,
      noticeCompliance: complianceStatus,
      noticeExceptionReason: complianceStatus === 'exception' ? input.complianceOverrideReason ?? null : null,
      noticeExceptionAt: complianceStatus === 'exception' ? requestedAt : null,
      noticeExceptionBy: complianceStatus === 'exception' ? context.decoded.uid : null,
    };
    return { current, user, workflow: updatedWorkflow };
  });

  const employeeEmail = requiredText(
    prepared.user.email,
    'DP_VACATION_EMPLOYEE_EMAIL_REQUIRED',
    'Informe o e-mail da colaboradora antes do envio.',
  ).toLowerCase();
  const employeeName = requiredText(
    prepared.user.username,
    'DP_VACATION_EMPLOYEE_NAME_REQUIRED',
    'Informe o nome da colaboradora antes do envio.',
  );
  const [buffer] = await getStorage(adminApp)
    .bucket(firebaseClientConfig.storageBucket)
    .file(prepared.workflow.notice.storagePath!)
    .download();
  const actualHash = createHash('sha256').update(buffer).digest('hex');
  if (actualHash !== prepared.workflow.notice.hashSha256) {
    throw new AppError({
      code: 'DP_VACATION_NOTICE_INTEGRITY',
      kind: 'DATA_INTEGRITY',
      safeMessage: 'O arquivo do aviso falhou na conferência de integridade.',
      metadata: { vacationId },
    });
  }

  const signers: VacationSigner[] = [
    {
      party: 'employee',
      name: employeeName,
      email: employeeEmail,
      avatarUrl: prepared.user.avatarUrl ?? null,
    },
  ];
  const signatureRequestRef = hrDbAdmin.collection('hrSignatureRequests').doc(
    `vacation_notice_${vacationId}_${prepared.workflow.notice.documentId}`,
  );
  const eventRef = dbAdmin.collection('dp_vacationEvents').doc();
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = workflowForStoredVacation(current, requestedAt, asOfDate);
    if (workflow.status !== 'active' || current.status !== 'APPROVED') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (workflow.notice.status !== 'validated'
      || workflow.notice.documentId !== prepared.workflow.notice.documentId
      || workflow.notice.hashSha256 !== actualHash
      || workflow.notice.templateVersion !== VACATION_NOTICE_TEMPLATE_VERSION) {
      throw conflict('DP_VACATION_NOTICE_CHANGED', 'O aviso mudou antes do envio. Abra-o novamente.');
    }
    transaction.update(vacationRef, {
      workflow: {
        ...workflow,
        legalAnalysis: prepared.workflow.legalAnalysis,
        notice: {
          ...workflow.notice,
          status: 'sending',
          signatureRequestId: signatureRequestRef.id,
          sendErrorCode: null,
        },
        updatedAt: requestedAt,
      },
      updatedAt: new Date(requestedAt),
      updatedBy: context.decoded.uid,
    });
    transaction.create(eventRef, vacationEvent(
      context,
      vacationId,
      'VACATION_NOTICE_SEND_REQUESTED',
      'Envio do aviso de férias solicitado.',
      requestedAt,
      {
        signatureRequestId: signatureRequestRef.id,
        documentId: workflow.notice.documentId,
        noticeLeadDays: prepared.workflow.legalAnalysis.noticeLeadDays,
        noticeCompliance: prepared.workflow.legalAnalysis.noticeCompliance,
        noticeExceptionReason: prepared.workflow.legalAnalysis.noticeExceptionReason ?? null,
      },
    ));
  });
  const signatureDocumentName = buildSignatureDocumentName({ department: 'RH', documentType: 'Férias', holderName: employeeName });
  await signatureRequestRef.set({
    ...signaturePersonFields({ subject: { namespace: 'main.users', id: prepared.user.id }, employeeSigns: true, actorUserId: context.decoded.uid }),
    type: 'vacation_notice_signature',
    purpose: 'vacation_notice',
    status: 'sending',
    provider: 'autentique',
    vacationId,
    employeeId: prepared.user.id,
    documentId: prepared.workflow.notice.documentId,
    documentStoragePath: prepared.workflow.notice.storagePath,
    documentHash: actualHash,
    documentName: signatureDocumentName,
    signers,
    requestedAt,
    requestedBy: context.decoded.uid,
    requestedByName: actorName(context),
    updatedAt: requestedAt,
  });

  let createdProviderDocumentId: string | null = null;
  try {
    const created = await createAutentiqueDocument({
      buffer,
      fileName: buildSignatureFileName(signatureDocumentName, 'pdf'),
      documentName: signatureDocumentName,
      message: 'Confira o período informado e assine eletronicamente o aviso de férias.',
      signers: [
        {
          email: signers[0].email,
          name: signers[0].name,
          action: 'SIGN',
          positions: [{ x: '39.0', y: '56.0', z: 1, element: 'SIGNATURE' }],
        },
      ],
    });
    createdProviderDocumentId = created.document.id;
    const sentAt = new Date().toISOString();
    const participants = vacationParticipantsFromProvider({
      signatures: created.document.signatures,
      signers,
      invitedAt: sentAt,
    });
    await signatureRequestRef.set({
      status: 'sent',
      sandbox: created.sandbox,
      providerDocumentId: created.document.id,
      providerCreatedAt: created.document.created_at,
      providerSignatures: created.document.signatures,
      participants: participantMap(participants),
      sentAt,
      updatedAt: sentAt,
    }, { merge: true });
    let sentWorkflow: DPVacationWorkflow | null = null;
    await dbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(vacationRef);
      if (!snapshot.exists) throw notFound();
      const current = snapshot.data() ?? {};
      const workflow = workflowForStoredVacation(current, sentAt, asOfDate);
      if (workflow.status !== 'active') {
        throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
      }
      if (workflow.notice.signatureRequestId !== signatureRequestRef.id
        || !['sending', 'sent'].includes(workflow.notice.status)) {
        throw conflict('DP_VACATION_NOTICE_SEND_SUPERSEDED', 'O envio foi substituído por outra operação.');
      }
      sentWorkflow = {
        ...workflow,
        legalAnalysis: {
          ...workflow.legalAnalysis,
          noticeReferenceAt: sentAt,
          noticeLeadDays: analyzeVacationScheduling({
            startDate: String(current.startDate ?? ''),
            endDate: String(current.endDate ?? ''),
            asOfDate: sentAt.slice(0, 10),
          }).noticeLeadDays,
        },
        notice: {
          ...workflow.notice,
          status: 'sent',
          providerDocumentId: created.document.id,
          participants,
          sentAt,
          sentBy: context.decoded.uid,
          sendErrorCode: null,
        },
        updatedAt: sentAt,
      };
      transaction.update(vacationRef, {
        workflow: sentWorkflow,
        updatedAt: new Date(sentAt),
        updatedBy: context.decoded.uid,
      });
      transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
        context,
        vacationId,
        'VACATION_NOTICE_SENT',
        'Aviso de férias enviado para assinatura da colaboradora.',
        sentAt,
        { signatureRequestId: signatureRequestRef.id, providerDocumentId: created.document.id },
      ));
    });
    return { id: vacationId, workflow: sentWorkflow };
  } catch (error) {
    if (createdProviderDocumentId) {
      await syncVacationNoticeSignatureRequest({
        vacationId,
        signatureRequestId: signatureRequestRef.id,
      }).catch(() => undefined);
      return { id: vacationId, recoveredFromProjectionFailure: true };
    }
    const failedAt = new Date().toISOString();
    const errorCode = error instanceof AppError ? error.code : 'DP_VACATION_NOTICE_SEND_FAILED';
    await Promise.all([
      signatureRequestRef.set({
        status: 'failed',
        errorCode,
        updatedAt: failedAt,
      }, { merge: true }).catch(() => undefined),
      dbAdmin.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(vacationRef);
        if (!snapshot.exists) return;
        const current = snapshot.data() ?? {};
        const workflow = workflowForStoredVacation(current, failedAt, asOfDate);
        if (workflow.status !== 'active'
          || workflow.notice.signatureRequestId !== signatureRequestRef.id
          || workflow.notice.status !== 'sending') return;
        transaction.update(vacationRef, {
          workflow: {
            ...workflow,
            notice: {
              ...workflow.notice,
              status: 'validated',
              sendErrorCode: errorCode,
            },
            updatedAt: failedAt,
          },
          updatedAt: new Date(failedAt),
          updatedBy: context.decoded.uid,
        });
        transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
          context,
          vacationId,
          'VACATION_NOTICE_SEND_FAILED',
          'O envio do aviso de férias falhou.',
          failedAt,
          { signatureRequestId: signatureRequestRef.id, errorCode },
        ));
      }).catch(() => undefined),
    ]);
    if (error instanceof AppError) throw error;
    throw new AppError({
      code: 'DP_VACATION_NOTICE_SEND_FAILED',
      kind: 'TRANSIENT_EXTERNAL',
      safeMessage: 'Não foi possível enviar o aviso para assinatura.',
      cause: error,
      metadata: { vacationId, signatureRequestId: signatureRequestRef.id },
    });
  }
}

export async function syncVacationNoticeSignatureRequest(params: {
  vacationId: string;
  signatureRequestId: string;
}) {
  const requestRef = hrDbAdmin.collection('hrSignatureRequests').doc(params.signatureRequestId);
  const request = await requestRef.get();
  if (!request.exists
    || request.get('vacationId') !== params.vacationId
    || request.get('purpose') !== 'vacation_notice') return null;
  const participants = participantsFromRequest(request.get('participants'));
  const providerStatus = String(request.get('status') ?? 'sent');
  const providerDocumentId = typeof request.get('providerDocumentId') === 'string'
    ? String(request.get('providerDocumentId'))
    : null;
  const signedUrl = typeof request.get('signedFileUrl') === 'string'
    ? String(request.get('signedFileUrl'))
    : '';
  const vacationRef = dbAdmin.collection('dp_vacations').doc(params.vacationId);
  const vacationBeforeSync = await vacationRef.get();
  if (!vacationBeforeSync.exists) throw notFound();
  if ((vacationBeforeSync.get('workflow') as DPVacationWorkflow | undefined)?.status !== 'active') {
    return { changed: false, signed: false };
  }

  if (providerStatus === 'signed' && signedUrl) {
    const buffer = await downloadVacationAutentiqueSignedPdf(signedUrl);
    const signedHashSha256 = createHash('sha256').update(buffer).digest('hex');
    const signedStoragePath = `hr/vacations/${params.vacationId}/notice/signed/${params.signatureRequestId}-${signedHashSha256}.pdf`;
    await saveImmutableVacationPdf({
      storagePath: signedStoragePath,
      buffer,
      metadata: {
        vacationId: params.vacationId,
        signatureRequestId: params.signatureRequestId,
        documentKind: 'vacation_notice_signed',
      },
    });
    const signedAt = typeof request.get('signedAt') === 'string'
      ? String(request.get('signedAt'))
      : new Date().toISOString();
    let changed = false;
    await dbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(vacationRef);
      if (!snapshot.exists) throw notFound();
      const current = snapshot.data() ?? {};
      const workflow = workflowForStoredVacation(current, signedAt, belemDateOnly());
      if (workflow.status !== 'active') return;
      if (workflow.notice.signatureRequestId !== params.signatureRequestId) return;
      if (workflow.notice.status === 'signed' && workflow.notice.signedHashSha256 === signedHashSha256) return;
      const nextWorkflow: DPVacationWorkflow = {
        ...workflow,
        legalAnalysis: {
          ...workflow.legalAnalysis,
          noticeAcknowledgedAt: signedAt,
        },
        currentStage: 'accountant',
        steps: workflow.steps.map((step) => {
          if (step.id === 'notice') {
            return { ...step, status: 'completed', completedAt: signedAt, completedBy: 'system:autentique' };
          }
          if (step.id === 'accountant') {
            return { ...step, status: 'in_progress', startedAt: step.startedAt ?? signedAt };
          }
          return step;
        }),
        notice: {
          ...workflow.notice,
          status: 'signed',
          providerDocumentId,
          participants,
          signedAt,
          signedStoragePath,
          signedHashSha256,
        },
        accountant: {
          ...workflow.accountant,
          status: workflow.accountant.status === 'not_started' ? 'ready_to_send' : workflow.accountant.status,
        },
        updatedAt: signedAt,
      };
      transaction.update(vacationRef, {
        workflow: nextWorkflow,
        updatedAt: new Date(signedAt),
        updatedBy: 'system:autentique',
      });
      transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), {
        vacationId: params.vacationId,
        type: 'VACATION_NOTICE_SIGNED',
        message: 'Aviso de férias assinado e arquivado.',
        at: signedAt,
        actorId: 'system:autentique',
        actorEmail: null,
        actorName: 'Autentique',
        data: { signatureRequestId: params.signatureRequestId, signedHashSha256 },
      });
      changed = true;
    });
    await requestRef.set({
      archiveStatus: 'completed',
      signedStoragePath,
      signedHashSha256,
      updatedAt: new Date().toISOString(),
    }, { merge: true });
    const accountantDispatch = await attemptVacationAccountantDispatch(params.vacationId);
    return { changed, signed: true, accountantDispatch };
  }

  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    const workflow = workflowForStoredVacation(current, new Date().toISOString(), belemDateOnly());
    if (workflow.status !== 'active' || workflow.notice.signatureRequestId !== params.signatureRequestId) return;
    transaction.update(vacationRef, {
      workflow: {
        ...workflow,
        notice: {
          ...workflow.notice,
          status: workflow.notice.status === 'sending' ? 'sent' : workflow.notice.status,
          providerDocumentId: workflow.notice.providerDocumentId ?? providerDocumentId,
          participants,
        },
        updatedAt: new Date().toISOString(),
      },
      updatedAt: new Date(),
      updatedBy: 'system:autentique',
    });
  });
  return { changed: true, signed: false };
}

export async function syncVacationNotice(request: NextRequest, vacationId: string) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'view') && !canManageVacation(context, 'approve')) throw forbidden();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const signature = await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    if (workflow?.status !== 'active') throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    const notice = workflow.notice;
    if (!notice?.signatureRequestId || !notice.providerDocumentId) {
      throw conflict('DP_VACATION_NOTICE_NOT_SENT', 'O aviso ainda não foi enviado para assinatura.');
    }
    return {
      signatureRequestId: notice.signatureRequestId,
      providerDocumentId: notice.providerDocumentId,
      signers: notice.participants?.map((participant) => ({
        party: participant.party,
        name: participant.name,
        email: participant.email,
        avatarUrl: participant.avatarUrl,
      })) ?? [],
      invitedAt: notice.sentAt ?? new Date().toISOString(),
    };
  });
  const provider = await getAutentiqueDocumentSignatures(signature.providerDocumentId);
  const participants = vacationParticipantsFromProvider({
    signatures: provider.signatures,
    signers: signature.signers,
    invitedAt: signature.invitedAt,
  });
  const now = new Date().toISOString();
  await hrDbAdmin.collection('hrSignatureRequests').doc(signature.signatureRequestId).set({
    status: provider.completed ? 'signed' : 'sent',
    participants: participantMap(participants),
    ...(provider.signedUrl ? { signedFileUrl: provider.signedUrl } : {}),
    ...(provider.completed ? { signedAt: now } : {}),
    updatedAt: now,
  }, { merge: true });
  await syncVacationNoticeSignatureRequest({
    vacationId,
    signatureRequestId: signature.signatureRequestId,
  });
  return { id: vacationId, synchronizedAt: now, completed: provider.completed };
}

export async function sendVacationToAccountant(request: NextRequest, vacationId: string) {
  const context = await requireUser(request);
  if (!currentWorkspaceMember(context) || !canManageVacation(context, 'approve')) throw forbidden();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    const employeeId = snapshot.get('userId');
    if (!snapshot.exists || !localWorkspaceRecord(snapshot.data())
      || typeof employeeId !== 'string' || !employeeId || employeeId.includes('/')) throw notFound();
    await assertCurrentVacationReceiptAccess(transaction, context, employeeId, 'approve');
  });
  return { id: vacationId, ...(await ensureVacationAccountantRequestSent(vacationId)) };
}

async function requireVacationApprovalAccess(request: NextRequest, vacationId: string) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'approve')) throw forbidden();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const result = await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    const user = await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    return { current, user };
  });
  return { context, vacationRef, ...result };
}

function vacationPaymentStatus(status: string): DPVacationWorkflow['payment']['status'] {
  if (status === 'awaiting_financial_authorization') return 'awaiting_financial_authorization';
  if (status === 'ready_to_submit') return 'ready_to_submit';
  if (status === 'awaiting_bank_approval') return 'awaiting_bank_approval';
  if (status === 'scheduled') return 'scheduled';
  if (status === 'paid') return 'paid';
  if (['failed', 'rejected', 'approval_expired', 'cancelled'].includes(status)) return 'failed';
  return 'processing';
}

function dateTimestamp(value: string) {
  return Timestamp.fromDate(new Date(`${value}T12:00:00-03:00`));
}

async function prepareVacationPaymentControl(
  vacationId: string,
  context: ServerUserContext,
) {
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const now = new Date().toISOString();
  const prepared = await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    const user = await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    if (!workflow || workflow.status !== 'active') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (workflow.receipt.status !== 'approved' || !workflow.receipt.reviewedValues) {
      throw conflict('DP_VACATION_RECEIPT_NOT_APPROVED', 'Aprove o recibo e os valores antes de preparar o pagamento.');
    }
    if (workflow.payment.paymentRequestId) {
      return { current, user, workflow, idempotent: true };
    }
    if (workflow.payment.status === 'preparing') {
      throw conflict('DP_VACATION_PAYMENT_PREPARING', 'A preparação do pagamento já está em andamento.');
    }
    const nextWorkflow: DPVacationWorkflow = {
      ...workflow,
      currentStage: 'payment',
      steps: workflow.steps.map((step) => {
        if (step.id === 'receipt_review') {
          return { ...step, status: 'completed', completedAt: workflow.receipt.approvedAt ?? now, completedBy: workflow.receipt.approvedBy ?? context.decoded.uid };
        }
        if (step.id === 'payment') return { ...step, status: 'in_progress', startedAt: step.startedAt ?? now };
        return step;
      }),
      payment: { ...workflow.payment, status: 'preparing', amount: workflow.receipt.reviewedValues.netAmount, lastError: null },
      updatedAt: now,
    };
    transaction.update(vacationRef, {
      workflow: nextWorkflow,
      updatedAt: new Date(now),
      updatedBy: context.decoded.uid,
    });
    transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
      context,
      vacationId,
      'VACATION_PAYMENT_PREPARATION_STARTED',
      'Criação da despesa e da solicitação de pagamento iniciada.',
      now,
      { amount: workflow.receipt.reviewedValues.netAmount },
    ));
    return { current, user, workflow: nextWorkflow, idempotent: false };
  });

  if (prepared.idempotent && prepared.workflow.payment.paymentRequestId) {
    return getPaymentRequest(prepared.workflow.payment.paymentRequestId);
  }

  try {
    const amount = Number(prepared.workflow.receipt.reviewedValues?.netAmount ?? 0);
    const dueAt = requiredText(
      prepared.workflow.payment.dueAt,
      'DP_VACATION_PAYMENT_DUE_REQUIRED',
      'O prazo legal do pagamento não foi calculado.',
    );
    const scheduledFor = dueAt < belemDateOnly() ? belemDateOnly() : dueAt;
    const employer = await resolveVacationEmployer(prepared.user);
    const employeeName = requiredText(prepared.user.username, 'DP_VACATION_EMPLOYEE_NAME_REQUIRED', 'Informe o nome da colaboradora.');
    const employeeId = getHrEmployeeId(prepared.user);
    if (!employeeId) {
      throw conflict('DP_VACATION_HR_EMPLOYEE_REQUIRED', 'Vincule a colaboradora ao cadastro do RH antes de preparar o pagamento.');
    }
    const financialUnit = prepared.user.unitId
      ? await dbAdmin.collection('dp_units').doc(prepared.user.unitId).get()
      : null;
    const resultCenter = String(financialUnit?.get('name') ?? '').trim() || null;
    const expenseId = `vacation_${vacationId}`;
    const expenseRef = financialDbAdmin.collection('expenses').doc(expenseId);
    await financialDbAdmin.runTransaction(async (transaction) => {
      const existing = await transaction.get(expenseRef);
      if (existing.exists) {
        if (existing.get('sourceType') !== 'vacation'
          || existing.get('sourceId') !== vacationId
          || Math.abs(Number(existing.get('totalValue') ?? 0) - amount) > 0.01) {
          throw conflict('DP_VACATION_EXPENSE_CONFLICT', 'A despesa existente diverge do recibo aprovado.');
        }
        return;
      }
      const dueDate = dateTimestamp(dueAt);
      const competenceDate = dateTimestamp(String(prepared.current.startDate ?? dueAt));
      transaction.create(expenseRef, {
        workspaceId: context.workspace_id,
        sourceType: 'vacation',
        sourceId: vacationId,
        originModule: 'hr_vacation',
        originStatus: 'approved',
        description: `Férias — ${employeeName}`,
        supplier: employeeName,
        employeeId,
        employeeName,
        accountPlan: VACATION_ACCOUNT_ID,
        accountId: VACATION_ACCOUNT_ID,
        accountPlanName: VACATION_ACCOUNT_NAME,
        referenceResultCenterId: prepared.user.unitId || null,
        referenceResultCenterName: resultCenter,
        resultCenter,
        resultCenterId: prepared.user.unitId || null,
        resultCenterName: resultCenter,
        totalValue: amount,
        competenceDate,
        ...financialExpenseAccountingFields({ competenceDate }),
        dueDate,
        paymentMethod: 'single',
        plannedPaymentMethodType: 'pix',
        installments: [{ number: 1, dueDate, value: amount, status: 'pending' }],
        status: 'pending',
        createdAt: Timestamp.now(),
        createdBy: context.decoded.uid,
        updatedAt: Timestamp.now(),
        updatedBy: context.decoded.uid,
      });
    });

    const payment = await createPaymentRequest({
      sourceType: 'vacation',
      sourceId: vacationId,
      expenseId,
      beneficiaryReference: { sourceType: 'employee', sourceId: employeeId },
      legalEntitySnapshot: {
        entityId: employer.entityId,
        legalName: employer.legalName,
        cnpj: employer.cnpj,
      },
      amount,
      description: `Férias — ${employeeName}`,
      scheduledFor,
    }, {
      uid: context.decoded.uid,
      email: context.decoded.email,
      name: actorName(context),
    });
    const paymentStatus = vacationPaymentStatus(payment.status);
    const completedAt = new Date().toISOString();
    await dbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(vacationRef);
      if (!snapshot.exists) throw notFound();
      const workflow = snapshot.get('workflow') as DPVacationWorkflow;
      if (workflow.status !== 'active') {
        throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
      }
      transaction.update(vacationRef, {
        workflow: {
          ...workflow,
          currentStage: 'payment',
          steps: workflow.steps.map((step) => step.id === 'payment'
            ? { ...step, status: 'waiting_external', dueAt, note: 'Aguardando autorização do Financeiro.' }
            : step),
          payment: {
            ...workflow.payment,
            status: paymentStatus,
            dueAt,
            scheduledFor,
            amount: payment.amount,
            expenseId,
            paymentRequestId: payment.id,
            lastError: null,
          },
          updatedAt: completedAt,
        },
        updatedAt: new Date(completedAt),
        updatedBy: context.decoded.uid,
      });
      transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
        context,
        vacationId,
        'VACATION_PAYMENT_PREPARED',
        'Despesa criada e pagamento encaminhado para autorização do Financeiro.',
        completedAt,
        { paymentRequestId: payment.id, expenseId, amount: payment.amount, dueAt, scheduledFor },
      ));
    });
    await hrDbAdmin.collection('hrNotifications').doc(`vacation_payment_${vacationId}`).set({
      type: 'vacation_payment_authorization',
      status: 'pending',
      vacationId,
      employeeId,
      title: `Pagamento de férias — ${employeeName}`,
      message: `Autorize o pagamento de ${payment.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}, programado para ${scheduledFor}.`,
      channels: ['in_app'],
      recipient: { strategy: 'financial_pool' },
      paymentRequestId: payment.id,
      createdAt: completedAt,
      updatedAt: completedAt,
    }, { merge: true });
    return payment;
  } catch (error) {
    const failedAt = new Date().toISOString();
    const safeMessage = error instanceof AppError
      ? error.safeMessage
      : 'Não foi possível preparar o pagamento. Confira o vínculo, o CPF e a chave Pix da colaboradora.';
    const reference = reportSystemError({
      error,
      source: 'server_action',
      operation: 'prepare-vacation-payment',
      routeOrJob: '/api/dp/vacations/[vacationId]',
      metadata: { vacationId },
    });
    await dbAdmin.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(vacationRef);
      if (!snapshot.exists) return;
      const workflow = snapshot.get('workflow') as DPVacationWorkflow;
      if (workflow.status !== 'active' || workflow.payment.paymentRequestId) return;
      transaction.update(vacationRef, {
        workflow: {
          ...workflow,
          payment: { ...workflow.payment, status: 'failed', lastError: safeMessage },
          steps: workflow.steps.map((step) => step.id === 'payment'
            ? { ...step, status: 'blocked', note: safeMessage }
            : step),
          updatedAt: failedAt,
        },
        updatedAt: new Date(failedAt),
        updatedBy: context.decoded.uid,
      });
      transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
        context,
        vacationId,
        'VACATION_PAYMENT_PREPARATION_FAILED',
        safeMessage,
        failedAt,
        { eventId: reference.eventId },
      ));
    });
    return null;
  }
}

export async function selectVacationReceiptDocument(
  request: NextRequest,
  vacationId: string,
  documentId: string,
) {
  const { context, vacationRef } = await requireVacationApprovalAccess(request, vacationId);
  const now = new Date().toISOString();
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    if (!workflow || workflow.status !== 'active' || workflow.receipt.status !== 'review_pending') {
      throw conflict('DP_VACATION_RECEIPT_SELECTION_NOT_READY', 'Os arquivos ainda não estão prontos para a seleção do RH.');
    }
    const documents = vacationReceiptDocuments(workflow.receipt);
    const selected = documents.find((document) => (
      document.id === documentId && document.status !== 'superseded' && document.status !== 'discarded'
    ));
    if (!selected || selected.status === 'processing') {
      throw conflict('DP_VACATION_RECEIPT_DOCUMENT_NOT_READY', 'O arquivo selecionado não está disponível para confirmação.');
    }
    const nextDocuments: DPVacationReceiptDocument[] = documents.map((document) => {
      if (document.status === 'superseded' || document.status === 'discarded') return document;
      return { ...document, status: document.id === selected.id ? 'selected' : document.analysis ? 'review_pending' : 'analysis_failed' };
    });
    const nextWorkflow: DPVacationWorkflow = {
      ...workflow,
      receipt: {
        ...workflow.receipt,
        documents: nextDocuments,
        selectedDocumentId: selected.id,
        selectedAt: now,
        selectedBy: context.decoded.uid,
        originalDocumentId: selected.id,
        originalFileName: selected.fileName,
        originalMimeType: selected.mimeType,
        originalStoragePath: selected.storagePath,
        originalHashSha256: selected.hashSha256,
        originalSize: selected.size,
        originalUploadedAt: selected.uploadedAt,
        originalUploadedBy: selected.uploadedBy,
        analysis: selected.analysis ?? null,
        reviewedValues: null,
        reviewNotes: null,
        reviewOverrideReason: null,
        identityMismatches: [],
      },
      updatedAt: now,
    };
    transaction.update(vacationRef, { workflow: nextWorkflow, updatedAt: new Date(now), updatedBy: context.decoded.uid });
    nextDocuments.forEach((document) => {
      transaction.set(vacationRef.collection('receiptVersions').doc(document.id), {
        status: document.status,
        selectedAt: document.id === selected.id ? now : null,
        selectedBy: document.id === selected.id ? context.decoded.uid : null,
      }, { merge: true });
    });
    transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
      context,
      vacationId,
      'VACATION_RECEIPT_DOCUMENT_SELECTED',
      'O RH confirmou qual arquivo será usado como recibo principal.',
      now,
      {
        documentId: selected.id,
        suggestedByCopilot: workflow.receipt.suggestedDocumentId === selected.id,
        documentTypeCode: selected.analysis?.documentTypeCode ?? null,
      },
    ));
  });
  return { id: vacationId, selectedDocumentId: documentId };
}

export async function discardVacationReceiptDocument(
  request: NextRequest,
  vacationId: string,
  documentId: string,
  discardReason: string,
) {
  const reason = requiredText(discardReason, 'DP_VACATION_RECEIPT_DISCARD_REASON', 'Informe o motivo do descarte.');
  const { context, vacationRef } = await requireVacationApprovalAccess(request, vacationId);
  const now = new Date().toISOString();
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    if (!workflow || workflow.status !== 'active' || workflow.receipt.status !== 'review_pending') {
      throw conflict('DP_VACATION_RECEIPT_SELECTION_NOT_READY', 'Os arquivos ainda não estão prontos para o descarte.');
    }
    const documents = vacationReceiptDocuments(workflow.receipt);
    const target = documents.find((document) => document.id === documentId);
    if (!target || target.status === 'superseded' || target.status === 'discarded') {
      throw conflict('DP_VACATION_RECEIPT_DOCUMENT_NOT_FOUND', 'O arquivo não está disponível para descarte.');
    }
    if (target.status === 'selected') {
      throw conflict('DP_VACATION_RECEIPT_DOCUMENT_ALREADY_SELECTED', 'Não é possível descartar o recibo já escolhido. Selecione outro arquivo antes.');
    }
    const nextDocuments: DPVacationReceiptDocument[] = documents.map((document) => (
      document.id === target.id ? { ...document, status: 'discarded' as const, discardedAt: now, discardedBy: context.decoded.uid, discardReason: reason } : document
    ));
    const nextWorkflow: DPVacationWorkflow = {
      ...workflow,
      receipt: {
        ...workflow.receipt,
        documents: nextDocuments,
        suggestedDocumentId: workflow.receipt.suggestedDocumentId === target.id
          ? null
          : workflow.receipt.suggestedDocumentId ?? null,
      },
      updatedAt: now,
    };
    transaction.update(vacationRef, { workflow: nextWorkflow, updatedAt: new Date(now), updatedBy: context.decoded.uid });
    transaction.set(vacationRef.collection('receiptVersions').doc(target.id), {
      status: 'discarded',
      discardedAt: now,
      discardedBy: context.decoded.uid,
      discardReason: reason,
    }, { merge: true });
    transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
      context,
      vacationId,
      'VACATION_RECEIPT_DOCUMENT_DISCARDED',
      'O RH descartou um arquivo de recibo de férias.',
      now,
      {
        documentId: target.id,
        fileName: target.fileName,
        reason,
        wasSuggestedByCopilot: workflow.receipt.suggestedDocumentId === target.id,
        documentTypeCode: target.analysis?.documentTypeCode ?? null,
      },
    ));
  });
  return { id: vacationId, discardedDocumentId: documentId };
}

export async function reviewVacationReceipt(
  request: NextRequest,
  vacationId: string,
  input: ReviewVacationReceiptInput,
) {
  const { context, vacationRef, user: authorizedUser } = await requireVacationApprovalAccess(request, vacationId);
  const employer = input.decision === 'approved' ? await resolveVacationEmployer(authorizedUser) : null;
  const now = new Date().toISOString();
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    const user = await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    if (!workflow || workflow.status !== 'active') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (workflow.receipt.status !== 'review_pending' || !workflow.receipt.originalDocumentId) {
      throw conflict('DP_VACATION_RECEIPT_NOT_READY', 'O recibo ainda não está disponível para auditoria.');
    }
    if (input.decision === 'correction_required') {
      const reason = requiredText(input.reason, 'DP_VACATION_RECEIPT_CORRECTION_REASON', 'Informe o que precisa ser corrigido.');
      const currentDocuments = vacationReceiptDocuments(workflow.receipt);
      const documents = supersedeVacationReceiptDocuments(currentDocuments, { at: now, by: context.decoded.uid, reason });
      const nextWorkflow: DPVacationWorkflow = {
        ...workflow,
        currentStage: 'accountant',
        steps: workflow.steps.map((step) => {
          if (step.id === 'accountant') return { ...step, status: 'waiting_external', completedAt: null, completedBy: null, note: 'Correção solicitada ao contador.' };
          if (step.id === 'receipt_review') return { ...step, status: 'blocked', note: reason };
          return step;
        }),
        accountant: {
          ...workflow.accountant,
          status: 'correction_requested',
          tokenHash: null,
          tokenExpiresAt: null,
          lastError: null,
        },
        receipt: {
          ...workflow.receipt,
          status: 'correction_requested',
          documents,
          suggestedDocumentId: null,
          selectedDocumentId: null,
          selectedAt: null,
          selectedBy: null,
          correctionReason: reason,
          reviewNotes: input.notes ?? null,
        },
        updatedAt: now,
      };
      transaction.update(vacationRef, { workflow: nextWorkflow, updatedAt: new Date(now), updatedBy: context.decoded.uid });
      currentDocuments.filter((document) => document.status !== 'superseded' && document.status !== 'discarded').forEach((document) => {
        transaction.set(vacationRef.collection('receiptVersions').doc(document.id), {
          status: 'superseded',
          supersededAt: now,
          supersededBy: context.decoded.uid,
          supersededReason: reason,
        }, { merge: true });
      });
      transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
        context,
        vacationId,
        'VACATION_RECEIPT_CORRECTION_REQUESTED',
        'O RH solicitou correção do recibo à contabilidade.',
        now,
        { reason },
      ));
      return;
    }
    const values = input.values!;
    const identityMismatches = vacationReceiptMismatches({
      current,
      user,
      employerCnpj: employer!.cnpj,
      workflow,
      values,
    });
    if (identityMismatches.length && !input.overrideReason) {
      throw conflict(
        'DP_VACATION_RECEIPT_OVERRIDE_REASON_REQUIRED',
        `Há divergências no recibo: ${identityMismatches.join(' ')}`,
      );
    }
    const nextWorkflow: DPVacationWorkflow = {
      ...workflow,
      currentStage: 'payment',
      steps: workflow.steps.map((step) => {
        if (step.id === 'receipt_review') return { ...step, status: 'completed', completedAt: now, completedBy: context.decoded.uid };
        if (step.id === 'payment') return { ...step, status: 'in_progress', startedAt: step.startedAt ?? now };
        return step;
      }),
      accountant: completeVacationAccountantReceipt(workflow.accountant),
      receipt: {
        ...workflow.receipt,
        status: 'approved',
        documents: vacationReceiptDocuments(workflow.receipt).map((document) => document.id === workflow.receipt.originalDocumentId
          ? { ...document, approvedAt: now, approvedBy: context.decoded.uid } : document),
        reviewedValues: {
          grossAmount: Number(values.grossAmount.toFixed(2)),
          discountAmount: Number(values.discountAmount.toFixed(2)),
          netAmount: Number(values.netAmount.toFixed(2)),
          paymentDate: values.paymentDate ?? null,
        },
        reviewNotes: input.notes ?? null,
        reviewOverrideReason: input.overrideReason ?? null,
        identityMismatches,
        correctionReason: null,
        approvedAt: now,
        approvedBy: context.decoded.uid,
      },
      payment: { ...workflow.payment, amount: Number(values.netAmount.toFixed(2)), lastError: null },
      updatedAt: now,
    };
    transaction.update(vacationRef, { workflow: nextWorkflow, updatedAt: new Date(now), updatedBy: context.decoded.uid });
    transaction.set(vacationRef.collection('receiptVersions').doc(workflow.receipt.originalDocumentId), {
      approvedAt: now,
      approvedBy: context.decoded.uid,
      reviewNotes: input.notes ?? null,
    }, { merge: true });
    transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
      context,
      vacationId,
      'VACATION_RECEIPT_APPROVED',
      'O recibo original e os valores processados foram aprovados pelo RH.',
      now,
      {
        reviewedValues: nextWorkflow.receipt.reviewedValues,
        identityMismatches,
        overrideReason: input.overrideReason ?? null,
      },
    ));
  });
  if (input.decision === 'correction_required') {
    return { id: vacationId, accountantDispatch: await attemptVacationAccountantDispatch(vacationId) };
  }
  const payment = await prepareVacationPaymentControl(vacationId, context);
  return { id: vacationId, paymentPrepared: Boolean(payment), paymentRequestId: payment?.id ?? null };
}

export async function prepareVacationPayment(request: NextRequest, vacationId: string) {
  const { context } = await requireVacationApprovalAccess(request, vacationId);
  const payment = await prepareVacationPaymentControl(vacationId, context);
  return { id: vacationId, paymentPrepared: Boolean(payment), paymentRequestId: payment?.id ?? null };
}

export async function syncVacationPayment(request: NextRequest, vacationId: string) {
  const { context, vacationRef } = await requireVacationApprovalAccess(request, vacationId);
  const snapshot = await vacationRef.get();
  const workflow = snapshot.get('workflow') as DPVacationWorkflow | undefined;
  if (workflow?.status !== 'active') throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
  const paymentRequestId = workflow?.payment.paymentRequestId;
  if (!paymentRequestId) throw conflict('DP_VACATION_PAYMENT_NOT_PREPARED', 'O pagamento ainda não foi preparado.');
  let payment = await getPaymentRequest(paymentRequestId);
  if (['awaiting_bank_approval', 'scheduled', 'processing', 'failed', 'rejected', 'approval_expired', 'paid'].includes(payment.status)) {
    payment = await refreshPaymentRequest(payment.id, {
      uid: context.decoded.uid,
      email: context.decoded.email,
      name: actorName(context),
    });
  }
  const syncedAt = new Date().toISOString();
  await dbAdmin.runTransaction(async (transaction) => {
    const fresh = await transaction.get(vacationRef);
    if (!fresh.exists) throw notFound();
    const currentWorkflow = fresh.get('workflow') as DPVacationWorkflow;
    if (currentWorkflow.status !== 'active' || currentWorkflow.payment.paymentRequestId !== payment.id) return;
    const status = vacationPaymentStatus(payment.status);
    transaction.update(vacationRef, {
      workflow: {
        ...currentWorkflow,
        payment: {
          ...currentWorkflow.payment,
          status,
          scheduledFor: payment.scheduledFor ?? currentWorkflow.payment.scheduledFor ?? null,
          paidAt: payment.paidAt ?? currentWorkflow.payment.paidAt ?? null,
          proofStoragePath: payment.proofStoragePath ?? currentWorkflow.payment.proofStoragePath ?? null,
          lastError: payment.lastError?.safeMessage ?? currentWorkflow.payment.lastError ?? null,
        },
        updatedAt: syncedAt,
      },
      updatedAt: new Date(syncedAt),
      updatedBy: context.decoded.uid,
    });
  });
  return { id: vacationId, paymentStatus: payment.status };
}

export async function retryVacationReceiptSignatureAction(request: NextRequest, vacationId: string) {
  await requireVacationApprovalAccess(request, vacationId);
  return { id: vacationId, ...(await retryVacationReceiptSignature(vacationId)) };
}

export async function syncVacationReceiptSignatureAction(request: NextRequest, vacationId: string) {
  await requireVacationApprovalAccess(request, vacationId);
  const result = await refreshVacationReceiptSignatureFromProvider(vacationId);
  return { id: vacationId, result };
}

export async function finalizeVacationWorkflow(request: NextRequest, vacationId: string) {
  const { context, vacationRef } = await requireVacationApprovalAccess(request, vacationId);
  const now = new Date().toISOString();
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    if (!workflow || workflow.status !== 'active' || current.status !== 'APPROVED') {
      throw conflict('DP_VACATION_WORKFLOW_INACTIVE', 'Esta trilha de férias não está ativa.');
    }
    if (workflow.receiptSignature.status !== 'signed' || workflow.closure.status !== 'ready') {
      throw conflict('DP_VACATION_CLOSURE_NOT_READY', 'A assinatura do recibo precisa estar concluída antes da finalização.');
    }
    const nextWorkflow: DPVacationWorkflow = {
      ...workflow,
      status: 'completed',
      currentStage: 'closure',
      steps: workflow.steps.map((step) => step.id === 'closure'
        ? { ...step, status: 'completed', completedAt: now, completedBy: context.decoded.uid }
        : step),
      closure: { status: 'completed', completedAt: now, completedBy: context.decoded.uid },
      updatedAt: now,
    };
    transaction.update(vacationRef, { workflow: nextWorkflow, updatedAt: new Date(now), updatedBy: context.decoded.uid });
    transaction.create(dbAdmin.collection('dp_vacationEvents').doc(), vacationEvent(
      context,
      vacationId,
      'VACATION_WORKFLOW_COMPLETED',
      'Trilha de férias finalizada pelo RH após a assinatura do recibo.',
      now,
    ));
  });
  return { id: vacationId, completed: true };
}

export async function getVacationWorkflowAsset(
  request: NextRequest,
  vacationId: string,
  kind: 'receipt-original' | 'receipt-signed' | 'payment-proof',
) {
  const context = await requireUser(request);
  if (!currentWorkspaceMember(context) || (!canManageVacation(context, 'view') && !canManageVacation(context, 'approve'))) throw forbidden();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const asset = await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists || !localWorkspaceRecord(snapshot.data())) throw notFound();
    const current = snapshot.data() ?? {};
    const employeeId = current.userId;
    if (typeof employeeId !== 'string' || !employeeId || employeeId.includes('/')) throw notFound();
    await assertCurrentVacationReceiptAccess(transaction, context, employeeId, 'view');
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    const storagePath = kind === 'receipt-original'
      ? workflow?.receipt.originalStoragePath
      : kind === 'receipt-signed'
        ? workflow?.receiptSignature.signedStoragePath
        : workflow?.payment.proofStoragePath;
    const hashSha256 = kind === 'receipt-original'
      ? workflow?.receipt.originalHashSha256
      : kind === 'receipt-signed'
        ? workflow?.receiptSignature.signedHashSha256
        : null;
    const fileName = kind === 'receipt-original'
      ? workflow?.receipt.originalFileName ?? `recibo-ferias-${vacationId}.pdf`
      : kind === 'receipt-signed'
        ? `recibo-ferias-assinado-${vacationId}.pdf`
        : `comprovante-pagamento-ferias-${vacationId}.pdf`;
    if (!storagePath || (kind !== 'payment-proof' && !hashSha256)) {
      throw new AppError({
        code: 'DP_VACATION_ASSET_NOT_FOUND',
        kind: 'NOT_FOUND',
        safeMessage: 'O documento ainda não está disponível.',
        httpStatus: 404,
      });
    }
    return { storagePath, hashSha256, fileName };
  });
  const [buffer] = await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(asset.storagePath).download();
  const actualHash = createHash('sha256').update(buffer).digest('hex');
  if (asset.hashSha256 && actualHash !== asset.hashSha256) {
    throw new AppError({
      code: 'DP_VACATION_ASSET_INTEGRITY',
      kind: 'DATA_INTEGRITY',
      safeMessage: 'O documento falhou na conferência de integridade.',
      metadata: { vacationId, kind },
    });
  }
  return { buffer, fileName: asset.fileName, hashSha256: actualHash };
}

export async function getVacationReceiptDocumentAsset(
  request: NextRequest,
  vacationId: string,
  documentId: string,
) {
  const context = await requireUser(request);
  if (!currentWorkspaceMember(context) || (!canManageVacation(context, 'view') && !canManageVacation(context, 'approve'))) throw forbidden();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const asset = await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists || !localWorkspaceRecord(snapshot.data())) throw notFound();
    const current = snapshot.data() ?? {};
    const employeeId = current.userId;
    if (typeof employeeId !== 'string' || !employeeId || employeeId.includes('/')) throw notFound();
    await assertCurrentVacationReceiptAccess(transaction, context, employeeId, 'view');
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    const document = workflow
      ? vacationReceiptDocuments(workflow.receipt).find((candidate) => candidate.id === documentId)
      : null;
    if (!document) {
      throw new AppError({
        code: 'DP_VACATION_RECEIPT_DOCUMENT_NOT_FOUND',
        kind: 'NOT_FOUND',
        safeMessage: 'O arquivo não está disponível.',
        httpStatus: 404,
      });
    }
    return document;
  });
  const [buffer] = await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(asset.storagePath).download();
  const actualHash = createHash('sha256').update(buffer).digest('hex');
  if (actualHash !== asset.hashSha256) {
    throw new AppError({
      code: 'DP_VACATION_RECEIPT_DOCUMENT_INTEGRITY',
      kind: 'DATA_INTEGRITY',
      safeMessage: 'O arquivo falhou na conferência de integridade.',
      metadata: { vacationId, documentId },
    });
  }
  return {
    buffer,
    fileName: asset.fileName,
    mimeType: asset.mimeType,
    hashSha256: actualHash,
  };
}

export async function listVacationEvents(
  request: NextRequest,
  vacationId: string,
  options: { limit: number; cursor?: string | null },
) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'view')
    && !canManageVacation(context, 'approve')
    && !canManageVacation(context, 'request')) throw forbidden();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    await assertTargetAccess(transaction, context, String(snapshot.get('userId') ?? ''));
  });

  let query: FirebaseFirestore.Query = dbAdmin.collection('dp_vacationEvents')
    .where('vacationId', '==', vacationId)
    .orderBy('at', 'desc')
    .orderBy(FieldPath.documentId(), 'desc');
  if (options.cursor) {
    const cursor = await dbAdmin.collection('dp_vacationEvents').doc(options.cursor).get();
    if (!cursor.exists || cursor.get('vacationId') !== vacationId) {
      throw conflict('DP_VACATION_EVENT_CURSOR_INVALID', 'O cursor do histórico é inválido.');
    }
    query = query.startAfter(cursor);
  }
  const snapshot = await query.limit(options.limit + 1).get();
  const hasMore = snapshot.size > options.limit;
  const documents = snapshot.docs.slice(0, options.limit);
  return {
    events: documents.map((document) => ({
      id: document.id,
      ...serialize(document.data()) as Record<string, unknown>,
    })),
    nextCursor: hasMore ? documents.at(-1)?.id ?? null : null,
  };
}

export async function listVacations(
  request: NextRequest,
  options: { userId: string; limit: number; cursor?: string | null; recordId?: string | null },
) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'view')
    && !canManageVacation(context, 'approve')
    && !canManageVacation(context, 'request')) throw forbidden();
  await dbAdmin.runTransaction(async (transaction) => {
    await assertTargetAccess(transaction, context, options.userId);
  });
  let query: FirebaseFirestore.Query = dbAdmin.collection('dp_vacations')
    .where('userId', '==', options.userId)
    .orderBy('createdAt', 'desc')
    .orderBy(FieldPath.documentId(), 'desc');
  if (options.cursor) {
    const cursor = await dbAdmin.collection('dp_vacations').doc(options.cursor).get();
    if (!cursor.exists || cursor.get('userId') !== options.userId) {
      throw conflict('DP_VACATION_CURSOR_INVALID', 'O cursor do histórico de férias é inválido.');
    }
    query = query.startAfter(cursor);
  }
  const single = options.recordId ? await dbAdmin.collection('dp_vacations').doc(options.recordId).get() : null;
  if (single && (!single.exists || single.get('userId') !== options.userId)) throw notFound();
  const documents = single ? [single] : (await query.limit(options.limit + 1).get()).docs;
  const hasMore = documents.length > options.limit;
  const records = documents.slice(0, options.limit).map((document): Record<string, unknown> & { id: string } => ({
    ...document.data(), id: document.id,
  }));
  // Consult the same order as Finance without making a bank call or advancing the receipt workflow.
  const paymentIds = new Set<string>();
  for (const record of records) {
    const workflow = record.workflow as DPVacationWorkflow | undefined;
    const id = workflow?.payment.paymentRequestId;
    if (workflow?.status === 'active' && workflow.currentStage === 'payment'
      && id && /^[a-zA-Z0-9_-]{1,250}$/.test(id)) paymentIds.add(id);
  }
  const paymentRequests = paymentIds.size ? await financialDbAdmin.getAll(
    ...[...paymentIds].map((id) => financialDbAdmin.collection('bankPaymentRequests').doc(id)),
    { fieldMask: ['sourceType', 'sourceId', 'workspaceId', 'status', 'scheduledFor', 'bankScheduledFor', 'updatedAt'] },
  ) : [];
  const orders = new Map(paymentRequests.map((payment) => [payment.id, payment.data()]));
  return {
    vacations: records.map((record) => {
      const workflow = record.workflow as DPVacationWorkflow | undefined;
      const order = orders.get(workflow?.payment.paymentRequestId ?? '');
      if (workflow?.status !== 'active' || workflow.currentStage !== 'payment' || workflow.payment.status === 'paid'
        || order?.sourceType !== 'vacation' || order.sourceId !== record.id || order.workspaceId !== context.workspace_id) {
        return serialize(record);
      }
      // Completion, proof and release to signature are handled by the bank reconciliation flow.
      const status = order.status === 'paid' ? 'processing' : vacationPaymentStatus(String(order.status));
      return serialize({
        ...record,
        workflow: {
          ...workflow,
          payment: {
            ...workflow.payment,
            status,
            financialOrderObservedAt: typeof order.updatedAt === 'string' ? order.updatedAt : null,
            bankSettlementConfirmed: order.status === 'paid',
            scheduledFor: order.bankScheduledFor ?? order.scheduledFor ?? workflow.payment.scheduledFor ?? null,
            lastError: status === 'failed' ? workflow.payment.lastError : null,
          },
        },
      });
    }),
    nextCursor: hasMore ? records.at(-1)?.id ?? null : null,
  };
}

export async function updateVacation(
  request: NextRequest,
  vacationId: string,
  input: UpdateVacationInput,
) {
  const context = await requireUser(request);
  const needsApproval = input.action === 'approve' || input.action === 'reject' || input.action === 'cancel';
  if (!canManageVacation(context, needsApproval ? 'approve' : 'request')) throw forbidden();
  const now = new Date().toISOString();
  const asOfDate = belemDateOnly();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const eventRef = dbAdmin.collection('dp_vacationEvents').doc();
  let updated: Record<string, unknown> = {};

  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    const userId = String(current.userId ?? '');
    const user = await assertTargetAccess(transaction, context, userId);

    if (input.action === 'update_record') {
      if (!['PLANNED', 'PENDING'].includes(String(current.status))) {
        throw conflict('DP_VACATION_UPDATE_STATE', 'Somente agendamentos ainda não aprovados podem ser alterados.');
      }
      const workflow = current.workflow as DPVacationWorkflow | undefined;
      if (workflow && !['not_generated', 'failed'].includes(workflow.notice.status)) {
        throw conflict(
          'DP_VACATION_NOTICE_ALREADY_STARTED',
          'O período não pode ser alterado depois que o aviso foi gerado.',
        );
      }
      const core = cleanedCore(input.vacation);
      const history = await relatedVacations(transaction, userId);
      validateAgainstHistory(history, core, { ignoreId: vacationId });
      const compliance = await vacationComplianceAnalysis(transaction, user, core, history, asOfDate, {
        ignoreId: vacationId,
        candidateStatus: current.status as DPVacationRecord['status'],
      });
      const nextWorkflow = core.recordType === 'gozo'
        ? workflowWithLegalAnalysis(createInitialVacationWorkflow({
            status: current.status as DPVacationRecord['status'],
            startDate: core.startDate,
            endDate: core.endDate,
            now,
            asOfDate,
            actorId: context.decoded.uid,
          }), compliance, now, asOfDate)
        : undefined;
      const warnings = nextWorkflow?.legalAnalysis.checks
        .filter((check) => check.status === 'warning')
        .map((check) => check.message) ?? [];
      updated = {
        ...core,
        entitledDays: compliance.entitledDays,
        warnings,
        workflow: nextWorkflow ?? null,
        updatedAt: new Date(now),
        updatedBy: context.decoded.uid,
      };
      transaction.update(vacationRef, updated);
      transaction.create(eventRef, vacationEvent(
        context,
        vacationId,
        'VACATION_UPDATED',
        'Dados do agendamento atualizados e reanalisados.',
        now,
      ));
      return;
    }

    if (input.action === 'approve') {
      if (!['PLANNED', 'PENDING'].includes(String(current.status))) {
        throw conflict('DP_VACATION_APPROVAL_STATE', 'Este registro não está disponível para aprovação.');
      }
      const core = coreFromStoredVacation(current);
      const history = await relatedVacations(transaction, userId);
      validateAgainstHistory(history, core, { ignoreId: vacationId });
      const compliance = await vacationComplianceAnalysis(transaction, user, core, history, asOfDate, {
        ignoreId: vacationId,
        candidateStatus: 'APPROVED',
      });
      assertVacationCompliance(compliance);
      if (current.recordType !== 'gozo') {
        updated = {
          status: 'APPROVED',
          entitledDays: compliance.entitledDays,
          updatedAt: new Date(now),
          updatedBy: context.decoded.uid,
        };
      } else {
        const storedWorkflow = (current.workflow as DPVacationWorkflow | undefined)
          ?? createInitialVacationWorkflow({
            status: current.status as DPVacationRecord['status'],
            startDate: String(current.startDate ?? ''),
            endDate: String(current.endDate ?? ''),
            now,
            asOfDate,
          });
        const baseWorkflow = workflowWithLegalAnalysis(storedWorkflow, compliance, now, asOfDate);
        updated = {
          status: 'APPROVED',
          entitledDays: compliance.entitledDays,
          workflow: advanceVacationWorkflowToNotice(baseWorkflow, {
            now,
            actorId: context.decoded.uid,
          }),
          updatedAt: new Date(now),
          updatedBy: context.decoded.uid,
        };
      }
      if (current.recordType === 'gozo') {
        const publicationFence = await preparePublicationFenceAdvance(transaction, context.workspace_id, [userId]);
        if (operationalGuardRequested()) await guardOccupancyWrite(transaction, context.workspace_id,
          vacationOccupancySlices({ beneficiaryUid: userId, startDate: String(current.startDate),
            endDate: String(current.endDate), addsOccupancy: true }), 2, 'any_absence');
        publicationFence.apply();
      }
      transaction.update(vacationRef, updated);
      transaction.create(eventRef, vacationEvent(
        context,
        vacationId,
        'VACATION_APPROVED',
        'Agendamento aprovado. A geração do aviso é a próxima ação.',
        now,
      ));
      return;
    }

    if (input.action === 'cancel') {
      if (current.status !== 'APPROVED') {
        throw conflict('DP_VACATION_CANCEL_STATE', 'Somente férias aprovadas podem ser canceladas formalmente.');
      }
      const baseWorkflow = current.workflow as DPVacationWorkflow | undefined;
      if (!baseWorkflow || baseWorkflow.status !== 'active') {
        throw conflict('DP_VACATION_CANCEL_STATE', 'Esta trilha não está ativa.');
      }
      if (baseWorkflow.payment.paymentRequestId || ['preparing', 'paid'].includes(baseWorkflow.payment.status)) {
        throw conflict(
          'DP_VACATION_CANCEL_FINANCIAL_REVERSAL_REQUIRED',
          'Há movimentação financeira vinculada. Faça a reversão financeira antes do cancelamento.',
        );
      }
      const cancelledWorkflow = cancelVacationWorkflow(baseWorkflow, now);
      updated = {
        status: 'REJECTED',
        workflow: {
          ...cancelledWorkflow,
          accountant: {
            ...cancelledWorkflow.accountant,
            tokenHash: null,
            tokenExpiresAt: now,
          },
        },
        cancellation: {
          reason: input.reason,
          cancelledAt: now,
          cancelledBy: context.decoded.uid,
          source: 'hr',
        },
        warnings: [...new Set([
          ...(Array.isArray(current.warnings) ? current.warnings.filter((entry): entry is string => typeof entry === 'string') : []),
          `Cancelada: ${input.reason}`,
        ])],
        updatedAt: new Date(now),
        updatedBy: context.decoded.uid,
      };
      if (current.recordType === 'gozo') {
        const publicationFence = await preparePublicationFenceAdvance(transaction, context.workspace_id, [userId]);
        if (operationalGuardRequested()) await guardOccupancyWrite(transaction, context.workspace_id,
          vacationOccupancySlices({ beneficiaryUid: userId, startDate: String(current.startDate),
            endDate: String(current.endDate), addsOccupancy: false }), 2);
        publicationFence.apply();
      }
      transaction.update(vacationRef, updated);
      transaction.create(eventRef, vacationEvent(
        context,
        vacationId,
        'VACATION_CANCELLED',
        'Férias canceladas formalmente pelo RH.',
        now,
        { reason: input.reason },
      ));
      return;
    }

    if (input.action !== 'reject') {
      throw conflict('DP_VACATION_TRANSITION_INVALID', 'A transição solicitada não é válida para este registro.');
    }
    if (!['PLANNED', 'PENDING'].includes(String(current.status))) {
      throw conflict('DP_VACATION_REJECTION_STATE', 'Somente agendamentos pendentes podem ser rejeitados.');
    }

    const baseWorkflow = current.recordType === 'gozo'
      ? (current.workflow as DPVacationWorkflow | undefined)
        ?? createInitialVacationWorkflow({
          status: current.status as DPVacationRecord['status'],
          startDate: String(current.startDate ?? ''),
          endDate: String(current.endDate ?? ''),
          now,
          asOfDate,
        })
      : null;
    updated = {
      status: 'REJECTED',
      ...(baseWorkflow ? { workflow: cancelVacationWorkflow(baseWorkflow, now) } : {}),
      cancellation: {
        reason: input.reason,
        cancelledAt: now,
        cancelledBy: context.decoded.uid,
        source: 'hr',
      },
      updatedAt: new Date(now),
      updatedBy: context.decoded.uid,
    };
    transaction.update(vacationRef, updated);
    transaction.create(eventRef, vacationEvent(
      context,
      vacationId,
      'VACATION_REJECTED',
      'Agendamento rejeitado pelo RH.',
      now,
      { reason: input.reason },
    ));
  });

  return { id: vacationId, ...serialize(updated) as Record<string, unknown> };
}

export async function deleteVacation(request: NextRequest, vacationId: string) {
  const context = await requireUser(request);
  if (!canManageVacation(context, 'approve')) throw forbidden();
  const now = new Date().toISOString();
  const vacationRef = dbAdmin.collection('dp_vacations').doc(vacationId);
  const eventRef = dbAdmin.collection('dp_vacationEvents').doc();

  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(vacationRef);
    if (!snapshot.exists) throw notFound();
    const current = snapshot.data() ?? {};
    await assertTargetAccess(transaction, context, String(current.userId ?? ''));
    const workflow = current.workflow as DPVacationWorkflow | undefined;
    if (workflow && !['not_generated', 'failed'].includes(workflow.notice.status)) {
      throw conflict(
        'DP_VACATION_DELETE_AFTER_NOTICE',
        'Férias com aviso gerado devem ser canceladas, não excluídas.',
      );
    }
    if (current.status === 'APPROVED' && current.recordType === 'gozo') {
      const publicationFence = await preparePublicationFenceAdvance(transaction, context.workspace_id, [String(current.userId)]);
      if (operationalGuardRequested()) await guardOccupancyWrite(transaction, context.workspace_id,
        vacationOccupancySlices({ beneficiaryUid: String(current.userId), startDate: String(current.startDate),
          endDate: String(current.endDate), addsOccupancy: false }), 2);
      publicationFence.apply();
    }
    transaction.delete(vacationRef);
    transaction.create(eventRef, vacationEvent(
      context,
      vacationId,
      'VACATION_DELETED',
      'Registro de férias excluído antes da comunicação.',
      now,
      { snapshot: serialize(current) as Record<string, unknown> },
    ));
  });
}

/** Read-only preflight for the API contract; mutation functions recheck within transactions. */
export async function authorizeVacationMutation(request: NextRequest, vacationId: string, action: string) {
  const context = await requireUser(request).catch((cause) => {
    throw new AppError({ code: 'AUTHENTICATION_REQUIRED', kind: 'AUTHENTICATION', httpStatus: 401, cause });
  });
  const permission = action === 'update_record' ? 'request' : 'approve';
  if (!canManageVacation(context, permission)) throw forbidden();
  await dbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(dbAdmin.collection('dp_vacations').doc(vacationId));
    if (!snapshot.exists) throw notFound();
    await assertTargetAccess(transaction, context, String(snapshot.get('userId') ?? ''));
  });
  return context;
}
