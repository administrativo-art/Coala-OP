/**
 * Conferências do DP no saneamento: "mês conferido" e "aviso conferido" são só registro; o abono ("não descontar")
 * da falta automática muda o efeito dela na declaração. Puro.
 */
import type { ClosureAbsence } from './closure-core';

export type MarkStamp = { by: string; at: string };
export type AbonoMark = MarkStamp & { reason: string };
export type ClosureMarks = {
  monthChecked: MarkStamp | null;
  /** Avisos vistos por dia; se os avisos do dia mudarem, a marca deixa de valer. */
  warnings: Record<string, MarkStamp & { incidents: string[] }>;
  /** Faltas automáticas que o DP decidiu não descontar, por data. */
  confirmedAbsences?: Record<string, MarkStamp & { absenceId: string }>;
  abonos: Record<string, AbonoMark>;
};
export type ClosureMarkAct = { operationId: string; requestHash: string; action: 'month' | 'warning' | 'abono' | 'confirmAbsence'; date: string; checked: boolean; by: string; at: string; reason?: string };
export type ClosureMarksDocument = ClosureMarks & {
  schemaVersion: 1; workspaceId: string; competence: string; employeeUid: string; unitIds: string[]; actorUids: string[];
  revision: number; history: ClosureMarkAct[]; updatedAt: string;
};
export type ClosureMarksView = ClosureMarks & { competence: string; closed: boolean; revision: number; canMark: boolean; canAbonar: boolean };

export const emptyMarks = (): ClosureMarks => ({ monthChecked: null, warnings: {}, abonos: {} });

export const warningChecked = (marks: Pick<ClosureMarks, 'warnings'>, date: string, incidents: string[]) => {
  const mark = marks.warnings[date];
  return mark && [...mark.incidents].sort().join('|') === [...incidents].sort().join('|') ? mark : null;
};

export const ABONO_LABEL = 'Falta automática abonada';

/**
 * Falta automática abonada vira ausência que não desconta. O motivo do DP não vai para a declaração (ela não reproduz
 * motivo de ausência); fica no registro da conferência.
 */
export function applyAbono<T extends ClosureAbsence>(absence: T, abonos: Record<string, AbonoMark> | undefined): T {
  const mark = absence.automatic ? abonos?.[absence.startDate] : undefined;
  if (!mark) return absence;
  return { ...absence, typeName: ABONO_LABEL, effect: 'excused_absence', approval: 'review', decidedBy: mark.by, decidedAt: mark.at };
}
