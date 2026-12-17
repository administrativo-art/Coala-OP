import { NextResponse, type NextRequest } from 'next/server';

import { startQuizAttempt } from '@/features/training-quiz/quiz-attempts.server';
import { quizAuthenticate, toQuizActor } from '@/features/training-quiz/quiz-route-support.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { WORKSPACE_ID } from '@/lib/workspace';
import { AppError } from '@/lib/observability/app-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type StaticRouteContext = { params: Promise<Record<string, never>> };

// Qualquer colaborador ativo e autenticado pode treinar (decisão de Tiago em 17/12/2026).
const contract = defineSecurityContract({
  schemaVersion: 1,
  id: 'training.quiz.start-attempt',
  version: 1,
  surface: { method: 'POST', path: '/api/treinamento/quiz/attempts' },
  exposure: 'authenticated',
  identity: { kind: 'active-user' },
  authorization: { kind: 'none' },
  resourceScope: { kind: 'workspace' },
  input: { kind: 'none' },
  effects: { mode: 'write', audit: 'none' },
  errorExposure: 'sanitized',
});

const enforcer = createStandardSecurityEnforcer<NextRequest, StaticRouteContext, unknown, ServerUserContext, undefined, string>(contract, {
  authenticate: quizAuthenticate,
  loadResource: ({ actor }) => actor.workspace_id,
  assertScope: ({ resource }) => {
    if (resource !== WORKSPACE_ID) {
      throw new AppError({ code: 'TRAINING_QUIZ_WORKSPACE_FORBIDDEN', kind: 'AUTHORIZATION' });
    }
  },
});

/** Inicia ou retoma o quiz. Efeito de escrita, por isso POST; o gabarito nunca é devolvido. */
export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const quiz = await startQuizAttempt(toQuizActor(security.actor));
  return NextResponse.json(quiz, { headers: { 'Cache-Control': 'private, no-store' } });
});
