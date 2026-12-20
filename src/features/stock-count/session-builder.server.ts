import type { Firestore } from 'firebase-admin/firestore';
import type { ServerUserContext } from '@/lib/auth-server';
import { operationalCivilDate } from '@/lib/operational-unit-periods';
import { canAccessUnit } from '@/lib/unit-access';
import type { BaseProduct, LotEntry, Product, StockAuditItem, StockAuditSession } from '@/types';
import { isMobileCountProduct, mobileCountProductName } from './mobile-count';
import { countNumber, isStockCountV2, roundCount, STOCK_COUNT_MAX_LOTS, StockCountContractError, stockCountMeasurement } from './quantity-contract';
import { OWN_OPEN_STOCK_COUNT_SESSION_LIMIT } from './lib/visibility';

function countableLotQuantity(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value <= 0) return null;
  return countNumber(value, 'Saldo do lote');
}

export function buildCountItemsFromSources(lots: LotEntry[], products: Map<string, Product>, bases: Map<string, BaseProduct>): StockAuditItem[] {
  const grouped = new Map<string, StockAuditItem>();
  for (const lot of [...lots].sort((a, b) => a.id.localeCompare(b.id))) {
    const quantity = countableLotQuantity(lot.quantity);
    if (quantity === null) continue;
    const product = products.get(lot.productId);
    if (!isMobileCountProduct(product)) continue;
    const key = JSON.stringify([lot.productId, lot.lotNumber, lot.expiryDate || '']);
    const existing = grouped.get(key);
    if (existing) {
      existing.systemQuantity = roundCount(existing.systemQuantity + quantity);
      existing.finalQuantity = existing.systemQuantity;
      existing.physicalLots!.push({ lotId: lot.id, systemQuantity: quantity });
    } else {
      const measurement = stockCountMeasurement(product!, product!.baseProductId ? bases.get(product!.baseProductId) : undefined);
      grouped.set(key, { productId: lot.productId, productName: mobileCountProductName(product!), lotId: lot.id,
        lotNumber: lot.lotNumber, expiryDate: lot.expiryDate || '', systemQuantity: quantity, finalQuantity: quantity,
        displayUnit: measurement.unit, measurement, physicalLots: [{ lotId: lot.id, systemQuantity: quantity }], divergences: [], adjustments: [] });
    }
  }
  return [...grouped.values()].sort((a, b) => a.productName.localeCompare(b.productName, 'pt-BR') || a.lotNumber.localeCompare(b.lotNumber) || a.lotId.localeCompare(b.lotId));
}

/** Once per start: <=1501 scoped lots + distinct products + bases actually needed, no global scan. */
export async function buildStockCountItems(kioskId: string, database: Firestore, workspaceId?: string) {
  const snapshot = await database.collection('lots').where('kioskId', '==', kioskId).limit(STOCK_COUNT_MAX_LOTS + 1).get();
  if (snapshot.size > STOCK_COUNT_MAX_LOTS) throw new StockCountContractError('Esta unidade excede o limite de 1.500 lotes por contagem. Revise o escopo antes de iniciar.');
  function assertSourceScope(records: FirebaseFirestore.DocumentSnapshot[]) {
    if (workspaceId && records.some(doc => doc.exists && (doc.get('workspaceId') ?? 'coala') !== workspaceId)) {
      throw new StockCountContractError('Origem de estoque fora do ambiente.', 403);
    }
  }
  assertSourceScope(snapshot.docs);
  const lots = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }) as LotEntry);
  const productIds = [...new Set(lots.flatMap(lot => countableLotQuantity(lot.quantity) === null ? [] : [lot.productId]))];
  const productDocs = productIds.length ? await database.getAll(...productIds.map(id => database.collection('products').doc(id))) : [];
  assertSourceScope(productDocs);
  const products = new Map(productDocs.filter(doc => doc.exists).map(doc => [doc.id, { ...doc.data(), id: doc.id } as Product]));
  const baseIds = [...new Set([...products.values()].flatMap(product => product.defaultCountingUnit === 'base' && product.baseProductId ? [product.baseProductId] : []))];
  const baseDocs = baseIds.length ? await database.getAll(...baseIds.map(id => database.collection('baseProducts').doc(id))) : [];
  assertSourceScope(baseDocs);
  const bases = new Map(baseDocs.filter(doc => doc.exists).map(doc => [doc.id, { ...doc.data(), id: doc.id } as BaseProduct]));
  return buildCountItemsFromSources(lots, products, bases);
}

export async function startStockCountSession(params: { context: ServerUserContext; kioskId: string; restartSessionId?: string; source: string; database?: Firestore }) {
  const database = params.database ?? (await import('@/lib/firebase-admin')).dbAdmin;
  const { context, kioskId, restartSessionId } = params;
  if ([kioskId, ...(restartSessionId ? [restartSessionId] : [])].some(id => !/^[^/\\\u0000-\u001f]{1,160}$/.test(id))) throw new StockCountContractError('Identificador de unidade/contagem inválido.');
  if (!kioskId || !canAccessUnit(context.userDoc, kioskId, { isDefaultAdmin: context.isDefaultAdmin })) throw new StockCountContractError('A unidade não está no escopo da sua conta.', 403);
  async function checkedUnit(transaction: FirebaseFirestore.Transaction) {
    const unit = await transaction.get(database.collection('kiosks').doc(kioskId));
    if (!unit.exists) throw new StockCountContractError('Unidade não encontrada.', 404);
    if (!context.workspace_id || (unit.get('workspaceId') ?? 'coala') !== context.workspace_id) {
      throw new StockCountContractError('Unidade indisponível.', 403);
    }
    return unit;
  }
  const openQuery = database.collection('stockAuditSessions').where('workspaceId', '==', context.workspace_id)
    .where('auditedBy.userId', '==', context.userDoc.id)
    .where('status', '==', 'pending_review').limit(OWN_OPEN_STOCK_COUNT_SESSION_LIMIT + 1);
  const existing = await database.runTransaction(async transaction => {
    await checkedUnit(transaction);
    const open = await transaction.get(openQuery);
    if (open.size > OWN_OPEN_STOCK_COUNT_SESSION_LIMIT) throw new StockCountContractError('Revise suas contagens abertas antes de iniciar outra.', 409);
    return open.docs.find(doc => doc.get('kioskId') === kioskId);
  });
  if (existing && !restartSessionId) return { session: { ...existing.data(), id: existing.id } as StockAuditSession, resumed: true };
  const items = await buildStockCountItems(kioskId, database, context.workspace_id);
  if (!items.length) throw new StockCountContractError('Não há lotes em estoque para contar nesta unidade.');
  const startedAt = new Date();
  const now = startedAt.toISOString();
  const newRef = database.collection('stockAuditSessions').doc();
  return database.runTransaction(async transaction => {
    const unit = await checkedUnit(transaction);
    const currentOpen = await transaction.get(openQuery);
    if (currentOpen.size > OWN_OPEN_STOCK_COUNT_SESSION_LIMIT) throw new StockCountContractError('Revise suas contagens abertas antes de iniciar outra.', 409);
    const other = currentOpen.docs.find(doc => doc.get('kioskId') === kioskId && doc.id !== restartSessionId);
    if (other && !restartSessionId) return { session: { ...other.data(), id: other.id } as StockAuditSession, resumed: true };
    let replaced: StockAuditSession | undefined;
    if (restartSessionId) {
      const previousRef = database.collection('stockAuditSessions').doc(restartSessionId);
      const previous = await transaction.get(previousRef);
      const data = previous.data();
      if (!previous.exists || data?.auditedBy?.userId !== context.userDoc.id || data.kioskId !== kioskId || data.workspaceId !== context.workspace_id) throw new StockCountContractError('A contagem anterior não pertence à sua conta/unidade.', 403);
      if (data.status === 'superseded' && data.supersededBySessionId) {
        if (typeof data.supersededBySessionId !== 'string' || data.supersededBySessionId.includes('/')) throw new StockCountContractError('Referência de substituição inválida.', 409);
        const replacement = await transaction.get(database.collection('stockAuditSessions').doc(data.supersededBySessionId));
        if (!replacement.exists || replacement.get('workspaceId') !== context.workspace_id
          || replacement.get('auditedBy.userId') !== context.userDoc.id || replacement.get('kioskId') !== kioskId
          || replacement.get('supersedesSessionId') !== previous.id || replacement.get('status') !== 'pending_review') throw new StockCountContractError('Contagem substituta não encontrada. Revise o histórico.', 409);
        return { session: { ...replacement.data(), id: replacement.id } as StockAuditSession, resumed: true };
      }
      if (other) throw new StockCountContractError('Já existe outra contagem aberta nesta unidade.', 409);
      if (data.status !== 'pending_review' || isStockCountV2(data as StockAuditSession)) throw new StockCountContractError('Somente uma contagem antiga aberta pode ser reiniciada por esta revisão.', 409);
      replaced = { ...data, id: previous.id } as StockAuditSession;
      transaction.update(previousRef, { status: 'superseded', supersededBySessionId: newRef.id, reviewedAt: now, reviewedBy: context.userDoc.id });
    }
    const data: Omit<StockAuditSession, 'id'> = { kioskId, kioskName: String(unit.get('name') || kioskId), status: 'pending_review',
      quantityContractVersion: 2, auditedBy: { userId: context.userDoc.id, username: context.userDoc.username }, startedAt: now,
      items, operationalDate: operationalCivilDate(startedAt), workspaceId: context.workspace_id, ...(restartSessionId ? { supersedesSessionId: restartSessionId } : {}) };
    transaction.create(newRef, { ...data, source: params.source, createdAt: now, createdBy: context.decoded.uid });
    return { session: { ...data, id: newRef.id } as StockAuditSession, resumed: false, ...(replaced ? { replaced } : {}) };
  });
}
