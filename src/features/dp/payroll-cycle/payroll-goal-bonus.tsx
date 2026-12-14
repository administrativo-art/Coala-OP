"use client";

import { formatCalendarDateBR } from "@/lib/dp-time-config-ui";
import type { GoalBonusComparison, GoalBonusReference, GoalBonusUnavailableReason } from "./goal-bonus";
import { PayrollDisclosure, payrollMoney } from "./payroll-cards";

export type PayrollGoalBonusView = { reference: GoalBonusReference; comparison: GoalBonusComparison | null; needsReview: boolean };

const unavailable: Record<GoalBonusUnavailableReason, string> = {
  no_reference: "Nenhuma premiação desta pessoa foi localizada entre as metas iniciadas no mês.",
  period_limit: "A competência excedeu o limite de períodos consultados.",
  participation_limit: "A competência excedeu o limite de participações consultadas para esta pessoa.",
  identity_unproven: "O cadastro do colaborador não pôde ser vinculado à apuração.",
  scope_unproven: "A origem ou o vínculo de uma das apurações não pôde ser confirmado.",
  unconfirmed_period: "Há período sem premiação individual confirmada no encerramento.",
};
const periodStatus = {
  verified: "Encerrada com apuração",
  cancelled: "Cancelada",
  reopened: "Reaberta",
  unconfirmed: "Sem apuração verificável",
};

export function PayrollGoalBonus({ view, historical }: { view: PayrollGoalBonusView; historical: boolean }) {
  const { reference, comparison, needsReview } = view;
  return <PayrollDisclosure title="Premiação de metas" aside={reference.totalCents === null ? "Fonte indisponível" : payrollMoney(reference.totalCents)} defaultOpen={needsReview}>
    <div className="space-y-2">
      <p className="text-ds-ink-muted">Referência de metas iniciadas no mês da competência em Belém. A data de pagamento é definida pela folha.</p>
      {needsReview ? <p role="status" className="text-ds-warn">A referência mudou ou faltou na revisão anterior. Registre uma nova conferência.</p> : null}
      {reference.reason ? <p>{unavailable[reference.reason]} {historical ? "" : "Use a evidência de conferência com o contador quando exigida pelos achados."}</p> : null}
      {reference.periods.length > 0 ? <ul className="list-disc pl-5">{reference.periods.map((period) =>
        <li key={period.periodId}>
          {period.unitName ?? "Unidade da meta"} · {formatCalendarDateBR(period.startDate)} a {formatCalendarDateBR(period.endDate)} · {periodStatus[period.status]}
          {period.amountCents !== null ? ` · ${payrollMoney(period.amountCents)}` : null}
        </li>)}</ul> : null}
      {comparison && comparison.differenceCents !== null && !needsReview ? <div className="border-t border-ds-divider pt-2">
        <p>{historical ? "Conferência aprovada" : "Última conferência"} · Proventos designados {payrollMoney(comparison.statementCents)} · Diferença {payrollMoney(comparison.differenceCents)}</p>
        {comparison.lineIndices.length > 0 ? <p>Linhas do extrato {comparison.lineIndices.map((index) => index + 1).join(", ")}</p>
          : <p>Nenhum provento designado.</p>}
        {comparison.justification ? <p>{comparison.justification}</p> : null}
      </div> : null}
    </div>
  </PayrollDisclosure>;
}
