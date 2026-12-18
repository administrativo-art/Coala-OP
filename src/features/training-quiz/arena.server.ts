import 'server-only';
import { FieldPath } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { canReadUsersDirectory } from '@/features/auth/users-directory-access';
import { dbAdmin } from '@/lib/firebase-admin';
import type { ServerUserContext } from '@/lib/auth-server';
import { canAccessUserByUnit } from '@/lib/unit-access';
import { WORKSPACE_ID } from '@/lib/workspace';
import { AppError } from '@/lib/observability/app-error';
import { loadMilkshakeSheets } from './quiz-sheets.server';
import { cards, formats, type Entry } from './arena';
import { buildPuzzles, QUIZ_QUESTION_VERSION } from './arena-questions';
import { invalid, newMatch, play, publicMatch, refreshQuestions, type Match } from './arena-engine';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const entry = z.union([z.strictObject({ uid: id }), z.strictObject({ guest: z.string().trim().min(1).max(40).regex(/^[^\p{Cc}]+$/u) })]);
const move = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('spin') }),
  z.strictObject({ type: z.literal('resume') }),
  z.strictObject({ type: z.literal('next') }),
  z.strictObject({ type: z.literal('use'), target: z.number().int().min(0).max(19).optional(), format: z.enum(formatsKeys()).optional() }),
  z.strictObject({ type: z.literal('pick'), target: z.number().int().min(0).max(19).optional(), card: z.enum(Object.keys(cards) as [keyof typeof cards, ...(keyof typeof cards)[]]) }),
  z.strictObject({ type: z.literal('answer'), answer: z.array(z.number().int().min(0).max(3)).min(1).max(4) }),
]);
function formatsKeys() {
  return Object.keys(formats) as [keyof typeof formats, ...(keyof typeof formats)[]];
}
export const arenaInput = z.union([
  z.strictObject({ id: z.string().uuid(), revision: z.number().int().nonnegative(), cancel: z.literal(true) }),
  z.strictObject({ id: z.string().uuid(), from: z.string().uuid() }),
  z.strictObject({ id: z.string().uuid(), entries: z.array(entry).min(1).max(20) }),
  z.strictObject({ id: z.string().uuid(), revision: z.number().int().nonnegative(), move, autoAdvance: z.literal(true).optional() }),
]);
export type ArenaInput = z.infer<typeof arenaInput>;

function denied(): never {
  throw new AppError({ code: 'TRAINING_QUIZ_SESSION_MISSING', kind: 'NOT_FOUND', safeMessage: 'Partida ou participante indisponível.' });
}

async function roster(actor: ServerUserContext, entries: Entry[]) {
  const ids = entries.flatMap(item => 'uid' in item ? [item.uid] : []);
  if (new Set(ids).size !== ids.length) invalid('Jogador repetido.');
  const others = ids.filter(uid => uid !== actor.userDoc.id);
  if (others.length && !actor.isDefaultAdmin && !canReadUsersDirectory(actor.permissions)) denied();
  const names = new Map([[actor.userDoc.id, actor.userDoc.username]]);
  if (others.length) {
    const docs = await dbAdmin.getAll(...others.map(uid => dbAdmin.collection('users').doc(uid)), {
      fieldMask: ['username', 'isActive', 'workspaceId', 'unitIds', 'assignedKioskIds', 'operationalUnitPeriods'],
    });
    for (const doc of docs) {
      const user = doc.data();
      if (!user || user.isActive === false || (user.workspaceId && user.workspaceId !== actor.workspace_id) ||
        !canAccessUserByUnit(actor.userDoc, user, { isDefaultAdmin: actor.isDefaultAdmin })) denied();
      names.set(doc.id, user.username);
    }
  }
  const labels = entries.map(item => 'uid' in item ? names.get(item.uid)?.trim() || denied() : item.guest);
  if (new Set(labels.map(label => label.toLocaleLowerCase('pt-BR'))).size !== entries.length) invalid('Use nomes diferentes para cada jogador.');
  return labels;
}

type RecordData = {
  workspaceId: string;
  organizerUid: string;
  participantUids: string[];
  entries: (Entry & { guestId?: string })[];
  match: Match;
  expiresAt: number;
  cancelledAt?: number;
};

/** Read scoreboard fields only. The organizer and roster checks also apply to historical results. */
export async function loadArenaScores(actor: ServerUserContext, cursor?: string) {
  if (actor.workspace_id !== WORKSPACE_ID) denied();
  const pageSize = 12;
  const query = dbAdmin.collection('trainingQuizSessions')
    .where('organizerUid', '==', actor.userDoc.id)
    .where('workspaceId', '==', actor.workspace_id)
    .where('match.phase', '==', 'finished')
    .orderBy(FieldPath.documentId())
    .select('entries', 'match.players', 'match.winners');
  const snapshot = await (cursor ? query.startAfter(cursor) : query).limit(pageSize + 1).get();
  const page = snapshot.docs.slice(0, pageSize);
  const scores = [];
  for (const doc of page) {
    const data = doc.data() as Pick<RecordData, 'entries'> & { match: Pick<Match, 'players' | 'winners'> };
    try {
      await roster(actor, data.entries);
    } catch (error) {
      if (error instanceof AppError && (error.code === 'TRAINING_QUIZ_SESSION_MISSING' || error.code === 'TRAINING_QUIZ_INVALID_TURN')) continue;
      throw error;
    }
    scores.push({
      id: doc.id,
      startedAt: doc.createTime.toMillis(),
      players: data.match.players.map(({ name, points }, seat) => ({ name, points, winner: data.match.winners.includes(seat) }))
        .sort((a, b) => Number(b.winner) - Number(a.winner) || b.points - a.points),
    });
  }
  return { scores, nextCursor: snapshot.size > pageSize ? page.at(-1)!.id : null };
}

export async function runArena(actor: ServerUserContext, input: ArenaInput) {
  if (actor.workspace_id !== WORKSPACE_ID) denied();
  const ref = dbAdmin.collection('trainingQuizSessions').doc(input.id);
  let entries = 'entries' in input ? input.entries : null;
  let focus: Set<string> | null = null;
  if ('from' in input) {
    const previous = (await dbAdmin.collection('trainingQuizSessions').doc(input.from).get()).data() as RecordData | undefined;
    if (!previous || previous.organizerUid !== actor.userDoc.id || previous.workspaceId !== actor.workspace_id ||
        previous.expiresAt < Date.now() || previous.match.phase !== 'finished') denied();
    entries = previous.entries;
    focus = new Set(previous.match.history.filter(row => !row.correct && !row.duel).map(row => row.product));
  }
  const names = entries ? await roster(actor, entries) : [];
  const bank = entries ? buildPuzzles(await loadMilkshakeSheets()) : [];
  if (focus) {
    const preferred = bank.filter(puzzle => focus.has(puzzle.product));
    for (const type of ['quick', 'order', 'mistake']) {
      if (preferred.some(puzzle => puzzle.format === type)) {
        for (let i = bank.length - 1; i >= 0; i--) {
          if (bank[i].format === type && !focus.has(bank[i].product)) bank.splice(i, 1);
        }
      }
    }
  }
  return dbAdmin.runTransaction(async tx => {
    const data = (await tx.get(ref)).data() as RecordData | undefined;
    if (!data) {
      if (!entries) denied();
      const match = newMatch(input.id, names, bank);
      const payload: RecordData = {
        organizerUid: actor.userDoc.id, workspaceId: actor.workspace_id,
        participantUids: entries.flatMap(item => 'uid' in item ? [item.uid] : []),
        entries: entries.map(item => 'guest' in item ? { ...item, guestId: randomUUID() } : item),
        match, expiresAt: Date.now() + 2 * 60 * 60 * 1000,
      };
      if (Buffer.byteLength(JSON.stringify(payload)) > 650000) invalid('A partida ultrapassou o limite de conteúdo.');
      tx.create(ref, payload);
      return publicMatch(match);
    }
    if (data.organizerUid !== actor.userDoc.id || data.workspaceId !== actor.workspace_id || data.expiresAt < Date.now()) denied();
    if ('cancel' in input) {
      if (data.cancelledAt !== undefined) return { cancelled: true };
      if (data.match.phase === 'finished' || data.match.revision !== input.revision) {
        invalid('A partida mudou. Volte ao quiz para atualizar antes de cancelar.');
      }
      tx.update(ref, { cancelledAt: Date.now() });
      return { cancelled: true };
    }
    if (data.cancelledAt !== undefined) denied();
    await roster(actor, data.entries);
    if (data.match.phase !== 'finished' && data.match.questionVersion !== QUIZ_QUESTION_VERSION) {
      if ('move' in input && input.move.type !== 'resume') invalid('O jogo recebeu melhorias. Retome a partida para continuar.');
      refreshQuestions(data.match, buildPuzzles(await loadMilkshakeSheets()));
      tx.update(ref, { match: data.match });
    }
    if (!('move' in input) || input.move.type === 'resume') {
      return publicMatch(data.match);
    }
    if (input.revision !== data.match.revision) invalid();
    let result = structuredClone(play(data.match, input.move));
    if (input.autoAdvance && input.move.type === 'answer' && result.phase === 'feedback' && !result.feedback?.retry) {
      let continuation = structuredClone(play(data.match, { type: 'next' }));
      if (continuation.phase === 'board') {
        const ready = play(data.match, { type: 'next' });
        continuation = { ...continuation, revision: ready.revision, continuation: ready };
      }
      result = { ...result, revision: continuation.revision, continuation };
    }
    tx.update(ref, { match: data.match });
    return result;
  });
}
