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

/** O formulário (input type=number) entrega texto; aceita vírgula decimal e descarta vazio/inválido. */
export function parseCountQuantity(raw: unknown): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim().replace(',', '.');
  if (text === '') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Caller first converts canonical values for display, or uses values typed in that measure. */
export function measuredInputFromDisplay(item: Pick<StockAuditItem, 'lotId' | 'finalQuantity' | 'divergences' | 'adjustments'>): StockCountMeasuredItemInput {
  const rows = (values: StockAuditItem['divergences'] | StockAuditItem['adjustments']) => values.flatMap(row => {
    const quantity = parseCountQuantity(row.quantity);
    return quantity === undefined ? [] : [{ id: row.id, reason: row.reason, valueInCountUnit: quantity, ...(row.notes === undefined ? {} : { notes: row.notes }) }];
  });
  return { lotId: item.lotId, counted: { finalValueInCountUnit: item.finalQuantity, exits: rows(item.divergences), entries: rows(item.adjustments) } };
}

export type StockCountInputProblem = { lotId: string; message: string };

/** Confere, antes de enviar, o que o servidor recusaria, apontando o item. */
export function findStockCountInputProblems(items: Array<Pick<StockAuditItem, 'lotId' | 'productName' | 'lotNumber' | 'systemQuantity' | 'finalQuantity'>>): StockCountInputProblem[] {
  return items.flatMap(item => {
    if (Number.isFinite(item.finalQuantity) && item.finalQuantity >= 0) return [];
    const lot = item.lotNumber && item.lotNumber.trim() && item.lotNumber.trim() !== '-' ? ` (lote ${item.lotNumber.trim()})` : '';
    return [{ lotId: item.lotId, message: `${item.productName}${lot}: as saídas passam do saldo do sistema (${item.systemQuantity}). Reduza a saída ou registre uma entrada.` }];
  });
}

/** Mensagem para o operador: tela antiga só quando o envelope do contrato está errado; senão, o item e o campo. */
export function describeStockCountInputError(error: z.ZodError | undefined, body: unknown): string {
  const envelope = typeof body === 'object' && body !== null && (body as Record<string, unknown>).quantityContractVersion === 2 && Array.isArray((body as Record<string, unknown>).measuredItems);
  const issue = error?.issues.find(i => i.path[0] === 'measuredItems' && typeof i.path[1] === 'number' && i.path[2] === 'counted' && (i.path.length > 3 || i.code === 'unrecognized_keys'));
  if (envelope && issue) {
    const field = issue.path[3] === 'entries' ? 'entradas' : issue.path[3] === 'exits' ? 'saídas'
      : issue.path[3] === 'finalValueInCountUnit' ? 'quantidade final' : 'contagem';
    return `Contagem recusada no item ${Number(issue.path[1]) + 1} (campo ${field}). Revise a quantidade e os campos enviados e tente de novo.`;
  }
  return 'Atualize a tela e envie measuredItems com os valores na medida de contagem. O DTO de leitura e o payload antigo não são aceitos.';
}
