import { AppError } from '@/lib/observability/app-error';

/** Test/demo environments must inject fake providers; no HTTP-controlled bypass exists. */
export function assertPayrollExternalProvider(provider: 'storage' | 'resend' | 'ai' | 'financial' | 'autentique' | 'certificate') {
  const project = process.env.GCLOUD_PROJECT ?? process.env.FIREBASE_PROJECT_ID ?? process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? '';
  if (project.startsWith('demo-') || process.env.FIRESTORE_EMULATOR_HOST) {
    throw new AppError({ code: 'DP_PAYROLL_DEMO_PROVIDER_REQUIRED', kind: 'CONFLICT',
      safeMessage: `O provedor ${provider} precisa ser substituído por fake no ensaio local.` });
  }
}
