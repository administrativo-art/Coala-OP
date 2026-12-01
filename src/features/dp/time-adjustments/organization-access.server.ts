import 'server-only';

/** Acesso a uma organização do fechamento: vale para fechar, reabrir e para tudo o que mostra a equipe dela. */
import type { Firestore } from 'firebase-admin/firestore';

import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUnit, resolveUnitAccess } from '@/lib/unit-access';

import { ORGANIZATION_KEY, type ClosureOrganizationKey } from './closure-organization';

const LIST_LIMIT = 500;

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'AUTHORIZATION' = 'CONFLICT') {
  return new AppError({ code, kind, safeMessage });
}

/** Unidades da organização hoje. `all`: o grupo sem unidade só pode ser tratado por quem alcança todas. */
async function organizationUnits(mainDb: Firestore, key: ClosureOrganizationKey): Promise<string[] | 'all'> {
  if (key === 'none') return 'all';
  const id = key.slice(key.indexOf(':') + 1);
  if (key.startsWith('unit:')) return [id];
  const [direct, groups] = await Promise.all([
    mainDb.collection('dp_units').where('organizationId', '==', id).limit(LIST_LIMIT + 1).get(),
    mainDb.collection('dp_unitGroups').where('organizationId', '==', id).limit(LIST_LIMIT + 1).get(),
  ]);
  const groupIds = groups.docs.map((doc) => doc.id);
  const grouped = [];
  for (let offset = 0; offset < groupIds.length; offset += 30) {
    const found = await mainDb.collection('dp_units').where('groupId', 'in', groupIds.slice(offset, offset + 30)).limit(LIST_LIMIT + 1).get();
    // Organização gravada na própria unidade prevalece sobre a do grupo.
    grouped.push(...found.docs.filter((doc) => !doc.get('organizationId') || doc.get('organizationId') === id));
    if (found.size > LIST_LIMIT) throw fail('PTRP_CLOSURE_ORGANIZATION_TOO_LARGE', 'A organização tem unidades demais para conferir o acesso.');
  }
  if (direct.size > LIST_LIMIT || groups.size > LIST_LIMIT) throw fail('PTRP_CLOSURE_ORGANIZATION_TOO_LARGE', 'A organização tem unidades demais para conferir o acesso.');
  return [...new Set([...direct.docs, ...grouped].map((doc) => doc.id))];
}

/** Fechar ou reabrir uma organização exige alcançar todas as unidades dela. */
export async function assertOrganizationAccess(context: ServerUserContext, mainDb: Firestore, key: ClosureOrganizationKey,
  frozenUnits: string[] = []) {
  if (!ORGANIZATION_KEY.test(key)) throw fail('PTRP_CLOSURE_ORGANIZATION_INVALID', 'Organização inválida.', 'VALIDATION');
  const current = await organizationUnits(mainDb, key);
  const units = current === 'all' ? current : [...new Set([...current, ...frozenUnits])];
  const allowed = resolveUnitAccess(context.userDoc, { isDefaultAdmin: context.isDefaultAdmin }).allUnits
    || (units !== 'all' && units.length > 0
      && units.every((unitId) => canAccessUnit(context.userDoc, unitId, { isDefaultAdmin: context.isDefaultAdmin })));
  if (!allowed) throw fail('PTRP_CLOSURE_ORGANIZATION_FORBIDDEN', 'Você não tem acesso a todas as unidades desta organização.', 'AUTHORIZATION');
  return units === 'all' ? [] : units;
}
