import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { canAdjustSalaryHistory, canReadSalaryHistory } from './salary-history';

export function assertSalaryHistoryAccess(actor: ServerUserContext, mode: 'read' | 'adjust', ownProfile = false) {
  const allowed = mode === 'adjust' ? canAdjustSalaryHistory(actor) : canReadSalaryHistory(actor, ownProfile);
  if (!allowed) throw new AppError({ code: 'SALARY_HISTORY_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para consultar ou ajustar remuneração.', reportable: false });
}
export function assertCatalogManagement(actor: ServerUserContext) {
  const p = actor.permissions;
  if (actor.viewAs || !(actor.isDefaultAdmin || p.settings?.manageUsers || p.dp?.collaborators?.edit || p.recruitment?.manage || p.recruitment?.pipeline?.manage)) {
    throw new AppError({ code: 'HR_CATALOG_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para gerenciar funções.', reportable: false });
  }
}
