"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import { isInKanbanPeriod, sessionFinishedDay, type KanbanPeriod } from "../kanban-period";
import { StatusPill } from "@/components/ui/status-pill";
import { formatBRL } from "@/features/financial/cash-closures/money";
import { KANBAN_PHASES, kanbanPhase, type KanbanPhase } from "../kanban-phase";
import type { CashCountingSession } from "../types";

export type KanbanBatch = { id: string; status: string; totalCents?: number; paidAt?: string | null };

function sessionHref(session: CashCountingSession, phase: KanbanPhase) {
  return phase === "count" || phase === "done"
    ? `/dashboard/financial/cash-counting-sessions/${session.id}`
    : `/dashboard/financial/cash-counting-sessions?aba=depositos&sessionId=${encodeURIComponent(session.id)}`;
}

function shortDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Belem" }).format(date);
}

const DONE_LIMIT = 6;

export function CountingKanban({ sessions, batches, canSeeDeposits, period = "all" }: { sessions: CashCountingSession[]; batches: KanbanBatch[] | null; canSeeDeposits: boolean; period?: KanbanPeriod }) {
  const [showAllDone, setShowAllDone] = useState(false);
  const columns = useMemo(() => {
    const today = todayInClosureTimezone();
    // The period only narrows finished sessions; work still in progress is never hidden by date.
    const placed = sessions.flatMap(session => { const result = kanbanPhase(session, canSeeDeposits ? batches : null); return result && (result.phase !== "done" || isInKanbanPeriod(session, period, today)) ? [{ session, ...result }] : []; });
    return KANBAN_PHASES.map(phase => { const all = placed.filter(item => item.phase === phase.id)
      .sort((a, b) => phase.id === "done" ? (sessionFinishedDay(b.session) ?? "").localeCompare(sessionFinishedDay(a.session) ?? "") : (b.session.openedAt ?? "").localeCompare(a.session.openedAt ?? ""));
      const limit = phase.id === "done" ? (showAllDone ? 200 : DONE_LIMIT) : 50;
      return { ...phase, all: all.length, sum: all.reduce((t, item) => t + item.session.depositEligibleCents, 0), items: all.slice(0, limit) }; });
  }, [sessions, batches, canSeeDeposits, period, showAllDone]);
  const pillOf = (phase: KanbanPhase, failed: boolean) => phase === "done" ? { variant: "ok" as const, label: "Concluída" } : phase === "count" ? { variant: "info" as const, label: "Em contagem" } : phase === "composition" ? { variant: "warn" as const, label: "Falta compor" } : phase === "assembly" ? { variant: "warn" as const, label: failed ? "Boleto com falha" : "Montar e emitir" } : { variant: "info" as const, label: "Aguardando pagamento" };
  return <section aria-label="Contagens por fase" className="grid items-start gap-3.5 pb-1 [grid-template-columns:repeat(auto-fit,minmax(250px,1fr))]">
    {columns.map(column => { return <div key={column.id} role="group" aria-label={column.label} className="flex min-w-0 flex-col rounded-[28px] bg-ds-warm px-4 pb-[22px] pt-5">
      <header className="mb-3.5 min-w-0">
        <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-extrabold uppercase leading-tight tracking-[-0.01em] text-ds-ink">{column.label}<span className="rounded-full bg-ds-muted px-[9px] py-0.5 font-ds-mono text-xs font-bold normal-case text-ds-ink-muted" aria-label={`${column.all} sessões`}>{column.all}</span></h3>
        <div className="mt-1 flex items-baseline justify-between gap-2"><p className="min-w-0 text-xs text-ds-ink-muted">{column.hint}</p><span className="shrink-0 font-ds-mono text-sm font-bold text-ds-accent-ink">{formatBRL(column.sum)}</span></div>
      </header>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {column.items.length === 0 ? <p className="rounded-[18px] border-[1.5px] border-dashed border-ds-border p-3.5 text-center text-[12.5px] text-ds-ink-faint">Nenhuma sessão.</p> : column.items.map(({ session, phase, known }) => {
        const total = session.batchIds.length, pill = pillOf(phase, false);
        return <Link key={session.id} href={sessionHref(session, phase)} className="block min-w-0 rounded-[22px] bg-ds-surface px-5 py-[18px] shadow-[0_2px_4px_rgba(21,21,28,.05),0_16px_32px_rgba(21,21,28,.10)] transition-[transform,box-shadow] duration-[180ms] ease-out motion-safe:hover:-translate-y-1 hover:shadow-[0_4px_8px_rgba(21,21,28,.08),0_22px_40px_rgba(21,21,28,.16)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent">
          <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1 basis-32"><span className="block break-words text-[15.5px] font-extrabold leading-tight text-ds-ink">{session.kioskNames.join(" · ") || "Sessão de contagem"}</span><span className="mt-0.5 block break-words text-xs text-ds-ink-faint">Aberta em {shortDate(session.openedAt)} · {session.openedByName}</span></span>
            <span className="shrink-0 text-right font-ds-mono text-[15px] font-bold text-ds-ink">{formatBRL(session.depositEligibleCents)}</span>
          </span>
          <span className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1"><StatusPill variant={pill.variant}>{pill.label}</StatusPill><span className="text-xs text-ds-ink-faint">{session.finalizedOperatorCount} {session.finalizedOperatorCount === 1 ? "contagem" : "contagens"}</span></span>
          {total > 0 && <><span className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-ds-border" aria-hidden="true"><span className="block h-full rounded-full bg-ds-dark" style={{ width: `${Math.min(100, (session.paidBatchCount / total) * 100)}%` }} /></span><span className="mt-1 block text-xs text-ds-ink-muted">{session.paidBatchCount} de {total} {total === 1 ? "malote pago" : "malotes pagos"}</span></>}
          {!known && <span className="mt-1 block text-[11.5px] text-ds-ink-faint">Situação dos malotes não confirmada nesta lista.</span>}
        </Link>;
      })}
      {column.id === "done" && column.all > DONE_LIMIT && <button type="button" onClick={() => setShowAllDone(value => !value)} aria-expanded={showAllDone} className="rounded-[14px] py-2 text-center text-[13px] font-bold text-ds-accent-ink hover:bg-ds-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent">{showAllDone ? "Mostrar menos" : `Ver mais (${column.all - DONE_LIMIT})`}</button>}
      </div>
    </div>; })}
  </section>;
}
