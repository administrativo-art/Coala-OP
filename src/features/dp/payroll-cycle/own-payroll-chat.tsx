"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { SidePanel } from "@/components/patterns/side-panel";
import { Button } from "@/components/ui/button";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { PayrollChat } from "./payroll-chat";
import { inactivityNotice, type ChatMessage } from "./payroll-chat-model";

export type OwnConversation = { id: string; status: "open" | "closed"; waitingFor: "hr" | "employee"; deadlineAt: string | null; revision: number;
  closeKind: string | null; pendingSummaryId: string | null; rubrics: Array<{ key: string; code: string; name: string }> };
type ConversationList = { activeConversationId: string | null; items: Array<{ id: string }> };
type ConversationDetail = { conversation: OwnConversation; messages: { items: ChatMessage[]; nextCursor: string | null } };

/**
 * Chat da colaboradora sobre um recibo, em painel lateral. A conversa só existe depois da primeira mensagem; só ela encerra
 * (o RH não tem botão). Cada ação repetida depois de falha de rede reaproveita o mesmo `operationId`.
 */
export function OwnPayrollChat(props: { open: boolean; onOpenChange: (open: boolean) => void; competence: string; previewId: string; previewHash: string;
  title: string; person: { name: string; photoUrl: string | null }; receiptRubrics: Array<{ code: string; name: string }>;
  preselected: string[]; onPreselect: (codes: string[]) => void; getIdToken: () => Promise<string | null>; onChanged: () => void }) {
  const { open, competence, previewId, previewHash, getIdToken } = props;
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [result, setResult] = useState<"resolved" | "unresolved">("resolved");
  const [reason, setReason] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [closedNote, setClosedNote] = useState<string | null>(null);
  const attempts = useRef(new Map<string, string>());
  const request = useCallback(<T,>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) =>
    authenticatedApiRequest<T>(path, { ...init, getIdToken }), [getIdToken]);
  const operationId = (body: Record<string, unknown>) => {
    const key = JSON.stringify(body); const known = attempts.current.get(key);
    if (known) return known; const next = crypto.randomUUID(); attempts.current.set(key, next); return next;
  };
  const load = useCallback(async () => {
    try {
      const list = await request<ConversationList>(`/api/collaborator/payroll/conversations?${new URLSearchParams({ competence, previewId, limit: "5" })}`,
        { fallbackError: "Não foi possível consultar suas conversas." });
      if (!list.activeConversationId) { setDetail(null); return; }
      setDetail(await request<ConversationDetail>(`/api/collaborator/payroll/conversations?${new URLSearchParams({ competence, previewId,
        conversationId: list.activeConversationId, limit: "30" })}`, { fallbackError: "Não foi possível ler a conversa." }));
    } catch (cause) { setError(errorMessageOf(cause, "Não foi possível carregar a conversa.")); }
  }, [competence, previewId, request]);
  useEffect(() => { if (open) { setError(null); void load(); } }, [open, load]);

  const act = async (body: Record<string, unknown>, after?: () => void) => {
    setBusy(true); setError(null);
    try {
      await request("/api/collaborator/payroll/conversations", { method: "POST", json: { ...body, competence, operationId: operationId(body) },
        fallbackError: "Não foi possível enviar. Confira a conversa e tente de novo." });
      attempts.current.clear(); after?.(); await load(); props.onChanged();
    } catch (cause) { setError(errorMessageOf(cause, "Não foi possível enviar.")); await load(); }
    finally { setBusy(false); }
  };
  const conversation = detail?.conversation ?? null, active = conversation?.status === "open" ? conversation : null;
  const send = () => {
    const message = text.trim(); if (!message) return;
    if (!active && message.length < 10) { setError("Conte sua dúvida em pelo menos 10 letras."); return; }
    setClosedNote(null);
    if (active) void act({ action: "message", conversationId: active.id, expectedRevision: active.revision, message }, () => setText(""));
    else void act({ action: "open", expectedPreviewHash: previewHash, message, rubricCodes: props.preselected }, () => { setText(""); props.onPreselect([]); });
  };
  const rubrics = active ? active.rubrics : props.receiptRubrics.filter((rubric) => props.preselected.includes(rubric.code)).map((rubric) => ({ key: rubric.code, name: rubric.name }));
  const toAdd = active ? props.receiptRubrics.filter((rubric) => props.preselected.includes(rubric.code) && !active.rubrics.some((item) => item.code === rubric.code)) : [];
  const addForm = active && toAdd.length ? <div className="space-y-1">{toAdd.map((rubric) => <Button key={rubric.code} type="button" size="xs" variant="ds-secondary" disabled={busy}
    onClick={() => void act({ action: "addRubric", conversationId: active.id, expectedRevision: active.revision, rubricCode: rubric.code },
      () => props.onPreselect(props.preselected.filter((code) => code !== rubric.code)))}>Incluir «{rubric.name}» nesta conversa</Button>)}</div> : null;
  const closeForm = closing && active ? <div className="space-y-2 rounded-ds-btn-lg border border-ds-border bg-ds-surface p-3 text-sm">
    <fieldset className="space-y-1"><legend className="text-xs font-bold text-ds-ink-muted">Como ficou?</legend>
      {([["resolved", "Minha dúvida foi resolvida"], ["unresolved", "Ainda não resolveu"]] as const).map(([value, label]) => <label key={value} className="flex items-center gap-2">
        <input type="radio" name="close-result" checked={result === value} onChange={() => setResult(value)} />{label}</label>)}</fieldset>
    <label className="block text-xs font-bold text-ds-ink-muted">Conte em poucas palavras (mínimo 10 letras)
      <textarea className="mt-1 min-h-16 w-full rounded-ds-sm border border-ds-border p-2 text-sm font-normal text-ds-ink" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    {confirmClose ? <InlineConfirm message="Encerrar a conversa? Para continuar depois, você abre outra." confirmLabel="Encerrar conversa" loadingLabel="Encerrando…" loading={busy}
      onCancel={() => setConfirmClose(false)} onConfirm={() => void act({ action: "close", conversationId: active.id, expectedRevision: active.revision, result, reason: reason.trim() },
        () => { setClosing(false); setConfirmClose(false); setReason(""); setClosedNote("Conversa encerrada. Para falar de novo, escreva uma nova mensagem."); })} />
      : <div className="flex gap-2"><Button type="button" size="xs" disabled={busy || reason.trim().length < 10} onClick={() => setConfirmClose(true)}>Encerrar conversa</Button>
        <Button type="button" size="xs" variant="ds-secondary" onClick={() => setClosing(false)}>Voltar</Button></div>}
  </div> : null;
  return <SidePanel open={open} onOpenChange={props.onOpenChange} kicker="Recibo de salário" title={props.title} subtitle="Conversa com o RH" className="w-[520px]">
    <PayrollChat viewer="employee" title="Conversa com o RH" person={props.person} status="open"
      messages={detail?.messages.items ?? []} rubrics={rubrics}
      notice={active ? inactivityNotice({ waitingFor: active.waitingFor, deadlineAt: active.deadlineAt, status: active.status }, "employee")
        : closedNote ?? "Escreva sua dúvida para abrir a conversa. Se quiser, toque numa rubrica do recibo e escolha perguntar sobre ela."}
      error={error}
      composer={{ value: text, onChange: setText, onSubmit: send, busy, submitLabel: "Enviar mensagem",
        placeholder: active ? "Escreva uma mensagem" : "Escreva sua dúvida (mínimo 10 letras)" }}
      onCloseConversation={active && !closing ? () => setClosing(true) : undefined}
      summaryActions={active ? { busy,
        onConfirm: (summaryId) => void act({ action: "confirmSummary", conversationId: active.id, expectedRevision: active.revision, summaryId },
          () => setClosedNote("Resumo confirmado e conversa encerrada. Se houver correção, o RH avisa quando o recibo novo estiver pronto.")),
        onDoubt: (summaryId, message) => void act({ action: "requestReview", conversationId: active.id, expectedRevision: active.revision, summaryId, message }) } : undefined}
      footer={<>{addForm}{closeForm}</>} />
  </SidePanel>;
}
