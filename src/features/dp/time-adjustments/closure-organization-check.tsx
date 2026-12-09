"use client";

import { useEffect, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import type { TimeBankStatementResponse } from "@/features/dp/time-bank/time-bank-card";
import type { OvertimeMonthView } from "@/features/dp/time-bank/overtime-decision";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import { closeBlockers, monthTotals, openRequestCount, unconfirmedAbsenceCount } from "./closure-check-model";
import type { ClosurePerson } from "./closure-core";
import type { DayCorrection } from "./day-corrections";

export type OrganizationCheckMember = { person: ClosurePerson; name: string; ownDays?: ReadonlySet<string>; alerts: number | null; hasEmail: boolean };
type Reading = { totals: ReturnType<typeof monthTotals> | null; returned: number; overtime: number; error: string | null };

const PARALLEL = 4;
const hm = (minutes: number) => minutes ? `${Math.floor(Math.abs(minutes) / 60)}h${String(Math.abs(minutes) % 60).padStart(2, "0")}` : "—";

/**
 * Conferência antes de fechar: o que será congelado por pessoa e o que ainda trava. Três leituras por pessoa, só ao
 * abrir esta tela (sem atualização periódica). O servidor continua conferindo tudo no fechamento.
 */
export function ClosureOrganizationCheck({ firebaseUser, competence, title, members, monthEnded, canClose, blockedReason, busy, error, closeLabel, onClose, onBack, onOpenPerson }: {
  firebaseUser: FirebaseUser | null; competence: string; title: string; members: OrganizationCheckMember[];
  monthEnded: boolean; canClose: boolean; blockedReason: string | null; busy: boolean; error: string | null; closeLabel: string;
  onClose: () => void; onBack: () => void; onOpenPerson: (uid: string) => void;
}) {
  const [readings, setReadings] = useState<ReadonlyMap<string, Reading>>(new Map());
  const [attempt, setAttempt] = useState(0);
  const uids = members.map((member) => member.person.uid).join(",");

  useEffect(() => {
    if (!firebaseUser || !uids) return;
    let cancelled = false;
    setReadings(new Map());
    const get = <T,>(url: string) => authenticatedApiRequest<T>(url, { getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível conferir esta pessoa." });
    const monthEnd = new Date(Date.UTC(Number(competence.slice(0, 4)), Number(competence.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const queue = uids.split(",");
    const read = async (uid: string): Promise<Reading> => {
      const ownDays = members.find((member) => member.person.uid === uid)?.ownDays;
      const mine = (date: string) => !ownDays || ownDays.has(date);
      try {
        const [bank, overtime, corrections] = await Promise.all([
          get<TimeBankStatementResponse>(`/api/dp/time-recording/time-bank?${new URLSearchParams({ date: monthEnd < today ? monthEnd : today, employeeUid: uid })}`),
          get<OvertimeMonthView>(`/api/dp/time-recording/closures?${new URLSearchParams({ competence, overtimeOf: uid })}`),
          get<{ items: DayCorrection[] }>(`/api/dp/time-recording/day-corrections?${new URLSearchParams({ month: competence, employeeUid: uid })}`),
        ]);
        return {
          totals: bank.statement ? monthTotals(bank.statement.lines.filter((item) => item.competence === competence && mine(item.date))) : null,
          returned: corrections.items.filter((item) => item.status !== "resolved" && mine(item.workDate)).length,
          overtime: overtime.review?.undecided.filter((item) => mine(item.date)).length ?? 0,
          error: null,
        };
      } catch (cause) {
        return { totals: null, returned: 0, overtime: 0, error: errorMessageOf(cause, "Não foi possível conferir esta pessoa.") };
      }
    };
    const worker = async () => {
      for (let uid = queue.shift(); uid && !cancelled; uid = queue.shift()) {
        const reading = await read(uid);
        const key = uid;
        if (!cancelled) setReadings((current) => new Map(current).set(key, reading));
      }
    };
    for (let index = 0; index < PARALLEL; index += 1) void worker();
    return () => { cancelled = true; };
  }, [firebaseUser, competence, uids, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = members.map((member) => {
    const reading = readings.get(member.person.uid) ?? null;
    const blockers = closeBlockers({ returned: reading?.returned ?? 0, overtime: reading?.overtime ?? 0,
      requests: openRequestCount(member.person, member.ownDays), absences: unconfirmedAbsenceCount(member.person, member.ownDays) });
    return { ...member, reading, blockers };
  });
  const reading = rows.filter((row) => !row.reading).length;
  const failed = rows.filter((row) => row.reading?.error).length;
  const blockedPeople = rows.filter((row) => row.blockers.length).length;
  const alertDays = rows.reduce((total, row) => total + (row.alerts ?? 0), 0);
  const withoutEmail = rows.filter((row) => !row.hasEmail);
  const total = (pick: (totals: ReturnType<typeof monthTotals>) => number) => rows.reduce((sum, row) => sum + (row.reading?.totals ? pick(row.reading.totals) : 0), 0);
  const columns = [
    { title: "Extra na folha", pick: (totals: ReturnType<typeof monthTotals>) => totals.payrollOvertime + totals.bankPaid },
    { title: "Descontos", pick: (totals: ReturnType<typeof monthTotals>) => totals.discount },
    { title: "Banco: crédito", pick: (totals: ReturnType<typeof monthTotals>) => totals.credit },
    { title: "Banco: débito", pick: (totals: ReturnType<typeof monthTotals>) => totals.debit },
  ];

  return (
    <section aria-label="Conferência antes de fechar" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-black text-ds-ink">Conferência antes de fechar · {title}</h3>
          <p className="text-xs text-ds-ink-muted">Prévia pela política vigente; o oficial sai no fechamento.</p>
        </div>
        <Button variant="ds-secondary" size="sm" onClick={onBack}>Voltar à pessoa</Button>
      </div>

      <div className="flex flex-wrap gap-2" role="status">
        <StatusPill variant="neutral">{rows.length} · {rows.length === 1 ? "PESSOA" : "PESSOAS"}</StatusPill>
        {reading ? <StatusPill variant="neutral">Conferindo {reading}…</StatusPill> : null}
        {blockedPeople ? <StatusPill variant="danger">{blockedPeople} · COM PENDÊNCIA</StatusPill> : null}
        {alertDays ? <StatusPill variant="warn">{alertDays} · {alertDays === 1 ? "ALERTA A LIBERAR" : "ALERTAS A LIBERAR"}</StatusPill> : null}
        {failed ? <StatusPill variant="warn">{failed} · SEM CONFERÊNCIA</StatusPill> : null}
        {!reading && !failed && !blockedPeople && !alertDays ? <StatusPill variant="ok">Sem pendência conhecida</StatusPill> : null}
      </div>

      <div className="overflow-x-auto rounded-ds-card border border-ds-border bg-ds-surface">
        <table className="w-full min-w-[720px] text-sm">
          <thead><tr className="border-b border-ds-divider text-left text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-faint">
            <th scope="col" className="whitespace-nowrap px-3 py-2">Pessoa</th>
            {columns.map((column) => <th key={column.title} scope="col" className="whitespace-nowrap px-3 py-2 text-right">{column.title}</th>)}
            <th scope="col" className="px-3 py-2">Situação</th>
          </tr></thead>
          <tbody>
            {rows.map((row) => <tr key={row.person.uid} className="border-b border-ds-divider align-top">
              <th scope="row" className="px-3 py-2 text-left">
                <button type="button" className="text-left font-extrabold text-ds-ink underline-offset-2 hover:underline" onClick={() => onOpenPerson(row.person.uid)}>{row.name}</button>
              </th>
              {columns.map((column) => <td key={column.title} className="whitespace-nowrap px-3 py-2 text-right font-ds-mono">{!row.reading ? "…" : row.reading.totals ? hm(column.pick(row.reading.totals)) : "—"}</td>)}
              <td className="px-3 py-2 text-[12.5px]">
                {!row.reading ? <span className="text-ds-ink-muted">Conferindo…</span>
                  : row.reading.error ? <span className="font-semibold text-ds-caution">{row.reading.error}</span>
                    : row.blockers.length ? <ul className="font-bold text-ds-danger">{row.blockers.map((item) => <li key={item}>{item}</li>)}</ul>
                      : row.alerts ? <StatusPill variant="warn">LIBERAR</StatusPill> : <StatusPill variant="ok">✓ OK</StatusPill>}
                {row.alerts ? <p className="font-semibold text-ds-caution">{row.alerts} {row.alerts === 1 ? "dia com alerta" : "dias com alerta"} a liberar no fechamento.</p> : null}
              </td>
            </tr>)}
          </tbody>
          <tfoot><tr className="font-extrabold">
            <th scope="row" className="px-3 py-2 text-left">Total</th>
            {columns.map((column) => <td key={column.title} className="whitespace-nowrap px-3 py-2 text-right font-ds-mono">{reading ? "…" : hm(total(column.pick))}</td>)}
            <td />
          </tr></tfoot>
        </table>
      </div>

      {withoutEmail.length ? <p className="rounded-ds-btn bg-ds-caution-bg px-3 py-2 text-xs font-semibold text-ds-caution">
        Sem e-mail no cadastro (não impede fechar, mas trava a assinatura): {withoutEmail.map((row) => row.name).join(", ")}.</p> : null}
      <p className="text-xs text-ds-ink-muted">Ao fechar, o sistema ainda confere a escala das faltas automáticas, pedidos de classificação de batida e se há escala sendo publicada.{alertDays || rows.some((row) => row.alerts === null) ? " Os alertas são liberados no passo seguinte." : ""}</p>

      {error ? <p role="alert" className="text-sm font-semibold text-ds-danger">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!monthEnded ? <p className="text-xs text-ds-ink-muted">Só dá para fechar depois que o mês terminar.</p> : null}
        {blockedReason ? <p role="status" className="text-xs font-semibold text-ds-caution">{blockedReason}</p> : null}
        {failed ? <Button variant="ds-secondary" size="sm" onClick={() => setAttempt((value) => value + 1)}>Conferir de novo</Button> : null}
        {canClose ? <Button variant="primary-page" loading={busy}
          disabled={!monthEnded || reading > 0 || blockedPeople > 0} onClick={onClose}>{closeLabel}</Button> : null}
      </div>
    </section>
  );
}
