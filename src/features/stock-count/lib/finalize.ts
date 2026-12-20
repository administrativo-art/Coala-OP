import { FieldValue, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore';
import type { ServerUserContext } from '@/lib/auth-server';
import { canAccessUnit } from '@/lib/unit-access';
import type { StockAuditItem, StockAuditSession } from '@/types';
import { allocateStockCountChange, countNumber, isStockCountV2, STOCK_COUNT_LEGACY_MESSAGE, normalizeStockCountItems, packagesToCount, roundCount, StockCountContractError } from '../quantity-contract';
import { describeStockCountInputError, stockCountWebUpdateSchema } from '../input-contract';

export function getStockCountOwnerId(session: Pick<StockAuditSession, 'auditedBy'>) {
  return String(session.auditedBy?.userId ?? '').trim();
}

export function isStockCountOwner(context: Pick<ServerUserContext, 'decoded' | 'userDoc'>, session: Pick<StockAuditSession, 'auditedBy'>) {
  const owner = getStockCountOwnerId(session);
  return owner.length > 0 && (owner === context.decoded.uid || owner === context.userDoc.id);
}

function assertSessionAccess(context: ServerUserContext, session: StockAuditSession) {
  if (!isStockCountOwner(context, session)) throw new StockCountContractError('Somente a pessoa que iniciou a contagem pode alterá-la ou concluí-la.', 403);
  if ((!context.workspace_id || session.workspaceId !== context.workspace_id || !session.kioskId) || !canAccessUnit(context.userDoc, session.kioskId, { isDefaultAdmin: context.isDefaultAdmin })) {
    throw new StockCountContractError('A unidade da contagem não está no escopo da sua conta.', 403);
  }
}

async function assertCurrentUnit(database: Firestore, transaction: Transaction, session: StockAuditSession) {
  const unit = await transaction.get(database.collection('kiosks').doc(session.kioskId));
  if (!unit.exists || (unit.get('workspaceId') ?? 'coala') !== session.workspaceId) {
    throw new StockCountContractError('A unidade da contagem não está no escopo da sua conta.', 403);
  }
}

type SaveParams = { context: ServerUserContext; sessionId: string; items: unknown; basis?: 'counting' | 'packages'; database?: Firestore };

/** The HTTP route and tests share this strict boundary; GET items cannot be replayed as input. */
export async function saveWebStockCount(params: Omit<SaveParams, 'items' | 'basis'> & { body: unknown }) {
  const parsed = stockCountWebUpdateSchema.safeParse(params.body);
  if (!parsed.success) throw new StockCountContractError(describeStockCountInputError(parsed.error, params.body), 409);
  const input = { context: params.context, sessionId: params.sessionId, database: params.database, items: parsed.data.measuredItems };
  if (parsed.data.status === 'completed') return completeStockCountSession(input);
  return { session: await saveStockCountDraft(input), alreadyCompleted: false };
}

export async function cancelStockCountSession(params: { context: ServerUserContext; sessionId: string; database?: Firestore }) {
  const database = params.database ?? (await import('@/lib/firebase-admin')).dbAdmin;
  const reference = database.collection('stockAuditSessions').doc(params.sessionId);
  return database.runTransaction(async transaction => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) return { alreadyCancelled: true, taskId: undefined };
    const session = { ...snapshot.data(), id: snapshot.id } as StockAuditSession;
    assertSessionAccess(params.context, session);
    await assertCurrentUnit(database, transaction, session);
    if (session.status !== 'pending_review') throw new StockCountContractError('Somente uma contagem aberta pode ser cancelada; o histórico concluído ou substituído será preservado.', 409);
    transaction.delete(reference);
    return { alreadyCancelled: false, taskId: session.taskId };
  });
}

export async function saveStockCountDraft(params: SaveParams) {
  const database = params.database ?? (await import('@/lib/firebase-admin')).dbAdmin;
  const reference = database.collection('stockAuditSessions').doc(params.sessionId);
  const outcome = await database.runTransaction(async transaction => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists) throw new StockCountContractError('Sessão de contagem não encontrada.', 404);
    const session = { ...snapshot.data(), id: snapshot.id } as StockAuditSession;
    assertSessionAccess(params.context, session);
    await assertCurrentUnit(database, transaction, session);
    if (session.status !== 'pending_review') throw new StockCountContractError('Esta contagem não está aberta para edição.', 409);
    // A recusa de uma sessão antiga é definitiva e não exige nova tentativa ou escrita.
    if (!isStockCountV2(session)) return null;
    const items = normalizeStockCountItems(session, params.items, params.basis);
    const now = new Date().toISOString();
    transaction.update(reference, { items, updatedAt: now, updatedBy: params.context.userDoc.id });
    return { ...session, items, updatedAt: now };
  });
  if (outcome === null) throw new StockCountContractError(STOCK_COUNT_LEGACY_MESSAGE, 409);
  return outcome;
}

export async function completeStockCountSession(params: SaveParams) {
  const database = params.database ?? (await import('@/lib/firebase-admin')).dbAdmin;
  const sessionRef = database.collection('stockAuditSessions').doc(params.sessionId);
  const outcome = await database.runTransaction(async transaction => {
    const snapshot = await transaction.get(sessionRef);
    if (!snapshot.exists) throw new StockCountContractError('Sessão de contagem não encontrada.', 404);
    const session = { ...snapshot.data(), id: snapshot.id } as StockAuditSession;
    assertSessionAccess(params.context, session);
    await assertCurrentUnit(database, transaction, session);
    if (session.status === 'completed') return { session, alreadyCompleted: true };
    if (session.status !== 'pending_review') throw new StockCountContractError('Esta contagem foi substituída e não pode ser concluída.', 409);
    // A recusa de uma sessão antiga é definitiva e não exige nova tentativa ou escrita.
    if (!isStockCountV2(session)) return null;
    const items = normalizeStockCountItems(session, params.items, params.basis);
    const physical = new Map<string, { item: StockAuditItem; baseline: number }>();
    for (const item of items) for (const lot of item.physicalLots!) physical.set(lot.lotId, { item, baseline: lot.systemQuantity });
    const lots = new Map<string, { lotId: string; quantity: number; reservedQuantity: number; baseline: number }>();
    for (const [lotId, { item, baseline }] of physical) {
      const lot = await transaction.get(database.collection('lots').doc(lotId));
      if (!lot.exists || (lot.get('workspaceId') !== undefined && lot.get('workspaceId') !== params.context.workspace_id)
        || lot.get('kioskId') !== session.kioskId || lot.get('productId') !== item.productId
        || String(lot.get('lotNumber') ?? '') !== item.lotNumber || String(lot.get('expiryDate') ?? '') !== item.expiryDate) {
        throw new StockCountContractError('Um lote físico foi removido ou mudou de produto, unidade, número ou validade. Revise a contagem.', 409);
      }
      const quantity = countNumber(lot.get('quantity'), 'Saldo atual');
      const reservedQuantity = countNumber(lot.get('reservedQuantity') ?? 0, 'Reserva');
      if (reservedQuantity > quantity) throw new StockCountContractError('Um lote tem reserva maior que o saldo atual. Revise a reserva antes de concluir.', 409);
      lots.set(lotId, { lotId, quantity, reservedQuantity, baseline });
    }
    const deltas = new Map<string, number>();
    const movements: { reference: DocumentReference; data: Record<string, unknown> }[] = [];
    const now = new Date().toISOString();
    const completedItems = items.map(item => {
      const measurement = item.measurement!;
      const delta = roundCount(item.finalQuantity - item.systemQuantity);
      const group = item.physicalLots!.map(lot => lots.get(lot.lotId)!);
      const apply = (quantity: number, incoming: boolean, reason: string, notes: string, entryId: string) => {
        const parts = allocateStockCountChange(quantity, incoming, group);
        // The financial reader claims one original movement for the full package entry.
        const provable = incoming && parts.length === 1 && measurement.mode === 'package' && measurement.factor === 1
          && Boolean(session.operationalDate);
        let proofMovementId: string | undefined;
        for (const part of parts) {
          const lot = lots.get(part.lotId)!;
          const change = incoming ? part.quantity : -part.quantity;
          lot.quantity = roundCount(lot.quantity + change);
          deltas.set(part.lotId, roundCount((deltas.get(part.lotId) ?? 0) + change));
          const reference = database.collection('movementHistory').doc();
          if (provable) proofMovementId = reference.id;
          movements.push({ reference, data: { lotId: part.lotId, productId: item.productId, productName: item.productName, lotNumber: item.lotNumber,
            userId: params.context.userDoc.id, username: params.context.userDoc.username, timestamp: now,
            sourceType: 'stock_count', sourceId: session.id, type: reason, quantityChange: part.quantity,
            ...(incoming ? { toKioskId: session.kioskId } : { fromKioskId: session.kioskId }),
            notes: `Ajuste de contagem: ${notes}`.trim(), countingMeasurement: measurement,
            countingQuantity: packagesToCount(part.quantity, measurement), countingGroupEntryId: entryId,
            countingGroupQuantity: packagesToCount(quantity, measurement),
            ...(provable ? { operationalDate: session.operationalDate, quantityUnit: measurement.unit, sourceAdjustmentId: entryId,
              quantityBasis: { kind: 'lot_quantity', numerator: 1, denominator: 1, countingUnitKind: 'package' } } : {}),
          } });
        }
        return proofMovementId;
      };
      const detailed = item.divergences.length > 0 || item.adjustments.length > 0;
      if (detailed) {
        const adjustments = item.adjustments.map(row => {
          const movementId = row.quantity ? apply(row.quantity, true, row.reason, row.notes ?? '', row.id) : undefined;
          return movementId ? { ...row, movementId } : row;
        });
        for (const row of item.divergences) if (row.quantity) apply(row.quantity, false, row.reason, row.notes ?? '', row.id);
        return { ...item, adjustments };
      }
      if (delta === 0) return item;
      const movementId = apply(Math.abs(delta), delta > 0, delta > 0 ? 'ENTRADA_CORRECAO' : 'SAIDA_CORRECAO',
        'Quantidade física informada.', 'physical-count');
      return movementId ? { ...item, adjustments: [{ id: 'physical-count', reason: 'ENTRADA_CORRECAO' as const,
        quantity: delta, movementId }] } : item;
    });
    const writeCount = [...deltas.values()].filter(delta => delta !== 0).length + movements.length + 1;
    if (writeCount > 450) throw new StockCountContractError('Esta conclusão excede o limite de 450 gravações atômicas. Revise o escopo da contagem antes de concluir.', 409);
    for (const [lotId, delta] of deltas) if (delta !== 0) {
      transaction.update(database.collection('lots').doc(lotId), { quantity: FieldValue.increment(delta), updatedAt: now });
    }
    for (const movement of movements) transaction.set(movement.reference, movement.data);
    const completedSession = { ...session, items: completedItems, status: 'completed' as const, completedAt: now };
    transaction.update(sessionRef, { items: completedItems, status: 'completed', completedAt: now, completedBy: params.context.userDoc.id,
      completedByUsername: params.context.userDoc.username, updatedAt: now, updatedBy: params.context.userDoc.id });
    return { session: completedSession, alreadyCompleted: false };
  });
  if (outcome === null) throw new StockCountContractError(STOCK_COUNT_LEGACY_MESSAGE, 409);
  return outcome;
}
