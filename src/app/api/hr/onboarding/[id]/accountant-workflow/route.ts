import { canAccessOnboardingProcess } from '@/features/hr/onboarding/process-scope';
import { onboardingFieldCorrectionsPending } from "@/lib/hr/onboarding-field-corrections";
import { onboardingCtpsBlocksAdvance } from '@/lib/hr/onboarding-ctps';
import { assertOnboardingAttachmentScope } from "@/lib/hr/onboarding-attachment-scope.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { toRouteAccessError } from "@/lib/security/route-access.server";
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { getStorage } from 'firebase-admin/storage';

import { AccountantPackageFileError, buildAccountantPackagePdf } from '@/features/hr/accountant/package-pdf.server';
import { accountantPackageSources } from '@/features/hr/accountant/package-sources';
import { assertAccountantProcessOpen, assertAccountantSensitiveAccess, saveAccountantCorrection, saveAccountantSendResult } from '@/features/hr/accountant/correction-guard.server';
import { accountantMaritalStatusNeedsDocumentReview, parseReviewedFormData, REVIEWED_FORM_FIELDS } from '@/features/hr/accountant/reviewed-form-data';
import { isPersonFormField, planAccountantPersonCorrection } from '@/features/hr/accountant/person-data';
import { accountantSendHasTime, accountantSendInProgress } from '@/features/hr/accountant/send-reservation';
import { accountantAdmissionEmailContent, renderAccountantAdmissionEmail } from '@/features/hr/accountant/emails';
import {
  prepareAccountantRegistryUpload,
  registryUploadAlreadyExists,
  storeAccountantRegistryUpload,
} from '@/features/hr/accountant/registry-upload.server';
import { accountantRhRegistryUploadPreflight } from '@/features/hr/accountant/registry-upload';
import { accountantAttachmentName, accountantTokenExpiresAt, candidateDocumentsForAccountant, createAccountantToken, missingAccountantPrerequisites, selectableCandidateDocumentsForAccountant } from '@/features/hr/accountant/workflow';
import { assertFormalizationAccess } from '@/features/hr/lib/server-access';
import { sendEmail, EMAIL_SENDERS } from '@/lib/email/resend';
import { adminApp } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { canViewOnboardingCpf, hasFormalizationPermission } from '@/lib/hr-formalization-permissions';
import { AppError } from '@/lib/observability';
import { invalidateAccountantFormVersion } from '@/features/hr/accountant/form-version';
import { applyOnboardingSignatureMode, normalizeOnboardingStages } from '@/lib/recruitment-onboarding';
import { CnpjValidator } from '@/lib/company/cnpj-validator';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import type { OnboardingDocument, OnboardingProcess, OnboardingStageId } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PUBLIC_URL = process.env.NEXT_PUBLIC_RECRUITMENT_URL?.trim() || 'https://vagas.coalashakes.com';
const MAX_EMAIL_ATTACHMENTS_BYTES = 35 * 1024 * 1024;

function text(value: unknown, max = 500) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function email(value: unknown) { const normalized = text(value, 320).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : ''; }
function record(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function numeric(value: unknown) { const number = typeof value === 'number' ? value : Number(value); return Number.isFinite(number) && number > 0 ? number : null; }
function dateBr(value: string) { const [year, month, day] = value.slice(0, 10).split('-'); return year && month && day ? `${day}/${month}/${year}` : value; }
function extensionFrom(mimeType: string, storagePath: string) {
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/jpeg') return 'jpg';
  return path.extname(storagePath).replace('.', '').toLowerCase() || 'bin';
}
function nextStatus(stage: OnboardingStageId): OnboardingProcess['status'] {
  if (stage === 'signature_preparation' || stage === 'signature') return 'contract_pending';
  if (stage === 'formalization_validation') return 'ready_to_create_user';
  if (stage === 'integration' || stage === 'probation') return 'active';
  if (stage === 'done') return 'completed';
  return stage === 'accountant' ? 'accountant_pending' : 'reviewing_documents';
}

function completionAfterAccountant(process: Record<string, unknown>) {
  const stages = applyOnboardingSignatureMode(
    normalizeOnboardingStages(process.stages),
    process.generateSignatureDocuments === true,
  );
  const accountantIndex = stages.findIndex((stage) => stage.id === 'accountant');
  const next = accountantIndex >= 0
    ? stages[accountantIndex + 1] ?? stages.find((stage) => stage.id === 'done')
    : null;
  return next ? { stages, next } : null;
}

async function addEvent(processId: string, type: string, access: Awaited<ReturnType<typeof assertFormalizationAccess>>, data: Record<string, unknown> = {}, transaction?: FirebaseFirestore.Transaction) {
  const event = hrDbAdmin.collection('onboardingProcesses').doc(processId).collection('accountantEvents').doc(randomUUID());
  const value = { type, at: new Date().toISOString(), actorId: access.decoded.uid, actorEmail: access.decoded.email ?? null, ...data };
  if (transaction) transaction.set(event, value);
  else await event.set(value);
}

async function latestForm(processId: string, workflow: Record<string, unknown>): Promise<({ id: string } & Record<string, unknown>) | null> {
  const id = text(workflow.latestFormId);
  if (!id) return null;
  const snapshot = await hrDbAdmin.collection('onboardingProcesses').doc(processId).collection('generatedDocuments').doc(id).get();
  return snapshot.exists ? { id: snapshot.id, ...snapshot.data() as Record<string, unknown> } : null;
}

async function fileResponse(storagePath: string, fileName: string, mimeType: string) {
  const [buffer] = await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(storagePath).download();
  return new NextResponse(new Uint8Array(buffer), { headers: { 'Content-Type': mimeType, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`, 'Cache-Control': 'private, no-store' } });
}

function configuredMonthlySalary(process: Record<string, unknown>, workflow: Record<string, unknown>) {
  return numeric(process.monthlySalary) ?? numeric(record(workflow.formData).monthlySalary);
}

type RouteContext = { params: Promise<{ id: string }> };
const readContract = defineSecurityContract({ schemaVersion: 1, id: "hr.onboarding.accountant.read", version: 1, surface: { method: "GET", path: "/api/hr/onboarding/[id]/accountant-workflow" }, exposure: "authenticated", identity: { kind: "active-user" }, authorization: { kind: "custom", strategy: "accountant-view" }, resourceScope: { kind: "custom", strategy: "onboarding-process-workspace-unit" }, input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized" });
const actionContract = defineSecurityContract({ schemaVersion: 1, id: "hr.onboarding.accountant.act", version: 1, surface: { method: "POST", path: "/api/hr/onboarding/[id]/accountant-workflow" }, exposure: "authenticated", identity: { kind: "active-user" }, authorization: { kind: "custom", strategy: "accountant-manage" }, resourceScope: { kind: "custom", strategy: "onboarding-process-workspace-unit" }, input: { kind: "none" }, effects: { mode: "external", audit: "none" }, errorExposure: "sanitized" });
const updateContract = defineSecurityContract({ schemaVersion: 1, id: "hr.onboarding.accountant.update", version: 1, surface: { method: "PATCH", path: "/api/hr/onboarding/[id]/accountant-workflow" }, exposure: "authenticated", identity: { kind: "active-user" }, authorization: { kind: "custom", strategy: "accountant-manage" }, resourceScope: { kind: "custom", strategy: "onboarding-process-workspace-unit" }, input: { kind: "none" }, effects: { mode: "external", audit: "none" }, errorExposure: "sanitized" });
const processScope = {
  loadResource: async ({ routeContext }: { routeContext: RouteContext }) => {
    const { id } = await routeContext.params;
    if (!id || id.includes('/')) throw new AppError({ code: 'ONBOARDING_ID_INVALID', kind: 'VALIDATION' });
    return hrDbAdmin.collection('onboardingProcesses').doc(id).get();
  },
  assertScope: ({ actor, resource }: { actor: Awaited<ReturnType<typeof assertFormalizationAccess>>; resource: FirebaseFirestore.DocumentSnapshot }) => {
    if (!resource.exists || !canAccessOnboardingProcess(actor, resource.data())) {
      throw new AppError({ code: 'ONBOARDING_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Integração não encontrada.' });
    }
  },
};
const updateEnforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, Awaited<ReturnType<typeof assertFormalizationAccess>>, undefined, FirebaseFirestore.DocumentSnapshot>(updateContract, { authenticate: ({ request }) => assertFormalizationAccess(request, 'accountant.manage').catch(cause => { throw toRouteAccessError(cause, 'ACCOUNTANT'); }), authorize: () => undefined, ...processScope });
const readEnforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, Awaited<ReturnType<typeof assertFormalizationAccess>>, undefined, FirebaseFirestore.DocumentSnapshot>(readContract, { authenticate: ({ request }) => assertFormalizationAccess(request, 'accountant.view').catch(cause => { throw toRouteAccessError(cause, 'ACCOUNTANT'); }), authorize: () => undefined, ...processScope });
const actionEnforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, Awaited<ReturnType<typeof assertFormalizationAccess>>, undefined, FirebaseFirestore.DocumentSnapshot>(actionContract, { authenticate: ({ request }) => assertFormalizationAccess(request, 'accountant.manage').catch(cause => { throw toRouteAccessError(cause, 'ACCOUNTANT'); }), authorize: () => undefined, ...processScope });

export const GET = secureRoute({ contract: readContract, enforcer: readEnforcer }, async ({ request, routeContext: context, security: { actor: access, resource: snapshot } }) => {
  const { id } = await context.params;
  if (!snapshot.exists) return NextResponse.json({ error: 'Integração não encontrada.' }, { status: 404 });
  const process = snapshot.data() ?? {}; const workflow = record(process.accountantWorkflow);
  const asset = request.nextUrl.searchParams.get('asset');
  if (asset === 'form' || asset === 'package' || asset === 'registry') assertAccountantSensitiveAccess(access);
  if (asset === 'form') {
    const form = await latestForm(id, workflow);
    if (!form) return NextResponse.json({ error: 'Formulário do contador não encontrado.' }, { status: 404 });
    const canViewDocuments = hasFormalizationPermission(access.permissions, 'documents.view', access.isDefaultAdmin);
    if (workflow.latestFormRequiresRegeneration === true || (!canViewDocuments && accountantMaritalStatusNeedsDocumentReview(process))) {
      throw new AppError({ code: 'ACCOUNTANT_FORM_NOT_CURRENT', kind: 'CONFLICT', safeMessage: 'Confira os dados da integração e gere o formulário atualizado antes de abrir o PDF.' });
    }
    return fileResponse(text(form.storagePath, 1500), text(form.fileName, 300) || 'formulario-contador.pdf', 'application/pdf');
  }
  if (asset === 'package') {
    // O pacote leva o ASO junto: quem não pode abrir o ASO não monta o PDF.
    if (!hasFormalizationPermission(access.permissions, 'aso.view', access.isDefaultAdmin)) {
      throw new AppError({ code: 'ACCOUNTANT_PACKAGE_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para abrir o ASO, que faz parte do pacote.', httpStatus: 403 });
    }
    if (!hasFormalizationPermission(access.permissions, 'documents.view', access.isDefaultAdmin)) {
      throw new AppError({ code: 'ACCOUNTANT_PACKAGE_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para abrir os documentos, que fazem parte do pacote.', httpStatus: 403 });
    }
    const form = await latestForm(id, workflow);
    const aso = record(record(process.asoWorkflow).asoDocument);
    if (!form || workflow.latestFormRequiresRegeneration === true) throw new AppError({ code: 'ACCOUNTANT_PACKAGE_NOT_READY', kind: 'CONFLICT', safeMessage: 'Gere o formulário atualizado antes de montar o PDF.', httpStatus: 409 });
    if (!text(aso.storagePath, 1500) || text(aso.status) !== 'approved') throw new AppError({ code: 'ACCOUNTANT_PACKAGE_NOT_READY', kind: 'CONFLICT', safeMessage: 'O ASO ainda não foi aprovado.', httpStatus: 409 });
    const documents = Array.isArray(process.documents) ? process.documents as OnboardingDocument[] : [];
    const selectedDocumentIds = (request.nextUrl.searchParams.get('ids') ?? '').split(',').map((value) => text(value, 180)).filter(Boolean).slice(0, 120);
    const candidateDocuments = candidateDocumentsForAccountant(documents, selectedDocumentIds, process.publicFormAnswers);
    await Promise.all(candidateDocuments.map(document => assertOnboardingAttachmentScope(id, process, document, firebaseClientConfig.storageBucket)));
    const bucket = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket);
    const sources = accountantPackageSources({ formStoragePath: form.storagePath, aso, documents: candidateDocuments });
    const files = await Promise.all(sources.map(async (source) => {
      const [bytes] = await bucket.file(source.storagePath).download();
      return { label: source.label, mimeType: source.mimeType, bytes };
    }));
    if (files.reduce((total, file) => total + file.bytes.length, 0) > MAX_EMAIL_ATTACHMENTS_BYTES) throw new AppError({ code: 'ACCOUNTANT_PACKAGE_TOO_LARGE', kind: 'VALIDATION', safeMessage: 'Os arquivos ultrapassam 35 MB. Abra um por vez.', httpStatus: 413 });
    try {
      const merged = await buildAccountantPackagePdf(files);
      return new NextResponse(new Uint8Array(merged), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="pacote-admissional.pdf"`, 'Cache-Control': 'private, no-store' } });
    } catch (error) {
      if (error instanceof AccountantPackageFileError) throw new AppError({ code: 'ACCOUNTANT_PACKAGE_FILE_INVALID', kind: 'VALIDATION', safeMessage: error.safeMessage, httpStatus: 422 });
      throw error;
    }
  }
  if (asset === 'registry') {
    const registry = record(workflow.registryDocument);
    if (!text(registry.storagePath, 1500)) return NextResponse.json({ error: 'Ficha de registro ainda não recebida.' }, { status: 404 });
    return fileResponse(text(registry.storagePath, 1500), text(registry.fileName, 300) || 'ficha-registro.pdf', 'application/pdf');
  }
  const events = await snapshot.ref.collection('accountantEvents').orderBy('at', 'desc').limit(50).get();
  // O histórico só mostra o que aconteceu e quando; salário, e-mail e IP ficam no servidor.
  return NextResponse.json({ events: events.docs.map((document) => ({ id: document.id, type: document.get('type'), at: document.get('at') })) });
});

export const POST = secureRoute({ contract: actionContract, enforcer: actionEnforcer }, async ({ request, routeContext: context, security: { actor: access, resource: snapshot } }) => {
  const { id } = await context.params;
  const processRef = hrDbAdmin.collection('onboardingProcesses').doc(id);
  if (!snapshot.exists) {
    throw new AppError({
      code: 'ONBOARDING_PROCESS_NOT_FOUND',
      kind: 'NOT_FOUND',
      safeMessage: 'Integração não encontrada.',
    });
  }

  const process = snapshot.data() ?? {};
  assertAccountantProcessOpen(process.status);
  const workflow = record(process.accountantWorkflow);
  const currentRegistry = record(workflow.registryDocument);
  const preflight = accountantRhRegistryUploadPreflight(process);
  if (!preflight.ok) {
    throw new AppError({
      code: 'ACCOUNTANT_REGISTRY_UPLOAD_NOT_READY',
      kind: preflight.status === 409 ? 'CONFLICT' : 'VALIDATION',
      safeMessage: preflight.error,
      httpStatus: preflight.status,
    });
  }
  if (preflight.unchanged) {
    return NextResponse.json({ ok: true, unchanged: true, completed: true, nextStage: text(process.currentStage, 80) });
  }

  const form = await request.formData();
  const validation = await prepareAccountantRegistryUpload(form.get('file'));
  if (!validation.ok) {
    throw new AppError({
      code: 'ACCOUNTANT_REGISTRY_FILE_INVALID',
      kind: 'VALIDATION',
      safeMessage: validation.error,
      httpStatus: validation.status,
    });
  }
  if (text(currentRegistry.hashSha256, 80) === validation.upload.hashSha256
    || await registryUploadAlreadyExists(id, validation.upload.hashSha256)) {
    throw new AppError({
      code: 'ACCOUNTANT_REGISTRY_FILE_DUPLICATED',
      kind: 'CONFLICT',
      safeMessage: 'Este mesmo arquivo já foi anexado anteriormente.',
    });
  }

  const completion = completionAfterAccountant(process);
  if (!completion) {
    throw new AppError({
      code: 'ACCOUNTANT_STAGE_COMPLETION_INVALID',
      kind: 'CONFLICT',
      safeMessage: 'Não foi possível identificar a próxima etapa da integração.',
    });
  }

  const now = new Date().toISOString();
  await storeAccountantRegistryUpload({
    processId: id,
    candidateName: text(process.candidateName, 180),
    upload: validation.upload,
    uploadedAt: now,
    uploader: 'rh',
    actorId: access.decoded.uid,
    actorEmail: access.decoded.email ?? null,
    approveImmediately: true,
    correction: {
      snapshot,
      save: async (tx, registryDocument) => {
        tx.set(processRef, {
          stages: completion.stages,
          currentStage: completion.next.id,
          currentStageStartedAt: now,
          status: nextStatus(completion.next.id),
          accountantWorkflow: { ...workflow, status: 'completed', registryDocument, updatedAt: now },
          updatedAt: now,
        }, { merge: true });
        await addEvent(id, 'ACCOUNTANT_REGISTRY_UPLOADED_BY_HR', access, {
          versionId: registryDocument.versionId,
          hashSha256: registryDocument.hashSha256,
          size: registryDocument.size,
          approvedImmediately: true,
          nextStage: completion.next.id,
        }, tx);
      },
    },
  });

  return NextResponse.json({ ok: true, completed: true, nextStage: completion.next.id });
});

export const PATCH = secureRoute({ contract: updateContract, enforcer: updateEnforcer }, async ({ request, routeContext: context, security: { actor: access, resource: snapshot } }) => {
  const { id } = await context.params;
  const processRef = hrDbAdmin.collection('onboardingProcesses').doc(id);
  if (!snapshot.exists) return NextResponse.json({ error: 'Integração não encontrada.' }, { status: 404 });
  const process = snapshot.data() ?? {}; const workflow = record(process.accountantWorkflow);
  assertAccountantProcessOpen(process.status);
  const body = await request.json().catch(() => ({})); const action = text(body.action, 80); const now = new Date().toISOString();

  if (action === 'set_monthly_salary') {
    if (!hasFormalizationPermission(access.permissions, 'sensitiveData.view', access.isDefaultAdmin)) {
      return NextResponse.json({ error: 'Sem permissão para consultar ou alterar a remuneração.' }, { status: 403 });
    }
    const parsedSalary = numeric(body.monthlySalary);
    if (parsedSalary == null || parsedSalary > 1_000_000) {
      return NextResponse.json({ error: 'Informe uma remuneração mensal válida.' }, { status: 400 });
    }
    const monthlySalary = Math.round(parsedSalary * 100) / 100;
    const unchanged = await saveAccountantCorrection(snapshot, async (tx, current) => {
      const currentWorkflow = record(current.get('accountantWorkflow'));
      const formData = record(currentWorkflow.formData);
      if (numeric(current.get('monthlySalary')) === monthlySalary && numeric(formData.monthlySalary) === monthlySalary) return true;

      const updatedWorkflow = {
        ...invalidateAccountantFormVersion(currentWorkflow, 'monthly_salary_changed', now),
        status: text(currentWorkflow.latestFormId) ? 'form_generated' : 'pending',
        formData: { ...formData, monthlySalary },
        remunerationUpdatedAt: now,
        remunerationUpdatedBy: access.decoded.uid,
        updatedAt: now,
      };
      tx.set(processRef, { monthlySalary, accountantWorkflow: updatedWorkflow, updatedAt: now }, { merge: true });
      await addEvent(id, 'ACCOUNTANT_REMUNERATION_UPDATED', access, {}, tx);
      return false;
    });
    return NextResponse.json({ ok: true, ...(unchanged ? { unchanged: true } : {}), monthlySalary });
  }

  if (action === 'set_form_data') {
    const parsed = parseReviewedFormData(body.formData);
    if (!parsed.data) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const data = parsed.data;
    // Nome, CPF e estado civil mudam o cadastro da pessoa: exigem também conduzir a integração.
    if (Object.keys(data).some(isPersonFormField) && !hasFormalizationPermission(access.permissions, 'onboarding.manage', access.isDefaultAdmin)) {
      throw new AppError({ code: 'ACCOUNTANT_PERSON_DATA_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para alterar os dados da pessoa.', httpStatus: 403 });
    }
    if (data.employeeCpf !== undefined && !canViewOnboardingCpf(access.permissions, access.isDefaultAdmin)) {
      throw new AppError({ code: 'ACCOUNTANT_PERSON_DATA_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para consultar ou alterar o CPF.', httpStatus: 403 });
    }
    const changedFields = await saveAccountantCorrection(snapshot, async (tx, current) => {
      const currentProcess = current.data() ?? {};
      const currentWorkflow = record(currentProcess.accountantWorkflow);
      const currentFormData = record(currentWorkflow.formData);
      const person = planAccountantPersonCorrection(currentProcess, data);
      if (!person.ok) {
        throw new AppError({ code: 'ACCOUNTANT_PERSON_DATA_REFUSED', kind: person.status === 409 ? 'CONFLICT' : 'VALIDATION', safeMessage: person.error, httpStatus: person.status });
      }
      const formFields = REVIEWED_FORM_FIELDS
        .filter(([key, , max]) => !isPersonFormField(key) && data[key] !== undefined && text(currentFormData[key], max) !== data[key])
        .map(([key]) => key as string);
      const changed = [...formFields, ...person.changedFields];
      if (!changed.length) return changed;
      const formData = { ...currentFormData, ...Object.fromEntries(formFields.map((key) => [key, data[key]])), ...person.formData };
      tx.set(processRef, {
        ...person.update,
        accountantWorkflow: {
          ...invalidateAccountantFormVersion(currentWorkflow, 'reviewed_form_data_changed', now),
          status: text(currentWorkflow.latestFormId) ? 'form_generated' : 'pending',
          formData,
          reviewedFormDataUpdatedAt: now,
          reviewedFormDataUpdatedBy: access.decoded.uid,
          updatedAt: now,
        },
        updatedAt: now,
      }, { merge: true });
      await addEvent(id, 'ACCOUNTANT_FORM_DATA_UPDATED', access, { changedFields: changed }, tx);
      // Só os nomes dos campos: os valores não entram na auditoria.
      if (person.cadastroFields.length) {
        tx.set(processRef.collection('audit').doc(), { action: 'PERSON_DATA_CORRECTED', source: 'accountant_stage', actorId: access.decoded.uid, fieldIds: person.cadastroFields, at: now });
      }
      return changed;
    });
    if (!changedFields.length) return NextResponse.json({ ok: true, unchanged: true });
    return NextResponse.json({ ok: true, changedFields });
  }

  if (action === 'validate_form') {
    if (configuredMonthlySalary(process, workflow) == null) {
      return NextResponse.json({ error: 'Informe a remuneração e gere uma nova versão do formulário antes de validá-lo.' }, { status: 409 });
    }
    if (workflow.latestFormRequiresRegeneration === true) {
      return NextResponse.json({ error: 'Os dados foram alterados. Gere uma nova versão do formulário antes de validar.' }, { status: 409 });
    }
    const form = await latestForm(id, workflow);
    if (!form) return NextResponse.json({ error: 'Gere o formulário antes de validá-lo.' }, { status: 409 });
    const validation = { documentId: form.id, validatedAt: now, validatedBy: access.decoded.uid, validatedByEmail: access.decoded.email ?? null };
    await saveAccountantCorrection(snapshot, async (tx) => {
      tx.set(processRef, { accountantWorkflow: { ...workflow, status: 'form_validated', formValidation: validation, updatedAt: now }, updatedAt: now }, { merge: true });
      tx.set(processRef.collection('generatedDocuments').doc(form.id), { validationStatus: 'validated', ...validation }, { merge: true });
      await addEvent(id, 'ACCOUNTANT_FORM_VALIDATED', access, { documentId: form.id }, tx);
    });
    return NextResponse.json({ ok: true });
  }

  if (action === 'confirm_documents') {
    if (workflow.latestFormRequiresRegeneration === true) {
      return NextResponse.json({ error: 'Os dados foram alterados. Gere e valide a nova versão antes de confirmar os documentos.' }, { status: 409 });
    }
    const form = await latestForm(id, workflow);
    const validation = record(workflow.formValidation);
    if (!form || text(validation.documentId) !== form.id) {
      return NextResponse.json({ error: 'Valide a versão atual do formulário antes de confirmar os documentos.' }, { status: 409 });
    }
    if (!Array.isArray(body.selectedDocumentIds)) {
      return NextResponse.json({ error: 'Confirme quais documentos opcionais devem compor o e-mail.' }, { status: 400 });
    }
    const selectedDocumentIds: string[] = [...new Set<string>((body.selectedDocumentIds as unknown[])
      .map((value) => text(value, 180))
      .filter(Boolean))].slice(0, 120);
    const documents = Array.isArray(process.documents) ? process.documents as OnboardingDocument[] : [];
    const availableDocumentIds = new Set(selectableCandidateDocumentsForAccountant(documents, process.publicFormAnswers).map((document) => document.id));
    if (selectedDocumentIds.some((documentId) => !availableDocumentIds.has(documentId))) {
      return NextResponse.json({ error: 'A seleção contém documento indisponível, sem aprovação ou sem arquivo auditável. Atualize a página e revise os anexos.' }, { status: 409 });
    }
    const documentSelection = {
      documentId: form.id,
      selectedDocumentIds,
      confirmedAt: now,
      confirmedBy: access.decoded.uid,
      confirmedByEmail: access.decoded.email ?? null,
    };
    await saveAccountantCorrection(snapshot, async (tx) => {
      tx.set(processRef, { accountantWorkflow: { ...workflow, selectedDocumentIds, documentSelection, updatedAt: now }, updatedAt: now }, { merge: true });
      await addEvent(id, 'ACCOUNTANT_DOCUMENTS_CONFIRMED', access, { documentId: form.id, selectedDocumentIds }, tx);
    });
    return NextResponse.json({ ok: true });
  }

  if (action === 'send_email') {
    if (configuredMonthlySalary(process, workflow) == null) {
      return NextResponse.json({ error: 'Informe a remuneração, gere e valide uma nova versão do formulário antes do envio.' }, { status: 409 });
    }
    if (workflow.latestFormRequiresRegeneration === true) {
      return NextResponse.json({ error: 'Os dados foram alterados. Gere e valide uma nova versão do formulário antes do envio.' }, { status: 409 });
    }
    const configuredContact = await resolveCompanyProcessContact('onboarding');
    const recipient = email(body.accountantEmail) || configuredContact?.email || '';
    if (!recipient) return NextResponse.json({ error: 'Informe um e-mail válido do contador.' }, { status: 400 });
    if (!Array.isArray(body.selectedDocumentIds)) return NextResponse.json({ error: 'Confirme quais documentos do candidato devem compor o e-mail.' }, { status: 400 });
    const selectedDocumentIds: string[] = [...new Set<string>((body.selectedDocumentIds as unknown[]).map((value) => text(value, 180)).filter(Boolean))].slice(0, 120);
    const documentSelection = record(workflow.documentSelection);
    const confirmedDocumentIds = Array.isArray(documentSelection.selectedDocumentIds)
      ? [...new Set<string>((documentSelection.selectedDocumentIds as unknown[]).map((value) => text(value, 180)).filter(Boolean))].sort()
      : [];
    const requestedDocumentIds = [...selectedDocumentIds].sort();
    const previousSelectedDocumentIds = Array.isArray(workflow.selectedDocumentIds)
      ? [...new Set<string>((workflow.selectedDocumentIds as unknown[]).map((value) => text(value, 180)).filter(Boolean))].sort()
      : [];
    const legacyConfirmedSelection = Boolean(record(workflow.email).sentAt)
      && previousSelectedDocumentIds.length === requestedDocumentIds.length
      && previousSelectedDocumentIds.every((documentId, index) => documentId === requestedDocumentIds[index]);
    if (!legacyConfirmedSelection && (
      text(documentSelection.documentId) !== text(workflow.latestFormId)
      || confirmedDocumentIds.length !== requestedDocumentIds.length
      || confirmedDocumentIds.some((documentId, index) => documentId !== requestedDocumentIds[index])
    )) {
      return NextResponse.json({ error: 'Confirme a seleção de documentos na etapa 2 antes de enviar ao contador.' }, { status: 409 });
    }
    const documents = Array.isArray(process.documents) ? process.documents as OnboardingDocument[] : [];
    const aso = record(record(process.asoWorkflow).asoDocument);
    const missing = missingAccountantPrerequisites({ documents, asoApproved: text(aso.status) === 'approved', publicFormAnswers: process.publicFormAnswers, ctpsMissing: onboardingCtpsBlocksAdvance(process), fieldCorrectionsPending: onboardingFieldCorrectionsPending(process) });
    if (missing.length) return NextResponse.json({ error: `O pacote ainda não pode ser enviado. Falta: ${missing.join('; ')}.` }, { status: 409 });
    const form = await latestForm(id, workflow); const validation = record(workflow.formValidation);
    if (!form || text(validation.documentId) !== form.id) return NextResponse.json({ error: 'Valide a versão atual do formulário antes do envio.' }, { status: 409 });
    const availableCandidateDocuments = selectableCandidateDocumentsForAccountant(documents, process.publicFormAnswers);
    const availableDocumentIds = new Set(availableCandidateDocuments.map((document) => document.id));
    const unavailableSelection = selectedDocumentIds.filter((documentId) => !availableDocumentIds.has(documentId));
    if (unavailableSelection.length) return NextResponse.json({ error: 'A seleção contém documento indisponível, sem aprovação ou sem arquivo auditável. Atualize a página e revise os anexos.' }, { status: 409 });
    const candidateDocuments = candidateDocumentsForAccountant(documents, selectedDocumentIds, process.publicFormAnswers);
    await Promise.all(candidateDocuments.map(document => assertOnboardingAttachmentScope(id, process, document, firebaseClientConfig.storageBucket)));
    const bucket = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket);
    const sourceFiles = accountantPackageSources({ formStoragePath: form.storagePath, aso, documents: candidateDocuments });
    const attachments = await Promise.all(sourceFiles.map(async (source, index) => {
      const file = bucket.file(source.storagePath); const [[contents], [metadata]] = await Promise.all([file.download(), file.getMetadata()]);
      const mimeType = source.mimeType || String(metadata.contentType || 'application/octet-stream');
      return { label: source.label, filename: accountantAttachmentName(index + 1, source.label, extensionFrom(mimeType, source.storagePath)), content: contents.toString('base64'), contentType: mimeType, size: contents.length, hashSha256: createHash('sha256').update(contents).digest('hex') };
    }));
    const totalSize = attachments.reduce((total, attachment) => total + attachment.size, 0);
    if (totalSize > MAX_EMAIL_ATTACHMENTS_BYTES) return NextResponse.json({ error: 'Os anexos ultrapassam 35 MB. Reduza os arquivos antes do envio.' }, { status: 413 });
    const uploadToken = createAccountantToken(); const uploadUrl = `${PUBLIC_URL}/contador/ficha-registro/${uploadToken.token}`;
    const emailContent = accountantAdmissionEmailContent({
      candidateName: text(process.candidateName, 240), jobFunction: text(process.functionName, 240) || text(process.jobRoleName, 240),
      companyName: text(process.employerUnitName, 240) || text(process.unitName, 240), companyCnpj: CnpjValidator.format(text(process.employerCnpj, 30)),
      admissionDate: dateBr(text(process.expectedAdmissionDate, 10)), attachmentLabels: attachments.map((attachment) => attachment.label), registryUploadUrl: uploadUrl,
    });
    const communicationId = `accountant_admission_${id}_${form.id}`;
    const communicationRef = hrDbAdmin.collection('emailCommunications').doc(communicationId);
    const attachmentManifest = attachments.map(({ label, filename, contentType, size, hashSha256 }) => ({ label, filename, contentType, size, hashSha256 }));
    const emailSending = { id: randomUUID(), formId: form.id, at: new Date().toISOString() };
    await saveAccountantCorrection(snapshot, (tx, current) => {
      if (accountantSendInProgress(current.get('accountantWorkflow'), Date.now())) {
        throw new AppError({ code: 'ONBOARDING_STATE_CHANGED', kind: 'CONFLICT', safeMessage: 'O processo mudou. Atualize a tela antes de enviar.' });
      }
      tx.set(processRef, { accountantWorkflow: { emailSending } }, { merge: true });
      tx.set(communicationRef, { onboardingId: id, event: 'accountant_admission_request', category: 'accountant_admission_request', recipient, subject: emailContent.subject, status: 'pending', generatedDocumentId: form.id, selectedDocumentIds, attachmentCount: attachments.length, attachmentManifest, createdAt: now, updatedAt: now }, { merge: true });
    });
    let result: Awaited<ReturnType<typeof sendEmail>>;
    try {
      result = await sendEmail({
        onRequestStart: () => {
          if (!accountantSendHasTime(emailSending.at, Date.now())) {
            throw new AppError({ code: 'ACCOUNTANT_SEND_RESERVATION_EXPIRED', kind: 'CONFLICT', safeMessage: 'A reserva de envio expirou. Atualize a tela antes de tentar de novo.' });
          }
        },
        from: EMAIL_SENDERS.formalization, to: recipient, subject: emailContent.subject,
        html: renderAccountantAdmissionEmail({
          candidateName: text(process.candidateName, 240),
          jobFunction: text(process.functionName, 240) || text(process.jobRoleName, 240),
          companyName: text(process.employerUnitName, 240) || text(process.unitName, 240),
          companyCnpj: CnpjValidator.format(text(process.employerCnpj, 30)),
          admissionDate: dateBr(text(process.expectedAdmissionDate, 10)),
          attachmentLabels: attachments.map((attachment) => attachment.label),
          registryUploadUrl: uploadUrl,
        }),
        text: emailContent.text,
        attachments: attachments.map(({ filename, content, contentType }) => ({ filename, content, contentType })),
        tags: [{ name: 'category', value: 'accountant_admission_request' }, { name: 'onboarding_id', value: id.slice(0, 256) }],
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Falha no envio.';
      await saveAccountantSendResult(processRef, emailSending.id, (tx) => {
        tx.set(communicationRef, { status: 'failed', lastError: message, updatedAt: now }, { merge: true });
        tx.set(processRef, { accountantWorkflow: { emailSending: null } }, { merge: true });
      });
      if (error instanceof AppError && error.code === 'ACCOUNTANT_SEND_RESERVATION_EXPIRED') throw error;
      return NextResponse.json({ error: message }, { status: 502 });
    }
    await saveAccountantSendResult(processRef, emailSending.id, async (tx) => {
      tx.set(communicationRef, { status: 'accepted', providerId: result.id, acceptedAt: now, updatedAt: now }, { merge: true });
      tx.set(processRef, { accountantTokenHash: uploadToken.hash, accountantTokenExpiresAt: accountantTokenExpiresAt(30), accountantWorkflow: { emailSending: null, selectedDocumentIds, status: 'email_sent', email: { recipient, communicationId, providerId: result.id, status: 'accepted', sentAt: now }, package: { attachmentCount: attachments.length, attachmentLabels: attachments.map((attachment) => attachment.label), selectedDocumentIds, automaticDocumentIds: candidateDocuments.filter((document) => !selectedDocumentIds.includes(document.id)).map((document) => document.id), attachmentManifest, totalBytes: totalSize, sentAt: now }, updatedAt: now }, updatedAt: now }, { merge: true });
      await addEvent(id, 'ACCOUNTANT_EMAIL_SENT', access, { recipient, providerId: result.id, documentId: form.id, selectedDocumentIds, attachmentCount: attachments.length }, tx);
    });
    return NextResponse.json({ ok: true });
  }

  if (action === 'review_registry') {
    const registry = record(workflow.registryDocument); const decision = text(body.decision, 20); const reason = text(body.reason, 2000);
    if (!text(registry.storagePath, 1500)) return NextResponse.json({ error: 'Nenhuma ficha de registro foi recebida.' }, { status: 409 });
    if (!['approved', 'rejected'].includes(decision)) return NextResponse.json({ error: 'Decisão inválida.' }, { status: 400 });
    if (decision === 'rejected' && reason.length < 3) return NextResponse.json({ error: 'Informe o motivo da rejeição.' }, { status: 400 });
    const reviewedRegistry = { ...registry, status: decision, reviewedAt: now, reviewedBy: access.decoded.uid, rejectionReason: decision === 'rejected' ? reason : null };
    if (decision === 'approved') {
      const completion = completionAfterAccountant(process);
      if (!completion) {
        throw new AppError({
          code: 'ACCOUNTANT_STAGE_COMPLETION_INVALID',
          kind: 'CONFLICT',
          safeMessage: 'Não foi possível identificar a próxima etapa da integração.',
        });
      }
      await saveAccountantCorrection(snapshot, async (tx) => {
        tx.set(processRef, { stages: completion.stages, currentStage: completion.next.id, currentStageStartedAt: now, status: nextStatus(completion.next.id), accountantWorkflow: { ...workflow, status: 'completed', registryDocument: reviewedRegistry, updatedAt: now }, updatedAt: now }, { merge: true });
        await addEvent(id, 'ACCOUNTANT_REGISTRY_APPROVED', access, { versionId: text(registry.versionId), nextStage: completion.next.id }, tx);
      });
    } else {
      await saveAccountantCorrection(snapshot, async (tx) => {
        tx.set(processRef, { accountantWorkflow: { ...workflow, status: 'registry_received', registryDocument: reviewedRegistry, updatedAt: now }, updatedAt: now }, { merge: true });
        await addEvent(id, 'ACCOUNTANT_REGISTRY_REJECTED', access, { versionId: text(registry.versionId), reason }, tx);
      });
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
});
