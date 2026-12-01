import 'server-only';

import type { DocumentReference, DocumentSnapshot, Firestore } from 'firebase-admin/firestore';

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
};

/**
 * Único caminho para perguntar se o ponto de uma pessoa está travado num dia (`AAAA-MM-DD`) ou no mês (`AAAA-MM`).
 * Não recusa nada: cada chamador decide o que fazer com o estado.
 * Preparar antes da transação: o fechamento por organização vai precisar do cadastro, que fica em outro banco.
 * Hoje o fechamento é um só por competência, e `uid` e `mainDb` ainda não mudam o resultado.
 */
export async function personClosureLock(deps: { hrDb: Firestore; mainDb: Firestore }, workspaceId: string,
  uid: string, period: string): Promise<PersonClosureLock> {
  return {
    ref: deps.hrDb.collection(CLOSURES).doc(closureKey(workspaceId, period)),
    stateOf: (snapshot) => ({ closed: snapshot.get('status') === 'closed', version: snapshot.get('version') }),
  };
}

/** Atalho para a leitura fora de transação. */
export async function readPersonClosure(deps: { hrDb: Firestore; mainDb: Firestore }, workspaceId: string,
  uid: string, period: string): Promise<PersonClosureState> {
  const lock = await personClosureLock(deps, workspaceId, uid, period);
  return lock.stateOf(await lock.ref.get());
}
