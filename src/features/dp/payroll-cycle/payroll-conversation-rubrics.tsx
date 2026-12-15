"use client";

import React, { useState } from "react";
import { ChevronDown } from "lucide-react";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { cn } from "@/lib/utils";
import { canSendSummary, rectifyCount, rubricStatusLabel, type RubricStatus } from "./payroll-chat-model";

export type RubricRow = { key: string; code: string; name: string; side: string; amountCents: number;
  review: { status: RubricStatus; conclusion: string | null };
  suggestion: { rule: string; verdict: "verify"; text: string; facts: string[] } };
const brl = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const pillOf = (status: RubricStatus) => (status === "clarified" ? "ok" : status === "rectify" ? "warn" : "neutral") as "ok" | "warn" | "neutral";

/**
 * Painel "Rubricas a tratar" ao lado da conversa (nome de trabalho; o nome final está em aberto). Recolhe com um clique, cada
 * rubrica também. A regra só sugere: o RH edita a conclusão e marca Esclarecida ou Retificar; o resumo só sai com tudo decidido.
 */
export function PayrollConversationRubrics(props: { rubrics: RubricRow[]; summaryPending: boolean; busy: boolean; disabled?: boolean;
  onDecide: (code: string, status: "clarified" | "rectify", conclusion: string) => void; onSendSummary: () => void }) {
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const reviews = props.rubrics.map((rubric) => rubric.review);
  const decided = reviews.filter((review) => review.status !== "analysis").length;
  const ready = canSendSummary(reviews), toRectify = rectifyCount(reviews);
  if (collapsed) return <aside aria-label="Rubricas a tratar (recolhido)" className="flex w-12 shrink-0 flex-col items-center gap-2 rounded-ds-xl border border-ds-border bg-ds-surface py-3">
    <button type="button" aria-expanded="false" aria-label="Abrir rubricas a tratar" className="rounded-ds-sm p-1 hover:bg-ds-muted" onClick={() => setCollapsed(false)}><ChevronDown aria-hidden="true" className="h-4 w-4 rotate-90" /></button>
    {props.rubrics.map((rubric, index) => <span key={rubric.key} title={`${rubric.name}: ${rubricStatusLabel(rubric.review.status)}`}
      className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs font-extrabold", rubric.review.status === "analysis" ? "bg-ds-neutral-bg text-ds-neutral" : rubric.review.status === "clarified" ? "bg-ds-ok-bg text-ds-ok" : "bg-ds-warn-bg text-ds-warn")}>{index + 1}</span>)}
  </aside>;
  return <aside aria-label="Rubricas a tratar" data-ui="payroll-conversation-rubrics" className="flex w-full shrink-0 flex-col gap-3 rounded-ds-xl border border-ds-border bg-ds-surface p-3 md:w-80">
    <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-extrabold text-ds-ink">Rubricas a tratar</h3>
      <button type="button" aria-expanded="true" aria-label="Recolher rubricas a tratar" className="rounded-ds-sm p-1 hover:bg-ds-muted" onClick={() => setCollapsed(true)}><ChevronDown aria-hidden="true" className="h-4 w-4 -rotate-90" /></button></div>
    <p className="text-xs text-ds-ink-muted" role="status">{decided} de {props.rubrics.length} decididas</p>
    {!props.rubrics.length ? <p className="text-sm text-ds-ink-muted">A colaboradora ainda não apontou rubricas. Quando apontar, elas aparecem aqui.</p> : null}
    <ul className="flex flex-col gap-2">{props.rubrics.map((rubric, index) => {
      const expanded = open[rubric.key] ?? rubric.review.status === "analysis";
      const text = drafts[rubric.key] ?? rubric.review.conclusion ?? rubric.suggestion.text;
      return <li key={rubric.key} className="rounded-ds-btn-lg border border-ds-border bg-white">
        <button type="button" aria-expanded={expanded} className="flex w-full items-center gap-2 px-3 py-2 text-left" onClick={() => setOpen((old) => ({ ...old, [rubric.key]: !expanded }))}>
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ds-accent-soft text-[11px] font-extrabold">{index + 1}</span>
          <span className="min-w-0 flex-1"><strong className="block truncate text-sm text-ds-ink">{rubric.name}</strong><span className="text-xs text-ds-ink-muted">{brl(rubric.amountCents)}</span></span>
          <StatusPill variant={pillOf(rubric.review.status)}>{rubricStatusLabel(rubric.review.status)}</StatusPill>
          <ChevronDown aria-hidden="true" className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")} /></button>
        {expanded ? <div className="space-y-2 border-t border-ds-divider px-3 py-2">
          <p className="text-xs font-bold text-ds-ink-muted">Sugestão da regra · Verificar</p>
          <p className="text-sm text-ds-ink">{rubric.suggestion.text}</p>
          {rubric.suggestion.facts.length ? <ul className="list-disc space-y-0.5 pl-4 text-xs text-ds-ink-muted">{rubric.suggestion.facts.map((fact) => <li key={fact}>{fact}</li>)}</ul> : null}
          <label className="block text-xs font-bold text-ds-ink-muted">Conclusão para a colaboradora
            <textarea className="mt-1 min-h-20 w-full rounded-ds-sm border border-ds-border p-2 text-sm font-normal text-ds-ink" value={text} disabled={props.disabled}
              onChange={(event) => setDrafts((old) => ({ ...old, [rubric.key]: event.target.value }))} />
            {rubric.review.status === "rectify" || text.trim() ? <span className="mt-1 block text-xs font-normal text-ds-ink-muted">Este texto vai à colaboradora e, se a rubrica for corrigida, ao contador no portal. Não escreva valores, CPF nem dados de saúde.</span> : null}</label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="xs" variant={rubric.review.status === "clarified" ? "default" : "ds-secondary"} disabled={props.busy || props.disabled || text.trim().length < 5}
              onClick={() => props.onDecide(rubric.code, "clarified", text.trim())}>Marcar como esclarecida</Button>
            <Button type="button" size="xs" variant={rubric.review.status === "rectify" ? "default" : "ds-secondary"} disabled={props.busy || props.disabled || text.trim().length < 5}
              onClick={() => props.onDecide(rubric.code, "rectify", text.trim())}>Marcar para retificar</Button></div>
        </div> : null}</li>;
    })}</ul>
    {props.summaryPending ? <p className="text-xs text-ds-ink-muted">Resumo enviado · aguardando a colaboradora. Mudar uma decisão cancela esse resumo; marcar como esclarecida retira o pedido ao contador.</p> : null}
    {confirming
      ? <InlineConfirm message={toRectify ? `Enviar o resumo e pedir a correção de ${toRectify} rubrica(s) ao Portal do Contador? O pedido não depende de a colaboradora confirmar.` : "Enviar o resumo à colaboradora?"}
        confirmLabel={toRectify ? "Enviar e pedir correção" : "Enviar resumo"} loadingLabel="Enviando…" loading={props.busy} onConfirm={() => { setConfirming(false); props.onSendSummary(); }} onCancel={() => setConfirming(false)} />
      : <Button type="button" disabled={!ready || props.busy || props.disabled} onClick={() => setConfirming(true)}>{toRectify ? "Enviar resumo e pedir correção" : "Enviar resumo à colaboradora"}</Button>}
    {!ready && props.rubrics.length ? <p className="text-xs text-ds-ink-muted">Decida todas as rubricas para enviar o resumo.</p> : null}
  </aside>;
}
