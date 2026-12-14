export const fixedAllowances = [
  { id: 'system-abono', name: 'Abono', unit: 'day' },
  { id: 'system-abono-parcial', name: 'Abono parcial', unit: 'hour' },
] as const;

export function isFixedAllowance(id: string | undefined) {
  return fixedAllowances.some((type) => type.id === id);
}

export function reservedAllowanceName(name: string | undefined) {
  const normalized = name?.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  return fixedAllowances.some((type) => type.name.toLocaleLowerCase('pt-BR') === normalized);
}
