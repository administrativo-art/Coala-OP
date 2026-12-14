import type { BaseProduct, Product, StockAuditItem, StockAuditSession, StockCountMeasurement } from '@/types';
import { convertValue, normalizeMeasurementUnit, units } from '@/lib/conversion';
import { stockCountMeasuredItemsSchema } from './input-contract';

export const STOCK_COUNT_CONTRACT_VERSION = 2 as const;
export const STOCK_COUNT_LEGACY_MESSAGE = 'Esta contagem antiga não registra a medida de forma segura. Revise-a e reinicie explicitamente; os dados anteriores serão preservados e não serão aplicados ao estoque.';
export const STOCK_COUNT_MAX_LOTS = 1500;
export const STOCK_COUNT_EPSILON = 0.000000001;

export class StockCountContractError extends Error {
  constructor(message: string, public code = 400) { super(message); }
}

const publicStockCountMessages = {
  start: {
    400: 'Não foi possível iniciar a contagem. Confira a unidade, os lotes disponíveis, o limite de 1.500 lotes e o cadastro das medidas dos insumos.',
    403: 'A unidade ou contagem anterior está fora do escopo da sua conta.',
    404: 'Unidade ou contagem não encontrada. Atualize a tela e confira a seleção.',
    409: 'Revise suas contagens abertas e o histórico. Somente uma contagem antiga aberta pode ser reiniciada explicitamente.',
    500: 'Não foi possível iniciar a contagem. Atualize a tela e confira seu estado antes de tentar novamente.',
  },
  cancel: {
    400: 'Dados da contagem inválidos. Atualize a tela e confira a sessão antes de cancelar.',
    403: 'Somente a pessoa que iniciou a contagem pode cancelá-la, dentro do escopo da sua unidade.',
    404: 'Contagem não encontrada. Atualize a tela e confira seu estado.',
    409: 'Somente uma contagem aberta pode ser cancelada; o histórico concluído ou substituído será preservado.',
    500: 'Não foi possível cancelar a contagem. Atualize a tela e confira seu estado antes de tentar novamente.',
  },
} as const;

/** Public boundary: only known domain statuses select fixed messages; never echo a thrown message or cause. */
export function stockCountPublicError(failure: unknown, operation: 'start' | 'cancel') {
  const status = failure instanceof StockCountContractError
    && (failure.code === 400 || failure.code === 403 || failure.code === 404 || failure.code === 409) ? failure.code : 500;
  return { status, message: publicStockCountMessages[operation][status] };
}

const exitReasons = new Set(['SAIDA_CONSUMO', 'SAIDA_DESCARTE_VENCIMENTO', 'SAIDA_DESCARTE_AVARIA', 'SAIDA_DESCARTE_PERDA', 'SAIDA_DESCARTE_OUTROS', 'SAIDA_CORRECAO', 'Divergência na contagem do turno - decréscimo']);

export function countNumber(value: unknown, label = 'Quantidade') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000_000_000) {
    throw new StockCountContractError(`${label} deve ser um número finito maior ou igual a zero.`);
  }
  return value;
}

export function roundCount(value: number) {
  if (!Number.isFinite(value)) throw new StockCountContractError('Resultado de contagem inválido.');
  return Number(value.toFixed(9));
}

function factorOf(measurement: StockCountMeasurement) {
  if (!measurement || measurement.version !== 2 || !['package', 'base', 'content'].includes(measurement.mode)
    || !measurement.unit?.trim() || !Number.isFinite(measurement.factor) || measurement.factor <= 0) {
    throw new StockCountContractError('A medida fixada na contagem é inválida. Revise a sessão.', 409);
  }
  return measurement.factor;
}

export function packagesToCount(value: number, measurement: StockCountMeasurement) {
  return roundCount(countNumber(value) * factorOf(measurement));
}

export function countToPackages(value: number, measurement: StockCountMeasurement) {
  const quantity = countNumber(value) / factorOf(measurement);
  const rounded = roundCount(quantity);
  if (quantity > 0 && rounded === 0) throw new StockCountContractError('A quantidade informada excede a precisão de embalagens da contagem.');
  return rounded;
}

export function stockCountMeasurement(product: Product, base?: BaseProduct): StockCountMeasurement {
  const mode = product.defaultCountingUnit ?? 'package';
  if (!['package', 'base', 'content'].includes(mode)) throw new StockCountContractError('Forma de contagem inválida no cadastro do produto.');
  if (!units[product.category]) throw new StockCountContractError('Categoria do produto inválida para contagem.');
  const common = { version: 2 as const, productId: product.id, mode, category: product.category,
    ...(product.baseProductId ? { baseProductId: product.baseProductId } : {}),
    ...(typeof product.unit === 'string' && product.unit.trim() ? { contentUnit: product.unit.trim() } : {}),
    ...(Number.isFinite(product.packageSize) && product.packageSize > 0 ? { packageSize: product.packageSize } : {}) };
  if (mode === 'package') {
    if (!product.packageType?.trim()) throw new StockCountContractError('O produto precisa de embalagem definida para contar.');
    return { ...common, unit: product.packageType.trim(), factor: 1 };
  }
  if (!Number.isFinite(product.packageSize) || product.packageSize <= 0 || !product.unit?.trim()) {
    throw new StockCountContractError('Conteúdo e unidade válidos por embalagem são obrigatórios para esta contagem.');
  }
  const categoryUnits = units[product.category];
  const known = (unit: string) => categoryUnits && Object.keys(categoryUnits).some(key => key.toLowerCase() === normalizeMeasurementUnit(unit).toLowerCase());
  if (!known(product.unit)) throw new StockCountContractError('A unidade do conteúdo é incompatível com a categoria do produto.');
  if (mode === 'content') return { ...common, unit: product.unit.trim(), factor: product.packageSize };
  if (!base || base.id !== product.baseProductId || base.category !== product.category || !base.unit?.trim() || !known(base.unit)) {
    throw new StockCountContractError('Base e unidade compatíveis são obrigatórios para contar na unidade do base.');
  }
  const factor = convertValue(product.packageSize, product.unit, base.unit, product.category);
  if (!Number.isFinite(factor) || factor <= 0) throw new StockCountContractError('Conversão por embalagem inválida.');
  return { ...common, unit: base.unit.trim(), baseUnit: base.unit.trim(), factor };
}

export function isStockCountV2(session: Pick<StockAuditSession, 'items' | 'quantityContractVersion'>) {
  return session.quantityContractVersion === 2 && session.items.every(item => item.measurement?.version === 2 && Array.isArray(item.physicalLots));
}

export function assertStockCountV2(session: Pick<StockAuditSession, 'items' | 'quantityContractVersion'>) {
  if (!isStockCountV2(session)) throw new StockCountContractError(STOCK_COUNT_LEGACY_MESSAGE, 409);
  if (session.items.length > STOCK_COUNT_MAX_LOTS) throw new StockCountContractError('Contagem acima do limite de lotes.');
  const physicalIds = new Set<string>();
  for (const item of session.items) {
    const measurement = item.measurement!;
    factorOf(measurement);
    if (measurement.productId !== item.productId || measurement.unit !== item.displayUnit || (measurement.mode === 'package' && measurement.factor !== 1)) {
      throw new StockCountContractError('Snapshot da contagem incompatível com o item.', 409);
    }
    if (measurement.mode === 'content' && (measurement.packageSize !== measurement.factor || measurement.contentUnit !== measurement.unit)) throw new StockCountContractError('Snapshot de conteúdo inconsistente.', 409);
    if (measurement.mode === 'base') {
      if (!measurement.packageSize || !measurement.contentUnit || !measurement.baseUnit || measurement.unit !== measurement.baseUnit || !units[measurement.category]) throw new StockCountContractError('Snapshot do base incompleto.', 409);
      const frozenFactor = convertValue(measurement.packageSize, measurement.contentUnit, measurement.baseUnit, measurement.category);
      if (!Number.isFinite(frozenFactor) || Math.abs(frozenFactor - measurement.factor) > STOCK_COUNT_EPSILON) throw new StockCountContractError('Snapshot de conversão inconsistente.', 409);
    }
    let baseline = 0;
    if (!item.physicalLots?.length || !item.physicalLots.some(lot => lot.lotId === item.lotId)) throw new StockCountContractError('Referências físicas da contagem ausentes.', 409);
    for (const lot of item.physicalLots) {
      if (!lot.lotId || physicalIds.has(lot.lotId)) throw new StockCountContractError('Lote físico duplicado na contagem.', 409);
      physicalIds.add(lot.lotId);
      baseline += countNumber(lot.systemQuantity);
    }
    if (physicalIds.size > STOCK_COUNT_MAX_LOTS || Math.abs(roundCount(baseline) - countNumber(item.systemQuantity)) > STOCK_COUNT_EPSILON) {
      throw new StockCountContractError('Saldo inicial e lotes físicos da contagem divergem.', 409);
    }
  }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${key}:${stable(item)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'undefined';
}

/** HTTP input is in the displayed counting unit; only trusted server adapters may pass packages. */
export function normalizeStockCountItems(session: StockAuditSession, proposedValue: unknown, basis: 'counting' | 'packages' = 'counting'): StockAuditItem[] {
  assertStockCountV2(session);
  if (basis === 'counting') {
    const parsed = stockCountMeasuredItemsSchema.safeParse(proposedValue);
    if (!parsed.success) throw new StockCountContractError('Envie a medição explícita em measuredItems/counted; os itens canônicos da sessão não são uma entrada de contagem.', 409);
    proposedValue = parsed.data.map(item => ({ lotId: item.lotId, finalQuantity: item.counted.finalValueInCountUnit,
      divergences: item.counted.exits.map(({ valueInCountUnit, ...row }) => ({ ...row, quantity: valueInCountUnit })),
      adjustments: item.counted.entries.map(({ valueInCountUnit, ...row }) => ({ ...row, quantity: valueInCountUnit })) }));
  }
  if (!Array.isArray(proposedValue) || proposedValue.length !== session.items.length) throw new StockCountContractError('Informe exatamente os itens da sessão iniciada.');
  const byId = new Map<string, Record<string, unknown>>();
  const allowed = new Set(['productId', 'productName', 'lotId', 'lotNumber', 'expiryDate', 'systemQuantity', 'displayUnit', 'finalQuantity', 'measurement', 'physicalLots', 'countingEvidence', 'adjustment', 'divergences', 'adjustments', 'countedQuantity']);
  for (const raw of proposedValue) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new StockCountContractError('Item de contagem inválido.');
    const item = raw as Record<string, unknown>;
    if (typeof item.lotId !== 'string' || byId.has(item.lotId) || Object.keys(item).some(key => !allowed.has(key))) throw new StockCountContractError('Lote duplicado ou campo de contagem não permitido.');
    byId.set(item.lotId, item);
  }
  return session.items.map(existing => {
    const proposed = byId.get(existing.lotId);
    if (!proposed) throw new StockCountContractError('Lote não pertence à sessão iniciada.');
    for (const key of ['productId', 'productName', 'lotNumber', 'expiryDate', 'systemQuantity', 'displayUnit', 'measurement', 'physicalLots'] as const) {
      if (Object.hasOwn(proposed, key) && stable(proposed[key]) !== stable(existing[key])) throw new StockCountContractError(`O campo protegido ${key} não pode ser alterado.`, 409);
    }
    const measurement = existing.measurement!;
    const canonical = (value: unknown, label: string) => basis === 'counting' ? countToPackages(countNumber(value, label), measurement) : roundCount(countNumber(value, label));
    const display = (value: unknown) => basis === 'counting' ? countNumber(value) : packagesToCount(countNumber(value), measurement);
    const rows = (value: unknown, incoming: boolean) => {
      if (!Array.isArray(value) || value.length > 100) throw new StockCountContractError('Justificativas de contagem inválidas.');
      const ids = new Set<string>();
      return value.flatMap((raw, index) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new StockCountContractError('Justificativa inválida.');
        const row = raw as Record<string, unknown>;
        if (row.quantity === undefined || row.quantity === null || row.quantity === '') return [];
        if (Object.keys(row).some(key => !['id', 'reason', 'quantity', 'notes'].includes(key))) throw new StockCountContractError('Campo de justificativa não permitido.');
        const reason = String(row.reason ?? '');
        if (incoming ? reason !== 'ENTRADA_CORRECAO' : !exitReasons.has(reason)) throw new StockCountContractError('Motivo de contagem inválido.');
        const id = typeof row.id === 'string' && row.id.length <= 100 ? row.id : `${incoming ? 'adj' : 'div'}-${index}`;
        if (ids.has(id)) throw new StockCountContractError('Justificativa duplicada.');
        ids.add(id);
        const notes = typeof row.notes === 'string' ? row.notes.trim() : '';
        if (notes.length > 1000 || (reason === 'SAIDA_DESCARTE_OUTROS' && notes.length < 3)) throw new StockCountContractError('Descreva o motivo da saída ou reduza as observações.');
        return [{ id, reason, quantity: canonical(row.quantity, 'Quantidade da justificativa'), notes, counted: display(row.quantity) }];
      });
    };
    const exits = rows(proposed.divergences ?? [], false);
    const entries = rows(proposed.adjustments ?? [], true);
    const finalQuantity = canonical(proposed.finalQuantity, 'Quantidade final');
    const detailed = roundCount(entries.reduce((sum, row) => sum + row.quantity, 0) - exits.reduce((sum, row) => sum + row.quantity, 0));
    if ((entries.length || exits.length) && roundCount(finalQuantity - existing.systemQuantity) !== detailed) throw new StockCountContractError('As justificativas não correspondem à quantidade final.');
    return { ...existing, finalQuantity,
      divergences: exits.map(({ counted: _counted, ...row }) => ({ ...row, reason: row.reason as StockAuditItem['divergences'][number]['reason'] })),
      adjustments: entries.map(({ counted: _counted, ...row }) => ({ ...row, reason: 'ENTRADA_CORRECAO' as const })),
      countingEvidence: { unit: measurement.unit, mode: measurement.mode, finalQuantity: display(proposed.finalQuantity),
        divergences: exits.map(row => ({ id: row.id, quantity: row.counted })), adjustments: entries.map(row => ({ id: row.id, quantity: row.counted })) },
    };
  });
}

export function stockCountItemForDisplay(item: StockAuditItem): StockAuditItem {
  if (!item.measurement) return { ...item, displayUnit: 'unidade não comprovada' };
  return { ...item, systemQuantity: packagesToCount(item.systemQuantity, item.measurement), finalQuantity: packagesToCount(item.finalQuantity, item.measurement),
    divergences: item.divergences.map(row => ({ ...row, ...(row.quantity === undefined ? {} : { quantity: packagesToCount(row.quantity, item.measurement!) }) })),
    adjustments: item.adjustments.map(row => ({ ...row, ...(row.quantity === undefined ? {} : { quantity: packagesToCount(row.quantity, item.measurement!) }) })),
  };
}

/** New technical rule for indistinguishable physical documents; never changes their costs. */
export function allocateStockCountChange(quantity: number, incoming: boolean, lots: { lotId: string; quantity: number; reservedQuantity: number; baseline: number }[]) {
  let remaining = countNumber(quantity);
  const ordered = [...lots].sort((a, b) => a.lotId.localeCompare(b.lotId));
  let weights = ordered.map(lot => incoming ? lot.quantity : roundCount(lot.quantity - lot.reservedQuantity));
  if (weights.some(weight => !Number.isFinite(weight) || weight < 0)) throw new StockCountContractError('A reserva do lote supera o saldo disponível. Revise a reserva.', 409);
  if (incoming && weights.every(weight => weight === 0)) weights = ordered.map(lot => lot.baseline);
  let remainingWeight = roundCount(weights.reduce((sum, value) => sum + value, 0));
  if ((!incoming && remaining > remainingWeight) || (remaining > 0 && remainingWeight <= 0)) {
    throw new StockCountContractError('O ajuste reduziria o saldo abaixo da reserva dos lotes. Revise a contagem ou a reserva.', 409);
  }
  const parts: { lotId: string; quantity: number }[] = [];
  ordered.forEach((lot, index) => {
    const weight = weights[index];
    if (remaining <= 0 || weight <= 0 || remainingWeight <= 0) return;
    const part = roundCount(Math.min(remaining, incoming ? Number.MAX_SAFE_INTEGER : weight,
      remainingWeight === weight ? remaining : remaining * weight / remainingWeight));
    if (part > 0) parts.push({ lotId: lot.lotId, quantity: part });
    remaining = roundCount(remaining - part);
    remainingWeight = roundCount(remainingWeight - weight);
  });
  if (remaining !== 0) throw new StockCountContractError('Não foi possível distribuir o ajuste entre os lotes físicos.', 409);
  return parts;
}
