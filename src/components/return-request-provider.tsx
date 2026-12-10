"use client";

import React, { createContext, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { collection, documentId, endAt, limit, onSnapshot, orderBy, query, startAfter, where, type DocumentData, type QueryDocumentSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { type DataDemand } from "@/lib/data-demand";
import { useDataDemand } from "@/hooks/use-data-demand";
import { createConfirmedPageReceiver, subscribePagedData } from "@/lib/paged-subscription";
import { upsertReturnRequestInList } from "@/features/return-requests/lib/list-state";
import { createReturnRequestAttemptTracker } from "@/features/return-requests/lib/create-attempts";
import { type ReturnRequest } from "@/types";
import { useAuth } from "@/hooks/use-auth";
import {
  createReturnRequest,
  deleteReturnRequestRequest,
  updateReturnRequestRequest,
} from "@/features/return-requests/lib/client";

export interface ReturnRequestContextType {
  dataDemand: DataDemand;
  notificationsDemand: DataDemand;
  notificationRequests: ReturnRequest[];
  notificationLoading: boolean;
  notificationsHasMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
  error: string | null;
  requests: ReturnRequest[];
  loading: boolean;
  addReturnRequest: (data: {
    tipo: "devolucao" | "bonificacao";
    insumoId: string;
    lote: string;
    quantidade: number;
    motivo: string;
  }) => Promise<void>;
  updateReturnRequest: (
    requestId: string,
    payload: Partial<ReturnRequest>
  ) => Promise<void>;
  deleteReturnRequest: (requestId: string) => Promise<void>;
}

export const ReturnRequestContext = createContext<
  ReturnRequestContextType | undefined
>(undefined);

export function ReturnsProvider({ children }: { children: React.ReactNode }) {
  const { permissions, firebaseUser, isDefaultAdmin } = useAuth();
  const { demand: dataDemand, active: listActive } = useDataDemand();
  const { demand: notificationsDemand, active: notificationsActive } = useDataDemand();
  const [requests, setRequests] = useState<ReturnRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [notificationRequests, setNotificationRequests] = useState<ReturnRequest[]>([]);
  const [notificationLoading, setNotificationLoading] = useState(false);
  const [notificationsHasMore, setNotificationsHasMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pager = useRef<ReturnType<typeof subscribePagedData<QueryDocumentSnapshot<DocumentData>>> | null>(null);
  const canRead = isDefaultAdmin || !!permissions?.stock?.returns?.view;
  const canNotify = canRead && (isDefaultAdmin || !!permissions?.stock?.returns?.updateStatus);

  useEffect(() => {
    if (!listActive || !canRead || !firebaseUser) {
      setRequests([]);
      setLoading(false);
      setHasMore(false);
      return;
    }
    const start = () => {
      pager.current?.stop(); pager.current = null;
      if (document.visibilityState !== "visible") return;
      setLoading(true); setError(null);
      pager.current = subscribePagedData<QueryDocumentSnapshot<DocumentData>>({
        pageSize: 50,
        autoLoad: false,
        subscribePage(after, size, next, fail, until) {
          const receive = createConfirmedPageReceiver(next);
          return onSnapshot(query(collection(db, "returnRequests"),
            orderBy("createdAt", "desc"), orderBy(documentId(), "desc"),
            ...(after ? [startAfter(after)] : []), ...(until ? [endAt(until)] : []), limit(size)), { includeMetadataChanges: true },
            (snapshot) => receive(snapshot.docs, snapshot.metadata.fromCache), fail);
        },
        next(docs, more) {
          setRequests(docs.map((doc) => ({ ...doc.data(), id: doc.id }) as ReturnRequest));
          setHasMore(more); setLoading(false);
        },
        error() { setError("Não foi possível carregar os chamados."); setLoading(false); },
      });
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => { pager.current?.stop(); pager.current = null; document.removeEventListener("visibilitychange", start); };
  }, [canRead, firebaseUser, listActive]);

  useEffect(() => {
    if (!notificationsActive || !canNotify || !firebaseUser) {
      setNotificationRequests([]); setNotificationLoading(false); setNotificationsHasMore(false);
      return;
    }
    let stop: (() => void) | undefined;
    const start = () => {
      stop?.(); stop = undefined;
      if (document.visibilityState !== "visible") return;
      setNotificationLoading(true);
      stop = onSnapshot(query(collection(db, "returnRequests"),
        where("status", "==", "em_andamento"), orderBy("createdAt", "desc"), limit(51)), (snapshot) => {
        setNotificationRequests(snapshot.docs.slice(0, 50).map((doc) => ({ ...doc.data(), id: doc.id }) as ReturnRequest));
        setNotificationsHasMore(snapshot.size > 50); setNotificationLoading(false);
      }, () => { setNotificationLoading(false); });
    };
    start(); document.addEventListener("visibilitychange", start);
    return () => { stop?.(); document.removeEventListener("visibilitychange", start); };
  }, [canNotify, firebaseUser, notificationsActive]);

  const loadMore = useCallback(() => { pager.current?.loadMore(); }, []);

  const createAttempts = useRef(createReturnRequestAttemptTracker());
  const addReturnRequest = useCallback(
    async (data: {
      tipo: "devolucao" | "bonificacao";
      insumoId: string;
      lote: string;
      quantidade: number;
      motivo: string;
    }) => {
      if (!firebaseUser) return;

      const normalized = JSON.stringify(data);
      const key = createAttempts.current.start(firebaseUser.uid, normalized);
      try {
        const payload = await createReturnRequest(firebaseUser, data, key);
        setRequests((current) => upsertReturnRequestInList(current, payload.request));
        createAttempts.current.finish(firebaseUser.uid, normalized, key, true);
      } catch (error) {
        createAttempts.current.finish(firebaseUser.uid, normalized, key, false);
        throw error;
      }
    },
    [firebaseUser]
  );

  const updateReturnRequest = useCallback(
    async (requestId: string, payload: Partial<ReturnRequest>) => {
      if (!firebaseUser) return;

      const response = await updateReturnRequestRequest(
        firebaseUser,
        requestId,
        payload
      );
      setRequests((current) =>
        current.map((request) =>
          request.id === requestId ? response.request : request
        )
      );
    },
    [firebaseUser]
  );

  const deleteReturnRequest = useCallback(
    async (requestId: string) => {
      if (!firebaseUser) return;

      await deleteReturnRequestRequest(firebaseUser, requestId);
      setRequests((current) =>
        current.filter((request) => request.id !== requestId)
      );
    },
    [firebaseUser]
  );

  const value: ReturnRequestContextType = useMemo(
    () => ({
      dataDemand, notificationsDemand, notificationRequests, notificationLoading, notificationsHasMore,
      hasMore, loadMore, error,
      requests,
      loading,
      addReturnRequest,
      updateReturnRequest,
      deleteReturnRequest,
    }),
    [dataDemand, notificationsDemand, notificationRequests, notificationLoading, notificationsHasMore,
      hasMore, loadMore, error, requests, loading, addReturnRequest, updateReturnRequest, deleteReturnRequest]
  );

  return (
    <ReturnRequestContext.Provider value={value}>
      {children}
    </ReturnRequestContext.Provider>
  );
}
