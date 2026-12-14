import React from 'react';
import type { StockAuditItem } from '@/types';

/** Preserve the original numbers without repeating a legacy label that never proved their measure. */
export function LegacyCountRecords({ items }: { items: StockAuditItem[] }) {
  return <>{items.map(item => <p key={item.lotId}>{item.productName} · lote {item.lotNumber}:
    {' '}registro anterior {item.systemQuantity} → {item.finalQuantity} — unidade não comprovada.
    {' '}Esses valores não serão convertidos nem aplicados ao estoque.</p>)}</>;
}
