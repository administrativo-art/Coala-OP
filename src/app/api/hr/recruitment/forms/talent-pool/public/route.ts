import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { AppError } from '@/lib/observability/app-error';
import {z} from 'zod';
import { NextRequest,NextResponse } from 'next/server';

import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import {
  DEFAULT_TALENT_POOL_FORM,
  TALENT_POOL_FORM_ID,
  getPublicRecruitmentQuestions,
  hydrateRecruitmentQuestionDynamicOptions,
  normalizeRecruitmentFormConfig,
} from '@/lib/recruitment-forms';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

  return {
    labels:Array.from(new Set(options)).sort((a,b)=>a.localeCompare(b,'pt-BR')),
    roles:rolesSnap.docs.filter(doc=>isActiveRecord(doc.data())).map(doc=>({
      id:doc.id,name:cleanOptionLabel(doc.get("publicTitle")||doc.get("name")),
    }))
  };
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

const query=z.object({role:z.string().regex(/^[\w-]{1,160}$/).optional()}).strict();
const contract=defineSecurityContract({schemaVersion:1,id:'hr.talent-pool.public-form',version:1,surface:{method:'GET',path:'/api/hr/recruitment/forms/talent-pool/public'},exposure:'public',identity:{kind:'none'},authorization:{kind:'none'},resourceScope:{kind:'none'},input:{kind:'schema',schema:'talent-pool-public-query',unknownFields:'reject'},effects:{mode:'read',audit:'none'},errorExposure:'sanitized'});
const enforcer=createStandardSecurityEnforcer<NextRequest,unknown,unknown,undefined,z.infer<typeof query>,undefined>(contract,{parseInput:({request})=>{
  const result=query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if(!result.success)throw new AppError({code:'HR_ROLE_INVALID',kind:'VALIDATION',safeMessage:'Cargo inválido.'});
  return result.data;
}});
export const GET=secureRoute({contract,enforcer},async ({security})=>{
  const [doc, catalog, cities, departments] = await Promise.all([
    hrDbAdmin.collection('recruitmentForms').doc(TALENT_POOL_FORM_ID).get(),
    getPublicRoleFunctionOptions(),
    getPublicCityOptions(),
    getPublicDepartmentOptions(),
  ]);
  const rolesFunctions=catalog.labels;
  const roleId=security.input.role;
  const form = normalizeRecruitmentFormConfig(
    doc.exists ? { id: doc.id, ...doc.data() } : DEFAULT_TALENT_POOL_FORM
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

  const publicForm = form.status === 'published'
    ? {
        ...form,
        questions: hydrateRecruitmentQuestionDynamicOptions(
          getPublicRecruitmentQuestions(form.questions),
          {
            rolesFunctions,
            cities,
            departments: departments.names,
            departmentDescriptions: departments.descriptions,
          }
        ),
      }
    : fallbackPublicForm;

  if(roleId){
    if (!catalog.roles.some(role => role.id === roleId)) {
      throw new AppError({ code: "HR_ROLE_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Cargo indisponível." });
    }
    const record=await hrDbAdmin.collection("jobRoles").doc(roleId).get();
    const questions=record.get("formQuestions");
    if(Array.isArray(questions)&&questions.length){
      publicForm.questions=hydrateRecruitmentQuestionDynamicOptions(getPublicRecruitmentQuestions(questions),{rolesFunctions,cities,departments:departments.names,departmentDescriptions:departments.descriptions});
    }
  }
  const questions=publicForm.questions.map(({id,text,type,config,required,conditions,sectionId,sectionTitle,sectionOrder,parentQuestionId,subquestionOrder})=>({id,text,type,config,required,conditions,sectionId,sectionTitle,sectionOrder,parentQuestionId,subquestionOrder}));
  return NextResponse.json({...publicForm,questions,roles:catalog.roles}, {
    headers: {
      'Cache-Control': 'no-store, max-age=0',
    },
  });
});
