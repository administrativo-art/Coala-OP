import { NextResponse, type NextRequest } from 'next/server';
import { arenaInput, runArena, type ArenaInput } from '@/features/training-quiz/arena.server';
import { quizAuthenticate, readJsonBody } from '@/features/training-quiz/quiz-route-support.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { WORKSPACE_ID } from '@/lib/workspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<Record<string, never>> };

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: 'training.quiz.sessions',
  version: 3,
  surface: { method: 'POST', path: '/api/treinamento/quiz/sessions' },
  exposure: 'authenticated',
  identity: { kind: 'active-user' },
  authorization: { kind: 'owner' },
  resourceScope: { kind: 'owner' },
  input: { kind: 'schema', schema: 'training.quiz.session-input', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'none' },
  errorExposure: 'sanitized',
});

const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, ArenaInput, string>(contract, {
  authenticate: quizAuthenticate,
  parseInput: async ({ request }) => {
    const parsed = arenaInput.safeParse(await readJsonBody(request));
    if (!parsed.success) throw new AppError({ code: 'TRAINING_QUIZ_INVALID_BODY', kind: 'VALIDATION', safeMessage: 'Confira os jogadores e a resposta.' });
    return parsed.data;
  },
  loadResource: ({ actor }) => actor.workspace_id,
  authorize: () => undefined, // A transação valida o organizador antes de cada leitura ou mudança.
  assertScope: ({ resource }) => {
    if (resource !== WORKSPACE_ID) throw new AppError({ code: 'TRAINING_QUIZ_WORKSPACE_FORBIDDEN', kind: 'AUTHORIZATION' });
  },
});

export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const session = await runArena(security.actor, security.input);
  return NextResponse.json(session, { headers: { 'Cache-Control': 'private, no-store' } });
});
