"use client";
import Link from "next/link";
import { useMemo } from "react";
import { formatBRL } from "@/features/financial/cash-closures/money";
import { KANBAN_PHASES, kanbanPhase, type KanbanPhase } from "../kanban-phase";
import type { CashCountingSession } from "../types";

export type KanbanBatch = { id: string; status: string };

function sessionHref(session: CashCountingSession, phase: KanbanPhase) {
  return phase === "count" || phase === "done"
    ? `/dashboard/financial/cash-counting-sessions/${session.id}`
    : `/dashboard/financial/cash-counting-sessions?aba=depositos&sessionId=${encodeURIComponent(session.id)}`;
}

function shortDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Belem" }).format(date);
}

export function CountingKanban({ sessions, batches, canSeeDeposits }: { sessions: CashCountingSession[]; batches: KanbanBatch[] | null; canSeeDeposits: boolean }) {
  const columns = useMemo(() => {
    const placed = sessions.flatMap(session => { const result = kanbanPhase(session, canSeeDeposits ? batches : null); return result ? [{ session, ...result }] : []; });
    return KANBAN_PHASES.map(phase => ({ ...phase, items: placed.filter(item => item.phase === phase.id)
      .sort((a, b) => (b.session.openedAt ?? "").localeCompare(a.session.openedAt ?? "")).slice(0, phase.id === "done" ? 6 : 50) }));
  }, [sessions, batches, canSeeDeposits]);
  return <section aria-label="Contagens por fase" className="grid gap-3 overflow-x-auto pb-1 [grid-template-columns:repeat(5,minmax(220px,1fr))]">
    {columns.map(column => <div key={column.id} role="group" aria-label={column.label} className="flex min-w-0 flex-col gap-2 rounded-ds-card border border-ds-border bg-ds-muted/40 p-2.5">
      <header className="flex items-baseline justify-between gap-2 px-1">
        <div className="min-w-0"><h3 className="truncate text-[13px] font-extrabold text-ds-ink">{column.label}</h3><p className="truncate text-[11.5px] text-ds-ink-muted">{column.hint}</p></div>
        <span className="font-ds-mono text-[12px] font-bold text-ds-ink-2" aria-label={`${column.items.length} sessões`}>{column.items.length}</span>
      </header>
      {column.items.length === 0 ? <p className="px-1 py-3 text-[12px] text-ds-ink-faint">Nenhuma sessão.</p> : column.items.map(({ session, phase, known }) => {
        const total = session.batchIds.length;
        return <Link key={session.id} href={sessionHref(session, phase)} className="flex flex-col gap-1.5 rounded-ds-card border border-ds-border bg-ds-surface p-3 transition-colors hover:border-ds-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent">
          <span className="truncate text-[13.5px] font-extrabold text-ds-ink">{session.kioskNames.join(" · ") || "Sessão de contagem"}</span>
          <span className="text-[12px] text-ds-ink-muted">Aberta em {shortDate(session.openedAt)} · {session.openedByName}</span>
          <span className="font-ds-mono text-[13px] font-bold text-ds-ink">{formatBRL(session.depositEligibleCents)}<span className="ml-1 font-sans text-[11.5px] font-semibold text-ds-ink-muted">elegível</span></span>
          {total > 0 && <span className="text-[12px] font-semibold text-ds-ink-2">{session.paidBatchCount} de {total} {total === 1 ? "malote pago" : "malotes pagos"}</span>}
          {!known && <span className="text-[11.5px] text-ds-ink-faint">Situação dos malotes não confirmada nesta lista.</span>}
        </Link>;
      })}
    </div>)}
  </section>;
}
