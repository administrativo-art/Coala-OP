"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { LiftRow } from "@/components/patterns/lift-row";
import { SidePanel } from "@/components/patterns/side-panel";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { useAuth } from "@/hooks/use-auth";

type QueueItem = { id: string; competence: string; displayName: string | null; waitingFor: "hr" | "employee"; revision: number; openedAt: string };
type Queue = { items: QueueItem[]; nextUnitCursor: string | null; nextConversationCursor: string | null };
type Message = { id: string; sequence: number; authorRole: "hr" | "employee"; authorName: string | null; text: string; at: string };
type Detail = { conversation: QueueItem & { status: string; deadlineAt: string | null }; messages: { items: Message[]; nextCursor: string | null } };
const dateTime = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" }) : "—";
const month = (value: string) => `${value.slice(5, 7)}/${value.slice(0, 4)}`;

export function PayrollConversationQueue() {
  const { firebaseUser, permissions } = useAuth();
  const allowed = permissions.dp?.view === true && permissions.dp?.payslips?.respond === true;
  const [items, setItems] = useState<QueueItem[]>([]);
  const [unitCursor, setUnitCursor] = useState<string | null>(null);
  const [conversationCursor, setConversationCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [attempt, setAttempt] = useState<Record<string, unknown> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [descending, setDescending] = useState(false);
  const request = useCallback(<T,>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) =>
    authenticatedApiRequest<T>(path, { ...init, getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null) }), [firebaseUser]);
  const load = useCallback(async (nextUnit?: string | null, nextConversation?: string | null, append = false) => {
    if (!allowed) return; setLoading(true); setError("");
    try { const params = new URLSearchParams({ limit: "25" });
      if (nextUnit) params.set("unitCursor", nextUnit); if (nextConversation) params.set("conversationCursor", nextConversation);
      const result = await request<Queue>(`/api/dp/payroll-cycles/conversations?${params}`, { fallbackError: "Não foi possível consultar a fila de contracheques." });
      setItems((old) => append ? [...old, ...result.items] : result.items);
      setUnitCursor(result.nextUnitCursor); setConversationCursor(result.nextConversationCursor);
    } catch (cause) { setError(errorMessageOf(cause, "Não foi possível carregar a fila.")); }
    finally { setLoading(false); }
  }, [allowed, request]);
  useEffect(() => { setItems([]); setDetail(null); setUnitCursor(null); setConversationCursor(null); void load(); }, [load]);
  const open = async (conversationId: string, cursor?: string, append = false) => {
    setBusy(true); setError("");
    try { const params = new URLSearchParams({ conversationId, limit: "30" }); if (cursor) params.set("messageCursor", cursor);
      const result = await request<Detail>(`/api/dp/payroll-cycles/conversations?${params}`, { fallbackError: "Não foi possível ler a conversa." });
      setDetail((old) => append && old?.conversation.id === conversationId ? { ...result,
        messages: { ...result.messages, items: [...old.messages.items, ...result.messages.items] } } : result);
      setMessageCursor(result.messages.nextCursor);
    } catch (cause) { setError(errorMessageOf(cause, "Conversa indisponível ou cobertura alterada.")); }
    finally { setBusy(false); }
  };
  const send = async () => {
    if (!detail || !reply.trim()) return;
    const frozen = attempt ?? { conversationId: detail.conversation.id, expectedRevision: detail.conversation.revision,
      message: reply.trim(), operationId: crypto.randomUUID() };
    setAttempt(frozen); setBusy(true); setError("");
    try { await request("/api/dp/payroll-cycles/conversations", { method: "POST", json: frozen,
      fallbackError: "Resposta não confirmada. Recarregue a conversa antes de novo envio." });
      setAttempt(null); setReply(""); setConfirm(false); await open(detail.conversation.id); await load(); }
    catch (cause) { setError(errorMessageOf(cause, "Resposta não confirmada.")); await open(detail.conversation.id); }
    finally { setBusy(false); }
  };
  if (!allowed) return <p role="alert">Sem permissão para atender conversas de contracheques.</p>;
  const sorted = [...items].sort((a, b) => (descending ? -1 : 1) * (a.displayName || "").localeCompare(b.displayName || "", "pt-BR"));
  return <section aria-label="Conversas de contracheques" className="space-y-4 rounded-ds-xl border border-ds-border bg-ds-surface p-4 sm:p-6">
    <div><h2 className="text-xl font-bold">Conversas de contracheques</h2><p className="text-sm text-ds-ink-muted">Atendimento somente das pessoas cobertas pela sua nomeação atual. A espera de 48 horas pausa enquanto o RH deve responder.</p></div>
    <div className="flex flex-wrap gap-2"><Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void load()}>Atualizar fila</Button>
      <Button type="button" variant="ds-secondary" onClick={() => setDescending((value) => !value)}>Ordenar {descending ? "A–Z" : "Z–A"}</Button></div>
    {loading ? <p role="status">Carregando conversas…</p> : null}
    {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
    {!loading && !items.length ? <p className="text-sm text-ds-ink-muted">Nenhuma conversa nesta parte da fila.</p> : null}
    <div className="border-t border-ds-divider">{sorted.map((item) => <LiftRow key={item.id} selected={detail?.conversation.id === item.id} onClick={() => void open(item.id)}>
      <strong>{item.displayName || "Pessoa da equipe"}</strong><span className="block text-sm">{month(item.competence)} · {item.waitingFor === "hr" ? "Aguardando RH" : "Aguardando colaborador"} · aberta em {dateTime(item.openedAt)}</span>
    </LiftRow>)}</div>
    {(unitCursor || conversationCursor) ? <Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void load(unitCursor, conversationCursor, true)}>Continuar busca</Button> : null}
    <SidePanel open={!!detail} onOpenChange={(openPanel) => { if (!openPanel) { setDetail(null); setConfirm(false); setAttempt(null); } }}
      kicker="Atendimento de contracheque" title={detail?.conversation.displayName || "Conversa"}
      subtitle={detail ? `${month(detail.conversation.competence)} · ${detail.conversation.waitingFor === "hr" ? "Aguardando RH" : "Aguardando colaborador"}` : undefined}>
      {detail ? <div className="space-y-3 text-sm"><p>{detail.conversation.waitingFor === "employee" && detail.conversation.deadlineAt
        ? `Resposta do RH enviada. Prazo de retorno: ${dateTime(detail.conversation.deadlineAt)}.`
        : "O prazo de 48 horas está pausado enquanto o RH deve responder."}</p>
        <ol className="space-y-2">{detail.messages.items.map((item) => <li key={item.id} className="rounded-ds-sm bg-ds-input p-3">
          <strong>{item.authorRole === "hr" ? item.authorName || "RH" : detail.conversation.displayName || "Colaborador"}</strong>
          <span className="ml-2 text-ds-ink-muted">{dateTime(item.at)}</span><p className="whitespace-pre-wrap">{item.text}</p></li>)}</ol>
        {messageCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void open(detail.conversation.id, messageCursor, true)}>Mais mensagens</Button> : null}
        {detail.conversation.status === "open" ? <><label className="block">Resposta do RH<textarea className="mt-1 min-h-28 w-full rounded-ds-sm border border-ds-border p-2" value={reply}
          onChange={(event) => { setReply(event.target.value); setAttempt(null); setConfirm(false); }} /></label>
          {confirm ? <InlineConfirm message="Enviar esta resposta à pessoa? O prazo de 48 horas começa após a resposta." confirmLabel="Responder colaborador" onConfirm={() => void send()} onCancel={() => setConfirm(false)} loading={busy} />
            : <Button type="button" disabled={busy || !reply.trim()} onClick={() => setConfirm(true)}>Revisar resposta</Button>}</> : null}
        <p className="text-xs text-ds-ink-muted">O encerramento da conversa é decisão do colaborador. Esta resposta não altera pagamento nem assinatura.</p>
      </div> : null}
    </SidePanel>
  </section>;
}
