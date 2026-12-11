"use client";

import React, { createContext, useContext } from 'react';
import { useDataConsumer } from '@/hooks/use-data-demand';
import { type DataDemand } from '@/lib/data-demand';
import { type SalesReport } from '@/types';

export interface SalesReportContextType {
  dataDemand: DataDemand;
  salesReports: SalesReport[];
  loading: boolean;
  error: string | null;
  addSalesReport: (report: Omit<SalesReport, 'id'>) => Promise<string | null>;
  deleteSalesReport: (id: string) => Promise<void>;
}

export const SalesReportContext = createContext<SalesReportContextType | undefined>(undefined);

export const useSalesReports = (): SalesReportContextType => {
  const context = useContext(SalesReportContext);
  if (!context) throw new Error('useSalesReports must be used within a SalesReportProvider');
  useDataConsumer(context!.dataDemand);
  return context;
};
