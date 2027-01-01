import { AppError } from '@/lib/observability';
import { secureRoute } from '@/lib/security/secure-route.server';
import { onboardingProcessRoute } from '@/features/hr/onboarding/process-route.server';
import { createHash, randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { renderToBuffer } from 'react-pdf-renderer-server';
import { getStorage } from 'firebase-admin/storage';

import { AccountantAdmissionFormPdf } from '@/features/hr/accountant/admission-form-pdf';
import {
  buildAccountantDependentAnalysis,
  FAMILY_SALARY_LIMIT_2026,
  FAMILY_SALARY_QUOTA_2026,
} from '@/features/hr/accountant/dependent-analysis';
import { releaseCopiedAnswers } from '@/features/hr/accountant/person-data';
import { accountantGenerationBlockers } from '@/features/hr/accountant/workflow';
import {
  resolveConfiguredMonthlySalary,
  salaryBaseFunctionId,
} from '@/features/hr/compensation/job-function-salary';
import { applyCoalaLetterheadToPdf } from '@/features/hr/documents/letterhead-pdf.server';
import { accountantMaritalStatusUsesDocument, missingAccountantGenerationFields, resolveAccountantFormText } from '@/features/hr/accountant/reviewed-form-data';
import { adminApp } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hasFormalizationPermission } from '@/lib/hr-formalization-permissions';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { applyOnboardingSignatureMode, normalizeOnboardingStages } from '@/lib/recruitment-onboarding';
import { CnpjValidator } from '@/lib/company/cnpj-validator';
import type { OnboardingDocument } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function text(value: unknown, max = 500) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function record(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function dateBr(value: string) { const [year, month, day] = value.slice(0, 10).split('-'); return year && month && day ? `${day}/${month}/${year}` : value; }
function currency(value: number | null) { return value == null ? 'Não informado' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value); }
function numeric(value: unknown) { const number = typeof value === 'number' ? value : Number(value); return Number.isFinite(number) && number > 0 ? number : null; }
function safeFilePart(value: string) { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'colaborador'; }
export const POST = secureRoute(onboardingProcessRoute('accountant-form', 'POST', 'accountant.manage'), async ({ security: { actor: access, resource: snapshot } }) => {
  const id = snapshot.id;
  const processRef = snapshot.ref;
  const onboarding = snapshot.data() ?? {};
  const documents = Array.isArray(onboarding.documents) ? onboarding.documents as OnboardingDocument[] : [];
  const missing = accountantGenerationBlockers(onboarding, hasFormalizationPermission(access.permissions, 'documents.view', access.isDefaultAdmin));
  if (missing.length) return NextResponse.json({ error: `A etapa do contador ainda não pode começar. Falta: ${missing.join('; ')}.` }, { status: 409 });

  const [roleSnapshot, functionSnapshot] = await Promise.all([
    text(onboarding.jobRoleId) ? hrDbAdmin.collection('jobRoles').doc(text(onboarding.jobRoleId)).get() : Promise.resolve(null),
    text(onboarding.functionId) ? hrDbAdmin.collection('jobFunctions').doc(text(onboarding.functionId)).get() : Promise.resolve(null),
  ]);
  const role = roleSnapshot?.data() ?? {};
  const jobFunction = functionSnapshot?.data() ?? {};
  const answers = record(onboarding.publicFormAnswers);
  const previousWorkflow = record(onboarding.accountantWorkflow);
  const previousFormData = record(previousWorkflow.formData);
  const storedMonthlySalary = numeric(onboarding.monthlySalary) ?? numeric(previousFormData.monthlySalary);
  const baseFunctionId = storedMonthlySalary == null ? salaryBaseFunctionId(jobFunction) : null;
  const baseFunctionSnapshot = baseFunctionId
    ? await hrDbAdmin.collection('jobFunctions').doc(baseFunctionId).get()
    : null;
  const monthlySalary = storedMonthlySalary ?? resolveConfiguredMonthlySalary({
    jobFunction,
    jobRole: role,
    baseFunction: baseFunctionSnapshot?.data(),
  });
  const reviewedFormData = resolveAccountantFormText(onboarding, { jobFunction, role });
  const missingFields = missingAccountantGenerationFields({
    form: reviewedFormData,
    admissionDate: onboarding.expectedAdmissionDate,
    salaryReady: monthlySalary !== null,
  });
  if (missingFields.length || monthlySalary == null) {
    const salaryHint = monthlySalary == null ? ' Informe a remuneração mensal antes de gerar o formulário da contabilidade.' : '';
    return NextResponse.json({ error: `Confira os campos obrigatórios: ${missingFields.join(', ')}.${salaryHint}` }, { status: 409 });
  }
  const analysis = buildAccountantDependentAnalysis({ answers, documents, monthlySalary });
  reviewedFormData.employerCnpj = CnpjValidator.clean(reviewedFormData.employerCnpj);
  const employeeName = reviewedFormData.employeeName;
  const pdf = await renderToBuffer(AccountantAdmissionFormPdf({ data: {
    companyName: reviewedFormData.companyName,
    employerCnpj: CnpjValidator.format(reviewedFormData.employerCnpj),
    employeeName: reviewedFormData.employeeName,
    maritalStatus: reviewedFormData.maritalStatus,
    employeeCpf: reviewedFormData.employeeCpf,
    educationLevel: reviewedFormData.educationLevel,
    ctps: text(answers.ctpsNumber, 20) ? `${text(answers.ctpsNumber, 20)} · série ${text(answers.ctpsSeries, 20) || '-'}` : null,
    admissionDate: dateBr(text(onboarding.expectedAdmissionDate, 10)),
    jobFunction: reviewedFormData.jobFunction,
    salaryLabel: currency(monthlySalary),
    probationContract: reviewedFormData.probationContract,
    weeklyRest: reviewedFormData.weeklyRest,
    workSchedule: reviewedFormData.workSchedule,
    salaryLimitLabel: currency(FAMILY_SALARY_LIMIT_2026), quotaLabel: currency(FAMILY_SALARY_QUOTA_2026), familySalaryConclusion: analysis.conclusion,
    dependents: analysis.dependents,
  } }));
  const buffer = await applyCoalaLetterheadToPdf(Buffer.from(pdf));
  const hashSha256 = createHash('sha256').update(buffer).digest('hex');
  const generatedId = randomUUID(); const now = new Date().toISOString();
  const fileName = `formulario-admissao-contabilidade-${safeFilePart(employeeName)}.pdf`;
  const storagePath = `hr/onboarding/${id}/generated/accountant-forms/${generatedId}.pdf`;
  await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(storagePath).save(buffer, { resumable: false, metadata: { contentType: 'application/pdf', cacheControl: 'private, max-age=0, no-store', metadata: { onboardingId: id, generatedId, hashSha256 } } });
  const generated = { id: generatedId, kind: 'accountant_admission_form', templateVersion: '2.0', mimeType: 'application/pdf', fileName, storagePath, hashSha256, generatedAt: now, generatedBy: access.decoded.uid, generatedByEmail: access.decoded.email ?? null };
  const formData = releaseCopiedAnswers({ ...previousFormData, ...reviewedFormData, monthlySalary }, answers);
  const keepReviewedMaritalStatus = text(previousFormData.maritalStatus, 80) === reviewedFormData.maritalStatus;
  if (!keepReviewedMaritalStatus && accountantMaritalStatusUsesDocument(onboarding, reviewedFormData.maritalStatus)) {
    formData.maritalStatus = null;
  }
  // Se o processo mudou enquanto o PDF era montado (devolução de documento, por exemplo), nada é gravado.
  await hrDbAdmin.runTransaction(async (tx) => {
    const current = await tx.get(processRef);
    if (!current.updateTime || !snapshot.updateTime?.isEqual(current.updateTime)) {
      throw new AppError({ code: 'ONBOARDING_STATE_CHANGED', kind: 'CONFLICT', safeMessage: 'O processo mudou. Atualize a tela e gere o formulário de novo.' });
    }
    tx.set(processRef.collection('generatedDocuments').doc(generatedId), generated);
    tx.set(processRef, {
      stages: applyOnboardingSignatureMode(normalizeOnboardingStages(onboarding.stages), onboarding.generateSignatureDocuments === true),
      currentStage: 'accountant',
      ...(onboarding.currentStage === 'accountant' ? {} : { currentStageStartedAt: now }),
      status: 'accountant_pending',
      accountantWorkflow: { ...previousWorkflow, status: 'form_generated', latestFormId: generatedId, latestFormHashSha256: hashSha256, latestFormGeneratedAt: now, latestFormRequiresRegeneration: false, latestFormStaleReasons: [], latestFormInvalidatedAt: null, formValidation: null, formData, updatedAt: now }, updatedAt: now,
    }, { merge: true });
    tx.set(processRef.collection('accountantEvents').doc(randomUUID()), { type: 'ACCOUNTANT_FORM_GENERATED', at: now, actorId: access.decoded.uid, actorEmail: access.decoded.email ?? null, documentId: generatedId, hashSha256 });
  });
  return new NextResponse(new Uint8Array(buffer), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${fileName}"`, 'Cache-Control': 'private, no-store', 'X-Generated-Document-Id': generatedId, 'X-Content-SHA256': hashSha256 } });
});
