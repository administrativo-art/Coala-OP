import { useDataConsumer } from '@/hooks/use-data-demand';
import { useContext } from 'react';
import { PurchaseOrderContext, type PurchaseOrderContextType } from '@/components/purchase-order-provider';

export const usePurchaseOrders = (options: { enabled?: boolean } = {}): PurchaseOrderContextType => {
  const ctx = useContext(PurchaseOrderContext);
  if (!ctx) throw new Error('usePurchaseOrders must be used within a PurchaseOrderProvider');
  useDataConsumer(ctx!.dataDemand, options.enabled !== false);
  return ctx;
};
