import { z } from 'zod';
import type { AssetHistoryRow } from './history-pagination';

export const HISTORY_TARGETS = {
  movement: { collection: 'assetMovements', assetField: 'assetId' },
  custody: { collection: 'assetCustodyTransfers', assetField: 'assetId' },
  audit: { collection: 'assetAudits', assetField: 'assetId' },
  maintenance: { collection: 'assetMaintenanceOccurrences', assetField: 'assetId' },
  document: { collection: 'generatedDocuments', assetField: 'sourceAssetId' },
} as const;
export const historySourceSchema = z.enum(['movement', 'custody', 'audit', 'maintenance', 'document']);
export const historyIdSchema = z.string().min(1).max(180).regex(/^[A-Za-z0-9_-]+$/);
export const correctionTargetSchema = z.object({ source: historySourceSchema, id: historyIdSchema }).strict();
export const historyCorrectionInputSchema = z.object({
  target: correctionTargetSchema,
  correction: z.string().trim().min(3, 'Descreva a informação corrigida.').max(2000),
  reason: z.string().trim().min(3, 'Informe o motivo da retificação.').max(2000),
  idempotencyKey: z.string().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/),
}).strict();

const civilDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Informe uma data válida.');
export const historyFiltersSchema = z.object({
  q: z.string().trim().max(120).default(''),
  from: civilDate.optional(),
  to: civilDate.optional(),
}).refine(value => !value.from || !value.to || value.from <= value.to, 'A data final deve ser igual ou posterior à inicial.');
export type HistoryFilters = z.infer<typeof historyFiltersSchema>;

export function historyPeriodBounds(filters: HistoryFilters) {
  // Meia-noite operacional em Belém (UTC-03). O limite final é exclusivo.
  const start = filters.from ? `${filters.from}T03:00:00.000Z` : undefined;
  const end = filters.to ? new Date(new Date(`${filters.to}T03:00:00.000Z`).getTime() + 86_400_000).toISOString() : undefined;
  return { start, end };
}

export const historyText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
export const normalizeHistorySearch = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();

export function provenDurationDays(since: unknown, until: unknown, sourceEventId: unknown, legacy = false) {
  if (legacy || typeof sourceEventId !== 'string' || !sourceEventId || /^(legacy:|migration:)/.test(sourceEventId)) return null;
  if (typeof since !== 'string' || typeof until !== 'string') return null;
  const start = Date.parse(since), end = Date.parse(until);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.floor((end - start) / 86_400_000) : null;
}

export function projectHistoryLifecycle(source: string, data: Record<string, unknown>): AssetHistoryRow['lifecycle'] {
  const isCustody = source === 'custody' || source === 'movement' && data.type === 'TRANSFERENCIA_POSSE';
  if (!isCustody && !(source === 'movement' && data.type === 'MOVIMENTACAO')) return undefined;
  const from = record(isCustody ? data.fromHolder ?? data.custodyFrom : data.locationFrom);
  const to = record(isCustody ? data.toHolder ?? data.custodyTo : data.locationTo);
  const effectiveAt = historyText(source === 'custody' ? data.effectiveAt : data.occurredAt);
  return {
    kind: isCustody ? 'custody' : 'location',
    fromLabel: historyText(isCustody ? from.holderNameSnapshot : from.nameSnapshot ?? data.fromKioskName),
    toLabel: historyText(isCustody ? to.holderNameSnapshot : to.nameSnapshot ?? data.toKioskName),
    effectiveAt,
    recordedAt: historyText(data.createdAt),
    actorLabel: historyText(record(data.actor).nameSnapshot ?? data.username),
    performedByLabel: historyText(record(data.performedBy).nameSnapshot),
    previousDurationDays: provenDurationDays(from.since, effectiveAt, from.sourceEventId, from.legacyImported === true),
  };
}

export function historyMatchesSearch(item: AssetHistoryRow, q: string, data?: Record<string, unknown>) {
  const terms = normalizeHistorySearch(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const value = normalizeHistorySearch([
    item.description, item.lifecycle?.fromLabel, item.lifecycle?.toLabel,
    item.lifecycle?.actorLabel, item.lifecycle?.performedByLabel,
    ...['actor', 'performedBy', 'assignee', 'createdBy', 'auditor'].map(key => historyText(record(data?.[key]).nameSnapshot)),
  ].filter(Boolean).join(' '));
  return terms.every(term => value.includes(term));
}

export function historyDay(at: string) {
  const date = new Date(at);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Belem' }).format(date) : 'unknown';
}
