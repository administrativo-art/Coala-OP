import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { businessToday } from '@/features/dp/rep-p/month-days';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUnit, canAccessUserByUnit, getLinkedUnitIds } from '@/lib/unit-access';

import { sha256 } from './closure-core';
import { closureMarksRef } from './closure-marks-store.server';
import { emptyMarks, type ClosureMarksDocument, type ClosureMarksView } from './closure-marks';
import { assertClosureAccess, readCompetenceClosure } from './closure.server';
import { personClosureLock } from './closure-lock.server';
import type { ClosureMarkInput } from './schemas';
import { canReview } from './service.server';
import { assertTimeCoverage } from '@/features/dp/responsibility-coverage/time-access.server';

type Dependencies = { mainDb: Firestore; hrDb: Firestore; repDb: Firestore; now: () => Date };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: repPDbAdmin, now: () => new Date() };
const HISTORY_LIMIT = 400;

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'NOT_FOUND' | 'AUTHORIZATION' = 'VALIDATION') {
  return new AppError({ code, kind, safeMessage });
}

/** A conferência vale para a pessoa inteira: exige acesso a ela e a todas as unidades do vínculo. */
async function scopeOf(deps: Dependencies, context: ServerUserContext, employeeUid: string) {
  const employee = await deps.mainDb.collection('users').doc(employeeUid).get();
  const data = employee.data() ?? {};
  const unitIds = [...new Set(getLinkedUnitIds(data))].sort();
  if (!employee.exists || !canAccessUserByUnit(context.userDoc, data, { isDefaultAdmin: context.isDefaultAdmin })
    || !context.isDefaultAdmin && (!unitIds.length || !unitIds.every((unit) => canAccessUnit(context.userDoc, unit)))) {
    throw fail('PTRP_MARK_SUBJECT_FORBIDDEN', 'Você não pode acessar o ponto desta pessoa.', 'NOT_FOUND');
  }
  return unitIds;
}

const canMarkOf = (context: ServerUserContext, employeeUid: string) =>
  (context.isDefaultAdmin || context.permissions.dp.timeClosure?.close === true) && context.decoded.uid !== employeeUid;
/** Abonar muda o que vai para a folha: além de fechar o ponto, exige analisar ajustes. */
const canAbonarOf = (context: ServerUserContext, employeeUid: string) => canMarkOf(context, employeeUid) && canReview(context);

export async function readClosureMarks(context: ServerUserContext, query: { competence: string; employeeUid: string },
  injected: Partial<Dependencies> = {}): Promise<ClosureMarksView> {
  assertClosureAccess(context, 'read');
  const deps = { ...defaults, ...injected };
  await scopeOf(deps, context, query.employeeUid);
  const closureLock = await personClosureLock(deps, context.workspace_id, query.employeeUid, query.competence);
  const [closure, snapshot] = await deps.hrDb.getAll(closureLock.ref,
    closureMarksRef(deps.hrDb, context.workspace_id, query.competence, query.employeeUid));
  const stored = snapshot.data() as ClosureMarksDocument | undefined;
  const marks = stored ? { monthChecked: stored.monthChecked, warnings: stored.warnings, confirmedAbsences: stored.confirmedAbsences ?? {}, abonos: stored.abonos } : emptyMarks();
  const closed = closureLock.stateOf(closure).closed;
  return { ...marks, competence: query.competence, closed, revision: stored?.revision ?? 0,
    canMark: !closed && canMarkOf(context, query.employeeUid), canAbonar: !closed && canAbonarOf(context, query.employeeUid) };
}

export async function actOnClosureMark(context: ServerUserContext, input: ClosureMarkInput, injected: Partial<Dependencies> = {}) {
  assertClosureAccess(context, 'close');
  const abono = input.action === 'markAbono' || input.action === 'confirmAbsence';
  if (!(abono ? canAbonarOf : canMarkOf)(context, input.employeeUid)) {
    throw fail('PTRP_MARK_FORBIDDEN', 'Sem permissão para registrar esta conferência.', 'AUTHORIZATION');
  }
  const deps = { ...defaults, ...injected };
  const unitIds = await scopeOf(deps, context, input.employeeUid);
  await assertTimeCoverage(context, unitIds);
  const competence = input.action === 'markMonth' ? input.competence : input.date.slice(0, 7);
  const date = input.action === 'markMonth' ? competence : input.date;
  const ref = closureMarksRef(deps.hrDb, context.workspace_id, competence, input.employeeUid);
  const closureLock = await personClosureLock(deps, context.workspace_id, input.employeeUid, date);
  const requestHash = sha256([input.action, input.employeeUid, date, input.checked,
    input.action === 'markWarning' ? input.incidents : null, input.action === 'markAbono' ? input.reason ?? null : null]);
  /** Repetição devolve o que foi gravado; mês fechado e revisão velha são recusados. */
  const settled = (closed: boolean, current: ClosureMarksDocument | undefined) => {
    const replay = current?.history.find((act) => act.operationId === input.operationId);
    if (replay) {
      if (replay.requestHash !== requestHash) throw fail('PTRP_MARK_OPERATION_CONFLICT', 'Esta operação já foi usada com outros dados.', 'CONFLICT');
      return { revision: current!.revision };
    }
    if (closed) throw fail('PTRP_MARK_CLOSED', 'O mês está fechado. Reabra a competência para mudar a conferência.', 'CONFLICT');
    if ((current?.revision ?? 0) !== input.expectedRevision) throw fail('PTRP_MARK_REVISION_CONFLICT', 'Outra pessoa mudou esta conferência. Atualize e confira.', 'CONFLICT');
    return null;
  };
  const [closureBefore, documentBefore] = await deps.hrDb.getAll(closureLock.ref, ref);
  const done = settled(closureLock.stateOf(closureBefore).closed, documentBefore.data() as ClosureMarksDocument | undefined);
  if (done) return done;
  if (input.action === 'markMonth' && input.checked && competence >= businessToday(deps.now()).slice(0, 7)) {
    throw fail('PTRP_MARK_MONTH_OPEN', 'O mês ainda não terminou.', 'CONFLICT');
  }
  const state = await readCompetenceClosure(context, competence, deps);
  const person = state.people.find((item) => item.uid === input.employeeUid);
  if (state.truncated || !person) throw fail('PTRP_MARK_SUBJECT_INVALID', 'Pessoa fora da equipe deste mês.', 'NOT_FOUND');
  if (input.action !== 'markMonth' && input.date >= businessToday(deps.now())) throw fail('PTRP_MARK_DAY_OPEN', 'O dia ainda não terminou.', 'CONFLICT');
  // Só se abona falta automática que está valendo na declaração; pedido aprovado depois já a substituiu.
  const automatic = person.absences.find((item) => item.automatic && item.startDate === date);
  if (abono && !automatic) {
    throw fail('PTRP_ABONO_NO_ABSENCE', 'Não há falta automática valendo neste dia.', 'CONFLICT');
  }
  if (input.action === 'markAbono' && input.checked) {
    throw fail('PTRP_ABONO_USE_ABSENCES', 'Aplique o abono pelo lançamento de Ausências.', 'CONFLICT');
  }
  const at = deps.now().toISOString();
  return deps.hrDb.runTransaction(async (tx) => {
    // O fechamento lê estas conferências e grava o documento do mês na mesma transação: as escritas não se cruzam.
    const [closure, snapshot] = await tx.getAll(closureLock.ref, ref);
    const current = snapshot.data() as ClosureMarksDocument | undefined;
    const repeated = settled(closureLock.stateOf(closure).closed, current);
    if (repeated) return repeated;
    if ((current?.history.length ?? 0) >= HISTORY_LIMIT) throw fail('PTRP_MARK_HISTORY_LIMIT', 'Há alterações demais neste mês. Fale com o desenvolvimento.', 'CONFLICT');
    const stamp = { by: context.decoded.uid, at };
    const next = { confirmedAbsences: { ...current?.confirmedAbsences }, monthChecked: current?.monthChecked ?? null, warnings: { ...(current?.warnings ?? {}) }, abonos: { ...(current?.abonos ?? {}) } };
    if (input.action === 'markMonth') next.monthChecked = input.checked ? stamp : null;
    else if (input.action === 'markWarning') {
      if (input.checked) next.warnings[input.date] = { ...stamp, incidents: input.incidents };
      else delete next.warnings[input.date];
    } else {
      delete next.abonos[date];
      next.confirmedAbsences[date] = { ...stamp, absenceId: automatic!.id };
    }
    const record: ClosureMarksDocument = {
      schemaVersion: 1, workspaceId: context.workspace_id, competence, employeeUid: input.employeeUid, ...next,
      unitIds: [...new Set([...(current?.unitIds ?? []), ...unitIds])].sort(),
      actorUids: [...new Set([...(current?.actorUids ?? []), context.decoded.uid])].sort(),
      revision: (current?.revision ?? 0) + 1,
      history: [...(current?.history ?? []), { operationId: input.operationId, requestHash,
        action: input.action === 'markMonth' ? 'month' : input.action === 'markWarning' ? 'warning' : input.action === 'confirmAbsence' ? 'confirmAbsence' : 'abono', date, checked: input.checked, by: context.decoded.uid, at,
        ...(input.action === 'markAbono' && input.reason ? { reason: input.reason } : {}) }],
      updatedAt: at,
    };
    tx.set(ref, record);
    return { revision: record.revision };
  });
}
