"use client";

import { useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/ui/status-pill";
import { durationLabel } from "@/features/dp/rep-p/day-list";
import { restReviewText } from "@/features/dp/time-bank/rest";
import type { MonthReview, ReviewPolicy } from "@/features/dp/time-bank/overtime-decision";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import { confirmationMessage } from "./bank-review-model";
import { BankMonthDays, BankMonthSummary, BankOvertimeDays } from "./bank-review-month";
import { OVERTIME_REASON_OPTIONS, type OvertimeMonthState } from "./overtime-decision-card";

const TRIGGERS: Record<ReviewPolicy["categories"][number]["trigger"], string> = {
  workday: "Dia útil escalado, além do turno", specific_weekdays: "Dias da semana escolhidos", rest_day: "Trabalho em folga",
  sunday: "Trabalho no domingo", holiday: "Trabalho em feriado", unplanned_work: "Trabalho fora da escala",
};
const DESTINATIONS = { payroll: "Pagar na folha", time_bank: "Banco de horas", review: "Conferência do DP" } as const;
const dateBR = (value: string) => value.slice(0, 10).split("-").reverse().join("/");
const TH = "px-3 py-2 text-left text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-faint";

function Panel({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return <section aria-label={title} className="overflow-hidden rounded-ds-card border border-ds-border bg-ds-surface">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-divider px-4 py-3">
      <h4 className="text-sm font-black text-ds-ink">{title}</h4>{aside}
    </header>
    {children}
  </section>;
}

function PolicyDetails({ policy }: { policy: ReviewPolicy }) {
  const bank = policy.timeBank;
  return <details className="rounded-ds-card border border-ds-border bg-ds-surface">
    <summary className="cursor-pointer px-4 py-3 text-sm font-black text-ds-ink">Política de hora extra aplicada · {policy.name} · versão {policy.version}{policy.validFrom ? ` · desde ${dateBR(policy.validFrom)}` : ""}</summary>
    <div className="space-y-3 border-t border-ds-divider px-4 py-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-sm">
          <thead><tr className="border-b border-ds-divider">{["Faixa", "Quando vale", "Adicional", "Para onde vai", "Aprovação"].map((title) => <th key={title} scope="col" className={TH}>{title}</th>)}</tr></thead>
          <tbody>{policy.categories.map((category) => <tr key={category.id} className="border-b border-ds-divider last:border-0">
            <td className="px-3 py-2 font-bold text-ds-ink">{category.name}</td><td className="px-3 py-2 text-ds-ink-2">{TRIGGERS[category.trigger]}</td>
            <td className="px-3 py-2 font-ds-mono">{category.ratePercent}%</td><td className="px-3 py-2">{DESTINATIONS[category.destination]}{category.mandatoryPayroll ? " · pagamento obrigatório" : ""}</td>
            <td className="px-3 py-2">{category.requiresApproval ? "Pede aprovação" : "Não pede"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="text-xs text-ds-ink-muted">
        Limite diário: {policy.dailyLimitMinutes ? durationLabel(policy.dailyLimitMinutes) : "não configurado"} · limite semanal: {policy.weeklyLimitMinutes ? durationLabel(policy.weeklyLimitMinutes) : "não configurado"} · banco de horas {bank.enabled ? "ligado" : "desligado"}
        {bank.enabled && bank.expirationDays ? ` · crédito vence em ${bank.expirationDays} dias` : ""}.
      </p>
    </div>
  </details>;
}

/** Mesma escolha para todos os dias ainda sem destino; cada dia continua podendo ser mudado depois. */
function OvertimeBatch({ review, employeeUid, competence, revision, firebaseUser, onSaved }: {
  review: MonthReview; employeeUid: string; competence: string; revision: number; firebaseUser: FirebaseUser | null; onSaved: () => void;
}) {
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState<"payroll" | "time_bank" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const total = review.undecided.reduce((sum, item) => sum + item.minutes, 0);
  const short = (items: MonthReview["undecided"]) => items.map((item) => dateBR(item.date).slice(0, 5)).join(", ");
  const days = short(review.undecided);
  const eligible = (destination: "payroll" | "time_bank") => review.undecided.filter((item) => item.destinations.includes(destination));
  const noOption = review.undecided.filter((item) => !item.destinations.length);
  const question = (destination: "payroll" | "time_bank") => {
    const out = review.undecided.filter((item) => !item.destinations.includes(destination));
    return `${destination === "payroll" ? "Pagar na folha" : "Mandar para o banco de horas"} a hora extra de ${short(eligible(destination))}, em seu nome?`
      + (out.length ? ` Ficam de fora, para escolher no dia: ${short(out)}.` : "");
  };

  async function send(destination: "payroll" | "time_bank") {
    if (!firebaseUser) return;
    const payload = { action: "decideOvertimeBatch", employeeUid, competence, destination, reason, expectedRevision: revision };
    const body = JSON.stringify(payload);
    if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
    setBusy(true); setError(null);
    try {
      await authenticatedApiRequest("/api/dp/time-recording/closures", { method: "POST", json: { ...payload, operationId: attempt.current.id },
        getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível registrar a hora extra." });
      attempt.current = null;
      onSaved();
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível registrar a hora extra."));
    } finally {
      setBusy(false); setAsking(null);
    }
  }

  return <Panel title="Hora extra sem destino" aside={<StatusPill variant="warn">{review.undecided.length} {review.undecided.length === 1 ? "dia" : "dias"} · {durationLabel(total)}</StatusPill>}>
    <div className="space-y-2 px-4 py-3">
      <p className="text-sm text-ds-ink-2">{days}. Aplique a mesma escolha a todos ou ajuste dia a dia em "Dias com hora extra".</p>
      {noOption.length ? <p className="text-sm font-semibold text-ds-danger">{short(noOption)}: a política não define folha nem banco. Corrija a faixa na política de hora extra para poder fechar o mês.</p> : null}
      <Select value={reason} onValueChange={(value) => { setReason(value); setError(null); }}>
        <SelectTrigger aria-label="Motivo da escolha em lote" className="max-w-sm"><SelectValue placeholder="Motivo da conferência" /></SelectTrigger>
        <SelectContent>{OVERTIME_REASON_OPTIONS.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
      </Select>
      {error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
      {asking ? <InlineConfirm message={question(asking)}
        confirmLabel="Confirmar" loadingLabel="Registrando…" loading={busy} onConfirm={() => void send(asking)} onCancel={() => setAsking(null)} />
        : <div className="flex flex-wrap gap-2">
          <Button variant="ds-secondary" size="sm" disabled={!reason || !eligible("payroll").length} onClick={() => setAsking("payroll")}>Pagar todas na folha</Button>
          <Button variant="ds-secondary" size="sm" disabled={!reason || !eligible("time_bank").length} onClick={() => setAsking("time_bank")}>Mandar todas para o banco</Button>
        </div>}
    </div>
  </Panel>;
}

/** Etapa 2: o DP revisa o que as escolhas do dia e a política produziram no mês. */
export function BankReviewStep({ overtime, review, employeeUid, employeeName, competence, firebaseUser, onSaved, bankCard }: {
  /** Cartão do banco de horas: vem antes da conclusão, para a confirmação ser a última coisa da etapa. */
  bankCard: React.ReactNode;
  overtime: OvertimeMonthState; review: MonthReview; employeeUid: string; employeeName: string; competence: string;
  firebaseUser: FirebaseUser | null; onSaved: () => void;
}) {
  const [asking, setAsking] = useState<"confirmBankReview" | "reopenBankReview" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const view = overtime.view!;
  const first = employeeName.split(" ")[0];
  const confirmation = review.confirmation;

  async function send(action: "confirmBankReview" | "reopenBankReview") {
    if (!firebaseUser) return;
    const payload = { action, employeeUid, competence, expectedRevision: view.revision, ...(action === "confirmBankReview" ? { fingerprint: review.fingerprint } : {}) };
    const body = JSON.stringify(payload);
    if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
    setBusy(true); setError(null);
    try {
      await authenticatedApiRequest("/api/dp/time-recording/closures", { method: "POST", json: { ...payload, operationId: attempt.current.id },
        getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível registrar a conferência." });
      attempt.current = null;
      onSaved();
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível registrar a conferência."));
    } finally {
      setBusy(false); setAsking(null);
    }
  }
  const definedIn = (date: string, line: MonthReview["lines"][number]["line"]) => {
    if (line.nature === "payroll_indemnity") return "Automático";
    if (line.reason === "pending_approval") return "A definir";
    if (line.decided) {
      const decision = view.days.find((day) => day.date === date)?.decision;
      return decision ? `Pelo DP · ${dateBR(decision.decidedAt)} · ${decision.reason}` : "Pelo DP";
    }
    return line.nature === "review" ? "A conferir" : "Pela política";
  };

  return <div className="space-y-4">
    {review.policies.map((policy) => <PolicyDetails key={`${policy.id}:${policy.version}`} policy={policy} />)}
    <BankMonthSummary review={review} notes={<>
      {review.restReviews?.length ? <ul aria-label="Descanso de 11h a conferir" className="space-y-1 border-t border-ds-divider px-4 py-2 text-sm text-ds-caution">
        {review.restReviews.map((item) => <li key={item.date}><strong>{dateBR(item.date).slice(0, 5)}</strong> · {restReviewText(item)}</li>)}
      </ul> : null}
      {review.nightMinutes ? <p className="border-t border-ds-divider px-4 py-2 text-sm text-ds-ink-2">Trabalho entre 22h e 5h{review.partialAccess ? " (só nos dias que você acessa)" : ""}: <strong className="font-ds-mono text-ds-ink">{durationLabel(review.nightMinutes)}</strong>. Já descontada a tolerância do turno que termina às 22h; {review.nightBonusMinutes === undefined ? "não inclui hora reduzida, adicional nem o que passar das 5h." : `a hora reduzida acrescenta ${durationLabel(review.nightBonusMinutes)} ao cálculo nos dias em que vale; não inclui o adicional de 20% nem o que passar das 5h.`}</p> : null}
      <p className="border-t border-ds-divider px-4 py-2 text-xs text-ds-ink-muted">Em débito e desconto, o apurado são minutos a menos. Não entram aqui os movimentos manuais, o ensaio nem a parte da semana que começou no mês anterior; o saldo acumulado do Banco de horas, abaixo, pode mostrar números diferentes.</p>
    </>} />
    <BankOvertimeDays review={review} overtime={overtime} definedIn={definedIn} employeeUid={employeeUid} firebaseUser={firebaseUser} onSaved={onSaved} />
    <BankMonthDays review={review} />
    {view.canDecide && review.undecided.length ? <OvertimeBatch review={review} employeeUid={employeeUid} competence={competence}
      revision={view.revision} firebaseUser={firebaseUser} onSaved={onSaved} /> : null}
    {bankCard}
    {confirmation || review.confirmEnabled ? <Panel title={`Concluir a etapa 2 de ${first}`}
      aside={confirmation ? <StatusPill variant={confirmation.current ? "ok" : "danger"}>{confirmation.current ? "Confirmado" : "Conferir de novo"}</StatusPill> : null}>
      <div className="space-y-2 px-4 py-3">
        {confirmation ? <p className="text-sm text-ds-ink-2">Banco e extras confirmados em {dateBR(confirmation.at)}.{confirmation.current ? "" : " Os lançamentos mudaram depois disso."}</p> : null}
        {review.confirmEnabled && !view.canDecide ? <p className="text-sm text-ds-ink-muted">Confirmar exige permissão de fechamento e de análise de ajustes, e não vale para o próprio ponto.</p> : null}
        {review.confirmEnabled && view.canDecide && !confirmation?.current && review.confirmBlockers.length
          ? <ul className="text-sm text-ds-danger">{review.confirmBlockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul> : null}
        {error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
        {review.confirmEnabled && view.canDecide && !asking ? <div className="flex flex-wrap gap-2">
          {!confirmation?.current ? <Button variant="primary-page" size="sm" disabled={busy || review.confirmBlockers.length > 0} onClick={() => setAsking("confirmBankReview")}>Confirmar banco e extras</Button> : null}
          {confirmation ? <Button variant="ds-secondary" size="sm" disabled={busy} onClick={() => setAsking("reopenBankReview")}>Reabrir conferência</Button> : null}
        </div> : null}
        {asking === "confirmBankReview" ? <InlineConfirm message={confirmationMessage(review, durationLabel)}
          confirmLabel="Confirmar" loadingLabel="Confirmando…" loading={busy} onConfirm={() => void send("confirmBankReview")} onCancel={() => setAsking(null)} /> : null}
        {asking === "reopenBankReview" ? <InlineConfirm message="A confirmação sai. As escolhas de cada dia, inclusive as feitas em lote, continuam." confirmLabel="Reabrir" loadingLabel="Reabrindo…" loading={busy}
          onConfirm={() => void send("reopenBankReview")} onCancel={() => setAsking(null)} /> : null}
        <p className="text-xs text-ds-ink-muted">A confirmação não fecha o mês. Extra sem destino impede a confirmação e o fechamento.</p>
      </div>
    </Panel> : null}
  </div>;
}
