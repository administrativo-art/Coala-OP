import {addDecision,decisionFor} from '@/lib/recruitment-role-bank';
import type {Candidate} from '@/types';
import { hasKioskRubric, periodKey, readRelevantPeriods } from "@/lib/kiosk-experience";
import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { z } from 'zod';
import { publicRegistrationSchema, readPublicRegistration } from '@/lib/recruitment-public-input.server';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import type { HrFormQuestion } from '@/types';
import { createCandidateStageHistoryEntry } from '@/lib/recruitment-pipeline';
import {
  getConditionallyVisibleRecruitmentQuestions,
  getPublicRecruitmentQuestions,
  hydrateRecruitmentQuestionDynamicOptions,
} from '@/lib/recruitment-forms';
import { applyRecruitmentScoring, calculateRecruitmentScore } from '@/lib/recruitment-scoring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const APPLY_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const APPLY_LIMIT_MAX = 5;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function trimText(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function isRateLimited(key: string) {
  const now = Date.now();
  for (const [bucketKey, bucket] of rateBuckets.entries()) {
    if (now > bucket.resetAt) rateBuckets.delete(bucketKey);
  }

  const current = rateBuckets.get(key);
  if (!current || now > current.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + APPLY_LIMIT_WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > APPLY_LIMIT_MAX;
}

function getClientKey(request: NextRequest) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip') || 'unknown';
}

function isAllowedResumeUrl(value: unknown) {
  return typeof value === 'string' &&
    value.startsWith('https://firebasestorage.googleapis.com/') &&
    value.length <= 1200;
}

function getQuestionOptions(question: HrFormQuestion) {
  const options = question.config?.options;
  return Array.isArray(options)
    ? options.filter((option): option is string => typeof option === 'string' && option.trim().length > 0)
    : [];
}

function isActiveRecord(data: FirebaseFirestore.DocumentData) {
  return data.isArchived !== true &&
    data.active !== false &&
    data.isActive !== false &&
    data.status !== 'inactive' &&
    data.status !== 'inativo' &&
    data.status !== 'terminated';
}

function normalizeUnitName(value: unknown) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
}

async function getPublicUnitOptions() {
  const unitsSnap = await dbAdmin.collection('dp_units').get();
  return Array.from(new Set(
    unitsSnap.docs
      .map(doc => doc.data())
      .filter(isActiveRecord)
      .map(data => normalizeUnitName(data.name))
      .filter(Boolean)
  )).sort((a, b) => a.localeCompare(b, 'pt-BR'));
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

function hasAnswer(value: unknown) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function normalizeFormAnswers(rawAnswers: unknown, questions: HrFormQuestion[]) {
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
    if (question.required && !hasAnswer(raw)) {
      throw new Error(`Responda a pergunta obrigatória: ${question.text}`);
    }
    if (!hasAnswer(raw)) continue;

    const options = getQuestionOptions(question);
    if (question.type === 'yes_no') {
      if (typeof raw !== 'boolean') throw new Error(`Resposta inválida para: ${question.text}`);
      normalized[question.id] = raw;
      continue;
    }
    if (question.type === 'select') {
      const value = trimText(raw, 200);
      if (!value || !options.includes(value)) throw new Error(`Resposta inválida para: ${question.text}`);
      normalized[question.id] = value;
      continue;
    }
    if (question.type === 'multi_select') {
      if (!Array.isArray(raw)) throw new Error(`Resposta inválida para: ${question.text}`);
      const values = raw
        .map(entry => trimText(entry, 200))
        .filter(Boolean);
      if (values.some(value => !options.includes(value))) throw new Error(`Resposta inválida para: ${question.text}`);
      if (question.required && values.length === 0) throw new Error(`Responda a pergunta obrigatória: ${question.text}`);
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
    scored: question.scored,
    eliminatory: question.eliminatory,
    expectedAnswer: question.expectedAnswer === undefined ? null : question.expectedAnswer,
    weight: question.weight,
    config: question.config ?? null,
    conditions: question.conditions ?? null,
    scoring: question.scoring ?? null,
  }));
}

function isInsideApplicationWindow(data: FirebaseFirestore.DocumentData, now: string) {
  const start = typeof data.applicationStartAt === 'string' ? data.applicationStartAt : null;
  const end = typeof data.applicationEndAt === 'string'
    ? data.applicationEndAt
    : typeof data.closesAt === 'string'
      ? data.closesAt
      : null;

  if (start && start > now) return false;
  if (end && end < now) return false;
  return true;
}

const schema = publicRegistrationSchema.extend({
  slug: z.string(), source: z.string().nullish(),
});
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'hr.public.apply', version: 1,
  surface: { method: 'POST', path: '/api/hr/apply' }, exposure: 'public',
  identity: { kind: 'none' }, authorization: { kind: 'none' }, resourceScope: { kind: 'none' },
  input: { kind: 'schema', schema: 'hr.public.apply', unknownFields: 'strip' },
  effects: { mode: 'write', audit: 'none' }, errorExposure: 'sanitized',
});
const enforcer = createStandardSecurityEnforcer<NextRequest, unknown, unknown, undefined, z.infer<typeof schema>, undefined>(contract, {
  parseInput: ({ request }) => readPublicRegistration(request, schema, () => isRateLimited(getClientKey(request))),
});

export const POST = secureRoute({ contract, enforcer }, async ({ request, security }) => {
  const body = security.input;

  const slug = trimText(body.slug, 120);
  const name = trimText(body.name, 120);
  const email = trimText(body.email, 180).toLowerCase();
  const phone = trimText(body.phone, 40);
  const coverMessage = trimText(body.message, 1500);
  const source = trimText(body.source, 40) || 'site';
  const resumeUrl = isAllowedResumeUrl(body.resumeUrl) ? body.resumeUrl : null;
  const resumePath = trimText(body.resumePath, 500) || null;
  const rawFormAnswers = body.formAnswers;
  const consentAccepted = body.consentAccepted === true;
  const website = trimText(body.website, 200);

  if (website) return jsonError('Candidatura não aceita.', 400);
  if (!consentAccepted) return jsonError('É necessário aceitar o tratamento dos dados para enviar a candidatura.');
  if (!slug) return jsonError('Identificador da vaga ausente.');
  if (!name) return jsonError('Nome é obrigatório.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonError('E-mail inválido.');
  }

  // Verify opening exists and is open
  const snapshot = await hrDbAdmin
    .collection('jobOpenings')
    .where('slug', '==', slug)
    .where('status', '==', 'open')
    .limit(1)
    .get();

  if (snapshot.empty) return jsonError('Vaga não encontrada ou não está aberta.', 404);

  const opening = snapshot.docs[0];
  const openingData = opening.data();
  const now = new Date().toISOString();
  if (!isInsideApplicationWindow(openingData, now)) {
    return jsonError('O período de inscrições desta vaga está encerrado.', 403);
  }
  const [publicUnits, rolesFunctions] = await Promise.all([
    getPublicUnitOptions(),
    getPublicRoleFunctionOptions(),
  ]);
  const formQuestions = Array.isArray(openingData.formQuestions)
    ? hydrateRecruitmentQuestionDynamicOptions(
        getPublicRecruitmentQuestions(openingData.formQuestions as HrFormQuestion[]),
        { units: publicUnits, rolesFunctions }
      )
    : [];
  const rawAnswerMap = rawFormAnswers && typeof rawFormAnswers === 'object' && !Array.isArray(rawFormAnswers)
    ? rawFormAnswers as Record<string, unknown>
    : {};
  let visibleFormQuestions = getConditionallyVisibleRecruitmentQuestions(formQuestions, rawAnswerMap);
  let formAnswers: Record<string, unknown>;
  try {
    formAnswers = normalizeFormAnswers(rawFormAnswers, visibleFormQuestions);
    visibleFormQuestions = getConditionallyVisibleRecruitmentQuestions(formQuestions, formAnswers);
    if (hasKioskRubric(visibleFormQuestions)) {
      const periods = readRelevantPeriods(body.relevantPeriods, new Date().toISOString());
      if (periods !== undefined) formAnswers[periodKey] = periods;
    }
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Respostas do formulário inválidas.');
  }
  const formQuestionSnapshot = createQuestionSnapshot(visibleFormQuestions);
  const recruitmentScoring = openingData.recruitmentScoring && typeof openingData.recruitmentScoring === 'object'
    ? openingData.recruitmentScoring
    : applyRecruitmentScoring(formQuestions, openingData.compositionPreset).snapshot;
  const recruitmentScore = calculateRecruitmentScore({
    questions: visibleFormQuestions,
    answers: formAnswers,
    snapshot: recruitmentScoring,
    calculatedAt: now,
  });

  const historyEntry = createCandidateStageHistoryEntry({
    fromStatus: null,
    toStatus: 'applied',
    action: 'created',
    actorId: 'public',
    actorEmail: null,
    createdAt: now,
  });

  const applicationPayload = {
    jobOpeningId: opening.id,
    jobRoleId: openingData.jobRoleId,
    jobRoleName: openingData.jobRoleName,
    functionId: openingData.functionId ?? null,
    functionName: openingData.functionName ?? null,
    unitId: openingData.unitId ?? null,
    unitName: openingData.unitName ?? null,
    shiftDefinitionId: openingData.shiftDefinitionId ?? null,
    shiftDefinitionName: openingData.shiftDefinitionName ?? null,
    stage: 'applied',
    status: 'active',
    source,
    notes: coverMessage || null,
    resumeUrl,
    resumePath,
    formAnswers,
    formQuestionSnapshot,
    recruitmentScoring,
    recruitmentScore,
    eligibilityStatus: recruitmentScore.status,
    rankingEligible: recruitmentScore.rankingEligible,
    appliedAt: now,
    updatedAt: now,
    createdBy: 'public',
    stageHistory: [historyEntry],
  };

  const candidatePayload = {
    name,
    email,
    phone: phone || null,
    jobRoleId: openingData.jobRoleId,
    jobRoleName: openingData.jobRoleName,
    functionId: openingData.functionId ?? null,
    functionName: openingData.functionName ?? null,
    unitId: openingData.unitId ?? null,
    unitName: openingData.unitName ?? null,
    shiftDefinitionId: openingData.shiftDefinitionId ?? null,
    shiftDefinitionName: openingData.shiftDefinitionName ?? null,
    jobOpeningId: opening.id,
    status: 'applied',
    notes: coverMessage || null,
    source,
    resumeUrl,
    resumePath,
    formAnswers,
    formQuestionSnapshot,
    recruitmentScoring,
    recruitmentScore,
    eligibilityStatus: recruitmentScore.status,
    rankingEligible: recruitmentScore.rankingEligible,
    rating: 0,
    consent: {
      accepted: true,
      acceptedAt: now,
      purpose: 'recruitment',
      retention: 'recruitment_process',
    },
    publicMetadata: {
      ip: getClientKey(request),
      userAgent: request.headers.get('user-agent')?.slice(0, 300) || null,
    },
    recruitmentHistory: FieldValue.arrayUnion(historyEntry),
    appliedAt: now,
    updatedAt: now,
    createdBy: 'public',
  };

  const attemptRef=hrDbAdmin.collection("applications").doc();
  const accepted=await hrDbAdmin.runTransaction(async tx=>{
    const matches=await tx.get(hrDbAdmin.collection("candidates").where("email","==",email).limit(1));
    const person=matches.docs[0];
    const candidateRef=person?.ref??hrDbAdmin.collection("candidates").doc();
    const applicationRef=hrDbAdmin.collection("applications").doc(candidateRef.id+"_"+opening.id);
    const original=await tx.get(applicationRef);
    const latestId=original.get("latestAttemptId");
    const last=typeof latestId==="string"?await tx.get(hrDbAdmin.collection("applications").doc(latestId)):original;
    const roleId=openingData.jobRoleId;
    const current=(person?.data()??{}) as Candidate;
    const prior=decisionFor(current,roleId);
    const discardedForOpening=last.get("status")!=="hired"&&prior.stage==="discarded"&&current.latestApplicationId===last.id&&current.jobOpeningId===opening.id;
    if(last.exists && !discardedForOpening && !["rejected","withdrawn"].includes(last.get("status")))return false;
    if(!original.exists&&current.jobOpeningId===opening.id&&!["rejected","withdrawn"].includes(current.status)&&prior.stage!=="discarded")return false;
    const ref=original.exists?attemptRef:applicationRef;
    tx.create(ref,{...applicationPayload,candidateId:candidateRef.id,...(original.exists?{previousApplicationId:last.id}:{})});
    if(original.exists)tx.update(applicationRef,{latestAttemptId:ref.id});
    tx.set(candidateRef,{...candidatePayload,latestApplicationId:ref.id,createdBy:current.createdBy??"public",firstAppliedAt:person?.get("firstAppliedAt")??current.appliedAt??now},{merge:true});
    if(prior.stage==="discarded"){
      tx.set(candidateRef,{bankDecisions:{[roleId]:addDecision(prior,{stage:"pending",at:now,actor:"public",openingId:null,note:"Nova candidatura após descarte"})}},{merge:true});
    }
    return true;
  });
  if(!accepted)return jsonError("Este e-mail já tem uma candidatura para esta vaga.",409);

  return NextResponse.json({ ok: true }, { status: 201 });
});
