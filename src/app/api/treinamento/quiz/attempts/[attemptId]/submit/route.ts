import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { assertOwnedAttempt, submitQuizAttempt } from '@/features/training-quiz/quiz-attempts.server';
import { quizAuthenticate, readJsonBody, toQuizActor } from '@/features/training-quiz/quiz-route-support.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SubmitRouteContext = { params: Promise<{ attemptId: string }> };

const submitSchema = z.strictObject({
  answers: z.record(z.string().regex(/^q\d{1,2}$/), z.string().regex(/^[a-d]$/)).refine((value) => Object.keys(value).length <= 20),
});
type SubmitInput = z.infer<typeof submitSchema> & { attemptId: string };

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: 'training.quiz.submit-attempt',
  version: 1,
  surface: { method: 'POST', path: '/api/treinamento/quiz/attempts/[attemptId]/submit' },
  exposure: 'authenticated',
  identity: { kind: 'active-user' },
  authorization: { kind: 'owner' },
  resourceScope: { kind: 'owner' },
  input: { kind: 'schema', schema: 'training.quiz.submit-input', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'none' },
  errorExposure: 'sanitized',
});

const enforcer = createStandardSecurityEnforcer<NextRequest, SubmitRouteContext, unknown, ServerUserContext, SubmitInput, true>(contract, {
  authenticate: quizAuthenticate,
  parseInput: async ({ request, routeContext }) => {
    const { attemptId } = await routeContext.params;
    if (!/^[A-Za-z0-9]{20}$/.test(attemptId)) {
      throw new AppError({ code: 'TRAINING_QUIZ_ATTEMPT_NOT_FOUND', kind: 'NOT_FOUND', safeMessage: 'Quiz não encontrado.' });
    }
    const parsed = submitSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError({ code: 'TRAINING_QUIZ_INVALID_ANSWERS', kind: 'VALIDATION', safeMessage: 'Respostas inválidas.' });
    }
    return { ...parsed.data, attemptId };
  },
  loadResource: async ({ actor, input }) => {
    await assertOwnedAttempt(toQuizActor(actor), input.attemptId);
    return true as const;
  },
  authorize: () => undefined, // a titularidade é conferida em loadResource e de novo na transação
  assertScope: () => undefined,
});

/** Corrige no servidor, grava o resultado e atualiza o placar. O corpo traz só as respostas. */
export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const grade = await submitQuizAttempt(toQuizActor(security.actor), security.input.attemptId, security.input.answers);
  return NextResponse.json(grade, { headers: { 'Cache-Control': 'private, no-store' } });
});
