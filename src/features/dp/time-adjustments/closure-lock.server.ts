import 'server-only';

import type { DocumentReference, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';

import type { ClosureOrganizationKey } from './closure-organization';
import { hasLockingOrganization, monthDates, personDaysLock, type ClosureLockDocument, type OrganizationEntries } from './closure-organization-state';
import { readClosureOrganizations } from './closure-organization.server';

/** Documento da competência fechada, gravado por `closure.server.ts`. Período fechado não aceita pedido nem decisão. */
export const CLOSURES = 'ptrp_competenceClosures';

export function closureKey(workspaceId: string, workDate: string) { return `${workspaceId}_${workDate.slice(0, 7)}`; }

export type PersonClosureState = {
  closed: boolean;
  /** Valor gravado no documento, sem conversão; cada chamador mantém a própria leitura da versão. */
  version: unknown;
};

export type PersonClosureLock = {
  /** Ler dentro da transação do chamador, quando houver: é o documento que o fechamento grava. */
  ref: DocumentReference;
  stateOf(snapshot: DocumentSnapshot): PersonClosureState;
  /** Um dia do período preparado, para quem tem parte do mês fechada em uma organização e parte aberta em outra. */
  lockedOn(snapshot: DocumentSnapshot, date: string): boolean;
};

/** Um dia (`AAAA-MM-DD`), o mês inteiro (`AAAA-MM`) ou alguns dias de um mesmo mês. */
export type ClosurePeriod = string | ReadonlyArray<string>;

const periodDates = (period: ClosurePeriod) => typeof period !== 'string' ? [...period]
  : period.length === 7 ? monthDates(period) : [period];

const documentOf = (snapshot: DocumentSnapshot): ClosureLockDocument => ({ status: snapshot.get('status'),
  version: snapshot.get('version'), organizations: snapshot.get('organizations') as OrganizationEntries | undefined });

async function prepare(deps: { hrDb: Firestore; mainDb: Firestore }, workspaceId: string, uid: string, period: ClosurePeriod) {
  const dates = periodDates(period);
  const ref = deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, dates[0] ?? ''));
  const before = await ref.get();
  const seen = documentOf(before);
  // O cadastro só é lido quando há organização travando; sem isso o fechamento continua sendo só o documento.
  let organizations: Map<string, ClosureOrganizationKey> | undefined;
  if (seen.status !== 'closed' && hasLockingOrganization(seen.organizations)) {
    const found = (await readClosureOrganizations(deps.mainDb, workspaceId, [{ uid, dates }])).get(uid);
    if (found && 'byDate' in found) organizations = found.byDate;
  }
  const lock: PersonClosureLock = { ref,
    // Sem organização resolvida (cadastro inconsistente, ou fechamento surgido depois deste preparo), trava.
    stateOf: (snapshot) => personDaysLock(documentOf(snapshot), uid, dates, (date) => organizations?.get(date)),
    lockedOn: (snapshot, date) => personDaysLock(documentOf(snapshot), uid, [date], (day) => organizations?.get(day)).closed };
  return { lock, before };
}

/**
 * Único caminho para perguntar se o ponto de uma pessoa está travado. Não recusa por causa do estado: cada chamador
 * decide o que fazer com ele. Preparar antes da transação, porque o cadastro fica em outro banco.
 */
export async function personClosureLock(deps: { hrDb: Firestore; mainDb: Firestore }, workspaceId: string,
  uid: string, period: ClosurePeriod): Promise<PersonClosureLock> {
  return (await prepare(deps, workspaceId, uid, period)).lock;
}

/** Atalho para a leitura fora de transação. */
export async function readPersonClosure(deps: { hrDb: Firestore; mainDb: Firestore }, workspaceId: string,
  uid: string, period: ClosurePeriod): Promise<PersonClosureState> {
  const { lock, before } = await prepare(deps, workspaceId, uid, period);
  return lock.stateOf(before);
}

/** Preparo único com a leitura atual: o estado do período e o de cada dia dele. */
export async function readPersonClosureDays(deps: { hrDb: Firestore; mainDb: Firestore }, workspaceId: string,
  uid: string, period: ClosurePeriod) {
  const { lock, before } = await prepare(deps, workspaceId, uid, period);
  return { version: lock.stateOf(before).version, lockedOn: (date: string) => lock.lockedOn(before, date), dates: periodDates(period) };
}
