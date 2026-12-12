"use client";

import React, { useState, type ReactNode } from "react";
import { Send } from "lucide-react";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { PersonAvatar } from "@/components/patterns/person-avatar";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { cn } from "@/lib/utils";
import { formatChatTime, groupMessagesByDay, rubricStatusLabel, summaryStateLabel, type ChatMessage } from "./payroll-chat-model";

export type PayrollChatComposer = { value: string; onChange: (value: string) => void; onSubmit: () => void; busy: boolean;
  placeholder?: string; submitLabel: string;
  /** Com texto, o envio pede confirmação inline antes de sair (resposta do RH). */
  confirmMessage?: string; confirmLabel?: string };
export type PayrollChatProps = {
  viewer: "employee" | "hr";
  title: string; subtitle?: string; person: { name: string; photoUrl: string | null };
  status: "open" | "closed"; messages: ChatMessage[]; rubrics: Array<{ key: string; name: string }>;
  notice?: string | null; error?: string | null; now?: Date;
  composer?: PayrollChatComposer;
  /** Só a colaboradora encerra; o botão fica no cabeçalho depois da primeira mensagem. */
  onCloseConversation?: () => void;
  summaryActions?: { busy: boolean; onConfirm: (summaryId: string) => void; onDoubt: (summaryId: string, message: string) => void };
  footer?: ReactNode;
};

/** Painel claro de conversa do recibo (sistema e atendimento do RH): foto de quem fala, separador por dia, resumo e campo em pílula. */
export function PayrollChat(props: PayrollChatProps) {
  const { viewer, person, messages, rubrics, status, composer, summaryActions } = props;
  const [confirming, setConfirming] = useState(false);
  const [doubtFor, setDoubtFor] = useState<string | null>(null);
  const [doubt, setDoubt] = useState("");
  const groups = groupMessagesByDay(messages, props.now ?? new Date());
  const canClose = viewer === "employee" && status === "open" && messages.length > 0 && props.onCloseConversation;
  const submit = () => { if (composer?.confirmMessage && !confirming) { setConfirming(true); return; } setConfirming(false); composer?.onSubmit(); };
  return <section aria-label={`Conversa de ${props.title}`} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-ds-xl border border-ds-border bg-ds-surface" data-ui="payroll-chat">
    <header className="flex items-center gap-3 border-b border-ds-divider bg-white px-4 py-3">
      <PersonAvatar name={person.name} avatarUrl={person.photoUrl} size={40} />
      <div className="min-w-0 flex-1"><h3 className="truncate text-sm font-extrabold text-ds-ink">{props.title}</h3>
        {props.subtitle ? <p className="truncate text-xs text-ds-ink-muted">{props.subtitle}</p> : null}</div>
      {status === "closed" ? <StatusPill variant="neutral">Encerrada</StatusPill> : null}
      {canClose ? <Button type="button" size="xs" variant="ds-secondary" onClick={props.onCloseConversation}>Encerrar conversa</Button> : null}
    </header>
    {rubrics.length ? <div className="border-b border-ds-divider px-4 py-2"><p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-ink-faint">Sobre</p>
      <ul aria-label="Rubricas desta conversa" className="mt-1 flex flex-wrap gap-1.5">{rubrics.map((rubric) =>
        <li key={rubric.key} className="rounded-full bg-ds-accent-soft px-2.5 py-0.5 text-xs font-bold text-ds-ink">{rubric.name}</li>)}</ul></div> : null}
    <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
      {!messages.length ? <p className="text-sm text-ds-ink-muted">Nenhuma mensagem ainda. A conversa começa com a primeira mensagem.</p> : null}
      {groups.map((group) => <div key={group.dayKey} className="space-y-2">
        <p className="flex items-center gap-3 text-[11px] font-bold text-ds-ink-muted"><span className="h-px flex-1 bg-ds-divider" />{group.label}<span className="h-px flex-1 bg-ds-divider" /></p>
        <ol aria-label={`Mensagens de ${group.label}`} aria-live="polite" className="flex flex-col gap-2">{group.items.map((item) => {
          const mine = item.authorRole === (viewer === "employee" ? "employee" : "hr");
          const name = item.authorName || (item.authorRole === "hr" ? "RH" : person.name);
          return <li key={item.id} data-author={item.authorRole} data-kind={item.kind} className={cn("flex max-w-[92%] gap-2", mine ? "flex-row-reverse self-end" : "self-start")}>
            <PersonAvatar name={name} avatarUrl={item.authorPhotoUrl} size={28} />
            <div className={cn("min-w-0 rounded-ds-btn-lg border px-3 py-2", mine ? "border-ds-accent-soft bg-ds-accent-soft" : "border-ds-border bg-white")}>
              <p className="text-xs text-ds-ink-muted"><strong className="text-ds-ink">{name}</strong>{item.authorRole === "hr" ? " · RH" : ""} · {formatChatTime(item.at)}</p>
              {item.kind === "summary" ? <div data-ui="payroll-chat-summary" className="mt-1 space-y-2">
                <p className="text-sm font-extrabold text-ds-ink">Resumo do RH</p>
                <ul className="space-y-1.5">{(item.summary?.items ?? []).map((entry) => <li key={entry.key} className="text-sm">
                  <span className="mr-2 font-semibold text-ds-ink">{entry.name}</span>
                  <StatusPill variant={entry.status === "rectify" ? "warn" : "ok"}>{rubricStatusLabel(entry.status)}</StatusPill>
                  {entry.conclusion ? <span className="mt-0.5 block whitespace-pre-wrap break-words text-ds-ink-muted">{entry.conclusion}</span> : null}</li>)}</ul>
                {item.state ? <p className="text-xs font-bold text-ds-ink-muted">{summaryStateLabel(item.state)}</p> : null}
                {viewer === "employee" && item.state === "pending" && summaryActions ? (doubtFor === item.id
                  ? <div className="space-y-2"><label className="block text-sm">O que ainda não ficou claro?<textarea className="mt-1 min-h-20 w-full rounded-ds-sm border border-ds-border p-2" value={doubt} onChange={(event) => setDoubt(event.target.value)} /></label>
                    <div className="flex gap-2"><Button type="button" size="xs" disabled={summaryActions.busy || !doubt.trim()} onClick={() => { summaryActions.onDoubt(item.id, doubt.trim()); setDoubt(""); setDoubtFor(null); }}>Pedir revisão</Button>
                      <Button type="button" size="xs" variant="ds-secondary" onClick={() => setDoubtFor(null)}>Voltar</Button></div></div>
                  : <div className="flex flex-wrap gap-2"><Button type="button" size="xs" disabled={summaryActions.busy} onClick={() => summaryActions.onConfirm(item.id)}>Está esclarecido</Button>
                    <Button type="button" size="xs" variant="ds-secondary" disabled={summaryActions.busy} onClick={() => setDoubtFor(item.id)}>Ainda tenho dúvida</Button></div>) : null}
              </div> : <p className="whitespace-pre-wrap break-words text-sm text-ds-ink">{item.text}</p>}
            </div></li>;
        })}</ol></div>)}
    </div>
    <div className="space-y-2 border-t border-ds-divider bg-white px-4 py-3">
      {props.notice ? <p className="text-xs text-ds-ink-muted">{props.notice}</p> : null}
      {props.error ? <p role="alert" className="text-sm text-ds-danger">{props.error}</p> : null}
      {composer && status === "open" ? (confirming && composer.confirmMessage
        ? <InlineConfirm message={composer.confirmMessage} confirmLabel={composer.confirmLabel ?? composer.submitLabel} loadingLabel="Enviando…" loading={composer.busy}
          onConfirm={submit} onCancel={() => setConfirming(false)} />
        : <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (composer.value.trim() && !composer.busy) submit(); }}>
          <textarea aria-label={composer.placeholder ?? "Escreva uma mensagem"} placeholder={composer.placeholder ?? "Escreva uma mensagem"} rows={1}
            className="max-h-32 min-h-10 flex-1 resize-none rounded-[20px] border border-ds-border bg-ds-surface px-4 py-2 text-sm" value={composer.value}
            onChange={(event) => { setConfirming(false); composer.onChange(event.target.value); }} />
          <Button type="submit" size="icon" aria-label={composer.submitLabel} className="h-10 w-10 shrink-0 rounded-full" disabled={composer.busy || !composer.value.trim()}><Send aria-hidden="true" className="h-4 w-4" /></Button>
        </form>) : null}
      {status === "closed" ? <p className="text-xs text-ds-ink-muted">Conversa encerrada. {viewer === "employee" ? "Você pode abrir outra quando precisar." : "Fica só o histórico."}</p> : null}
      {props.footer}
    </div>
  </section>;
}
