/**
 * Regras de jornada por pessoa (01/12/2026): "Política de cobertura" (sem horário fixo, o turno é só o guia) e
 * "Entre unidades" (bate em qualquer unidade do vínculo). Ficam no cadastro do colaborador, cada uma com vigência
 * (de/até), no lugar de depender só do cargo ou da função na jornada. A decisão é congelada no turno quando a escala é
 * escrita (mesma regra da política por função), então a vigência vale para os turnos escritos depois dela.
 */
export type PersonFlexPeriod = { validFrom: string; validTo?: string };

const CIVIL_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isCivilDate = (value: unknown): value is string => typeof value === 'string' && CIVIL_DATE.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** Valida o valor vindo do cliente. `null`/ausente = desligado. Devolve o período limpo ou lança uma mensagem. */
export function parsePersonFlexPeriod(value: unknown, label: string): PersonFlexPeriod | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: formato inválido.`);
  const { validFrom, validTo, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) throw new Error(`${label}: campos desconhecidos.`);
  if (!isCivilDate(validFrom)) throw new Error(`${label}: informe a data de início.`);
  if (validTo === undefined || validTo === null || validTo === '') return { validFrom };
  if (!isCivilDate(validTo)) throw new Error(`${label}: data final inválida.`);
  if (validTo < validFrom) throw new Error(`${label}: o fim não pode ser antes do início.`);
  return { validFrom, validTo };
}

/** O período vale na data? Tolera dado salvo fora do formato (trata como desligado). */
export function personFlexActiveOn(period: unknown, date: string): boolean {
  if (!period || typeof period !== 'object') return false;
  const { validFrom, validTo } = period as Partial<PersonFlexPeriod>;
  if (!isCivilDate(validFrom) || date < validFrom) return false;
  return validTo === undefined || validTo === null || !isCivilDate(validTo) || date <= validTo;
}
