"use client";

import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { fiscalClock } from "@/features/dp/rep-p/day-model";

import { PENDING_REASON_LABELS } from "./pending-days";
import type { PendingItem } from "./use-pending-days";

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** Só os dias com pendência, no formato da lista do ponto; "Abrir dia" mostra as opções de sempre do dia. */
export function PendingDaysList({ items, onOpen, onAnswer }: { items: PendingItem[]; onOpen: (date: string) => void; onAnswer: (date: string) => void }) {
  if (!items.length) return null;
  return (
    <section aria-label="Pendências do ponto" className="overflow-hidden rounded-ds-card border border-ds-warn/30 bg-ds-surface">
      <header className="border-b border-ds-divider bg-ds-warn-bg px-4 py-3">
        <h3 className="text-sm font-black text-ds-ink">Pendências · {items.length} {items.length === 1 ? "dia" : "dias"}</h3>
        <p className="text-xs text-ds-ink-2">Cada dia fica aqui até ser tratado. Abra o dia para pedir ajuste, pedir ausência ou alterar a classificação.</p>
      </header>
      <ul>
        {items.map((item) => (
          <li key={item.date} className="flex flex-wrap items-center gap-3 border-b border-ds-divider px-4 py-2.5 last:border-0">
            <span className="w-24 shrink-0"><strong className="font-ds-mono">{item.date.slice(8, 10)}/{item.date.slice(5, 7)}</strong> <span className="text-xs text-ds-ink-muted">{WEEKDAYS[new Date(`${item.date}T12:00:00Z`).getUTCDay()]}</span></span>
            <span className="min-w-0 flex-1 font-ds-mono text-[13px] font-bold">{item.day?.markings.length ? item.day.markings.map((marking) => fiscalClock(marking.markedAt)).join(" · ") : <span className="font-ds text-xs font-normal text-ds-ink-muted">sem batidas</span>}</span>
            <span className="flex flex-wrap gap-1.5">
              {item.reasons.map((reason) => <StatusPill key={reason} variant="warn">{PENDING_REASON_LABELS[reason]}</StatusPill>)}
              {item.returned ? <StatusPill variant="danger">Devolvido pelo RH</StatusPill> : null}
            </span>
            {item.returned ? <Button type="button" variant="ds-secondary" size="sm" onClick={() => onAnswer(item.date)}>Responder ao RH</Button> : null}
            <Button type="button" variant="ds-secondary" size="sm" onClick={() => onOpen(item.date)}>Abrir dia</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
