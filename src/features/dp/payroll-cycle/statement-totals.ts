/**
 * Classificação dos totais impressos. Sem dependências de servidor: a tela e a conferência usam a mesma regra.
 * Rótulo não reconhecido ou repetido não vira bruto, desconto nem líquido.
 */
const normalized = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export type StatementTotalKind = 'gross' | 'deductions' | 'net';

export function statementTotalKind(label: string): StatementTotalKind | null {
  const value = normalized(label);
  if (/^(total de )?(proventos|vencimentos|rendimentos|bruto)$/.test(value)) return 'gross';
  if (/^(total de )?(descontos|deducoes)$/.test(value)) return 'deductions';
  if (/^(total )?(liquido|a receber|valor liquido)$/.test(value)) return 'net';
  return null;
}

/** Só valores impressos, sem somar linhas: ausente, ilegível ou ambíguo fica `null`. */
export function printedTotals(totals: ReadonlyArray<{ label: string; amountCents: number | null }>): Record<StatementTotalKind, number | null> {
  const pick = (kind: StatementTotalKind) => {
    const found = totals.filter((total) => statementTotalKind(total.label) === kind);
    return found.length === 1 ? found[0].amountCents : null;
  };
  return { gross: pick('gross'), deductions: pick('deductions'), net: pick('net') };
}
