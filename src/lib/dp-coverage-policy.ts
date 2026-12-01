import type { DPJourney } from '@/types';

import { personFlexActiveOn } from './dp-person-flex';

/**
 * Decisão da Política de jornada de cobertura para uma pessoa e uma versão de jornada, congelada no turno escrito
 * (plano de turno de cobertura). A pessoa entra se o cargo dela ou qualquer uma das funções estiver na política.
 * Sem "Usar o expediente definido no turno" a política não vale: sem turno menor não existe cobertura.
 */
export type DPCoverageDecision = {
  applies: true;
  matchedBy: 'job_role' | 'job_function' | 'person';
  journeyId: string;
  journeyVersion: number;
};

/**
 * A política vale só por pessoa (cadastro do colaborador, com vigência), desde 01/12/2026. A lista de cargos e funções
 * na jornada deixou de decidir: o dado antigo fica guardado nas versões já publicadas, mas inerte.
 */
export function isCoveragePolicyActive(journey: Pick<DPJourney, 'useDefinedShiftWhenShorter'>) {
  return journey.useDefinedShiftWhenShorter !== false;
}

export function dpCoverageDecision(
  journey: Pick<DPJourney, 'id' | 'version' | 'useDefinedShiftWhenShorter'>,
  person: { coveragePeriod?: unknown },
  date: string,
): DPCoverageDecision | null {
  // "Turno menor prevalece" desligado: sem turno menor não existe cobertura, nem por pessoa.
  if (!isCoveragePolicyActive(journey) || !personFlexActiveOn(person.coveragePeriod, date)) return null;
  return { applies: true, matchedBy: 'person', journeyId: journey.id, journeyVersion: journey.version };
}

/** Campos a copiar para `journeyResolution` do turno; ausentes quando não se aplicam (forma antiga preservada). */
export function coverageResolutionField(reference: { coverage?: DPCoverageDecision; crossUnit?: true }) {
  return { ...(reference.coverage ? { coverage: reference.coverage } : {}), ...(reference.crossUnit ? { crossUnit: true } : {}) };
}
