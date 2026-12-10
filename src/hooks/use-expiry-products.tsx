

"use client";

import { useDataConsumer, useDataDemand } from '@/hooks/use-data-demand';
import { type DataDemand } from '@/lib/data-demand';
import { subscribePagedCollection } from '@/lib/paged-firestore.client';

import React, { createContext, useState, useEffect, useCallback, useMemo, useContext } from 'react';
import { type LotEntry, type MovementRecord, type MovementType, type User, type StockAuditSession, type StockAuditAdjustment } from '@/types';
import { db } from '@/lib/firebase';
import { collection, addDoc, updateDoc, deleteDoc, doc, query, where, getDocs, writeBatch, setDoc, runTransaction, increment, serverTimestamp, getDoc } from 'firebase/firestore';
import { useAuth } from '@/hooks/use-auth';
import { fetchClientBootstrap } from '@/lib/client-bootstrap';
import { pruneUndefined } from '@/lib/utils';
import { convertValue } from '@/lib/conversion';
import { canReceiveUntrackedStock, incompatibleUntrackedStockMessage, missingDatedStockLotNumberMessage, stockLotNumber, untrackedStockLotId } from '@/lib/stock-lot-identity';

// --- TYPE DEFINITIONS ---
export type MoveLotParams = {
  lotId: string;
  toKioskId: string;
  quantityToMove: number;
  fromKioskId: string;
  fromKioskName: string;
  toKioskName: string;
  productName: string; 
  lotNumber: string;
  productId: string;
};

type MoveOptions = {
  isFinalizingReposition?: boolean;
  activityId?: string;
  allowPartialOnFinalize?: boolean; 
};

export type ConsumeLotParams = {
  lotId: string;
  quantityToConsume: number;
  type: MovementType;
  notes?: string;
};

export interface ExpiryProductsContextType {
  dataDemand: DataDemand;
  lots: LotEntry[];
  loading: boolean;
  addLot: (lot: Omit<LotEntry, 'id'>, user: User) => Promise<void>;
  updateLot: (lot: Partial<LotEntry> & { id: string }) => Promise<void>;
  deleteLotsByIds: (lotIds: string[]) => Promise<boolean>;
  forceDeleteLotById: (lotId: string) => Promise<boolean>;
  moveMultipleLots: (params: MoveLotParams[], user: User, options?: MoveOptions) => Promise<{lotId: string, requested: number, moved: number, pending: number}[]>;
  consumeFromLot: (params: ConsumeLotParams, user: User) => Promise<void>;
  adjustLotQuantity: (
    session: StockAuditSession,
    approvedBy: User
  ) => Promise<void>;
  revertMovement: (movement: MovementRecord) => Promise<void>;
  optimisticallyUpdateLots: (updates: { lotId: string; quantityToReserve: number }[]) => void;
}

// --- CONTEXT CREATION ---
const ExpiryProductsContext = createContext<ExpiryProductsContextType | undefined>(undefined);

// --- HELPER FUNCTIONS ---
const destLotIdKey = (params: {
  productId: string;
  kioskId: string;
  expiryDate?: string | null;
  lotNumber: string;
}) => {
  const untrackedId = untrackedStockLotId(params);
  if (untrackedId) return untrackedId;
  const { productId, kioskId, lotNumber, expiryDate = 'null' } = params;
  const cleanLotNumber = lotNumber.replace(/[\/\s]/g, '_');
  return `prod_${productId}__kiosk_${kioskId}__lot_${cleanLotNumber}__exp_${expiryDate}`;
};

// --- PROVIDER COMPONENT ---
export function ExpiryProductsProvider({ children }: { children: React.ReactNode }) {
  const { demand: dataDemand, active: dataActive } = useDataDemand();
  const { user, firebaseUser, loading: authLoading } = useAuth();
  const [lots, setLots] = useState<LotEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [dataReady, setDataReady] = useState(false);

  useEffect(() => {
    if (!dataActive) {
      setDataReady(false);
      setLots([]);
      setLoading(false);
      return;
    }

    if (authLoading) {
      setLoading(true);
      return;
    }

    if (!user) {
      setLots([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    let active = true;

    const loadFallback = async () => {
      if (!firebaseUser) {
        if (active) setLoading(false);
        return;
      }

      try {
        const payload = await fetchClientBootstrap(firebaseUser, ["lots"]);
        if (!active) return;
        setLots(payload.lots ?? []); setDataReady(true);
      } catch (fallbackError) {
        console.error("[ExpiryProductsProvider] API fallback failed:", fallbackError);
      } finally {
        if (active) setLoading(false);
      }
    };

    const q = query(collection(db, "lots"));
    const unsubscribe = subscribePagedCollection(q, (querySnapshot) => {
      if (!active) return;
      const lotsData = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as LotEntry));
      setLots(lotsData); setDataReady(true);
      setLoading(false);
    }, (error) => {
        console.error("Error fetching lots from Firestore: ", error);
        void loadFallback();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [authLoading, firebaseUser, user, dataActive]);

  const addMovementRecord = (batchOrTx: any, record: Omit<MovementRecord, 'id'>) => {
    const movementHistoryRef = doc(collection(db, "movementHistory"));
    // quantityChange DEVE ser número. Inputs de contagem/baixa chegam como string;
    // coage aqui (ponto único) para não gravar texto que zera somatórios depois.
    const normalized = { ...record, quantityChange: Number(record.quantityChange) || 0 };
    batchOrTx.set(movementHistoryRef, pruneUndefined(normalized));
  };

  const addLot = useCallback(async (lot: Omit<LotEntry, 'id'>, user: User) => {
    if (!user) throw new Error("Usuário não autenticado");
    if (lot.expiryDate && !lot.lotNumber.trim()) throw new Error(missingDatedStockLotNumberMessage);
    lot = { ...lot, lotNumber: stockLotNumber(lot) };

    try {
        await runTransaction(db, async (transaction) => {
            const uniqueId = destLotIdKey({
                productId: lot.productId,
                kioskId: lot.kioskId,
                lotNumber: lot.lotNumber,
                expiryDate: lot.expiryDate,
            });
            
            const lotRef = doc(db, 'lots', uniqueId);
            const existingDoc = await transaction.get(lotRef);

            if (existingDoc.exists()) {
                if (untrackedStockLotId(lot) && !canReceiveUntrackedStock(existingDoc.data() as LotEntry, lot)) {
                    throw new Error(incompatibleUntrackedStockMessage);
                }
                transaction.update(lotRef, {
                    quantity: increment(lot.quantity),
                    imageUrl: lot.imageUrl || existingDoc.data().imageUrl || null,
                    locationId: lot.locationId || existingDoc.data().locationId || null,
                    locationName: lot.locationName || existingDoc.data().locationName || null,
                    locationCode: lot.locationCode || existingDoc.data().locationCode || null,
                    updatedAt: serverTimestamp(),
                });
            } else {
                transaction.set(lotRef, {
                  ...lot,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
            }

             const movementRecord: Omit<MovementRecord, 'id'> = {
                lotId: uniqueId,
                productId: lot.productId,
                productName: lot.productName,
                lotNumber: lot.lotNumber,
                type: 'ENTRADA',
                quantityChange: lot.quantity,
                toKioskId: lot.kioskId,
                userId: user.id,
                username: user.username,
                timestamp: new Date().toISOString(),
                notes: existingDoc.exists() ? 'Adição de quantidade a lote existente.' : 'Criação de novo lote no sistema.',
            };
            addMovementRecord(transaction, movementRecord);
        });

    } catch (error) {
        console.error("Error adding lot:", error);
        throw error;
    }
  }, []);
  
  const updateLot = useCallback(async (updatedLot: Partial<LotEntry> & { id: string }) => {
    const lotRef = doc(db, "lots", updatedLot.id);
    const { id, ...dataToUpdate } = updatedLot;
    if (dataToUpdate.lotNumber !== undefined && dataToUpdate.expiryDate !== undefined) {
      dataToUpdate.lotNumber = stockLotNumber({ lotNumber: dataToUpdate.lotNumber, expiryDate: dataToUpdate.expiryDate });
    }
    try {
      await setDoc(lotRef, dataToUpdate, { merge: true });
    } catch (error) {
      console.error(`Error updating lot with ID ${id}:`, error);
      throw error; 
    }
  }, []);

  const deleteLotsByIds = useCallback(async (lotIds: string[]): Promise<boolean> => {
    if (!lotIds || lotIds.length === 0) return false;
    const batch = writeBatch(db);
    lotIds.forEach(id => {
      batch.delete(doc(db, "lots", id));
    });

    try {
      await batch.commit();
      return true;
    } catch (error) {
      console.error("Error batch deleting lots:", error);
      return false;
    }
  }, []);
  
  const forceDeleteLotById = useCallback(async (lotId: string): Promise<boolean> => {
    if (!lotId) {
        console.error("forceDeleteLotById called with no ID.");
        return false;
    }
    try {
        await deleteDoc(doc(db, "lots", lotId));
        return true;
    } catch (error) {
        console.error(`Force delete failed for lot ID ${lotId}:`, error);
        return false;
    }
  }, []);

  const moveMultipleLots = useCallback(async (paramsArray: MoveLotParams[], user: User, options: MoveOptions = {}) => {
    const { isFinalizingReposition = false, allowPartialOnFinalize = false, activityId } = options;
    const results: { lotId: string; requested: number; moved: number; pending: number }[] = [];

    if (!paramsArray?.length) throw new Error('Nenhum item para movimentar.');

    await runTransaction(db, async (transaction) => {
        const lotRefs = paramsArray.map(it => doc(db, 'lots', it.lotId));
        const lotSnaps = await Promise.all(lotRefs.map(ref => transaction.get(ref)));

        const destRefsMap = new Map<string, ReturnType<typeof doc>>();
        for (const [index, it] of paramsArray.entries()) {
            const sourceSnap = lotSnaps[index];
            if (!sourceSnap.exists()) continue;
            const source = sourceSnap.data() as LotEntry;
            const destId = destLotIdKey({
                productId: it.productId,
                kioskId: it.toKioskId,
                lotNumber: source.lotNumber,
                expiryDate: source.expiryDate,
            });
            if (!destRefsMap.has(destId)) {
                destRefsMap.set(destId, doc(db, 'lots', destId));
            }
        }
        const destSnaps = await Promise.all(Array.from(destRefsMap.values()).map(ref => transaction.get(ref)));
        const destSnapMap = new Map(destSnaps.map(snap => [snap.id, snap]));

        for (const [index, it] of paramsArray.entries()) {
            const { lotId, quantityToMove, toKioskId, productId } = it;

            if (!lotId || !Number.isFinite(quantityToMove) || quantityToMove <= 0) {
                results.push({ lotId, requested: quantityToMove, moved: 0, pending: quantityToMove - 0 });
                continue;
            }

            const sourceSnap = lotSnaps[index];
            if (!sourceSnap.exists()) throw new Error(`Lote de origem ${lotId} não encontrado.`);
            const source = sourceSnap.data() as LotEntry;
            
            const quantity = Number(source.quantity ?? 0);
            const reserved = Number(source.reservedQuantity ?? 0);
            
            let movable = quantityToMove;
            
            if (isFinalizingReposition) {
                const maxByReserved = Math.max(0, Math.min(reserved, quantity));
                if (maxByReserved < movable) {
                    if (!allowPartialOnFinalize) {
                        throw new Error(`Finalização impraticável no lote ${lotId}: reservado ${reserved}, total ${quantity}, solicitado ${quantityToMove}.`);
                    }
                    movable = maxByReserved;
                }
            } else {
                const available = quantity - reserved;
                if (available < movable) {
                    throw new Error(`Quantidade inválida no lote ${lotId}: disponível ${available} < mover ${movable}.`);
                }
            }
            
            if (movable <= 0) {
                results.push({ lotId, requested: quantityToMove, moved: 0, pending: quantityToMove - movable });
                continue;
            }

            const newQuantity = quantity - movable;
            const newReserved = isFinalizingReposition ? Math.max(0, reserved - movable) : reserved;

            if (newReserved < 0) throw new Error(`Invariante violada: reservado negativo em ${lotId}.`);
            if (newReserved > newQuantity) {
                throw new Error(`Invariante violada: reservado ${newReserved} > total ${newQuantity} em ${lotId}.`);
            }

            const sourceRef = doc(db, 'lots', lotId);
            transaction.update(sourceRef, {
                quantity: newQuantity,
                reservedQuantity: newReserved,
            });

            const destination = { productId, kioskId: toKioskId, lotNumber: source.lotNumber, expiryDate: source.expiryDate };
            const destId = destLotIdKey(destination);
            const destRef = destRefsMap.get(destId)!;
            const destSnap = destSnapMap.get(destId);

            if (destSnap?.exists()) {
                if (untrackedStockLotId(destination) && !canReceiveUntrackedStock(destSnap.data() as LotEntry, destination)) {
                    throw new Error(incompatibleUntrackedStockMessage);
                }
                transaction.update(destRef, { quantity: increment(movable) });
            } else {
                const newLotData = { ...source, lotNumber: stockLotNumber(source), kioskId: toKioskId, quantity: increment(movable), reservedQuantity: 0, locationId: null, locationName: null, locationCode: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
                delete (newLotData as any).id;
                transaction.set(destRef, newLotData, { merge: true });
            }
            
            const now = new Date().toISOString();
            const commonData = { productId: source.productId, productName: it.productName, lotNumber: source.lotNumber, quantityChange: movable, userId: user.id, username: user.username, timestamp: now, activityId };
            
            addMovementRecord(transaction, { ...commonData, lotId, type: 'TRANSFERENCIA_SAIDA', fromKioskId: it.fromKioskId, toKioskId: it.toKioskId, fromKioskName: it.fromKioskName, toKioskName: it.toKioskName });
            addMovementRecord(transaction, { ...commonData, lotId: destRef.id, type: 'TRANSFERENCIA_ENTRADA', fromKioskId: it.fromKioskId, toKioskId: it.toKioskId, fromKioskName: it.fromKioskName, toKioskName: it.toKioskName });

            results.push({ lotId, requested: quantityToMove, moved: movable, pending: quantityToMove - movable });
        }
    });

    return results;
  }, [user]);

  const consumeFromLot = useCallback(async (params: ConsumeLotParams, user: User) => {
    if (!user) throw new Error("Usuário de baixa não autenticado.");
    if (params.type === 'SAIDA_ENTREGA_UNIFORME') {
        throw new Error("Use o painel do colaborador para entregar uniformes.");
    }
    await runTransaction(db, async (transaction) => {
        const lotRef = doc(db, "lots", params.lotId);
        const lotDoc = await transaction.get(lotRef);

        if (!lotDoc.exists()) throw new Error("Lote não encontrado para dar baixa.");
        
        const currentLot = lotDoc.data() as LotEntry;
        const totalQty = currentLot.quantity || 0;
        const reservedQty = currentLot.reservedQuantity || 0;
        const availableQty = totalQty - reservedQty;

        if(params.quantityToConsume > availableQty) {
            throw new Error(`Quantidade a ser baixada (${params.quantityToConsume}) é maior que o estoque disponível (${availableQty}).`);
        }

        const newQuantity = totalQty - params.quantityToConsume;
        
        const movementRecordRef = doc(collection(db, "movementHistory"));
        const movementRecord: Omit<MovementRecord, 'id'> = {
            lotId: params.lotId,
            productId: currentLot.productId,
            productName: currentLot.productName,
            lotNumber: currentLot.lotNumber,
            type: params.type,
            quantityChange: Number(params.quantityToConsume) || 0,
            fromKioskId: currentLot.kioskId,
            userId: user.id,
            username: user.username,
            timestamp: new Date().toISOString(),
            notes: params.notes,
        };

        transaction.set(movementRecordRef, pruneUndefined(movementRecord));
        transaction.update(lotRef, { quantity: newQuantity });
    });
  }, []);

  const adjustLotQuantity = useCallback(async (
    session: StockAuditSession,
    approvedBy: User
  ) => {
    if (!approvedBy) throw new Error("Usuário de aprovação não autenticado.");
    
    await runTransaction(db, async (transaction) => {
        for (const item of session.items) {
             const lotRef = doc(db, 'lots', item.lotId);
             const now = new Date().toISOString();

            // Correct calculation: sum all exits and all entries
            const totalDivergence = (item.divergences || []).reduce((sum, d) => sum + (Number(d.quantity) || 0), 0);
            const totalAdjustment = (item.adjustments || []).reduce((sum, d) => sum + (Number(d.quantity) || 0), 0);
            
            const totalChange = totalAdjustment - totalDivergence;

            // Process negative adjustments (divergences)
            for (const divergence of item.divergences || []) {
                if (divergence.quantity && divergence.quantity > 0) {
                    addMovementRecord(transaction, {
                        lotId: item.lotId, productId: item.productId, productName: item.productName, lotNumber: item.lotNumber,
                        type: divergence.reason,
                        quantityChange: divergence.quantity,
                        fromKioskId: session.kioskId,
                        userId: approvedBy.id, username: approvedBy.username, timestamp: now,
                        notes: `Ajuste de contagem: ${divergence.notes || ''}`.trim(),
                    });
                }
            }

            // Process positive adjustments
            for (const adjustment of item.adjustments || []) {
                 if (adjustment.quantity && adjustment.quantity > 0) {
                    addMovementRecord(transaction, {
                        lotId: item.lotId, productId: item.productId, productName: item.productName, lotNumber: item.lotNumber,
                        type: 'ENTRADA_CORRECAO',
                        quantityChange: adjustment.quantity,
                        toKioskId: session.kioskId,
                        userId: approvedBy.id, username: approvedBy.username, timestamp: now,
                        notes: `Ajuste de contagem: ${adjustment.notes || ''}`.trim(),
                    });
                }
            }
            
            if (totalChange !== 0) {
                transaction.update(lotRef, { quantity: increment(totalChange) });
            }
        }
    });
  }, []);


const revertMovement = useCallback(async (movement: MovementRecord) => {
    if (!user) throw new Error("User not authenticated to revert movement.");
    if (movement.reverted) throw new Error("This movement has already been reverted.");

    await runTransaction(db, async (transaction) => {
        const lotRef = doc(db, 'lots', movement.lotId);
        const lotDoc = await transaction.get(lotRef);
        if (!lotDoc.exists()) throw new Error("Lot related to the movement not found.");

        let quantityChange = 0;
        let newMovementType: MovementType | null = null;
        let newMovementNotes = `Estorno do movimento ${movement.id.slice(0, 5)}`;

        // Registros antigos podem ter quantityChange como string — coage antes de operar.
        const movementQty = Number(movement.quantityChange) || 0;

        if (movement.type.startsWith('ENTRADA')) {
            quantityChange = -movementQty;
            newMovementType = 'SAIDA_ESTORNO';
        } else if (movement.type.startsWith('SAIDA')) {
            quantityChange = movementQty;
            newMovementType = 'ENTRADA_ESTORNO';
        } else {
            throw new Error("Only entry or exit movements can be reverted this way.");
        }

        transaction.update(lotRef, { quantity: increment(quantityChange) });

        const reversalRecord: Omit<MovementRecord, 'id'> = {
            lotId: movement.lotId,
            productId: movement.productId,
            productName: movement.productName,
            lotNumber: movement.lotNumber,
            type: newMovementType,
            quantityChange: movement.quantityChange,
            fromKioskId: movement.fromKioskId,
            toKioskId: movement.toKioskId,
            userId: user.id,
            username: user.username,
            timestamp: new Date().toISOString(),
            notes: newMovementNotes,
            revertedFromId: movement.id,
        };
        addMovementRecord(transaction, reversalRecord);

        const originalMovementRef = doc(db, 'movementHistory', movement.id);
        transaction.update(originalMovementRef, { reverted: true });
    });
}, [user]);

  const optimisticallyUpdateLots = useCallback((updates: { lotId: string; quantityToReserve: number }[]) => {
    setLots(prevLots => {
      const updatesByLotId = new Map<string, number>();
      for (const update of updates) {
        updatesByLotId.set(update.lotId, (updatesByLotId.get(update.lotId) || 0) + update.quantityToReserve);
      }

      return prevLots.map(lot => {
        if (updatesByLotId.has(lot.id)) {
          return {
            ...lot,
            reservedQuantity: (lot.reservedQuantity || 0) + updatesByLotId.get(lot.id)!
          };
        }
        return lot;
      });
    });
  }, []);

  const value = useMemo(() => ({
      dataDemand,
      lots,
      loading: loading || (dataActive && !dataReady),
      addLot,
      updateLot,
      deleteLotsByIds,
      forceDeleteLotById,
      moveMultipleLots,
      consumeFromLot,
      adjustLotQuantity,
      revertMovement,
      optimisticallyUpdateLots,
  }), [dataDemand, dataActive, dataReady, lots, loading, addLot, updateLot, deleteLotsByIds, forceDeleteLotById, moveMultipleLots, consumeFromLot, adjustLotQuantity, revertMovement, optimisticallyUpdateLots]);

  return <ExpiryProductsContext.Provider value={value}>{children}</ExpiryProductsContext.Provider>;
}

// --- HOOK ---
export const useExpiryProducts = (options: { enabled?: boolean } = {}): ExpiryProductsContextType => {
  const context = useContext(ExpiryProductsContext);
  if (context === undefined) {
    throw new Error('useExpiryProducts must be used within an ExpiryProductsProvider');
  }
  useDataConsumer(context!.dataDemand, options.enabled !== false);
  return context;
};
