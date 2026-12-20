
"use client";

import React, { createContext, useState, useEffect, useCallback, useMemo } from 'react';
import { type StockAuditSession } from '@/types';
import type { StockCountWebUpdate } from '@/features/stock-count/input-contract';
import { WORKSPACE_ID } from '@/lib/workspace';
import { canAccessUnit } from '@/lib/unit-access';
import { db } from '@/lib/firebase';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '@/hooks/use-auth';
import { OWN_OPEN_STOCK_COUNT_SESSION_LIMIT } from '@/features/stock-count/lib/visibility';

export interface StockAuditContextType {
  auditSessions: StockAuditSession[];
  activeSession: StockAuditSession | null;
  hasMoreOpenSessions: boolean;
  loading: boolean;
  setActiveSession: (session: StockAuditSession | null) => void;
  addAuditSession: (session: { kioskId: string; quantityContractVersion: 2; restartSessionId?: string }) => Promise<StockAuditSession | null>;
  updateAuditSession: (sessionId: string, updates: Omit<StockCountWebUpdate, 'quantityContractVersion'>) => Promise<void>;
  deleteAuditSession: (sessionId: string) => Promise<void>;
}

export const StockAuditContext = createContext<StockAuditContextType | undefined>(undefined);

export function StockAuditProvider({ children }: { children: React.ReactNode }) {
  const [auditSessions, setAuditSessions] = useState<StockAuditSession[]>([]);
  const [activeSession, setActiveSession] = useState<StockAuditSession | null>(null);
  const [hasMoreOpenSessions, setHasMoreOpenSessions] = useState(false);
  const { firebaseUser, permissions, isDefaultAdmin, user } = useAuth();
  const [loading, setLoading] = useState(true);
  const canReadStockAudit = isDefaultAdmin ||
    permissions.stock.stockCount.view ||
    permissions.stock.audit.view;

  useEffect(() => {
    if (!firebaseUser || !user || !canReadStockAudit) {
      setAuditSessions([]);
      setActiveSession(null);
      setHasMoreOpenSessions(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    // Este provider global atende somente a fila operacional. O filtro por status
    // evita recarregar todo o histórico concluído em cada sessão autenticada.
    const q = query(
      collection(db, "stockAuditSessions"),
      where("workspaceId", "==", WORKSPACE_ID),
      where("status", "==", "pending_review"),
      where("auditedBy.userId", "==", firebaseUser.uid),
      limit(OWN_OPEN_STOCK_COUNT_SESSION_LIMIT + 1),
    );
    const unsubscribe = onSnapshot(q, (querySnapshot) => {
      const sessionsData = querySnapshot.docs.filter(doc => canAccessUnit(user, doc.get('kioskId'), { isDefaultAdmin })).map(doc => {
          const data = doc.data();
          return { 
              ...data,
              id: doc.id,
              items: data.items.map((item: any) => ({
                ...item,
                countedQuantity: item.countedQuantity ?? item.systemQuantity,
                divergences: item.divergences || []
              }))
          } as StockAuditSession
      });
      const orderedSessions = sessionsData.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
      const visibleSessions = orderedSessions.slice(0, OWN_OPEN_STOCK_COUNT_SESSION_LIMIT);
      setHasMoreOpenSessions(orderedSessions.length > OWN_OPEN_STOCK_COUNT_SESSION_LIMIT);
      setAuditSessions(visibleSessions);
      
      // Update active session if it exists in the new data
      setActiveSession((current) =>
        current ? visibleSessions.find((session) => session.id === current.id) ?? null : null
      );
      
      setLoading(false);
    }, (error) => {
        console.error("Error fetching stock audit sessions from Firestore: ", error);
        setLoading(false);
    });

    return () => unsubscribe();
  }, [canReadStockAudit, firebaseUser, user, isDefaultAdmin]);

  const addAuditSession = useCallback(async (session: { kioskId: string; quantityContractVersion: 2; restartSessionId?: string }): Promise<StockAuditSession | null> => {
    if (!firebaseUser) throw new Error('Usuário não autenticado.');
    try {
        const token = await firebaseUser.getIdToken();
        const response = await fetch('/api/registry/stock-audit', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(session),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error((typeof payload?.error === 'string' ? payload.error : payload?.error?.message) ?? 'Falha ao criar sessão de contagem.');
        if (!payload.session) throw new Error('O servidor não retornou a sessão protegida. Atualize a página.');
        return payload.session;
    } catch(error) {
        console.error("Error adding audit session:", error);
        throw error;
    }
  }, [firebaseUser]);

  const updateAuditSession = useCallback(async (sessionId: string, updates: Omit<StockCountWebUpdate, 'quantityContractVersion'>) => {
    if (!firebaseUser) throw new Error('Usuário não autenticado.');
    try {
        const token = await firebaseUser.getIdToken();
        const response = await fetch(`/api/registry/stock-audit/${sessionId}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ ...updates, quantityContractVersion: 2 }),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error((typeof payload?.error === 'string' ? payload.error : payload?.error?.message) ?? 'Falha ao atualizar sessão de auditoria.');
        }
    } catch(error) {
        console.error("Error updating audit session:", error);
        throw error;
    }
  }, [firebaseUser]);

  const deleteAuditSession = useCallback(async (sessionId: string) => {
    if (!firebaseUser) throw new Error('Usuário não autenticado.');
    try {
        const token = await firebaseUser.getIdToken();
        const response = await fetch(`/api/registry/stock-audit/${sessionId}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error((typeof payload?.error === 'string' ? payload.error : payload?.error?.message) ?? 'Falha ao deletar sessão de auditoria.');
        }
        if (activeSession?.id === sessionId) {
            setActiveSession(null);
        }
    } catch (error) {
      console.error("Error deleting audit session:", error);
      throw error;
    }
  }, [activeSession, firebaseUser]);

  const value: StockAuditContextType = useMemo(() => ({
    auditSessions,
    activeSession,
    hasMoreOpenSessions,
    loading,
    setActiveSession,
    addAuditSession,
    updateAuditSession,
    deleteAuditSession,
  }), [auditSessions, activeSession, hasMoreOpenSessions, loading, setActiveSession, addAuditSession, updateAuditSession, deleteAuditSession]);

  return <StockAuditContext.Provider value={value}>{children}</StockAuditContext.Provider>;
}
