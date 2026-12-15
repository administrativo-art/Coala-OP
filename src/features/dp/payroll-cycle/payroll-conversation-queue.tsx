"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { LiftRow } from "@/components/patterns/lift-row";
import { PersonAvatar } from "@/components/patterns/person-avatar";
import { SidePanel } from "@/components/patterns/side-panel";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { useAuth } from "@/hooks/use-auth";
import { PayrollChat } from "./payroll-chat";
import { formatChatMoment, inactivityNotice, type ChatMessage } from "./payroll-chat-model";
import { PayrollConversationRubrics, type RubricRow } from "./payroll-conversation-rubrics";

type QueueItem = { id: string; competence: string; displayName: string | null; waitingFor: "hr" | "employee"; revision: number; openedAt: string;
  rubricCount?: number; summaryPending?: boolean };
type Queue = { items: QueueItem[]; nextUnitCursor: string | null; nextConversationCursor: string | null };
type HistoryItem = { id: string; openedAt: string; closedAt: string | null; closeKind: string | null; rubricCount: number };
type Detail = { conversation: QueueItem & { status: "open" | "closed"; deadlineAt: string | null; rubrics: RubricRow[]; pendingSummaryId: string | null };
  history: HistoryItem[]; messages: { items: ChatMessage[]; nextCursor: string | null } };
const closeKindLabel = (kind: string | null) => kind === "summary_confirmed" ? "resumo confirmado" : kind === "inactivity" ? "sem resposta em 12 horas" : "encerrada pela colaboradora";
const dateTime = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" }) : "—";
const month = (value: string) => `${value.slice(5, 7)}/${value.slice(0, 4)}`;

export function PayrollConversationQueue({ competence, cycleId }: { competence?: string; cycleId?: string } = {}) {
  const { firebaseUser, permissions } = useAuth();
  const allowed = permissions.dp?.view === true && permissions.dp?.payslips?.respond === true;
  const [items, setItems] = useState<QueueItem[]>([]);
  const [unitCursor, setUnitCursor] = useState<string | null>(null);
  const [conversationCursor, setConversationCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [attempt, setAttempt] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [descending, setDescending] = useState(false);
  const scopeEpoch = useRef(0);
  const detailEpoch = useRef(0);
  const request = useCallback(<T,>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) =>
    authenticatedApiRequest<T>(path, { ...init, getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null) }), [firebaseUser]);
  const load = useCallback(async (nextUnit?: string | null, nextConversation?: string | null, append = false) => {
    if (!allowed) return; const expectedScope = scopeEpoch.current; setLoading(true); setError("");
    try { const params = new URLSearchParams({ limit: "25" }); if (cycleId) params.set("cycleId", cycleId);
      if (nextUnit) params.set("unitCursor", nextUnit); if (nextConversation) params.set("conversationCursor", nextConversation);
      const result = await request<Queue>(`/api/dp/payroll-cycles/conversations?${params}`, { fallbackError: "Não foi possível consultar a fila de contracheques." });
      if (expectedScope !== scopeEpoch.current) return;
      setItems((old) => append ? [...old, ...result.items] : result.items);
      setUnitCursor(result.nextUnitCursor); setConversationCursor(result.nextConversationCursor);
    } catch (cause) { if (expectedScope === scopeEpoch.current) setError(errorMessageOf(cause, "Não foi possível carregar a fila.")); }
    finally { if (expectedScope === scopeEpoch.current) setLoading(false); }
  }, [allowed, request, cycleId]);
  useEffect(() => { scopeEpoch.current += 1; detailEpoch.current += 1; setItems([]); setDetail(null); setUnitCursor(null); setConversationCursor(null); void load(); }, [load]);
  const open = async (conversationId: string, cursor?: string, append = false) => {
    const expectedScope = scopeEpoch.current, expectedDetail = ++detailEpoch.current;
    setBusy(true); setError("");
    try { const params = new URLSearchParams({ conversationId, limit: "30" }); if (cycleId) params.set("cycleId", cycleId); if (cursor) params.set("messageCursor", cursor);
      const result = await request<Detail>(`/api/dp/payroll-cycles/conversations?${params}`, { fallbackError: "Não foi possível ler a conversa." });
      if (expectedScope !== scopeEpoch.current || expectedDetail !== detailEpoch.current) return;
      setDetail((old) => append && old?.conversation.id === conversationId ? { ...result,
        messages: { ...result.messages, items: [...old.messages.items, ...result.messages.items] } } : result);
      setMessageCursor(result.messages.nextCursor);
    } catch (cause) { if (expectedScope === scopeEpoch.current && expectedDetail === detailEpoch.current) setError(errorMessageOf(cause, "Conversa indisponível ou cobertura alterada.")); }
    finally { if (expectedScope === scopeEpoch.current && expectedDetail === detailEpoch.current) setBusy(false); }
  };
  const send = async () => {
    if (!detail || !reply.trim()) return;
    const expectedScope = scopeEpoch.current;
    const frozen = attempt ?? { conversationId: detail.conversation.id, expectedRevision: detail.conversation.revision,
      message: reply.trim(), operationId: crypto.randomUUID() };
    setAttempt(frozen); setBusy(true); setError("");
    try { await request("/api/dp/payroll-cycles/conversations", { method: "POST", json: frozen,
      fallbackError: "Resposta não confirmada. Recarregue a conversa antes de novo envio." });
      if (expectedScope !== scopeEpoch.current) return;
      setAttempt(null); setReply(""); await open(detail.conversation.id); await load(); }
    catch (cause) { if (expectedScope === scopeEpoch.current) { setError(errorMessageOf(cause, "Resposta não confirmada.")); await open(detail.conversation.id); } }
    finally { if (expectedScope === scopeEpoch.current) setBusy(false); }
  };
  const act = async (body: Record<string, unknown>) => {
    if (!detail) return; const expectedScope = scopeEpoch.current;
    setBusy(true); setError("");
    try { const result = await request<{ accountantNotice?: "sent" | "failed" | null }>("/api/dp/payroll-cycles/conversations", { method: "POST", fallbackError: "Ação não confirmada. Recarregue a conversa antes de repetir.",
      json: { conversationId: detail.conversation.id, expectedRevision: detail.conversation.revision, operationId: crypto.randomUUID(), ...body } });
      if (expectedScope !== scopeEpoch.current) return; await open(detail.conversation.id); await load();
      if (expectedScope === scopeEpoch.current && result?.accountantNotice === "failed")
        setError("O pedido já está no Portal do Contador, mas o aviso por e-mail não saiu. Avise o contador por outro meio."); }
    catch (cause) { if (expectedScope === scopeEpoch.current) { setError(errorMessageOf(cause, "Ação não confirmada.")); await open(detail.conversation.id); } }
    finally { if (expectedScope === scopeEpoch.current) setBusy(false); }
  };
  if (!allowed) return <p role="alert">Sem permissão para atender conversas de contracheques.</p>;
  const sorted = [...items].sort((a, b) => (descending ? -1 : 1) * (a.displayName || "").localeCompare(b.displayName || "", "pt-BR"));
  return <section aria-label="Conversas de contracheques" className="space-y-4 rounded-ds-xl border border-ds-border bg-ds-surface p-4 sm:p-6">
    <div><h2 className="text-xl font-bold">Conversas de contracheques</h2><p className="text-sm text-ds-ink-muted">{competence ? `Competência ${month(competence)} · ` : ""}Atendimento somente das pessoas cobertas pela sua nomeação atual. A espera de 12 horas pausa enquanto o RH deve responder.</p></div>
    <div className="flex flex-wrap gap-2"><Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void load()}>Atualizar fila</Button>
      <Button type="button" variant="ds-secondary" onClick={() => setDescending((value) => !value)}>Ordenar {descending ? "A–Z" : "Z–A"}</Button></div>
    {loading ? <p role="status">Carregando conversas…</p> : null}
    {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
    {!loading && !sorted.length ? <p className="text-sm text-ds-ink-muted">{cycleId ? "Nenhuma conversa aberta desta regional nesta parte da fila." : "Nenhuma conversa aberta no momento."}{cycleId && (unitCursor || conversationCursor) ? " Continue a busca para consultar as demais páginas." : ""}</p> : null}
    <h3 className="text-sm font-extrabold text-ds-ink">Conversas abertas · {items.length}</h3>
    <div className="border-t border-ds-divider">{sorted.map((item) => <LiftRow key={item.id} selected={detail?.conversation.id === item.id} onClick={() => void open(item.id)}>
      <span className="flex items-center gap-3"><PersonAvatar name={item.displayName || "Pessoa da equipe"} size={36} />
        <span><strong>{item.displayName || "Pessoa da equipe"}</strong><span className="block text-sm">{month(item.competence)} · {item.summaryPending ? "Resumo enviado" : item.waitingFor === "hr" ? "Aguardando RH" : "Aguardando colaborador"} · aberta em {dateTime(item.openedAt)}</span></span></span>
    </LiftRow>)}</div>
    {(unitCursor || conversationCursor) ? <Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void load(unitCursor, conversationCursor, true)}>Continuar busca</Button> : null}
    <SidePanel open={!!detail} className="w-[980px]" onOpenChange={(openPanel) => { if (!openPanel) { detailEpoch.current += 1; setDetail(null); setAttempt(null); setReply(""); } }}
      kicker="Atendimento de contracheque" title={detail?.conversation.displayName || "Conversa"}
      subtitle={detail ? `${month(detail.conversation.competence)} · ${detail.conversation.status === "closed" ? "Encerrada" : detail.conversation.waitingFor === "hr" ? "Aguardando RH" : "Aguardando colaborador"}` : undefined}>
      {detail ? <div className="flex min-h-0 flex-1 flex-col gap-3 text-sm md:flex-row">
        <div className="flex min-h-[28rem] min-w-0 flex-1 flex-col gap-2">
          {detail.history.length ? <details className="rounded-ds-btn-lg border border-ds-border bg-white px-3 py-2"><summary className="cursor-pointer text-xs font-bold text-ds-ink-muted">Conversas anteriores · {detail.history.length}</summary>
            <ul className="mt-2 space-y-1">{detail.history.map((entry) => <li key={entry.id} className="flex items-center justify-between gap-2 text-xs text-ds-ink-muted">
              <span>{formatChatMoment(entry.openedAt)} · {closeKindLabel(entry.closeKind)}</span>
              <Button type="button" size="xs" variant="ds-secondary" disabled={busy} onClick={() => void open(entry.id)}>Ver</Button></li>)}</ul></details> : null}
          <PayrollChat viewer="hr" title={detail.conversation.displayName || "Colaborador"} person={{ name: detail.conversation.displayName || "Colaborador", photoUrl: null }}
            status={detail.conversation.status} messages={detail.messages.items} rubrics={detail.conversation.rubrics.map((rubric) => ({ key: rubric.key, name: rubric.name }))}
            notice={inactivityNotice({ waitingFor: detail.conversation.waitingFor, deadlineAt: detail.conversation.deadlineAt, status: detail.conversation.status }, "hr")} error={error || null}
            composer={detail.conversation.status === "open" ? { value: reply, onChange: (value) => { setReply(value); setAttempt(null); }, onSubmit: () => void send(), busy,
              placeholder: "Resposta do RH", submitLabel: "Responder colaborador", confirmMessage: "Enviar esta resposta à pessoa? O prazo de 12 horas começa após a resposta." } : undefined}
            footer={<>{messageCursor ? <Button type="button" size="xs" variant="ds-secondary" disabled={busy} onClick={() => void open(detail.conversation.id, messageCursor, true)}>Mais mensagens</Button> : null}
              <p className="text-xs text-ds-ink-muted">O encerramento da conversa é decisão da colaboradora. Esta resposta não altera pagamento nem assinatura.</p></>} />
        </div>
        {detail.conversation.status === "open" || detail.conversation.rubrics.length ? <PayrollConversationRubrics rubrics={detail.conversation.rubrics}
          summaryPending={Boolean(detail.conversation.pendingSummaryId)} busy={busy} disabled={detail.conversation.status !== "open"}
          onDecide={(code, status, conclusion) => void act({ action: "decide", rubricCode: code, status, conclusion })}
          onSendSummary={() => void act({ action: "sendSummary" })} /> : null}
      </div> : null}
    </SidePanel>
  </section>;
}
