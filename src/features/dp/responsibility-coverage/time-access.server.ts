import 'server-only';

import type { Transaction } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebase-admin';
import { AppError } from '@/lib/observability/app-error';
import type { ServerUserContext } from '@/lib/auth-server';
import { resolveResponsibilityCoverage } from './service.server';

const MAX_UNITS_PER_DECISION = 500;

/** Revalida a cobertura atual no banco principal. A decisão em RH ocorre em outro banco. */
export async function assertTimeCoverage(actor: ServerUserContext, unitIds: string[], transaction?: Transaction) {
  const units = [...new Set(unitIds.filter(Boolean))];
  if (!units.length) throw new AppError({ code: 'DP_TIME_COVERAGE_UNIT_MISSING', kind: 'DATA_INTEGRITY', safeMessage: 'A unidade do pedido não está definida.' });
  if (units.length > MAX_UNITS_PER_DECISION) throw new AppError({ code: 'DP_TIME_COVERAGE_SCOPE_LIMIT', kind: 'DATA_INTEGRITY', safeMessage: 'Há unidades demais nesta decisão para validar a cobertura.' });
  const check = async (tx: Transaction) => {
    const documents = await tx.getAll(...units.map((unitId) => dbAdmin.collection('dp_units').doc(unitId)));
    const scopes = new Map<string, { kind: 'unit_group' | 'unit'; id: string; unitIds: string[] }>();
    for (const document of documents) {
      if (!document.exists || document.get('isArchived') === true) {
        throw new AppError({ code: 'DP_TIME_COVERAGE_UNIT_INVALID', kind: 'DATA_INTEGRITY', safeMessage: 'Uma unidade da decisão está indisponível.' });
      }
      const groupId = typeof document.get('groupId') === 'string' && document.get('groupId') ? String(document.get('groupId')) : null;
      const scope = groupId ? { kind: 'unit_group' as const, id: groupId } : { kind: 'unit' as const, id: document.id };
      const key = `${scope.kind}:${scope.id}`;
      const current = scopes.get(key) ?? { ...scope, unitIds: [] };
      current.unitIds.push(document.id);
      scopes.set(key, current);
    }
    for (const scope of scopes.values()) {
      const resolution = await resolveResponsibilityCoverage({ workspaceId: actor.workspace_id, activity: 'time',
        scope: { kind: scope.kind, id: scope.id }, reader: tx });
      if (!resolution.configured || !resolution.active || resolution.status === 'uncovered') {
        throw new AppError({ code: 'DP_TIME_COVERAGE_NOT_CONFIGURED', kind: 'CONFLICT', safeMessage: 'Configure a cobertura Ponto destas unidades antes de decidir.' });
      }
      if (scope.unitIds.some((unitId) => !resolution.unitIds.includes(unitId))) throw new AppError({
        code: 'DP_TIME_COVERAGE_SCOPE_CHANGED', kind: 'CONFLICT', safeMessage: 'A abrangência da cobertura mudou. Atualize e tente novamente.',
      });
      if (!resolution.eligibleUserIds.includes(actor.decoded.uid)) {
        throw new AppError({ code: 'DP_TIME_COVERAGE_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Você não é responsável pela cobertura Ponto destas unidades.' });
      }
    }
  };
  if (transaction) await check(transaction);
  else await dbAdmin.runTransaction(check);
}
