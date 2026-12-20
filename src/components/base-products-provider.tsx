

"use client";

import { useDataDemand } from '@/hooks/use-data-demand';
import { type DataDemand } from '@/lib/data-demand';
import { subscribePagedCollection } from '@/lib/paged-firestore.client';

import React, { createContext, useState, useEffect, useCallback, useMemo } from 'react';
import { type BaseProduct } from '@/types';
import { db } from '@/lib/firebase';
import { fetchClientBootstrap } from '@/lib/client-bootstrap';
import { collection, query } from 'firebase/firestore';
import { useAuth } from '@/hooks/use-auth';
import { normalizeMeasurementUnit } from '@/lib/conversion';

export interface BaseProductsContextType {
  dataDemand: DataDemand;
  baseProducts: BaseProduct[];
  loading: boolean;
  addBaseProduct: (product: Omit<BaseProduct, 'id'>) => Promise<void>;
  updateBaseProduct: (product: BaseProduct) => Promise<void>;
  updateMultipleBaseProducts: (products: BaseProduct[]) => Promise<void>;
  deleteBaseProduct: (productId: string) => Promise<void>;
  deleteMultipleBaseProducts: (productIds: string[]) => Promise<void>;
}

export const BaseProductsContext = createContext<BaseProductsContextType | undefined>(undefined);

export function BaseProductsProvider({ children }: { children: React.ReactNode }) {
  const { demand: dataDemand, active: dataActive } = useDataDemand();
  const { user, firebaseUser, loading: authLoading } = useAuth();
  const [baseProducts, setBaseProducts] = useState<BaseProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [dataReady, setDataReady] = useState(false);

  useEffect(() => {
    if (!dataActive) {
      setDataReady(false);
      setBaseProducts([]);
      setLoading(false);
      return;
    }

    if (authLoading) {
      setLoading(true);
      return;
    }

    if (!user) {
      setBaseProducts([]);
      setLoading(false);
      return;
    }

    let active = true;
    const applyBaseProducts = (productsData: BaseProduct[]) => {
      if (!active) return;
      setBaseProducts(productsData
        .map((product) => ({ ...product, unit: normalizeMeasurementUnit(product.unit) }))
        .sort((a,b) => (a.name || '').localeCompare(b.name || '')));
      setDataReady(true); setLoading(false);
    };

    const loadFallback = async () => {
      if (!firebaseUser) {
        if (active) setLoading(false);
        return;
      }

      try {
        const payload = await fetchClientBootstrap(firebaseUser, ["baseProducts"]);
        applyBaseProducts(payload.baseProducts ?? []);
      } catch (fallbackError) {
        console.error("[BaseProductsProvider] API fallback failed:", fallbackError);
        if (active) setLoading(false);
      }
    };

    setLoading(true);
    const q = query(collection(db, "baseProducts"));
    const unsubscribe = subscribePagedCollection(q, (querySnapshot) => {
        const productsData = querySnapshot.docs.map(doc => {
             return { 
                id: doc.id, 
                ...doc.data(),
             } as BaseProduct
        });
        applyBaseProducts(productsData);
    }, (error) => {
        console.error("Error fetching base products from Firestore: ", error);
        void loadFallback();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authLoading, firebaseUser, user, dataActive]);

  const addBaseProduct = useCallback(async (product: Omit<BaseProduct, 'id'>) => {
    if (!firebaseUser) throw new Error('Usuário não autenticado.');
    const token = await firebaseUser.getIdToken();
    const response = await fetch('/api/registry/base-products', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(product),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error((typeof payload?.error === 'string' ? payload.error : payload?.error?.message) || 'Falha ao adicionar produto base.');
    }
  }, [firebaseUser]);

  const updateBaseProduct = useCallback(async (product: BaseProduct) => {
    const { id, ...dataToUpdate } = product;
    if (!firebaseUser) throw new Error('Usuário não autenticado.');
    const token = await firebaseUser.getIdToken();
    const response = await fetch(`/api/registry/base-products/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(dataToUpdate),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error((typeof payload?.error === 'string' ? payload.error : payload?.error?.message) || 'Falha ao atualizar produto base.');
    }
  }, [firebaseUser]);
  
  const updateMultipleBaseProducts = useCallback(async (productsToUpdate: BaseProduct[]) => {
    await Promise.all(productsToUpdate.map((product) => updateBaseProduct(product)));
  }, [updateBaseProduct]);

  const deleteBaseProduct = useCallback(async (productId: string) => {
    if (!firebaseUser) throw new Error('Usuário não autenticado.');
    const token = await firebaseUser.getIdToken();
    const response = await fetch(`/api/registry/base-products/${productId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error((typeof payload?.error === 'string' ? payload.error : payload?.error?.message) || 'Falha ao excluir produto base.');
    }
  }, [firebaseUser]);

  const deleteMultipleBaseProducts = useCallback(async (productIds: string[]) => {
    await Promise.all(productIds.map((id) => deleteBaseProduct(id)));
  }, [deleteBaseProduct]);
  
  const value: BaseProductsContextType = useMemo(() => ({
      dataDemand,
    baseProducts,
    loading: loading || (dataActive && !dataReady),
    addBaseProduct,
    updateBaseProduct,
    updateMultipleBaseProducts,
    deleteBaseProduct,
    deleteMultipleBaseProducts,
  }), [dataDemand, dataActive, dataReady, baseProducts, loading, addBaseProduct, updateBaseProduct, updateMultipleBaseProducts, deleteBaseProduct, deleteMultipleBaseProducts]);

  return <BaseProductsContext.Provider value={value}>{children}</BaseProductsContext.Provider>;
}
