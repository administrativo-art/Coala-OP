import { hasKioskRubric, periodKey, readRelevantPeriods } from "@/lib/kiosk-experience";
import { NextRequest, NextResponse } from 'next/server';
import { addDecision, decisionFor } from '@/lib/recruitment-role-bank';
import { calculateRecruitmentScore,applyRecruitmentScoring } from '@/lib/recruitment-scoring';
import type { Candidate } from '@/types';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { z } from 'zod';
import { publicRegistrationSchema, readPublicRegistration } from '@/lib/recruitment-public-input.server';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import type { HrFormQuestion } from '@/types';
import { createCandidateStageHistoryEntry, isCandidateStatus } from '@/lib/recruitment-pipeline';
import {
  DEFAULT_TALENT_POOL_FORM,
  TALENT_POOL_FORM_ID,
  getPublicRecruitmentQuestions,
  getConditionallyVisibleRecruitmentQuestions,
  getRecruitmentQuestionOptions,
  hasRecruitmentAnswer,
  hydrateRecruitmentQuestionDynamicOptions,
  normalizeRecruitmentFormConfig,
} from '@/lib/recruitment-forms';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TALENT_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const TALENT_LIMIT_MAX = 5;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function trimText(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function getClientKey(request: NextRequest) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip') || 'unknown';
}

function isRateLimited(key: string) {
  const now = Date.now();
  for (const [bucketKey, bucket] of rateBuckets.entries()) {
    if (now > bucket.resetAt) rateBuckets.delete(bucketKey);
  }

  const current = rateBuckets.get(key);
  if (!current || now > current.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + TALENT_LIMIT_WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > TALENT_LIMIT_MAX;
}

function isAllowedResumeUrl(value: unknown) {
  return typeof value === 'string' &&
    value.startsWith('https://firebasestorage.googleapis.com/') &&
    value.length <= 1200;
}

function isActiveRecord(data: FirebaseFirestore.DocumentData) {
  return data.isArchived !== true &&
    data.active !== false &&
    data.isActive !== false &&
    data.status !== 'inactive' &&
    data.status !== 'inativo' &&
    data.status !== 'terminated';
}

function cleanOptionLabel(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

async function getPublicRoleFunctionOptions() {
  const [rolesSnap, functionsSnap] = await Promise.all([
    hrDbAdmin.collection('jobRoles').orderBy('name').get(),
    hrDbAdmin.collection('jobFunctions').orderBy('name').get(),
  ]);

  const options = [
    ...rolesSnap.docs
      .map(doc => doc.data())
      .filter(isActiveRecord)
      .map(data => cleanOptionLabel(data.publicTitle || data.name))
      .filter(Boolean)
      .map(label => `Cargo · ${label}`),
    ...functionsSnap.docs
      .map(doc => doc.data())
      .filter(isActiveRecord)
      .map(data => cleanOptionLabel(data.publicTitle || data.name))
      .filter(Boolean)
      .map(label => `Função · ${label}`),
  ];

  return Array.from(new Set(options)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function cleanCityLabel(data: FirebaseFirestore.DocumentData) {
  const direct = cleanOptionLabel(data.city || data.cidade || data.municipio || data.municipality);
  if (direct) return direct;
  const address = data.address && typeof data.address === 'object' ? data.address as Record<string, unknown> : null;
  const addressCity = address ? cleanOptionLabel(address.city || address.cidade || address.municipio) : '';
  return addressCity || 'São Luís';
}

async function getPublicCityOptions() {
  const unitsSnap = await dbAdmin.collection('dp_units').get();
  const options = unitsSnap.docs
    .map(doc => doc.data())
    .filter(isActiveRecord)
    .map(cleanCityLabel)
    .filter(Boolean);
  return Array.from(new Set(options.length > 0 ? options : ['São Luís']))
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

async function getPublicDepartmentOptions() {
  const departmentsSnap = await hrDbAdmin.collection('jobDepartments').orderBy('name').get();
  const departments = departmentsSnap.docs
    .map(doc => doc.data())
    .filter(isActiveRecord)
    .map(data => {
      const name = cleanOptionLabel(data.name);
      if (!name) return null;
      const description = cleanOptionLabel(data.description);
      return { name, description };
    })
    .filter((entry): entry is { name: string; description: string } => entry !== null);
  const names = Array.from(new Set(departments.map(item => item.name))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const descriptions = Object.fromEntries(
    departments
      .filter(item => item.description)
      .map(item => [item.name, item.description])
  );
  return { names, descriptions };
}

function formatTalentPreferenceAnswer(value: unknown, maxLength: number) {
  if (Array.isArray(value)) {
    return value
      .map(entry => trimText(entry, 120))
      .filter(Boolean)
      .join(', ')
      .slice(0, maxLength);
  }
  return trimText(value, maxLength);
}

function normalizeTalentFormAnswers(rawAnswers: unknown, questions: HrFormQuestion[]) {
  if (rawAnswers !== undefined && (typeof rawAnswers !== 'object' || rawAnswers === null || Array.isArray(rawAnswers))) {
    throw new Error('Respostas do formulário inválidas.');
  }

  const input = (rawAnswers ?? {}) as Record<string, unknown>;
  if (JSON.stringify(input).length > 12_000) {
    throw new Error('Respostas do formulário acima do limite permitido.');
  }

  const normalized: Record<string, unknown> = {};
  for (const question of questions) {
    const raw = input[question.id];
    if (question.required && !hasRecruitmentAnswer(raw)) {
      throw new Error(`Responda o campo obrigatório: ${question.text}`);
    }
    if (!hasRecruitmentAnswer(raw)) continue;

    const options = getRecruitmentQuestionOptions(question);
    if (question.type === 'yes_no') {
      if (typeof raw !== 'boolean') throw new Error(`Resposta inválida para: ${question.text}`);
      normalized[question.id] = raw;
      continue;
    }
    if (question.type === 'select') {
      const value = trimText(raw, 200);
      if (!value) throw new Error(`Resposta inválida para: ${question.text}`);
      if (options.length > 0 && !options.includes(value)) throw new Error(`Resposta inválida para: ${question.text}`);
      normalized[question.id] = value;
      continue;
    }
    if (question.type === 'multi_select') {
      if (!Array.isArray(raw)) throw new Error(`Resposta inválida para: ${question.text}`);
      const values = raw.map(entry => trimText(entry, 200)).filter(Boolean);
      if (options.length > 0 && values.some(value => !options.includes(value))) {
        throw new Error(`Resposta inválida para: ${question.text}`);
      }
      if (question.required && values.length === 0) throw new Error(`Responda o campo obrigatório: ${question.text}`);
      normalized[question.id] = Array.from(new Set(values));
      continue;
    }
    if (question.type === 'number_range') {
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error(`Resposta inválida para: ${question.text}`);
      normalized[question.id] = value;
      continue;
    }
    if (question.type === 'date') {
      const value = trimText(raw, 40);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`Resposta inválida para: ${question.text}`);
      normalized[question.id] = value;
      continue;
    }
    if (question.type === 'file_upload') {
      if (!isAllowedResumeUrl(raw)) throw new Error(`Arquivo inválido para: ${question.text}`);
      normalized[question.id] = raw;
      continue;
    }

    normalized[question.id] = trimText(raw, 1000);
  }

  return normalized;
}

function createQuestionSnapshot(questions: HrFormQuestion[]) {
  return questions.map(question => ({
    id: question.id,
    text: question.text,
    type: question.type,
    sectionId: question.sectionId ?? null,
    sectionTitle: question.sectionTitle ?? null,
    sectionOrder: question.sectionOrder ?? null,
    parentQuestionId: question.parentQuestionId ?? null,
    subquestionOrder: question.subquestionOrder ?? null,
    required: question.required,
    active: question.active !== false,
    eliminatory: question.eliminatory,
    weight: question.weight,
    config: question.config ?? null,
  }));
}

const schema = publicRegistrationSchema.extend({
  roleId:z.string().regex(/^[\w-]{1,160}$/).optional(),
  rolePreference: z.string().nullish(), unitPreference: z.string().nullish(),
  departmentPreference: z.string().nullish(), cityPreference: z.string().nullish(),
});
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'hr.public.talent', version: 1,
  surface: { method: 'POST', path: '/api/hr/talent' }, exposure: 'public',
  identity: { kind: 'none' }, authorization: { kind: 'none' }, resourceScope: { kind: 'none' },
  input: { kind: 'schema', schema: 'hr.public.talent', unknownFields: 'strip' },
  effects: { mode: 'write', audit: 'none' }, errorExposure: 'sanitized',
});
const enforcer = createStandardSecurityEnforcer<NextRequest, unknown, unknown, undefined, z.infer<typeof schema>, undefined>(contract, {
  parseInput: ({ request }) => readPublicRegistration(request, schema, () => isRateLimited(getClientKey(request))),
});

export const POST = secureRoute({ contract, enforcer }, async ({ request, security }) => {
  const body = security.input;

  const name = trimText(body.name, 120);
  const email = trimText(body.email, 180).toLowerCase();
  const phone = trimText(body.phone, 40);
  const rolePreference = trimText(body.rolePreference, 120);
  const unitPreference = trimText(body.unitPreference, 120);
  const departmentPreference = trimText(body.departmentPreference, 180);
  const cityPreference = trimText(body.cityPreference, 120);
  const notes = trimText(body.message, 1500);
  const rawFormAnswers = body.formAnswers;
  const resumeUrl = isAllowedResumeUrl(body.resumeUrl) ? body.resumeUrl : null;
  const resumePath = trimText(body.resumePath, 500) || null;
  const consentAccepted = body.consentAccepted === true;
  const website = trimText(body.website, 200);

  if (website) return jsonError('Cadastro não aceito.', 400);
  if (!consentAccepted) return jsonError('É necessário aceitar o tratamento dos dados para enviar o cadastro.');
  if (!name) return jsonError('Nome é obrigatório.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonError('E-mail inválido.');
  }

  const [formDoc, rolesFunctions, cities, departments] = await Promise.all([
    hrDbAdmin.collection('recruitmentForms').doc(TALENT_POOL_FORM_ID).get(),
    getPublicRoleFunctionOptions(),
    getPublicCityOptions(),
    getPublicDepartmentOptions(),
  ]);
  const formConfig = normalizeRecruitmentFormConfig(
    formDoc.exists ? { id: formDoc.id, ...formDoc.data() } : DEFAULT_TALENT_POOL_FORM
  );
  const fallbackPublicForm = {
    ...DEFAULT_TALENT_POOL_FORM,
    questions: hydrateRecruitmentQuestionDynamicOptions(
      getPublicRecruitmentQuestions(DEFAULT_TALENT_POOL_FORM.questions),
      {
        rolesFunctions,
        cities,
        departments: departments.names,
        departmentDescriptions: departments.descriptions,
      }
    ),
  };

  const publicForm = formConfig.status === 'published'
    ? {
        ...formConfig,
        questions: hydrateRecruitmentQuestionDynamicOptions(
          getPublicRecruitmentQuestions(formConfig.questions),
          {
            rolesFunctions,
            cities,
            departments: departments.names,
            departmentDescriptions: departments.descriptions,
          }
        ),
      }
    : fallbackPublicForm;
  const role=body.roleId?await hrDbAdmin.collection('jobRoles').doc(body.roleId).get():null;
  if(role&&(!role.exists||!isActiveRecord(role.data()!)))return jsonError('Cargo indisponível.');
  const roleQuestions=role?.get('formQuestions');
  if(Array.isArray(roleQuestions)&&roleQuestions.length)publicForm.questions=hydrateRecruitmentQuestionDynamicOptions(getPublicRecruitmentQuestions(roleQuestions),{rolesFunctions,cities,departments:departments.names,departmentDescriptions:departments.descriptions});
  publicForm.questions=getConditionallyVisibleRecruitmentQuestions(publicForm.questions,rawFormAnswers??{});
  let formAnswers: Record<string, unknown>;
  try {
    formAnswers = normalizeTalentFormAnswers(rawFormAnswers, publicForm.questions);
    if (hasKioskRubric(publicForm.questions)) {
      const periods = readRelevantPeriods(body.relevantPeriods, new Date().toISOString());
      if (periods !== undefined) formAnswers[periodKey] = periods;
    }
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Respostas do formulário inválidas.');
  }
  const formQuestionSnapshot = createQuestionSnapshot(publicForm.questions);

  const resolvedDepartmentPreference = departmentPreference || formatTalentPreferenceAnswer(formAnswers.preferred_department, 180);
  const resolvedCityPreference = cityPreference || formatTalentPreferenceAnswer(formAnswers.preferred_city, 120);
  const resolvedRolePreference = rolePreference || resolvedDepartmentPreference || formatTalentPreferenceAnswer(formAnswers.preferred_role, 500);
  const resolvedUnitPreference = unitPreference || resolvedCityPreference || formatTalentPreferenceAnswer(formAnswers.preferred_unit, 120);
  const resolvedNotes = notes || trimText(formAnswers.message, 1500);

  const now = new Date().toISOString();
  const result=await hrDbAdmin.runTransaction(async tx=>{
  const existing=await tx.get(hrDbAdmin.collection('candidates').where('email','==',email).limit(1));
  const candidateRef=existing.docs[0]?.ref??hrDbAdmin.collection('candidates').doc();
  const existingData = existing.empty ? null : existing.docs[0].data();
  const jobRoleName = role?.get("publicTitle") || role?.get("name") || resolvedRolePreference || 'Banco de talentos';
  const existingStatus = isCandidateStatus(existingData?.status) ? existingData.status : null;
  const status = existingStatus && existingStatus !== 'withdrawn' ? existingStatus : 'talent_pool';
  const historyEntry = createCandidateStageHistoryEntry({
    fromStatus: existingStatus,
    toStatus: status,
    action: existing.empty ? 'created' : 'talent_pool',
    note: resolvedNotes || null,
    actorId: 'public',
    actorEmail: null,
    createdAt: now,
  });

  const payload={
    name,
    email,
    phone: phone || null,
    jobRoleId: role?.id ?? existingData?.jobRoleId ?? 'talent_pool',
    jobRoleName,
    status,
    notes: resolvedNotes || null,
    source: 'talent_pool',
    resumeUrl,
    resumePath,
    formAnswers,
    formQuestionSnapshot,
    rating: existingData?.rating ?? 0,
    consent: {
      accepted: true,
      acceptedAt: now,
      purpose: 'talent_pool',
      retention: 'recruitment_process',
    },
    talentPool: {
      rolePreference: resolvedRolePreference || null,
      unitPreference: resolvedUnitPreference || null,
      departmentPreference: resolvedDepartmentPreference || null,
      cityPreference: resolvedCityPreference || null,
      submittedAt: now,
      formId: publicForm.id,
      formVersion: publicForm.version,
    },
    publicMetadata: {
      ip: getClientKey(request),
      userAgent: request.headers.get('user-agent')?.slice(0, 300) || null,
    },
    recruitmentHistory: FieldValue.arrayUnion(historyEntry),
    appliedAt: existingData?.appliedAt ?? now,
    updatedAt: now,
    createdBy: existingData?.createdBy ?? 'public',
    firstAppliedAt: existingData?.firstAppliedAt ?? existingData?.appliedAt ?? now,
  };
  const scored=calculateRecruitmentScore({questions:publicForm.questions,answers:formAnswers,snapshot:applyRecruitmentScoring(publicForm.questions).snapshot,calculatedAt:now});
    const current=existingData;
    const common=current?.jobOpeningId?{talentPool:payload.talentPool,recruitmentHistory:payload.recruitmentHistory,updatedAt:now}:payload;
    tx.set(candidateRef,common,{merge:true});
    if(role){
      const prior=decisionFor((current??{}) as Candidate,role.id);
      const submission={submittedAt:now,formAnswers,formQuestionSnapshot,recruitmentScore:scored,unitPreference:resolvedUnitPreference||null};
      const oldAnswers=current?.bankSubmissions?.[role.id]?.formAnswers;
      const changed=oldAnswers?publicForm.questions.filter(q=>JSON.stringify(oldAnswers[q.id])!==JSON.stringify(formAnswers[q.id])).map(q=>q.text):[];
      const reapplicationNote="Nova inscrição após descarte"+(changed.length?" · Respostas alteradas: "+changed.join("; ").slice(0,650):"");
      const decision=addDecision(prior,{stage:prior.stage==="discarded"?"pending":prior.stage,at:now,actor:"public",openingId:prior.stage==="discarded"?null:prior.openingId,note:prior.stage==="discarded"?reapplicationNote:"Inscrição no banco de talentos"});
      tx.set(candidateRef,{bankSubmissions:{[role.id]:submission},bankDecisions:{[role.id]:decision}},{mergeFields:[new FieldPath("bankSubmissions",role.id),new FieldPath("bankDecisions",role.id)]});
    }
    return {ok:true,id:candidateRef.id,reused:!existing.empty};
  });
  return NextResponse.json(result,{status:result.reused?200:201});
});
