
"use client";

import { useDataConsumer } from '@/hooks/use-data-demand';
import { useContext } from 'react';
import { BaseProductsContext, type BaseProductsContextType } from '@/components/base-products-provider';

export const useBaseProducts = (options: { enabled?: boolean } = {}): BaseProductsContextType => {
  const context = useContext(BaseProductsContext);
  if (context === undefined) {
    throw new Error('useBaseProducts must be used within a BaseProductsProvider');
  }
  useDataConsumer(context!.dataDemand, options.enabled !== false);
  return context;
};
