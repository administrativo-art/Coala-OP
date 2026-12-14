
"use client";

import { useDataDemand } from '@/hooks/use-data-demand';
import { type DataDemand } from '@/lib/data-demand';
import { subscribePagedCollection } from '@/lib/paged-firestore.client';
import { observeDemandedData, reportReadDenied, type DemandedDataState } from '@/lib/demanded-data-load';

import React, { createContext, useState, useEffect, useCallback, useMemo } from 'react';
import { type ConsumptionReport } from '@/types';
import { useAuth } from '@/hooks/use-auth';
import { db } from '@/lib/firebase';
import { collection, addDoc, deleteDoc, doc, query, getDocs, where } from 'firebase/firestore';

export interface ConsumptionAnalysisContextType {
  dataDemand: DataDemand;
  history: ConsumptionReport[];
  loading: boolean;
  error: string | null;
  addReport: (report: Omit<ConsumptionReport, 'id'>) => Promise<string | null>;
  deleteReport: (reportId: string) => Promise<void>;
}

export const ConsumptionAnalysisContext = createContext<ConsumptionAnalysisContextType | undefined>(undefined);

export function ConsumptionAnalysisProvider({ children }: { children: React.ReactNode }) {
  const { demand: dataDemand, active: dataActive } = useDataDemand();
  const { firebaseUser, permissions, isDefaultAdmin } = useAuth();
  const canRead = isDefaultAdmin || permissions.stock.analysis.consumption === true;
  const [state, setState] = useState<DemandedDataState<ConsumptionReport[]>>({ status: 'idle', data: [], error: null });
  const history = state.data;

  useEffect(() => {
    return observeDemandedData<ConsumptionReport[]>({
      enabled: dataActive && !!firebaseUser, canRead, empty: [], change: setState,
      subscribe(next, fail) {
        return subscribePagedCollection(query(collection(db, "consumptionReports")), (snapshot) => {
          const rows = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ConsumptionReport));
          next(rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
        }, fail);
      },
    });
  }, [dataActive, firebaseUser, canRead]);
  
  const addReport = useCallback(async (report: Omit<ConsumptionReport, 'id'>) => {
    try {
      const docRef = await addDoc(collection(db, "consumptionReports"), report);
      return docRef.id;
    } catch (error) {
      console.error("Error adding consumption report:", error);
      return null;
    }
  }, []);

  const deleteReport = useCallback(async (reportId: string) => {
    try {
        // 1. Deleta o relatório de consumo
        await deleteDoc(doc(db, "consumptionReports", reportId));

        // 2. Busca e deleta o salesReport vinculado, se existir
        const salesQuery = query(
          collection(db, "salesReports"),
          where("consumptionReportId", "==", reportId)
        );
        const salesSnap = await getDocs(salesQuery);
        
        if (!salesSnap.empty) {
            await Promise.all(salesSnap.docs.map(d => deleteDoc(d.ref)));
        }
    } catch(error) {
        console.error("Error deleting consumption report and linked sales report:", error);
        throw error;
    }
  }, []);
  
  const value: ConsumptionAnalysisContextType = useMemo(() => ({
      dataDemand,
      history,
      loading: dataActive && !!firebaseUser && canRead && (state.status === 'idle' || state.status === 'loading'),
      error: dataActive && firebaseUser && !canRead ? reportReadDenied : state.error,
      addReport,
      deleteReport
  }), [dataDemand, dataActive, firebaseUser, canRead, state, history, addReport, deleteReport]);

  return <ConsumptionAnalysisContext.Provider value={value}>{children}</ConsumptionAnalysisContext.Provider>;
}
