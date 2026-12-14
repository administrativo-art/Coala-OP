import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { StockAuditItem, StockAuditSession } from '../../src/types';
import { LegacyCountRecords } from '../../src/features/stock-count/legacy-count-records';
import { toMobileCountItem } from '../../src/features/stock-count/mobile-count';
import { buildStockCountTaskPatch } from '../../src/features/stock-count/lib/task-sync';

test('revisão de registro legado conserva números e não apresenta o rótulo L como medida comprovada', () => {
  const item = { lotId: 'synthetic', productName: 'Produto teste', lotNumber: 'TEST', systemQuantity: 8, finalQuantity: 8, displayUnit: 'L' } as StockAuditItem;
  const html = renderToStaticMarkup(React.createElement(LegacyCountRecords, { items: [item] }));
  assert.match(html, /registro anterior 8 → 8/);
  assert.match(html, /unidade não comprovada/);
  assert.match(html, /não serão convertidos nem aplicados/);
  assert.doesNotMatch(html, /8\s*(?:L|Bag)|\(L\)/);
  const mobile = toMobileCountItem(item);
  assert.equal(mobile.systemQuantity, 8);
  assert.equal(mobile.displayUnit, 'unidade não comprovada');
  const session = { items: [{ ...item, finalQuantity: 7 }], auditedBy: { userId: 'owner' }, kioskId: 'unit', kioskName: 'Teste', status: 'pending_review' } as StockAuditSession;
  const summary = buildStockCountTaskPatch(session, 'stock', 'count').description;
  assert.match(summary!, /sistema 8 → final 7 unidade não comprovada/);
  assert.doesNotMatch(summary!, /7\s*(?:L|Bag)/);
});
