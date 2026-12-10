"use client";

import { useDataDemand } from '@/hooks/use-data-demand';
import { type DataDemand } from '@/lib/data-demand';
import { subscribePagedCollection } from '@/lib/paged-firestore.client';
import { observeDemandedData, reportReadDenied, type DemandedDataState } from '@/lib/demanded-data-load';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { type SalesReport } from '@/types';
import { db } from '@/lib/firebase';
import { collection, addDoc, deleteDoc, doc, query } from 'firebase/firestore';
import { useAuth } from '@/hooks/use-auth';
import { SalesReportContext } from '@/contexts/sales-report-context';

export function SalesReportProvider({ children }: { children: React.ReactNode }) {
  const { demand: dataDemand, active: dataActive } = useDataDemand();
  const { firebaseUser, permissions, isDefaultAdmin } = useAuth();
  const canRead = isDefaultAdmin || permissions.stock.analysis.consumption === true;
  const [state, setState] = useState<DemandedDataState<SalesReport[]>>({ status: 'idle', data: [], error: null });
  const salesReports = state.data;

  useEffect(() => {
    return observeDemandedData<SalesReport[]>({
      enabled: dataActive && !!firebaseUser, canRead, empty: [], change: setState,
      subscribe(next, fail) {
        return subscribePagedCollection(query(collection(db, 'salesReports')), (snapshot) => {
          const rows = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as SalesReport));
          next(rows.sort((a, b) => b.year - a.year || b.month - a.month));
        }, fail);
      },
    });
  }, [dataActive, firebaseUser, canRead]);

  const addSalesReport = useCallback(async (report: Omit<SalesReport, 'id'>): Promise<string | null> => {
    try {
      const docRef = await addDoc(collection(db, 'salesReports'), report);
      return docRef.id;
    } catch (error) {
      console.error('Error adding sales report:', error);
      return null;
    }
  }, []);

  const deleteSalesReport = useCallback(async (id: string) => {
    try {
      await deleteDoc(doc(db, 'salesReports', id));
    } catch (error) {
      console.error('Error deleting sales report:', error);
    }
  }, []);

  const value = useMemo(() => ({
      dataDemand,
    salesReports,
    loading: dataActive && !!firebaseUser && canRead && (state.status === 'idle' || state.status === 'loading'),
    error: dataActive && firebaseUser && !canRead ? reportReadDenied : state.error,
    addSalesReport,
    deleteSalesReport,
  }), [dataDemand, dataActive, firebaseUser, canRead, state, salesReports, addSalesReport, deleteSalesReport]);

  return (
    <SalesReportContext.Provider value={value}>
      {children}
    </SalesReportContext.Provider>
  );
}
