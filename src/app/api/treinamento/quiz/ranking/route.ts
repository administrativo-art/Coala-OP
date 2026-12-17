import { NextResponse, type NextRequest } from 'next/server';

import { loadQuizRanking } from '@/features/training-quiz/quiz-attempts.server';
import { toPublicRanking } from '@/features/training-quiz/quiz-scoreboard';
import { quizAuthenticate } from '@/features/training-quiz/quiz-route-support.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { WORKSPACE_ID } from '@/lib/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type StaticRouteContext = { params: Promise<Record<string, never>> };

// Ranking completo visível a todo colaborador ativo (decisão de Tiago em 17/12/2026).
const contract = defineSecurityContract({
  schemaVersion: 1,
  id: 'training.quiz.ranking',
  version: 1,
  surface: { method: 'GET', path: '/api/treinamento/quiz/ranking' },
  exposure: 'authenticated',
  identity: { kind: 'active-user' },
  authorization: { kind: 'none' },
  resourceScope: { kind: 'workspace' },
  input: { kind: 'none' },
  effects: { mode: 'read', audit: 'none' },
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

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const ranking = await loadQuizRanking(security.actor.workspace_id);
  return NextResponse.json(
    { ranking: toPublicRanking(ranking, security.actor.userDoc.id) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});
