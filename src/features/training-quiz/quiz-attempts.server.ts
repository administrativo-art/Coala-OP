import 'server-only';

import { randomInt } from 'node:crypto';

import { dbAdmin } from '@/lib/firebase-admin';
import { AppError } from '@/lib/observability/app-error';
import {
  canGenerateQuiz,
  generateQuiz,
  gradeQuiz,
  type PublicQuizQuestion,
  type QuizAnswerKey,
  type QuizGrade,
} from './quiz-generator';
import { loadMilkshakeSheets } from './quiz-sheets.server';
import { applyAttemptToAggregate, buildRanking, type QuizRankingEntry, type QuizScoreAggregate } from './quiz-scoreboard';

const ATTEMPT_TTL_MS = 2 * 60 * 60 * 1000;
const RANKING_LIMIT = 100;
const USER_NAMESPACE = 'main.users' as const;

export type QuizActor = { uid: string; displayName: string; workspaceId: string };

export type StartedQuiz = { attemptId: string; expiresAt: string; questions: PublicQuizQuestion[] };

/**
 * Cria (ou retoma) a tentativa aberta do colaborador. O gabarito fica só no
 * servidor, na tentativa. Retomar evita que atualizar a página sirva um quiz novo
 * e impede acumular tentativas abertas.
 */
export async function startQuizAttempt(actor: QuizActor, now: Date = new Date()): Promise<StartedQuiz> {
  const open = await dbAdmin
    .collection('trainingQuizAttempts')
    .where('userRef.id', '==', actor.uid)
    .where('status', '==', 'open')
    .limit(5)
    .get();
  const nowIso = now.toISOString();
  const stale = open.docs.filter((doc) => String(doc.get('expiresAt')) <= nowIso);
  // Tentativa vencida sai de "open" para não ocupar a consulta de retomada (limite de 5) nem acumular.
  await Promise.all(stale.map((doc) => doc.ref.update({ status: 'expired', expiredAt: nowIso })));
  const resumable = open.docs
    .filter((doc) => String(doc.get('expiresAt')) > nowIso)
    .sort((a, b) => String(b.get('createdAt')).localeCompare(String(a.get('createdAt'))))[0];
  if (resumable) {
    return {
      attemptId: resumable.id,
      expiresAt: String(resumable.get('expiresAt')),
      questions: resumable.get('questions') as PublicQuizQuestion[],
    };
  }

  const sheets = await loadMilkshakeSheets(now.getTime());
  if (!canGenerateQuiz(sheets)) {
    throw new AppError({
      code: 'TRAINING_QUIZ_UNAVAILABLE',
      kind: 'EXPECTED_BUSINESS',
      safeMessage: 'O quiz ainda não tem fichas de milkshake suficientes para gerar perguntas.',
    });
  }
  const seed = randomInt(0, 2 ** 31);
  const quiz = generateQuiz(sheets, seed);
  const ref = dbAdmin.collection('trainingQuizAttempts').doc();
  const expiresAt = new Date(now.getTime() + ATTEMPT_TTL_MS).toISOString();
  await ref.create({
    workspaceId: actor.workspaceId,
    userRef: { namespace: USER_NAMESPACE, id: actor.uid },
    status: 'open',
    createdAt: now.toISOString(),
    expiresAt,
    seed,
    questions: quiz.questions,
    answerKey: quiz.answerKey,
  });
  return { attemptId: ref.id, expiresAt, questions: quiz.questions };
}

/** Confirma que a tentativa existe e pertence ao ator; tentativa alheia responde como inexistente. */
export async function assertOwnedAttempt(actor: QuizActor, attemptId: string): Promise<void> {
  const snap = await dbAdmin.collection('trainingQuizAttempts').doc(attemptId).get();
  if (!snap.exists || snap.get('userRef.id') !== actor.uid) notFound();
}

function notFound(): never {
  throw new AppError({ code: 'TRAINING_QUIZ_ATTEMPT_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Quiz não encontrado.' });
}

/**
 * Corrige no servidor e grava resultado + placar na mesma transação. A tentativa
 * de outra pessoa responde como inexistente, para não revelar IDs alheios.
 */
export async function submitQuizAttempt(
  actor: QuizActor,
  attemptId: string,
  answers: Record<string, string>,
  now: Date = new Date(),
): Promise<QuizGrade> {
  const attemptRef = dbAdmin.collection('trainingQuizAttempts').doc(attemptId);
  const scoreRef = dbAdmin.collection('trainingQuizScores').doc(actor.uid);
  const nowIso = now.toISOString();

  return dbAdmin.runTransaction(async (tx) => {
    const [attemptSnap, scoreSnap] = await Promise.all([tx.get(attemptRef), tx.get(scoreRef)]);
    if (!attemptSnap.exists || attemptSnap.get('userRef.id') !== actor.uid) notFound();
    if (attemptSnap.get('status') === 'graded') {
      throw new AppError({ code: 'TRAINING_QUIZ_ALREADY_SUBMITTED', kind: 'CONFLICT', safeMessage: 'Este quiz já foi enviado.' });
    }
    if (attemptSnap.get('status') === 'expired' || String(attemptSnap.get('expiresAt')) <= nowIso) {
      throw new AppError({ code: 'TRAINING_QUIZ_EXPIRED', kind: 'EXPECTED_BUSINESS', safeMessage: 'Este quiz expirou. Comece um novo.' });
    }

    const grade = gradeQuiz(attemptSnap.get('answerKey') as QuizAnswerKey, answers);
    const previous = scoreSnap.exists
      ? ({
          attempts: Number(scoreSnap.get('attempts')),
          bestScore: Number(scoreSnap.get('bestScore')),
          bestTotal: Number(scoreSnap.get('bestTotal')),
          bestPercent: Number(scoreSnap.get('bestPercent')),
          bestAt: String(scoreSnap.get('bestAt')),
          totalCorrect: Number(scoreSnap.get('totalCorrect')),
          totalQuestions: Number(scoreSnap.get('totalQuestions')),
          lastAt: String(scoreSnap.get('lastAt')),
        } satisfies QuizScoreAggregate)
      : null;
    const aggregate = applyAttemptToAggregate(previous, grade, nowIso);

    tx.update(attemptRef, { status: 'graded', gradedAt: nowIso, answers, score: grade.score, total: grade.total, percent: grade.percent });
    tx.set(scoreRef, {
      workspaceId: actor.workspaceId,
      userRef: { namespace: USER_NAMESPACE, id: actor.uid },
      displayName: actor.displayName,
      ...aggregate,
    });
    return grade;
  });
}

/**
 * Ranking do workspace. Custo: até 100 leituras por consulta (um documento por
 * colaborador); não há listener nem polling.
 */
export async function loadQuizRanking(workspaceId: string): Promise<QuizRankingEntry[]> {
  const snap = await dbAdmin
    .collection('trainingQuizScores')
    .where('workspaceId', '==', workspaceId)
    .orderBy('bestPercent', 'desc')
    .limit(RANKING_LIMIT)
    .get();
  return buildRanking(
    snap.docs.map((doc) => ({
      uid: String(doc.get('userRef.id')),
      displayName: String(doc.get('displayName') ?? 'Colaborador'),
      aggregate: {
        attempts: Number(doc.get('attempts')),
        bestScore: Number(doc.get('bestScore')),
        bestTotal: Number(doc.get('bestTotal')),
        bestPercent: Number(doc.get('bestPercent')),
        bestAt: String(doc.get('bestAt')),
        totalCorrect: Number(doc.get('totalCorrect')),
        totalQuestions: Number(doc.get('totalQuestions')),
        lastAt: String(doc.get('lastAt')),
      },
    })),
  );
}
