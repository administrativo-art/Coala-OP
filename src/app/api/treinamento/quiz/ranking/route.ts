import { NextResponse, type NextRequest } from 'next/server';

import { loadArenaScores } from '@/features/training-quiz/arena.server';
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
  version: 2,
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

export const GET = secureRoute({ contract, enforcer }, async ({ request, security }) => {
  const cursor = request.nextUrl.searchParams.get('sessionCursor') ?? undefined;
  if (cursor !== undefined && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(cursor)) {
    throw new AppError({ code: 'TRAINING_QUIZ_INVALID_CURSOR', kind: 'VALIDATION' });
  }
  const [ranking, sessions] = await Promise.all([
    cursor ? [] : loadQuizRanking(security.actor.workspace_id),
    loadArenaScores(security.actor, cursor),
  ]);
  return NextResponse.json(
    { sessions, ranking: toPublicRanking(ranking, security.actor.userDoc.id) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});
