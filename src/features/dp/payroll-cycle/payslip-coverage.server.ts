import 'server-only';

import { dbAdmin } from '@/lib/firebase-admin';
import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { resolveOperationalResponsibility } from '@/features/dp/responsibility-coverage/service.server';

const fail = (code: string, kind: 'CONFLICT' | 'AUTHORIZATION') => new AppError({ code, kind,
  safeMessage: kind === 'AUTHORIZATION' ? 'Você não é responsável pelo atendimento deste contracheque.'
    : 'Configure responsáveis elegíveis por Contracheques para as unidades desta pessoa.' });

/** Relevant historical units, never every unit of a regional. The main-DB coverage is rechecked on each action. */
export async function assertPayslipCoverage(workspaceId: string, unitIds: readonly string[], actor?: ServerUserContext) {
  const units = [...new Set(unitIds)];
  if (!units.length || units.length > 16 || units.some((unit) => !/^[A-Za-z0-9_-]{1,128}$/.test(unit)))
    throw fail('DP_PAYSLIP_COVERAGE_SCOPE_INVALID', 'CONFLICT');
  if (actor && (actor.viewAs || actor.workspace_id !== workspaceId || actor.permissions.dp?.view !== true
    || actor.permissions.dp?.payslips?.respond !== true)) throw fail('DP_PAYSLIP_RESPOND_FORBIDDEN', 'AUTHORIZATION');
  await dbAdmin.runTransaction(async (tx) => {
    for (const unitId of units) {
      const { resolution } = await resolveOperationalResponsibility({ transaction: tx, workspaceId,
        activity: 'payslips', unitId });
      if (!resolution.configured || !resolution.active || resolution.status === 'uncovered'
        || !resolution.eligibleUserIds.length) throw fail('DP_PAYSLIP_COVERAGE_MISSING', 'CONFLICT');
      if (actor && !resolution.eligibleUserIds.includes(actor.decoded.uid))
        throw fail('DP_PAYSLIP_RESPOND_NOT_ASSIGNED', 'AUTHORIZATION');
    }
  });
}
