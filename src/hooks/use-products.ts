

"use client";

import { useContext, useCallback } from 'react';
import { ProductsContext, type ProductsContextType } from '@/components/products-provider';
import { type Product } from '@/types';
import { useDataConsumer } from '@/hooks/use-data-demand';

interface UseProductsHook extends ProductsContextType {
    getProductFullName: (product: Product | null | undefined) => string;
}

export const useProducts = (options: { enabled?: boolean } = {}): UseProductsHook => {
  const context = useContext(ProductsContext);
  if (context === undefined) {
    throw new Error('useProducts must be used within a ProductsProvider');
  }
  useDataConsumer(context!.dataDemand, options.enabled !== false);

  const getProductFullName = useCallback((product: Product | null | undefined) => {
    if (!product) return '';
    const brandPart = product.brand ? ` - ${product.brand}` : '';
    // Avoid showing "(1un)" for single items which is redundant
    const packagePart = (product.packageSize && product.unit) 
      ? ` (${product.packageSize}${product.unit})` 
      : '';
    return `${product.baseName}${brandPart}${packagePart}`;
  }, []);

  return { ...context, getProductFullName };
};




