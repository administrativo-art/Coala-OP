"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, MessageSquare, Reply } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { SidePanel } from "@/components/patterns/side-panel";
import { cn } from "@/lib/utils";
import { portalRequest } from "./client";
import {
  PAYROLL_PORTAL, PAYROLL_PORTAL_RH, mergePortalItems, payrollPortalUrl, portalDateTime, portalErrorText, readPortalPayroll,
  type FindingReference, type MessageInput, type MessageQuote, type MessageResult,
  type PortalMessage, type PortalMessagesPage, type RhPayrollRequest,
} from "./payroll-portal-client";
import { usePayrollPortalPage } from "./use-payroll-portal-page";

type FindingOption = { reference: FindingReference; label: string };
type Mode = { kind: "accountant"; onExpired: () => void } | { kind: "rh"; memberId?: string; request: RhPayrollRequest };
const messageId = (message: PortalMessage) => message.id;
const mergePages = (old: PortalMessagesPage, next: PortalMessagesPage): PortalMessagesPage =>
  ({ ...next, messages: mergePortalItems(old.messages, next.messages, messageId) });

export function PayrollPortalConversation({ cycleId, uid, name, mode, findings = [], beforeConversation }: {
  cycleId: string; uid: string; name: string; mode: Mode; findings?: FindingOption[];
  beforeConversation?: (messages: PortalMessage[]) => ReactNode;
}) {
  const rh = mode.kind === "rh";
  const request = rh ? mode.request : undefined;
  const memberId = rh ? mode.memberId : undefined;
  const onExpired = !rh ? mode.onExpired : undefined;
  const read = useCallback((signal: AbortSignal, cursor?: string) => {
    const params = { view: "messages", cycleId, uid, cursor };
    return request
      ? request<PortalMessagesPage>(payrollPortalUrl(PAYROLL_PORTAL_RH, params), { signal, fallbackError: "Não foi possível ler a conversa." })
      : readPortalPayroll<PortalMessagesPage>(params, signal);
  }, [cycleId, uid, request]);
  const { data, loading, error, load, setData } = usePayrollPortalPage(read, mergePages, onExpired);
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState<PortalMessage | null>(null);
  const [quote, setQuote] = useState<MessageQuote | null>(null);
  const [findingId, setFindingId] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [notice, setNotice] = useState("");
  const attempt = useRef<MessageInput | null>(null);
  const write = useRef<AbortController | null>(null);
  const comment = useRef<HTMLTextAreaElement>(null);
  const headingId = useId();
  const errorId = useId();
  const listId = useId();
  useEffect(() => () => write.current?.abort(), []);

  const messages = [...(data?.messages ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const canWrite = !rh || !!memberId;
  const finding = findings.find((item) => item.reference.findingId === findingId)?.reference;

  function chooseReply(message: PortalMessage | null) {
    setReply(message);
    attempt.current = null;
    setSendError("");
    comment.current?.focus();
  }

  function showQuote(original: MessageQuote) {
    const row = document.getElementById(listId + original.id);
    if (row) row.focus();
    else setQuote(original);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canWrite || !data || !draft.trim() || write.current) return;
    const context = {
      cycleId, uid, text: draft.trim(), ...(reply ? { replyToMessageId: reply.id } : {}), ...(finding ? { finding } : {}),
    };
    const frozen = attempt.current && JSON.stringify({ ...context, operationId: attempt.current.operationId }) === JSON.stringify(attempt.current)
      ? attempt.current : { ...context, operationId: crypto.randomUUID() };
    attempt.current = frozen;
    const controller = new AbortController();
    write.current = controller;
    setSending(true);
    setSendError("");
    setNotice("");
    try {
      const result = request
        ? await request<MessageResult>(PAYROLL_PORTAL_RH, {
          method: "POST", json: { action: "message", ...frozen, memberId }, signal: controller.signal,
          headers: { "X-Request-Id": frozen.operationId }, fallbackError: "Não foi possível enviar o comentário.",
        })
        : await portalRequest<MessageResult>(PAYROLL_PORTAL, frozen, { signal: controller.signal, requestId: frozen.operationId });
      if (controller.signal.aborted) return;
      setData((old) => old ? { ...old, messages: mergePortalItems(old.messages, [result.message], messageId) } : old);
      attempt.current = null;
      setDraft("");
      setReply(null);
      setFindingId("");
      setNotice("Comentário enviado.");
      requestAnimationFrame(() => comment.current?.focus());
    } catch (cause) {
      if (controller.signal.aborted) return;
      if ((cause as { status?: number })?.status === 401) onExpired?.();
      setSendError(portalErrorText(cause, "Não foi possível enviar o comentário.", frozen.operationId));
      requestAnimationFrame(() => comment.current?.focus());
    } finally {
      if (write.current === controller) write.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  return <>
    {beforeConversation?.(messages)}
    <section aria-labelledby={headingId} className="min-w-0 rounded-ds-card border border-ds-border bg-ds-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-divider px-4 py-3">
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-extrabold">
          <MessageSquare aria-hidden className="h-4 w-4 text-ds-accent-ink" /> Conversa sobre {name}
        </h3>
        <Button type="button" variant="ds-ghost" size="sm" disabled={loading || sending} onClick={() => void load()}>Atualizar conversa</Button>
      </header>
      <div className="space-y-3 p-4">
        {loading ? <p role="status" className="text-xs text-ds-ink-muted">Carregando conversa…</p> : null}
        {error ? <p role="alert" className="text-sm text-ds-danger">{portalErrorText(error, "Não foi possível ler a conversa.")}</p> : null}
        {data?.nextCursor ? <Button type="button" variant="ds-secondary" size="sm" disabled={loading || sending}
          onClick={() => void load(data.nextCursor!)}>Carregar comentários anteriores</Button> : null}
        {!loading && !error && data && !messages.length && !data.nextCursor ? <p className="text-sm text-ds-ink-muted">Nenhum comentário nesta conversa.</p> : null}
        {messages.length ? <ol aria-label={`Comentários de ${name}`} className="space-y-3">{messages.map((message) => {
          const related = findings.find((item) => item.reference.findingId === message.finding?.findingId
            && item.reference.analysisHash === message.finding.analysisHash);
          const canReply = canWrite && (!rh || memberId === message.recipientMemberId);
          return <li key={message.id} id={listId + message.id} tabIndex={-1} className={cn(
            "rounded-ds-btn border border-ds-border p-3 focus-visible:ring-2 focus-visible:ring-ds-accent-ink",
            message.author.kind === "accountant" ? "ml-4 bg-ds-muted sm:ml-8" : "mr-4 sm:mr-8",
          )}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusPill variant={message.author.kind === "rh" ? "info" : "neutral"}>{message.author.kind === "rh" ? "RH" : "Contabilidade"}</StatusPill>
              <strong>{message.author.name}</strong><time dateTime={message.createdAt} className="text-ds-ink-muted">{portalDateTime(message.createdAt)}</time>
            </div>
            {message.finding ? <p className="mt-2 text-xs text-ds-ink-muted">{related ? `Sobre ${related.label}` : "Comentário sobre um achado do extrato"}</p> : null}
            {message.replyTo ? <button type="button" onClick={() => showQuote(message.replyTo!)}
              aria-label={`Ver comentário respondido de ${message.replyTo.author.name}`}
              className="mt-2 block w-full rounded-r-ds-sm border-l-[3px] border-ds-accent bg-ds-muted p-2 text-left text-xs focus-visible:ring-2 focus-visible:ring-ds-accent-ink">
              <strong>{message.replyTo.author.name}</strong><span className="line-clamp-2 whitespace-pre-wrap break-words">{message.replyTo.text}</span>
            </button> : message.replyToMessageId ? <p className="mt-2 text-xs text-ds-ink-muted">Comentário citado indisponível.</p> : null}
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">{message.text}</p>
            {canReply ? <div className="mt-1 flex justify-end"><Button type="button" variant="ds-ghost" size="sm" disabled={sending}
              onClick={() => chooseReply(message)}><Reply aria-hidden className="h-4 w-4" />Responder</Button></div> : null}
          </li>;
        })}</ol> : null}
      </div>
      {canWrite ? <form onSubmit={(event) => void submit(event)} className="space-y-3 border-t border-ds-divider p-4">
        {rh && findings.length ? <label className="block space-y-1 text-xs font-semibold"><span>Achado do extrato (opcional)</span>
          <span className="relative block">
            <select value={finding?.findingId ?? ""} disabled={sending} onChange={(event) => { setFindingId(event.target.value); attempt.current = null; setSendError(""); }}
              className="block min-h-11 w-full appearance-none truncate rounded-ds-sm border border-ds-border-input bg-ds-surface pl-2 pr-9 text-sm">
              <option value="">Comentário geral</option>
              {findings.map(({ reference, label }) => <option key={reference.findingId} value={reference.findingId}>{label}</option>)}
            </select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3.5 h-4 w-4" />
          </span></label> : null}
        {reply ? <div aria-label="Comentário selecionado para resposta" className="space-y-1 rounded-ds-btn border-l-[3px] border-ds-accent bg-ds-muted p-3 text-xs">
          <p className="font-bold">Respondendo a {reply.author.name}</p>
          <p className="line-clamp-3 whitespace-pre-wrap break-words">{reply.text}</p>
          <Button type="button" size="sm" variant="ds-link" disabled={sending} onClick={() => chooseReply(null)}>Cancelar citação</Button>
        </div> : null}
        <label className="block space-y-1 text-xs font-semibold">{rh ? "Comentário para o contador" : "Comentário para o RH"}
          <textarea ref={comment} value={draft} onChange={(event) => { setDraft(event.target.value); attempt.current = null; setSendError(""); }}
            rows={3} maxLength={2000} readOnly={sending} aria-invalid={sendError ? true : undefined}
            aria-describedby={sendError ? errorId : undefined}
            className="block w-full resize-y rounded-ds-btn border border-ds-border-input bg-ds-input p-3 text-sm font-normal focus-visible:ring-2 focus-visible:ring-ds-accent-ink" />
        </label>
        {rh && finding ? <p className="text-xs text-ds-ink-muted">Informe no comentário o motivo e o ajuste solicitado ao contador.</p> : null}
        {sendError ? <p id={errorId} role="alert" className="text-xs text-ds-danger">{sendError}</p> : null}
        {notice ? <p role="status" className="text-xs text-ds-ok">{notice}</p> : null}
        <div className="flex justify-end"><Button type="submit" variant="primary-modal" disabled={!data || loading || sending || !draft.trim()}>
          {sending ? "Enviando comentário…" : "Enviar comentário"}</Button></div>
      </form> : rh ? <p className="border-t border-ds-divider px-4 py-3 text-xs text-ds-ink-muted">Consulta de comentários.</p> : null}
    </section>
    <SidePanel open={!!quote} onOpenChange={(open) => { if (!open) setQuote(null); }} title="Comentário citado">
      {quote ? <div className="space-y-2 text-sm"><p className="font-bold">{quote.author.name} · {portalDateTime(quote.createdAt)}</p>
        <p className="whitespace-pre-wrap break-words">{quote.text}</p></div> : null}
    </SidePanel>
  </>;
}
