import { z } from 'zod';
import type { StockAuditItem } from '@/types';

const value = z.number().finite().min(0).max(1_000_000_000_000);
const measuredRow = z.object({
  id: z.string().min(1).max(100), reason: z.string().min(1).max(100),
  valueInCountUnit: value, notes: z.string().max(1000).optional(),
}).strict();

/** Deliberately different from the canonical session DTO returned by GET/listeners. */
export const stockCountMeasuredItemsSchema = z.array(z.object({
  lotId: z.string().min(1).max(170),
  counted: z.object({
    finalValueInCountUnit: value,
    exits: z.array(measuredRow).max(100), entries: z.array(measuredRow).max(100),
  }).strict(),
}).strict()).min(1).max(1500);

export const stockCountWebUpdateSchema = z.object({
  quantityContractVersion: z.literal(2),
  measuredItems: stockCountMeasuredItemsSchema,
  status: z.enum(['pending_review', 'completed']).optional(),
}).strict();

export type StockCountMeasuredItemInput = z.infer<typeof stockCountMeasuredItemsSchema>[number];
export type StockCountWebUpdate = z.infer<typeof stockCountWebUpdateSchema>;

/** Caller first converts canonical values for display, or uses values typed in that measure. */
export function measuredInputFromDisplay(item: Pick<StockAuditItem, 'lotId' | 'finalQuantity' | 'divergences' | 'adjustments'>): StockCountMeasuredItemInput {
  const rows = (values: StockAuditItem['divergences'] | StockAuditItem['adjustments']) => values
    .filter(row => row.quantity !== undefined)
    .map(row => ({ id: row.id, reason: row.reason, valueInCountUnit: row.quantity!, ...(row.notes === undefined ? {} : { notes: row.notes }) }));
  return { lotId: item.lotId, counted: { finalValueInCountUnit: item.finalQuantity, exits: rows(item.divergences), entries: rows(item.adjustments) } };
}
