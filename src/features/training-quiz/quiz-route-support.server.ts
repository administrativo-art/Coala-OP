import 'server-only';

import type { NextRequest } from 'next/server';

import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';
import type { QuizActor } from './quiz-attempts.server';

export const quizAuthenticate = ({ request }: { request: NextRequest }) =>
  requireUser(request).catch((error) => rethrowServerAuthenticationFailure(error));

/** Identidade do quiz vem sempre do token verificado, nunca do corpo da requisição. */
export function toQuizActor(user: ServerUserContext): QuizActor {
  return {
    uid: user.userDoc.id,
    displayName: user.userDoc.username || 'Colaborador',
    workspaceId: user.workspace_id,
  };
}

export async function readJsonBody(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError({ code: 'TRAINING_QUIZ_INVALID_BODY', kind: 'VALIDATION', safeMessage: 'Corpo da requisição inválido.' });
  }
}
