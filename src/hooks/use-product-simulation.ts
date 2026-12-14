
"use client";

import { useDataConsumer } from '@/hooks/use-data-demand';
import { useContext } from 'react';
import { ProductSimulationContext, type ProductSimulationContextType } from '@/components/product-simulation-provider';

export const useProductSimulation = (options: { enabled?: boolean; history?: boolean } = {}): ProductSimulationContextType => {
  const context = useContext(ProductSimulationContext);
  if (context === undefined) {
    throw new Error('useProductSimulation must be used within a ProductSimulationProvider');
  }
  useDataConsumer(context!.dataDemand, options.enabled !== false);
  useDataConsumer(context!.historyDemand, options.history === true && options.enabled !== false);
  return options.history ? { ...context, loading: context.loading || context.historyLoading } : context;
};
