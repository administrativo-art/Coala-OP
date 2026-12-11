"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { PersonAvatar } from "@/components/patterns/person-avatar";
import { StatusPill, type StatusPillVariant } from "@/components/ui/status-pill";
import { cn } from "@/lib/utils";

export const payrollMoney = (cents: number | null) => cents === null ? "Valor ilegível" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink focus-visible:ring-offset-2";

/** Um cartão por assunto: título em caixa alta, selo de estado à direita, ações no pé, à direita. */
export function PayrollCard({ title, status, children, actions, className }: {
  title: string; status?: { label: string; variant: StatusPillVariant } | null; children: ReactNode; actions?: ReactNode; className?: string;
}) {
  const headingId = useId();
  return <section aria-labelledby={headingId} className={cn("min-w-0 rounded-ds-card border border-ds-border bg-ds-surface", className)}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-divider px-4 py-3">
      <h3 id={headingId} className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-muted">{title}</h3>
      {status ? <StatusPill variant={status.variant} className="h-auto min-h-[21px] whitespace-normal">{status.label}</StatusPill> : null}
    </header>
    <div className="space-y-3 px-4 py-3.5 text-sm text-ds-ink">{children}</div>
    {actions ? <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-ds-divider px-4 py-3">{actions}</footer> : null}
  </section>;
}

/** Linha de pessoa: toca para abrir. O resumo desce para a segunda linha no celular. */
export function PayrollPersonRow({ name, subtitle, chips, summary, children, defaultOpen = false, onToggle }: {
  name: string; subtitle?: ReactNode; chips?: ReactNode; summary?: ReactNode; children: ReactNode; defaultOpen?: boolean; onToggle?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return <div data-ui="payroll-person-row" className="rounded-ds-btn-lg border border-ds-border bg-ds-surface">
    <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => { setOpen(!open); onToggle?.(!open); }}
      className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-ds-btn-lg px-3 py-3 text-left hover:bg-ds-muted", focusRing)}>
      <ChevronDown aria-hidden="true" className={cn("h-4 w-4 shrink-0 text-ds-ink-muted transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
      <PersonAvatar name={name} size={36} />
      <span className="min-w-0 flex-1 basis-40">
        <span className="block break-words text-[15px] font-extrabold text-ds-ink">{name}</span>
        {subtitle ? <span className="block text-xs text-ds-ink-muted">{subtitle}</span> : null}
        {chips ? <span className="mt-1 flex flex-wrap gap-1">{chips}</span> : null}
      </span>
      {summary ? <span className="flex w-full flex-wrap items-end justify-between gap-x-5 gap-y-1 sm:w-auto sm:justify-end">{summary}</span> : null}
    </button>
    {open ? <div id={bodyId} className="space-y-3 border-t border-ds-divider px-3 py-3 text-sm sm:px-4">{children}</div> : null}
  </div>;
}

export function PayrollAmount({ label, value, emphasis }: { label: string; value: number | null; emphasis?: boolean }) {
  return <span className={cn("block text-right", emphasis && "sm:border-l sm:border-ds-border sm:pl-5")}>
    <span className="block text-[10px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-muted">{label}</span>
    <span className={cn("block font-ds-mono font-bold text-ds-ink", emphasis ? "text-base" : "text-[13px]")}>{value === null ? "—" : payrollMoney(value)}</span>
  </span>;
}

/** Seção recolhível dentro de uma pessoa aberta; começa aberta quando ainda há algo a fazer nela. */
export function PayrollDisclosure({ title, aside, defaultOpen = false, tone = "plain", children }: {
  title: string; aside?: ReactNode; defaultOpen?: boolean; tone?: "plain" | "attention"; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  return <div className={cn("rounded-ds-btn border", tone === "attention" ? "border-ds-alert-border bg-ds-alert-bg" : "border-ds-border bg-ds-input")}>
    <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}
      className={cn("flex min-h-11 w-full items-center justify-between gap-3 rounded-ds-btn px-3 py-2 text-left", focusRing)}>
      <span className={cn("flex items-center gap-2 text-[13px] font-extrabold", tone === "attention" ? "text-ds-alert-ink" : "text-ds-ink")}>
        <ChevronDown aria-hidden="true" className={cn("h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />{title}
      </span>
      {aside ? <span className="text-xs text-ds-ink-muted">{aside}</span> : null}
    </button>
    {open ? <div id={bodyId} className="space-y-2 border-t border-ds-divider px-3 py-3">{children}</div> : null}
  </div>;
}
