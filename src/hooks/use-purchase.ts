
"use client";

import { useDataConsumer } from '@/hooks/use-data-demand';
import { useContext } from 'react';
import { PurchaseContext, type PurchaseContextType } from '@/components/purchase-provider';

export const usePurchase = (options: { enabled?: boolean } = {}): PurchaseContextType => {
  const context = useContext(PurchaseContext);
  if (context === undefined) {
    throw new Error('usePurchase must be used within a PurchaseProvider');
  }
  useDataConsumer(context!.dataDemand, options.enabled !== false);
  return context;
};
