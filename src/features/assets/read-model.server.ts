import "server-only";

import { FieldPath } from "firebase-admin/firestore";
import { PDFDocument, StandardFonts } from "pdf-lib";

import { dbAdmin } from "@/lib/firebase-admin";
import { AppError } from "@/lib/observability/app-error";
import {
  historyDocumentId, isGroupedMaintenanceChild, linkedMaintenanceId, projectHistoryMaintenance,
  type HistoryScope, type MaintenanceHistoryRecord,
} from "./history-maintenance";
import { mergeHistoryPages, type AssetCollectionCursor, type AssetHistoryRow } from "./history-pagination";
import { correctionTargetSchema, historyFiltersSchema, historyMatchesSearch, historyPeriodBounds, normalizeHistorySearch, projectHistoryLifecycle, type HistoryFilters } from './history-details';
import { listHistoryCorrections } from './history-corrections.server';
import { formatMaintenanceDate } from './maintenance-ui';

type CollectionCursor = AssetCollectionCursor;
type HistoryCursor = { version: 2; filterKey: string; sources: Record<string, CollectionCursor> };

function encodeCursor(value: unknown) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeCursor<T>(value: string | null, validate: (candidate: unknown) => candidate is T): T | null {
  if (!value) return null;
  try {
    const candidate: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (validate(candidate)) return candidate;
  } catch {
    // A mensagem pública não expõe detalhes do parser nem o cursor recebido.
  }
  throw new AppError({ code: "ASSET_CURSOR_INVALID", kind: "VALIDATION", safeMessage: "Cursor de paginação inválido." });
}

function isCollectionCursor(candidate: unknown): candidate is CollectionCursor {
  if (!candidate || typeof candidate !== "object") return false;
  const value = candidate as Record<string, unknown>;
  return typeof value.at === "string" && value.at.length > 0 && typeof value.id === "string" && value.id.length > 0;
}

function isHistoryCursor(candidate: unknown): candidate is HistoryCursor {
  if (!candidate || typeof candidate !== "object") return false;
  const value = candidate as Record<string, unknown>;
  if (value.version !== 2 || typeof value.filterKey !== 'string' || !value.sources || typeof value.sources !== "object") return false;
  return Object.values(value.sources as Record<string, unknown>).every(isCollectionCursor);
}

export const boundedLimit = (value: string | null, fallback = 25) => Math.min(Math.max(Number(value) || fallback, 1), 100);

export async function listAssetCollection(collection: string, assetId: string, limit: number, cursor: string | null, dateField = "createdAt") {
  const decoded = decodeCursor(cursor, isCollectionCursor);
  let query: FirebaseFirestore.Query = dbAdmin.collection(collection)
    .where("assetId", "==", assetId)
    .orderBy(dateField, "desc")
    .orderBy(FieldPath.documentId(), "desc");
  if (decoded) query = query.startAfter(decoded.at, decoded.id);
  const snapshot = await query.limit(limit + 1).get();
  const page = snapshot.docs.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map((document) => ({ id: document.id, ...document.data() })),
    nextCursor: snapshot.size > limit && last
      ? encodeCursor({ at: String(last.get(dateField) ?? ""), id: last.id } satisfies CollectionCursor)
      : null,
  };
}

export function historyCsv(items: AssetHistoryRow[]) {
  const clean = (value: unknown) => {
    const text = String(value ?? '').replace(/"/g, '""').replace(/[\r\n]+/g, " ");
    return `"${/^[=+\-@]/.test(text.trimStart()) ? "'" : ''}${text}"`;
  };
  return ['data,tipo,origem,descricao,de,para,data_efetiva,registrado_em,registrado_por,realizado_por,retificacoes,mais_retificacoes', ...items.map(item => [
    item.at, item.type, item.source, item.description, item.lifecycle?.fromLabel, item.lifecycle?.toLabel,
    item.lifecycle?.effectiveAt, item.lifecycle?.recordedAt, item.lifecycle?.actorLabel, item.lifecycle?.performedByLabel,
    item.corrections?.items.map(c => `${c.createdAt} | ${c.actorLabel} | ${c.correction} | Motivo: ${c.reason}`).join(' / '),
    item.corrections?.nextCursor ? 'Sim; consulte as retificações anteriores no sistema' : 'Não',
  ].map(clean).join(','))].join('\r\n');
}

export async function historyPdf(items: AssetHistoryRow[]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595, 842]);
  let y = 780;
  const draw = (value: string, heading = false) => {
    if (heading && y < 145) { page = pdf.addPage([595, 842]); y = 790; }
    const text = value.replace(/[^\x20-\x7EÀ-ÿ]/g, ' ');
    const face = heading ? bold : font;
    const size = heading ? 10 : 9;
    let line = '';
    const flush = () => {
      if (y < 60) { page = pdf.addPage([595, 842]); y = 790; }
      page.drawText(line, { x: 45, y, size, font: face }); y -= 14; line = '';
    };
    for (const word of text.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (face.widthOfTextAtSize(candidate, size) <= 505) { line = candidate; continue; }
      if (line) flush();
      // Palavras sem espaços também respeitam a margem.
      for (const character of word) {
        if (face.widthOfTextAtSize(line + character, size) > 505) flush();
        line += character;
      }
    }
    if (line) flush();
  };
  page.drawText("HISTÓRICO PATRIMONIAL", { x: 45, y, size: 14, font: bold }); y -= 26;
  draw('Eventos por data do histórico; datas efetivas e retificações identificadas abaixo.'); y -= 8;
  for (const item of items) {
    if (y < 145) { page = pdf.addPage([595, 842]); y = 790; }
    const sourceLabels: Record<string, string> = { movement: 'Registro de auditoria', custody: 'Posse', maintenance: 'Manutenção', audit: 'Auditoria', document: 'Documento' };
    const title = item.lifecycle ? item.lifecycle.kind === 'location' ? 'Mudança de local' : 'Transferência de posse' : sourceLabels[item.source] || 'Registro patrimonial';
    draw(`${formatMaintenanceDate(item.at, true)} - ${title}`, true);
    if (item.lifecycle) {
      const info = item.lifecycle;
      draw(`${info.kind === 'location' ? 'Local' : 'Posse'}: ${info.fromLabel || 'Não informado'} -> ${info.toLabel || 'Não informado'}`);
      draw(`Movimentação: ${formatMaintenanceDate(info.effectiveAt, true)} | Registro: ${formatMaintenanceDate(info.recordedAt, true)}`);
      if (info.actorLabel) draw(`Registrado por: ${info.actorLabel}`);
      if (info.performedByLabel) draw(`Realizado por: ${info.performedByLabel}`);
    }
    if (item.description) draw(item.description);
    for (const correction of item.corrections?.items ?? []) {
      draw(`Retificação em ${formatMaintenanceDate(correction.createdAt, true)} por ${correction.actorLabel}`, true);
      draw(correction.correction); draw(`Motivo: ${correction.reason}`);
    }
    if (item.corrections?.nextCursor) draw('Existem retificações anteriores. Consulte a trilha completa no sistema.');
    y -= 12;
  }
  const pages = pdf.getPages();
  pages.forEach((sheet, index) => sheet.drawText(`${index + 1} / ${pages.length}`, { x: 520, y: 30, size: 8, font }));
  return Buffer.from(await pdf.save());
}

type HistorySource = { collection: string; date: string; kind: string; assetField?: string };
const historySources: HistorySource[] = [
  { collection: "assetMovements", date: "occurredAt", kind: "movement" },
  { collection: "assetCustodyTransfers", date: "createdAt", kind: "custody" },
  { collection: "assetAudits", date: "createdAt", kind: "audit" },
  { collection: "assetMaintenanceOccurrences", date: "createdAt", kind: "maintenance" },
  { collection: "generatedDocuments", date: "createdAt", kind: "document", assetField: "sourceAssetId" },
];

async function loadMissingHistoryRecords(
  collection: FirebaseFirestore.CollectionReference,
  ids: Iterable<string>,
  cache: Map<string, MaintenanceHistoryRecord | undefined>,
) {
  const missing = [...new Set(ids)].filter((id) => !cache.has(id));
  for (let index = 0; index < missing.length; index += 100) {
    const refs = missing.slice(index, index + 100).map((id) => collection.doc(id));
    for (const document of await dbAdmin.getAll(...refs)) cache.set(document.id, document.data());
  }
}

export async function consolidatedAssetHistory(
  scope: HistoryScope,
  options: { limit: number; cursor?: string | null; kind?: string | null; exportAll?: boolean; filters?: HistoryFilters },
) {
  const take = options.exportAll ? 500 : Math.trunc(options.limit);
  const filters = historyFiltersSchema.parse(options.filters ?? {});
  const filterKey = JSON.stringify([scope.workspaceId, scope.assetId, options.kind || 'all', normalizeHistorySearch(filters.q), filters.from ?? '', filters.to ?? '']);
  const { start, end } = historyPeriodBounds(filters);
  const prior = options.exportAll ? null : decodeCursor(options.cursor ?? null, isHistoryCursor);
  if (prior && prior.filterKey !== filterKey) throw new AppError({ code: 'ASSET_HISTORY_CURSOR_FILTER', kind: 'VALIDATION', safeMessage: 'Os filtros mudaram. Recarregue o histórico.' });
  const selected = historySources.filter((source) => !options.kind || options.kind === "all"
    || source.kind === options.kind || (options.kind === "lifecycle" && ["movement", "custody"].includes(source.kind)));
  const locationOnly = options.kind === "lifecycle" || options.kind === "movement";
  const includesMaintenance = selected.some((source) => source.kind === "maintenance");
  const pages = await Promise.all(selected.map(async (source) => {
    let query: FirebaseFirestore.Query = dbAdmin.collection(source.collection)
      .where(source.assetField ?? "assetId", "==", scope.assetId)
      .orderBy(source.date, "desc")
      .orderBy(FieldPath.documentId(), "desc");
    // A coleção também guarda auditoria cadastral e manutenção. Posse usa a
    // fonte canônica custody, sem repetir seu espelho TRANSFERENCIA_POSSE.
    if (source.kind === "movement" && locationOnly) query = query.where("type", "==", "MOVIMENTACAO");
    if (start) query = query.where(source.date, '>=', start);
    if (end) query = query.where(source.date, '<', end);
    const sourceCursor = prior?.sources[source.kind];
    if (sourceCursor) query = query.startAfter(sourceCursor.at, sourceCursor.id);
    const snapshot = await query.limit(take + 1).get();
    return {
      source,
      records: snapshot.docs.slice(0, take).map((document) => ({ id: document.id, data: document.data() })),
      hasMore: snapshot.size > take,
    };
  }));

  const roots = new Map<string, MaintenanceHistoryRecord | undefined>(
    pages.find(({ source }) => source.kind === "maintenance")?.records.map(({ id, data }) => [id, data]),
  );
  const documents = new Map<string, MaintenanceHistoryRecord | undefined>(
    pages.find(({ source }) => source.kind === "document")?.records.map(({ id, data }) => [id, data]),
  );
  if (includesMaintenance && !options.exportAll) {
    // Duas fontes de filhos, no máximo 2 * take raízes adicionais. A raiz pode estar em outra página.
    const linkedIds = pages.flatMap(({ source, records }) => records.flatMap(({ data }) => {
      if (data.workspaceId !== scope.workspaceId) return [];
      const id = linkedMaintenanceId(source.kind, data);
      return id ? [id] : [];
    }));
    await loadMissingHistoryRecords(dbAdmin.collection("assetMaintenanceOccurrences"), linkedIds, roots);
  }

  const merged = mergeHistoryPages(pages.map(({ source, records, hasMore }) => ({
    source: source.kind,
    hasMore,
    rows: records.map(({ id, data }) => {
      const rootId = includesMaintenance ? linkedMaintenanceId(source.kind, data) : null;
      const item: AssetHistoryRow = {
        id,
        at: String(data[source.date] ?? ""),
        type: String(data.type ?? source.kind),
        source: source.kind,
        description: String(data.notes ?? data.description ?? data.templateName ?? data.status ?? ""),
        lifecycle: projectHistoryLifecycle(source.kind, data),
        canCorrect: data.workspaceId === scope.workspaceId && (data.workspace_id == null || data.workspace_id === scope.workspaceId)
          && data[source.assetField ?? 'assetId'] === scope.assetId && correctionTargetSchema.safeParse({ source: source.kind, id }).success,
      };
      return { ...item, hidden: (data.workspaceId != null && data.workspaceId !== scope.workspaceId)
          || (data.workspace_id != null && data.workspace_id !== scope.workspaceId)
          || Boolean(rootId && isGroupedMaintenanceChild(scope, source.kind, id, data, roots.get(rootId)))
          || !historyMatchesSearch(item, filters.q, data),
      } satisfies AssetHistoryRow & { hidden: boolean };
    }),
  })), take, prior?.sources);

  const orderIds = merged.items.flatMap((item) => {
    if (item.source !== "maintenance") return [];
    const id = historyDocumentId(roots.get(item.id)?.orderDocumentId);
    return id ? [id] : [];
  });
  // Até take documentos de ordens das raízes visíveis, com reaproveitamento da consulta de documentos.
  await loadMissingHistoryRecords(dbAdmin.collection("generatedDocuments"), orderIds, documents);
  for (const item of merged.items) {
    const root = item.source === "maintenance" ? roots.get(item.id) : undefined;
    if (!root) continue;
    const orderId = historyDocumentId(root.orderDocumentId);
    item.maintenance = projectHistoryMaintenance(scope, item.id, root, orderId ? documents.get(orderId) : undefined);
  }
  await Promise.all(merged.items.map(async item => {
    if (!item.canCorrect) return;
    item.corrections = await listHistoryCorrections(scope, correctionTargetSchema.parse({ source: item.source, id: item.id }));
  }));

  return {
    items: merged.items,
    nextCursor: !options.exportAll && merged.hasMore
      ? encodeCursor({ version: 2, filterKey, sources: merged.sources } satisfies HistoryCursor)
      : null,
    truncated: options.exportAll && merged.hasMore,
  };
}
