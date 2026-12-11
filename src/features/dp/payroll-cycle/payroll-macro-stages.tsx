"use client";

import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

/** Vista de conteúdo exibida. As oito vistas se agrupam em quatro etapas macro. */
export type PayrollMacroStage = "point" | "accountant" | "statement" | "receipts" | "finance" | "payment" | "documents" | "conversations";

type Macro = { id: "point" | "payroll" | "payment" | "documents"; label: string; parts: Array<{ id: PayrollMacroStage; label: string }> };

/** Etapas macro confirmadas no plano do fechamento e prévia aplicada em 09/12/2026. Navegar entre elas não muda estado. */
export const PAYROLL_MACROS: Macro[] = [
  { id: "point", label: "Fechamento do ponto", parts: [{ id: "point", label: "Fechamento do ponto" }] },
  { id: "payroll", label: "Fechamento da folha", parts: [
    { id: "accountant", label: "Enviar ao contador" },
    { id: "statement", label: "Extrato" },
    { id: "receipts", label: "Recibos" },
    { id: "finance", label: "Financeiro" },
  ] },
  { id: "payment", label: "Pagamento", parts: [{ id: "payment", label: "Pagamento" }] },
  { id: "documents", label: "Documentos e assinatura", parts: [
    { id: "documents", label: "Entrega e assinatura" },
    { id: "conversations", label: "Conversas" },
  ] },
];

/** Espera pelos recibos, separada pela situação do pedido ao contador (`payrollStageStatus`). */
const RECEIPTS_WAIT: Record<string, string> = {
  receipts_not_requested: "Recibos não solicitados", receipt_request_sending: "Solicitando recibos",
  receipt_request_unconfirmed: "Pedido sem confirmação", awaiting_receipts: "Aguardando recibos",
};
const STATEMENT_APPROVED = [...Object.keys(RECEIPTS_WAIT), "receipt_review", "financial_handoff", "documents_available"];
const SENT = ["awaiting_statement", "statement_review", ...STATEMENT_APPROVED];
const PAYROLL_STATUS: Record<string, string> = {
  prepared: "Pronto para enviar", awaiting_statement: "Aguardando extrato", statement_review: "Extrato em revisão",
  ...RECEIPTS_WAIT, receipt_review: "Recibos em conferência",
};

type PartState = { label: string; done: boolean };

/** Só o estado canônico do ciclo prova o andamento de uma parte; sem prova, nada é exibido. */
function partState(part: PayrollMacroStage, cycleStatus: string): PartState | null {
  const state = (label: string, done = false) => ({ label, done });
  if (part === "accountant") return SENT.includes(cycleStatus) ? state("Enviado", true) : cycleStatus === "prepared" ? state("Pronto para enviar") : cycleStatus ? state("Em andamento") : null;
  if (part === "statement") return STATEMENT_APPROVED.includes(cycleStatus) ? state("Aprovado", true) : cycleStatus === "statement_review" ? state("Em revisão") : cycleStatus === "awaiting_statement" ? state("Aguardando extrato") : null;
  // Recibos e ordens avançam por pessoa: o ciclo não prova a conclusão de nenhum dos dois.
  if (part === "receipts") return ["receipt_review", "financial_handoff", "documents_available"].includes(cycleStatus) ? state("Em conferência") : RECEIPTS_WAIT[cycleStatus] ? state(RECEIPTS_WAIT[cycleStatus]) : null;
  if (part === "finance") return ["receipt_review", "financial_handoff", "documents_available"].includes(cycleStatus) ? state("Por pessoa") : null;
  return null;
}

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink focus-visible:ring-offset-2";

export function PayrollMacroStages({ active, onChange, canPoint, pointStatus, payrollBlocked, cycleStatus }: {
  active: PayrollMacroStage; onChange: (stage: PayrollMacroStage) => void; canPoint: boolean;
  pointStatus?: "loading" | "open" | "closed"; payrollBlocked?: boolean; cycleStatus?: string | null;
}) {
  const macros = PAYROLL_MACROS.filter((macro) => canPoint || macro.id !== "point");
  const current = PAYROLL_MACROS.find((macro) => macro.parts.some((part) => part.id === active))!;
  const blocked = Boolean(payrollBlocked) && pointStatus !== "loading";
  const statusOf = (macro: Macro) => {
    if (macro.id === "point") return pointStatus === "closed" ? "Fechada" : pointStatus === "open" ? "Aberta" : "Consultando";
    if (blocked) return "Aguardando Ponto";
    // Pagamento e assinatura não têm conclusão agregada: uma página consultada não prova a regional inteira.
    if (macro.id !== "payroll" || !cycleStatus) return "A consultar";
    return PAYROLL_STATUS[cycleStatus] ?? "Em andamento";
  };
  return <div className="space-y-2">
    <nav aria-label="Etapas do fechamento mensal">
      <ol className={cn("grid grid-cols-2 gap-2", macros.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
        {macros.map((macro, index) => {
          const selected = macro.id === current.id;
          const done = macro.id === "point" && pointStatus === "closed";
          return <li key={macro.id}>
            <button type="button" onClick={() => { if (!selected) onChange(macro.parts[0].id); }} aria-current={selected ? "step" : undefined}
              className={cn("flex h-full min-h-14 w-full items-center gap-2.5 rounded-ds-btn-lg border px-3 py-2.5 text-left", focusRing,
                selected ? "border-ds-dark bg-ds-dark" : "border-ds-border bg-ds-surface hover:bg-ds-muted")}>
              <span aria-hidden="true" className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black",
                done ? "bg-ds-ok text-white" : selected ? "bg-ds-surface text-ds-ink" : "bg-ds-neutral-bg text-ds-ink-muted")}>
                {done ? <Check className="h-4 w-4" strokeWidth={3} /> : index + 1}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-[13px] font-extrabold leading-[17px] sm:text-sm sm:leading-[18px]", selected ? "text-ds-on-dark" : "text-ds-ink")}>{macro.label}</span>
                <span className={cn("block text-[11px] font-semibold leading-4", selected ? "text-ds-on-dark-sub" : "text-ds-ink-muted")}>{statusOf(macro)}</span>
              </span>
            </button>
          </li>;
        })}
      </ol>
    </nav>
    {current.parts.length > 1 ? <nav aria-label={`Partes de ${current.label}`}>
      <ol className={cn("grid grid-cols-2 gap-2", current.parts.length === 4 ? "lg:grid-cols-4" : "")}>
        {current.parts.map((part, index) => {
          const state = !blocked && cycleStatus ? partState(part.id, cycleStatus) : null;
          const selected = active === part.id;
          return <li key={part.id}>
            <button type="button" onClick={() => onChange(part.id)} aria-current={selected ? "step" : undefined}
              className={cn("flex h-full min-h-12 w-full items-center gap-2 rounded-ds-btn border bg-ds-surface px-2.5 py-2 text-left", focusRing,
                selected ? "border-ds-ink shadow-[inset_0_0_0_1px_var(--ds-ink)]" : "border-ds-border hover:bg-ds-muted")}>
              <span aria-hidden="true" className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-black",
                state?.done ? "bg-ds-ok text-white" : selected ? "bg-ds-accent-ink text-white" : "border border-ds-border-input text-ds-ink-muted")}>
                {state?.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : index + 1}
              </span>
              <span className="min-w-0">
                <span aria-hidden="true" className="block text-[10px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-muted">Etapa {index + 1}</span>
                <span className="block text-[13px] font-extrabold leading-[17px] text-ds-ink">{part.label}</span>
                {state ? <>{" "}<span className="block text-[11px] font-semibold leading-4 text-ds-ink-muted">{state.label}</span></> : null}
              </span>
            </button>
          </li>;
        })}
      </ol>
    </nav> : null}
  </div>;
}
