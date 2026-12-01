/**
 * Organização do fechamento de uma pessoa em uma data (fechamento por organização). Puro: o serviço lê os cadastros.
 * A cobertura em outra unidade não participa: vale a unidade financeira do vínculo na data.
 */
import { isCivilDate } from '../employment-reference/resolve';

/** `org:<id>`; unidade sem organização forma grupo próprio (`unit:<id>`); sem unidade nenhuma, `none`. */
export type ClosureOrganizationKey = `org:${string}` | `unit:${string}` | 'none';
export const ORGANIZATION_KEY = /^(none|(org|unit):[A-Za-z0-9_-]{1,128})$/;

type LinkFields = { unitId?: unknown; employerUnitId?: unknown };
export type ClosurePersonLink = {
  /** Cadastro atual: só vale quando não há período datado nem histórico de vínculo. */
  current: LinkFields;
  /** `contractualDataPeriods`, já sem a alteração ainda agendada. */
  contractualPeriods: ReadonlyArray<{ validFrom: string; validTo?: string; fields: LinkFields }>;
  /** Períodos do histórico de vínculo publicado. */
  historyPeriods: ReadonlyArray<{ validFrom: string; validTo?: string } & LinkFields>;
  /**
   * Valores anteriores à primeira alteração com data, lidos do registro dela. Só traz o campo que a alteração mudou;
   * campo ausente não mudou, e vale o do primeiro período.
   */
  beforeFirstPeriod?: LinkFields;
};

export class ClosureOrganizationError extends Error {
  readonly code = 'PTRP_CLOSURE_LINK_INCONSISTENT';
}

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
const covers = (period: { validFrom: string; validTo?: string }, date: string) =>
  period.validFrom <= date && (!period.validTo || period.validTo >= date);

function single<T extends { validFrom: string; validTo?: string }>(periods: ReadonlyArray<T>, date: string) {
  const found = periods.filter((period) => covers(period, date));
  if (found.length > 1) throw new ClosureOrganizationError('Há períodos de vínculo sobrepostos na data.');
  return found[0] ?? null;
}

/** Campos do vínculo que valem na data, na mesma precedência do restante do ponto: alteração com data, histórico, cadastro. */
function linkOn(link: ClosurePersonLink, date: string): LinkFields {
  const first = link.contractualPeriods[0];
  if (first && date >= first.validFrom) {
    const period = single(link.contractualPeriods, date);
    if (!period) throw new ClosureOrganizationError('Falta período de vínculo na data.');
    // Mesma regra do vínculo do ponto: unidade apagada por uma alteração datada é cadastro inconsistente.
    if ([period.fields.unitId, period.fields.employerUnitId].some((value) => value === null || value === '')) {
      throw new ClosureOrganizationError('O período de vínculo está sem unidade.');
    }
    // A alteração datada só sobrepõe o que traz: o resto continua vindo do histórico, como no vínculo do ponto.
    const published = single(link.historyPeriods, date);
    return { unitId: period.fields.unitId ?? published?.unitId, employerUnitId: period.fields.employerUnitId ?? published?.employerUnitId };
  }
  const history = single(link.historyPeriods, date);
  if (history) return history;
  if (!first) return link.current;
  const earlier = link.beforeFirstPeriod ?? {};
  return {
    unitId: 'unitId' in earlier ? earlier.unitId : first.fields.unitId,
    employerUnitId: 'employerUnitId' in earlier ? earlier.employerUnitId : first.fields.employerUnitId,
  };
}

/** Unidade financeira da pessoa na data; sem ela, a empregadora (mesmo agrupamento da tela do ano). */
export function closureUnitOn(link: ClosurePersonLink, date: string): string | null {
  if (!isCivilDate(date)) throw new ClosureOrganizationError('Data inválida.');
  const fields = linkOn(link, date);
  return text(fields.unitId) ?? text(fields.employerUnitId);
}

export type ClosureUnitCatalog = {
  units: ReadonlyMap<string, { organizationId?: unknown; groupId?: unknown }>;
  unitGroups: ReadonlyMap<string, { organizationId?: unknown }>;
};

/**
 * A organização da unidade não tem histórico: quem fecha precisa gravar o resultado de cada dia na versão.
 * Unidade fora do catálogo não vira "sem unidade": para o fechamento até o cadastro ser corrigido.
 */
export function closureOrganizationOfUnit(catalog: ClosureUnitCatalog, unitId: string | null): ClosureOrganizationKey {
  if (!unitId) return 'none';
  const unit = catalog.units.get(unitId);
  if (!unit) throw new ClosureOrganizationError('A unidade do vínculo não está no cadastro.');
  // O acesso compara o identificador gravado: com espaços sobrando, a conferência poderia não alcançar a unidade.
  if ([unit.organizationId, unit.groupId, catalog.unitGroups.get(String(unit.groupId ?? ''))?.organizationId]
    .some((value) => typeof value === 'string' && value !== value.trim())) {
    throw new ClosureOrganizationError('A organização da unidade tem espaços sobrando no cadastro.');
  }
  const groupId = text(unit.groupId);
  const organizationId = text(unit.organizationId) ?? text(groupId ? catalog.unitGroups.get(groupId)?.organizationId : null);
  return organizationId ? `org:${organizationId}` : `unit:${unitId}`;
}

export function closureOrganizationOn(link: ClosurePersonLink, catalog: ClosureUnitCatalog, date: string) {
  return closureOrganizationOfUnit(catalog, closureUnitOn(link, date));
}
