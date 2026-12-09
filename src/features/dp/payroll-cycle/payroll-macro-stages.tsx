"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export type PayrollMacroStage = "point" | "accountant" | "statement" | "receipts" | "payment" | "documents" | "conversations";

const stages: Array<{ id: PayrollMacroStage; label: string }> = [
  { id: "point", label: "Ponto" },
  { id: "accountant", label: "Contador" },
  { id: "statement", label: "Extrato" },
  { id: "receipts", label: "Recibos e financeiro" },
  { id: "payment", label: "Pagamento" },
  { id: "documents", label: "Documentos e assinatura" },
  { id: "conversations", label: "Conversas" },
];

export function PayrollMacroStages({ active, onChange, canPoint, pointStatus, payrollBlocked, cycleStatus }: {
  active: PayrollMacroStage; onChange: (stage: PayrollMacroStage) => void; canPoint: boolean;
  pointStatus?: "loading" | "open" | "closed"; payrollBlocked?: boolean; cycleStatus?: string | null;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const revealActive = () => {
      const selected = list.querySelector<HTMLElement>('[aria-current="step"]');
      if (!selected) return;
      const visible = list.getBoundingClientRect(), item = selected.getBoundingClientRect();
      if (item.left < visible.left || item.right > visible.right)
        list.scrollTo({ left: Math.max(0, list.scrollLeft + item.left - visible.left - 12), behavior: "instant" });
    };
    revealActive();
    const observer = new ResizeObserver(revealActive);
    observer.observe(list);
    return () => observer.disconnect();
  }, [active]);
  return <nav aria-label="Etapas do fechamento mensal" className="rounded-ds-card border border-ds-border bg-ds-surface p-3">
    <ol ref={listRef} className="flex gap-2 overflow-x-auto pb-1">
      {stages.filter((stage) => canPoint || stage.id !== "point").map((stage, index) => {
        const sent = ["awaiting_statement", "statement_review", "awaiting_receipts", "receipt_review", "financial_handoff", "documents_available"].includes(cycleStatus ?? "");
        const statementApproved = ["awaiting_receipts", "receipt_review", "financial_handoff", "documents_available"].includes(cycleStatus ?? "");
        const status = stage.id === "point" ? pointStatus === "closed" ? "Fechada" : pointStatus === "open" ? "Aberta" : "Consultando"
          : payrollBlocked ? "Aguardando Ponto"
          : stage.id === "accountant" ? sent ? "Enviado" : cycleStatus === "prepared" ? "Pronto para enviar" : cycleStatus ? "Em andamento" : "A consultar"
          : stage.id === "statement" ? statementApproved ? "Aprovado" : cycleStatus === "statement_review" ? "Em revisão" : sent ? "Aguardando extrato" : "A consultar"
          : stage.id === "receipts" ? ["receipt_review", "financial_handoff", "documents_available"].includes(cycleStatus ?? "") ? "Em conferência" : statementApproved ? "Aguardando recibos" : "A consultar"
          : "A consultar";
        return <li key={stage.id} className="min-w-[126px] flex-1">
          <button type="button" onClick={() => onChange(stage.id)} aria-current={active === stage.id ? "step" : undefined}
            className={cn("h-full w-full rounded-ds-btn border px-3 py-2 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink",
              active === stage.id ? "border-ds-accent-ink bg-ds-accent-ink/10" : "border-ds-border bg-ds-surface hover:bg-ds-neutral-bg")}>
            <span className="block text-[10px] font-bold uppercase tracking-wide text-ds-ink-muted">{index + 1} · {status}</span>
            <span className="block text-sm font-bold text-ds-ink">{stage.label}</span>
          </button>
        </li>;
      })}
    </ol>
    <p className="mt-1 text-xs text-ds-ink-muted sm:hidden">Deslize para ver as demais etapas.</p>
  </nav>;
}
