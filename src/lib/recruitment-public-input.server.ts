import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getFeatureFlags } from '@/lib/feature-flags';
import { AppError } from '@/lib/observability/app-error';

export const publicRegistrationSchema = z.object({
  name: z.string(),
  email: z.string(),
  consentAccepted: z.boolean(),
  website: z.string().nullish(),
  phone: z.string().nullish(),
  message: z.string().nullish(),
  resumeUrl: z.string().nullish(),
  resumePath: z.string().nullish(),
  formAnswers: z.record(z.string(), z.unknown()).nullish(),
  relevantPeriods: z.array(z.unknown()).optional(),
});

export async function readPublicRegistration<S extends z.ZodTypeAny>(
  request: NextRequest, schema: S, limited: () => boolean,
): Promise<z.output<S>> {
  if ((await getFeatureFlags()).kill_recruitment_public_landing) {
    throw new AppError({ code: 'HR_REGISTRATION_CLOSED', kind: 'EXPECTED_BUSINESS', httpStatus: 503, safeMessage: 'Inscrições temporariamente indisponíveis.' });
  }
  if (limited()) {
    throw new AppError({ code: 'HR_REGISTRATION_LIMIT', kind: 'EXPECTED_BUSINESS', httpStatus: 429, safeMessage: 'Muitas tentativas. Tente novamente em alguns minutos.' });
  }
  const result = schema.safeParse(await request.json().catch(() => null));
  if (!result.success) {
    throw new AppError({ code: 'HR_REGISTRATION_INPUT', kind: 'VALIDATION', httpStatus: 400, safeMessage: 'Dados de inscrição inválidos.' });
  }
  return result.data;
}
