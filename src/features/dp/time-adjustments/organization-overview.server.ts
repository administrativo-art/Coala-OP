import 'server-only';

/**
 * Situação do mês por organização para a tela. A organização de cada dia vem do vínculo na data, a mesma resolução do
 * fechamento: a tela não a recalcula pelo cadastro atual. Só leitura.
 * Custo por abertura: a leitura do mês (a mesma da tela atual) e, por pessoa da equipe, usuário e histórico de vínculo
 * (mais o registro da primeira alteração quando há mudança datada no mês), unidades e grupos citados e, por
 * organização, as unidades dela. Sob demanda, sem polling.
 */
import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';

import { pendingOf, type ClosurePerson } from './closure-core';
import { closureDefaults, readCompetenceClosure, type ClosureDependencies } from './closure.server';
import type { ClosureOrganizationKey } from './closure-organization';
import { readClosureOrganizations } from './closure-organization.server';
import { dayMask, maskCovers, monthDates } from './closure-organization-state';
import { assertOrganizationAccess } from './organization-access.server';
import { personPart } from './organization-closure-core';
import { assertOrganizationClosureEnabled, competenceDocument, type OrganizationClosureDocument } from './organization-closure.server';
import type { OrganizationOverview, OrganizationSummary } from './organization-overview';

export async function readOrganizationOverview(context: ServerUserContext, competence: string,
  injected: Partial<ClosureDependencies> = {}): Promise<OrganizationOverview> {
  const deps = { ...closureDefaults(), ...injected };
  await assertOrganizationClosureEnabled(deps.hrDb, context.workspace_id, competence);
  // Confere a permissão de leitura do fechamento e monta a equipe como o fechamento a montaria.
  const state = await readCompetenceClosure(context, competence, deps);
  const document = ((await competenceDocument(deps.hrDb, context.workspace_id, competence).get()).data() ?? {}) as OrganizationClosureDocument;
  const base = { competence, organizationVersion: document.organizationVersion ?? 0, can: state.can };
  if (document.status === 'closed') return { ...base, mode: 'whole', organizations: [], hiddenOrganizations: 0, inconsistent: [] };
  if (state.truncated) {
    throw new AppError({ code: 'PTRP_CLOSURE_TOO_LARGE', kind: 'CONFLICT', safeMessage: 'O mês tem mais registros do que a consulta comporta.' });
  }
  const dates = monthDates(competence);
  const links = await readClosureOrganizations(deps.mainDb, context.workspace_id, state.people.map(({ uid }) => ({ uid, dates })));
  const entries = document.organizations ?? {};
  const teams = new Map<ClosureOrganizationKey, Array<{ person: ClosurePerson; days: string[] }>>();
  const inconsistent: OrganizationOverview['inconsistent'] = [];
  for (const person of state.people) {
    const link = links.get(person.uid);
    const broken = !link || !('byDate' in link);
    if (broken) inconsistent.push({ uid: person.uid, name: person.name });
    // Dia congelado fica com quem o congelou, mesmo que o cadastro tenha mudado depois.
    const owner = new Map<string, ClosureOrganizationKey>();
    for (const date of dates) {
      const frozen = Object.entries(entries).find(([, entry]) => entry.status === 'closed' && maskCovers(entry.frozenDays[person.uid], date));
      const key = (frozen?.[0] as ClosureOrganizationKey | undefined) ?? (broken ? undefined : link.byDate.get(date));
      if (key) owner.set(date, key);
    }
    for (const key of new Set(owner.values())) {
      teams.set(key, [...teams.get(key) ?? [], { person, days: dates.filter((date) => owner.get(date) === key) }]);
    }
  }
  const keys = [...new Set([...teams.keys(), ...Object.keys(entries) as ClosureOrganizationKey[]])];
  const organizations: OrganizationSummary[] = [];
  let hiddenOrganizations = 0;
  for (const key of keys) {
    try { await assertOrganizationAccess(context, deps.mainDb, key, entries[key]?.unitIds); }
    catch (cause) {
      if (!(cause instanceof AppError) || cause.kind !== 'AUTHORIZATION') throw cause;
      hiddenOrganizations += 1;
      continue;
    }
    const entry = entries[key];
    const team = teams.get(key) ?? [];
    const parts = team.map(({ person, days }) => personPart(person, dayMask(days), competence));
    organizations.push({ key, status: entry?.status === 'closed' ? 'closed' : 'open', version: entry?.version ?? null,
      closedAt: entry?.status === 'closed' ? entry.closedAt : null,
      finalizedAt: entry?.status === 'closed' ? entry.finalization?.at ?? null : null,
      people: team.map(({ person, days }, index) => {
        const own = pendingOf([parts[index]]);
        const others = [...teams].filter(([other, members]) => other !== key && members.some((member) => member.person.uid === person.uid));
        return { uid: person.uid, name: person.name, days, pending: own.adjustments + own.absences + own.shiftSwaps,
          awaiting: others.some(([other]) => entries[other]?.status !== 'closed') };
      }),
      pending: pendingOf(parts) });
  }
  organizations.sort((left, right) => left.key.localeCompare(right.key));
  return { ...base, mode: 'organization', organizations, hiddenOrganizations,
    // Quem não alcança tudo não recebe nomes de pessoas sem organização definida.
    inconsistent: hiddenOrganizations ? [] : inconsistent };
}
