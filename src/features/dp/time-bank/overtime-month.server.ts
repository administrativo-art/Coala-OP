import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { readRepPPilotMarkingsForBank } from '@/features/dp/rep-p/service.server';
import { competenceRange } from '@/features/dp/time-adjustments/closure-core';
import { AppError } from '@/lib/observability/app-error';

import type { BankDay, BankPolicy } from './core';
import { undecidedOvertime, type OvertimeDecisions } from './overtime-decision';
import { computeBankMonth } from './service.server';

/** O mês de uma pessoa como a hora extra o lê: usado pela escolha do DP e pela trava do fechamento. */
type Dependencies = { mainDb: Firestore; hrDb: Firestore; repDb: Firestore; now: () => Date };
export type RawDay = { day: BankDay; policy: BankPolicy | null; unitIds: string[] };

/**
 * A prévia da tela soma as batidas de ensaio e o fechamento não: nesses dias a escolha valeria num cálculo e no
 * outro não, então ela fica indisponível.
 */
export async function pilotDates(deps: Dependencies, workspaceId: string, competence: string, employeeUid: string) {
  const { start, end } = competenceRange(competence);
  const pilot = await readRepPPilotMarkingsForBank(workspaceId, employeeUid, start, end, { pilotDb: deps.hrDb });
  if (pilot.truncated) throw new AppError({ code: 'PTRP_OVERTIME_INPUT_LIMIT', kind: 'CONFLICT', safeMessage: 'Há batidas de ensaio demais para conferir a hora extra com segurança.' });
  return new Set(pilot.markings.map((marking) => marking.workDate));
}

/** O mesmo cálculo da prévia, só com batidas oficiais e antes de qualquer escolha. */
export async function rawMonth(deps: Dependencies, workspaceId: string, competence: string, employeeUid: string) {
  const days = new Map<string, RawDay>();
  const computed = await computeBankMonth(deps, workspaceId, competence, null, employeeUid,
    { officialOnly: true, onRawDay: (day, policy, unitIds) => days.set(day.date, { day, policy, unitIds }) });
  // O descanso de 11h depende de dois dias e entra depois de todos: aqui ele volta ao dia bruto, sem mexer na hora extra.
  for (const result of computed.days) {
    const item = days.get(result.date);
    const rest = result.lines.filter((line) => line.reason === 'rest_suppressed');
    if (!item || !rest.length && !result.restReview) continue;
    days.set(result.date, { ...item, day: { ...item.day, lines: [...item.day.lines, ...rest],
      ...(result.restReview ? { restReview: result.restReview } : {}) } });
  }
  return days;
}

/**
 * Trava do fechamento: lê o mês (uma prévia do banco por pessoa, só no ato de fechar) e devolve a conferência a repetir com
 * as escolhas lidas dentro da transação. Dia com batida de ensaio não pode ser escolhido e por isso não trava.
 */
export async function overtimeGate(deps: Dependencies, workspaceId: string, competence: string, employeeUid: string) {
  const [raw, pilot] = await Promise.all([rawMonth(deps, workspaceId, competence, employeeUid), pilotDates(deps, workspaceId, competence, employeeUid)]);
  return (decisions: OvertimeDecisions) => undecidedOvertime(raw.values(), decisions, (date) => pilot.has(date)).map((item) => item.date);
}
