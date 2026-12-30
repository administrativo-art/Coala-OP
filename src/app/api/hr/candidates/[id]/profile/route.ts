import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { hrActor, hrPermission } from "@/features/hr/lib/route-access.server";
import { NextResponse } from 'next/server';

import { serializeHrValue } from '@/features/hr/lib/server-access';
import { redactOnboardingProcess } from '@/features/hr/onboarding/process-redaction.server';
import { canAccessOnboardingProcess } from '@/features/hr/onboarding/process-scope';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export const GET = secureRoute(employeeRoute<{ params: Promise<{ id: string }> }>(
  "GET", "/api/hr/candidates/[id]/profile", "hr.view", hrPermission("view"),
), async ({ routeContext: context, security }) => {
  const access = hrActor(security.actor);
  if (!access) return jsonError('Sem permissão para acessar candidato.', 403);

  const { id } = await context.params;
  const candidateDoc = await hrDbAdmin.collection('candidates').doc(id).get();
  if (!candidateDoc.exists) return jsonError('Candidato não encontrado.', 404);

  const [applicationsSnap, onboardingSnap] = await Promise.all([
    hrDbAdmin.collection('applications').where('candidateId', '==', id).get(),
    hrDbAdmin.collection('onboardingProcesses').where('candidateId', '==', id).get(),
  ]);

  const applications = applicationsSnap.docs
    .map((doc): Record<string, unknown> => ({
      id: doc.id,
      ...((serializeHrValue(doc.data()) as Record<string, unknown>) ?? {}),
    }))
    .sort((a, b) => String(b.appliedAt ?? b.updatedAt ?? '').localeCompare(String(a.appliedAt ?? a.updatedAt ?? '')));

  // Mesma regra de unidade da tela de integração.
  const onboardingProcesses = onboardingSnap.docs
    .filter((doc) => canAccessOnboardingProcess(access, { workspaceId: access.workspaceId, ...doc.data() }))
    .map((doc): Record<string, unknown> => ({
      id: doc.id,
      ...redactOnboardingProcess((serializeHrValue(doc.data()) as Record<string, unknown>) ?? {}, access),
    }))
    .sort((a, b) => String(b.createdAt ?? b.updatedAt ?? '').localeCompare(String(a.createdAt ?? a.updatedAt ?? '')));

  return NextResponse.json({
    candidate: {
      id: candidateDoc.id,
      ...((serializeHrValue(candidateDoc.data()) as Record<string, unknown>) ?? {}),
    },
    applications,
    onboardingProcesses,
  });
});
