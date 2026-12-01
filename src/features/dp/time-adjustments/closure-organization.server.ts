import 'server-only';

import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';

import type { ContractualPeriod } from '@/lib/contractual-data.server';
import { readRosterHistories } from '../employment-reference/service.server';
import {
  ClosureOrganizationError, closureOrganizationOfUnit, closureUnitOn, type ClosureOrganizationKey, type ClosurePersonLink,
} from './closure-organization';

const USER_FIELDS = ['unitId', 'employerUnitId', 'contractualDataPeriods', 'scheduledContractChange'];
const CHANGE_LIMIT = 20;
const BATCH = 100;
const CONTRACT_CHANGES = 'contractualChanges';
function contractChanges(mainDb: Firestore, uid: string) { return mainDb.collection('users').doc(uid).collection(CONTRACT_CHANGES); }

export type PersonOrganizations = { byDate: Map<string, ClosureOrganizationKey>; units: Set<string> };
export type ClosureOrganizationFailure = { error: ClosureOrganizationError };
export type ClosureOrganizationResult = PersonOrganizations | ClosureOrganizationFailure;

/** Períodos com data sem a alteração ainda agendada, como o vínculo do ponto os lê. */
function datedPeriods(user: DocumentSnapshot): ContractualPeriod[] {
  const raw = user.get('contractualDataPeriods');
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ClosureOrganizationError('Períodos contratuais em formato inesperado.');
  const pending = (user.get('scheduledContractChange') as { id?: string } | undefined)?.id;
  const periods = (raw as ContractualPeriod[]).filter((period) => !pending || period.changeId !== pending);
  if (periods.some((period) => !period?.validFrom || !period.fields)) throw new ClosureOrganizationError('Período contratual incompleto.');
  if (pending && periods.length) {
    const { validTo: _end, ...open } = periods[periods.length - 1];
    periods[periods.length - 1] = open as ContractualPeriod;
  }
  return periods;
}

/**
 * Valores anteriores à primeira alteração com data. Alterações na mesma data substituem o período: para cada campo,
 * vale o `before` da mais antiga não cancelada que o mudou.
 */
async function beforeFirstPeriod(mainDb: Firestore, uid: string, validFrom: string) {
  const changes = await contractChanges(mainDb, uid)
    .where('effectiveDate', '==', validFrom).limit(CHANGE_LIMIT + 1).get();
  if (changes.size > CHANGE_LIMIT) throw new ClosureOrganizationError('Há alterações contratuais demais na mesma data.');
  const valid = changes.docs.filter((doc) => doc.get('status') !== 'cancelled')
    .sort((left, right) => Number(left.get('createdAt')?.toMillis?.() ?? 0) - Number(right.get('createdAt')?.toMillis?.() ?? 0));
  if (!valid.length) throw new ClosureOrganizationError('Falta o registro da primeira alteração contratual.');
  const earlier: { unitId?: unknown; employerUnitId?: unknown } = {};
  for (const field of ['unitId', 'employerUnitId'] as const) {
    const found = valid.map((doc) => (doc.get('changes') as Record<string, { before?: unknown } | undefined> | undefined)?.[field])
      .find(Boolean);
    if (found) earlier[field] = found.before;
  }
  return earlier;
}

/**
 * Organização de cada pessoa em cada data pedida. Uma pessoa com cadastro inconsistente volta com o erro dela,
 * sem derrubar as outras: quem trava dia recusa, quem fecha para e mostra quem corrigir.
 * Leituras: usuário, referência e histórico de vínculo, registro da 1ª alteração (só quando necessário),
 * unidades e grupos citados.
 */
export async function readClosureOrganizations(mainDb: Firestore, workspaceId: string,
  subjects: ReadonlyArray<{ uid: string; dates: ReadonlyArray<string> }>): Promise<Map<string, ClosureOrganizationResult>> {
  const result = new Map<string, ClosureOrganizationResult>();
  const unitsByPerson = new Map<string, Map<string, string | null>>();
  for (let offset = 0; offset < subjects.length; offset += BATCH) {
    const batch = subjects.slice(offset, offset + BATCH);
    const users = await mainDb.getAll(...batch.map(({ uid }) => mainDb.collection('users').doc(uid)), { fieldMask: USER_FIELDS });
    await Promise.all(batch.map(async ({ uid, dates }, index) => {
      try {
        const user = users[index];
        if (!user.exists) throw new ClosureOrganizationError('Pessoa sem cadastro.');
        const periods = datedPeriods(user);
        const history = (await readRosterHistories(mainDb, workspaceId, [uid])).get(uid);
        const link: ClosurePersonLink = {
          current: { unitId: user.get('unitId'), employerUnitId: user.get('employerUnitId') },
          contractualPeriods: periods,
          historyPeriods: history?.periods ?? [],
        };
        const needsEarlier = periods.length && dates.some((date) => date < periods[0].validFrom
          && !link.historyPeriods.some((period) => period.validFrom <= date && (!period.validTo || period.validTo >= date)));
        if (needsEarlier) link.beforeFirstPeriod = await beforeFirstPeriod(mainDb, uid, periods[0].validFrom);
        unitsByPerson.set(uid, new Map(dates.map((date) => [date, closureUnitOn(link, date)])));
      } catch (error) {
        // Falha de leitura não é cadastro inconsistente: sobe para quem chamou.
        if (error instanceof ClosureOrganizationError) result.set(uid, { error });
        else if ((error as { code?: unknown })?.code === 'DP_EMPLOYMENT_HEAD_INCONSISTENT'
          || (error as { code?: unknown })?.code === 'DP_EMPLOYMENT_HISTORY_INCONSISTENT') {
          result.set(uid, { error: new ClosureOrganizationError('Histórico de vínculo inconsistente.') });
        } else throw error;
      }
    }));
  }
  const unitIds = [...new Set([...unitsByPerson.values()].flatMap((dates) => [...dates.values()].filter((unit): unit is string => Boolean(unit))))];
  const unitDocs = unitIds.length ? await mainDb.getAll(...unitIds.map((id) => mainDb.collection('dp_units').doc(id)),
    { fieldMask: ['organizationId', 'groupId'] }) : [];
  const units = new Map(unitDocs.filter((doc) => doc.exists).map((doc) => [doc.id, { organizationId: doc.get('organizationId'), groupId: doc.get('groupId') }]));
  const groupIds = [...new Set([...units.values()].map((unit) => unit.groupId).filter((id): id is string => typeof id === 'string' && Boolean(id)))];
  const groupDocs = groupIds.length ? await mainDb.getAll(...groupIds.map((id) => mainDb.collection('dp_unitGroups').doc(id)),
    { fieldMask: ['organizationId'] }) : [];
  const unitGroups = new Map(groupDocs.filter((doc) => doc.exists).map((doc) => [doc.id, { organizationId: doc.get('organizationId') }]));
  for (const [uid, dates] of unitsByPerson) {
    try {
      result.set(uid, {
        byDate: new Map([...dates].map(([date, unit]) => [date, closureOrganizationOfUnit({ units, unitGroups }, unit)])),
        units: new Set([...dates.values()].filter((unit): unit is string => Boolean(unit))),
      });
    } catch (error) {
      if (!(error instanceof ClosureOrganizationError)) throw error;
      result.set(uid, { error });
    }
  }
  return result;
}
