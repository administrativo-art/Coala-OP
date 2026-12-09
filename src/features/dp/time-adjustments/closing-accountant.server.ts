import 'server-only';

import { createHash } from 'node:crypto';

import type { Firestore } from 'firebase-admin/firestore';

import { resolveEmploymentReferenceForSystem } from '@/features/dp/employment-reference/service.server';
import { readRepPMarkingsForMirror } from '@/features/dp/rep-p/service.server';
import { readClosedMonthHours, readPayrollReadiness } from '@/features/dp/time-bank/service.server';
import { checkedPayrollRubrics } from '@/features/service-portal/payroll-rubrics';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { AppError } from '@/lib/observability/app-error';

import { renderAccountantPdf, type AccountantList } from './closing-accountant-pdf';
import { assertPackageAudit } from './closing-package.server';
import { competenceRange } from './closure-core';
import type { ClosureRecord } from './closure.server';
import { personClosureView } from './closure-view';
import { assertOrganizationReadAccess } from './organization-closure.server';
import { CLOSURES, closureKey } from './service.server';

type Dependencies = { mainDb: Firestore; hrDb: Firestore; repDb: Firestore; now: () => Date;
  readiness: typeof readPayrollReadiness; hours: typeof readClosedMonthHours;
  markings: typeof readRepPMarkingsForMirror; employment: typeof resolveEmploymentReferenceForSystem };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: repPDbAdmin, now: () => new Date(),
  readiness: readPayrollReadiness, hours: readClosedMonthHours, markings: readRepPMarkingsForMirror,
  employment: resolveEmploymentReferenceForSystem };

type Employer = { legalName: string; cnpj: string };
const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');

/** Só leitura do documento do mês, para saber qual organização completou cada pessoa. */
async function storedClosure(hrDb: Firestore, workspaceId: string, competence: string) {
  return (await hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence)).get()).data() as ClosureRecord | undefined;
}

/**
 * GET: PDF da lista do contador, gerado na hora e não armazenado. Usa os mesmos lançamentos e a mesma conferência por
 * rubrica do portal; só entra quem está "pronto", e cada download fica registrado com o hash do arquivo.
 */
async function renderList(context: ServerUserContext, query: { competence: string; organizationKey?: string }, injected: Partial<Dependencies>, mode: 'package' | 'payroll-cycle') {
  const deps = { ...defaults, ...injected };
  if (mode === 'package') assertPackageAudit(context);
  else if (context.viewAs || context.permissions.dp?.view !== true || context.permissions.dp?.payroll?.view !== true
    || context.permissions.dp?.payroll?.sendToAccountant !== true || !query.organizationKey) {
    throw new AppError({ code: 'DP_PAYROLL_ACCOUNTANT_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para enviar a lista regional.' });
  }
  const { competence, organizationKey } = query;
  if (organizationKey) await assertOrganizationReadAccess(context, competence, organizationKey, { mainDb: deps.mainDb, hrDb: deps.hrDb });
  const readiness = await deps.readiness(context, competence, { mainDb: deps.mainDb, hrDb: deps.hrDb, now: deps.now }, organizationKey,
    mode === 'payroll-cycle' ? 'payroll-cycle' : 'closure');
  if (readiness.version === null) throw new AppError({ code: 'PTRP_ACCOUNTANT_NOT_CLOSED', kind: 'CONFLICT', safeMessage: 'A lista do contador sai depois do fechamento do mês.' });
  const closure = await storedClosure(deps.hrDb, context.workspace_id, competence);
  const { start, end } = competenceRange(competence);

  // Quem teve o mês completado por outra organização sai só na lista dela: a mesma pessoa não pode ser lançada duas vezes.
  const byOrganization = Boolean(organizationKey) && closure?.status !== 'closed';
  const people = readiness.people.filter((person) => {
    const own = personClosureView(closure, person.uid) as (ClosureRecord & { organizationKey?: string }) | undefined;
    return !byOrganization || !own?.organizationKey || own.organizationKey === organizationKey;
  });
  const review: AccountantList['review'] = [];
  const reviewUids: string[] = [];
  const companies = new Map<string, AccountantList['companies'][number]>();
  const included: string[] = [];
  for (let offset = 0; offset < people.length; offset += 6) {
    const results = await Promise.all(people.slice(offset, offset + 6).map(async (person) => {
      const user = await deps.mainDb.collection('users').doc(person.uid).get();
      const fallbackName = String(user.get('username') ?? 'Colaborador').slice(0, 120);
      // O motivo interno (que pode citar banco de horas ou ausência) fica na tela do DP; o contador só recebe "conferir".
      const check = (name = fallbackName) => ({ uid: person.uid, name, reason: 'Conferir com o Departamento Pessoal antes de lançar.' });
      if (person.status !== 'ready') return check();
      const version = personClosureView(closure, person.uid)?.version;
      if (version === undefined) return check();
      try {
        const [found, arp, ...references] = await Promise.all([
          deps.hours(context.workspace_id, person.uid, competence, version, { mainDb: deps.mainDb, hrDb: deps.hrDb, now: deps.now }),
          deps.markings(context.workspace_id, person.uid, start, end, { repDb: deps.repDb, mainDb: deps.mainDb, hrDb: deps.hrDb }),
          ...[start, end].map((date) => deps.employment({ workspaceId: context.workspace_id, userId: person.uid, date, database: deps.mainDb })),
        ]);
        const name = arp.identity?.employeeName ?? fallbackName;
        if (!found) return check(name);
        const rubrics = checkedPayrollRubrics(found);
        if (!rubrics) return check(name);
        const employers: Employer[] = [
          { legalName: arp.identity?.employerLegalName ?? '', cnpj: digits(arp.identity?.employerCnpj) },
          ...references.map((reference) => ({
            legalName: reference.status === 'matched' ? reference.period.employer?.unitName ?? '' : '',
            cnpj: digits(reference.status === 'matched' ? reference.period.employer?.cnpj : ''),
          })),
        ].filter((employer) => employer.cnpj.length === 14);
        if (!employers.length) return check(name);
        if (new Set(employers.map((employer) => employer.cnpj)).size > 1) return check(name);
        const employer = { cnpj: employers[0].cnpj, legalName: employers.find((item) => item.legalName)?.legalName ?? 'Empregador' };
        return { uid: person.uid, name, employer, cpf: arp.identity?.employeeCpf ?? null, rubrics };
      } catch (cause) {
        if (!(cause instanceof AppError)) throw cause;
        return check();
      }
    }));
    for (const result of results) {
      if ('reason' in result) { review.push({ name: result.name, reason: result.reason }); reviewUids.push(result.uid); continue; }
      const company = companies.get(result.employer.cnpj) ?? { ...result.employer, people: [] };
      company.people.push({ name: result.name, cpf: result.cpf, rubrics: result.rubrics });
      companies.set(result.employer.cnpj, company);
      included.push(result.uid);
    }
  }

  const byName = (left: { name: string }, right: { name: string }) => left.name.localeCompare(right.name, 'pt-BR');
  const at = deps.now();
  const bytes = await renderAccountantPdf({
    competence, version: readiness.version, generatedAt: at.toISOString(),
    scope: byOrganization ? 'organization' : 'all',
    companies: [...companies.values()].sort((left, right) => left.legalName.localeCompare(right.legalName, 'pt-BR'))
      .map((company) => ({ ...company, people: [...company.people].sort(byName) })),
    review: review.sort(byName),
  });
  await deps.mainDb.collection('actionLogs').add({ workspace_id: context.workspace_id, user_id: context.decoded.uid, module: 'dp.timeClosure',
    action: 'closing_accountant_list_downloaded', metadata: { competence, version: readiness.version, organizationKey: organizationKey ?? null,
      employeeUids: included, reviewUids, sha256: createHash('sha256').update(bytes).digest('hex') }, timestamp: at });
  return { bytes, filename: `lancamentos-folha-${competence}-v${readiness.version}.pdf`,
    includedUids: included, reviewUids };
}
export async function readAccountantList(context: ServerUserContext, query: { competence: string; organizationKey?: string }, injected: Partial<Dependencies> = {}) {
  return renderList(context, query, injected, 'package');
}
/** Internal payroll sender: independent payroll permission and the same scoped PDF renderer. */
export async function renderAccountantListForPayroll(context: ServerUserContext, query: { competence: string; organizationKey: string }, injected: Partial<Dependencies> = {}) {
  return renderList(context, query, injected, 'payroll-cycle');
}
