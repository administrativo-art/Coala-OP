"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check } from "lucide-react";

import { LiftRow } from "@/components/patterns/lift-row";
import { PersonAvatar } from "@/components/patterns/person-avatar";
import { SidePanel } from "@/components/patterns/side-panel";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import type { RhPayrollRequest } from "@/features/service-portal/payroll-portal-client";
import { cn } from "@/lib/utils";
import { formatChatMoment } from "./payroll-chat-model";
import { TRACKING_PHASE_LABEL, TRACKING_PHASE_VARIANT, type TrackingPhase, type TrackingStep } from "./payroll-tracking";
import { CASE_OUTCOME_LABEL, RULE_CLASS_LABEL, SUMMARY_PHASES } from "./payroll-summary";

type Person = { uid: string; displayName: string; paymentStatus: string; amount?: number;
  tracking: { phase: TrackingPhase; steps: TrackingStep[]; previewId: string | null } };
type Page = { people: Person[]; nextCursor: string | null };
type Summary = { complete: boolean; receipts: number; documents: number; phases: Record<string, number>;
  refused: Array<{ uid: string; displayName: string; refusedAt: string | null; reason: string }>;
  pendingRequests: Array<{ id: string; uid: string; displayName: string; code: string; name: string; openedAt: string }>;
  cases: { total: number; byOutcome: Record<string, number>; rectifyRubrics: number; byRuleClass: Record<string, number> } };
/** Dias corridos desde que o pedido foi aberto; nunca negativo. */
export const daysWaiting = (openedAt: string, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(openedAt)) / 86_400_000));

/**
 * Acompanhamento da etapa "Pagamento e assinatura": uma pessoa por linha com a fase atual e, no painel, a linha do tempo com
 * data e hora quando gravadas. Lê uma página sob demanda (sem polling) e só mostra o que o servidor devolve.
 */
export function PayrollTrackingPanel({ cycleId, competence, regionName, request, onOpenConversations }: { cycleId: string; competence: string; regionName: string;
  request: RhPayrollRequest; onOpenConversations: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Person | null>(null);
  const [descending, setDescending] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<Summary["refused"][number] | null>(null);
  const [keeping, setKeeping] = useState<Summary["pendingRequests"][number] | null>(null);
  const [keepReason, setKeepReason] = useState("");
  const [keepBusy, setKeepBusy] = useState(false);
  const [keepError, setKeepError] = useState<string | null>(null);
  const keepAsIs = async () => {
    if (!keeping) return; setKeepBusy(true); setKeepError(null);
    try {
      await request("/api/dp/payroll-cycles/conversations", { method: "POST", fallbackError: "Não foi possível registrar a decisão. Atualize e tente de novo.",
        json: { action: "keepAsIs", requestId: keeping.id, reason: keepReason.trim(), operationId: crypto.randomUUID() } });
      setKeeping(null); setKeepReason(""); void loadSummary(); void load();
    } catch (cause) { setKeepError(errorMessageOf(cause, "Não foi possível registrar a decisão.")); }
    finally { setKeepBusy(false); }
  };
  const epoch = useRef(0);
  const load = useCallback(async (next?: string | null) => {
    const mine = ++epoch.current; setLoading(true); setError(null);
    try {
      const params = new URLSearchParams({ cycleId, view: "status", limit: "25" }); if (next) params.set("cursor", next);
      const page = await request<Page>(`/api/dp/payroll-cycles/finance?${params}`, { fallbackError: "Não foi possível consultar o acompanhamento." });
      if (mine !== epoch.current) return;
      setPeople((old) => next ? [...old, ...page.people] : page.people); setCursor(page.nextCursor);
    } catch (cause) { if (mine === epoch.current) setError(errorMessageOf(cause, "Não foi possível consultar o acompanhamento.")); }
    finally { if (mine === epoch.current) setLoading(false); }
  }, [cycleId, request]);
  const loadSummary = useCallback(async () => {
    setSummaryError(null);
    try {
      const value = await request<Summary>(`/api/dp/payroll-cycles/finance?${new URLSearchParams({ cycleId, view: "summary" })}`, { fallbackError: "Não foi possível consultar o resumo do mês." });
      if (!value?.phases || !value.cases || !Array.isArray(value.pendingRequests)) throw new Error("invalid");
      setSummary(value);
    }
    catch (cause) { setSummaryError(errorMessageOf(cause, "Não foi possível consultar o resumo do mês.")); }
  }, [cycleId, request]);
  useEffect(() => { setPeople([]); setSelected(null); setSummary(null); setRefusal(null); void load(); void loadSummary(); }, [load, loadSummary]);
  const sorted = [...people].sort((a, b) => (descending ? -1 : 1) * a.displayName.localeCompare(b.displayName, "pt-BR"));
  return <section aria-label="Acompanhamento de pagamento e assinatura" className="space-y-4 rounded-ds-xl border border-ds-border bg-ds-surface p-4 sm:p-6">
    <div><h2 className="text-xl font-bold">Acompanhamento</h2>
      <p className="text-sm text-ds-ink-muted">{regionName} · {competence.slice(5, 7)}/{competence.slice(0, 4)} · Situação de cada pessoa do pagamento ao documento assinado. A consulta é manual: use Atualizar para ver mudanças.</p></div>
    <div className="flex flex-wrap gap-2"><Button type="button" variant="ds-secondary" disabled={loading} onClick={() => { void load(); void loadSummary(); }}>Atualizar</Button>
      <Button type="button" variant="ds-secondary" onClick={() => setDescending((value) => !value)}>Ordenar {descending ? "A–Z" : "Z–A"}</Button></div>
    {summaryError ? <p role="alert" className="text-sm text-ds-danger">{summaryError}</p> : null}
    {summary ? <div aria-label="Resumo do mês" className="space-y-3 rounded-ds-btn border border-ds-divider p-3 text-sm">
      <strong className="block">Resumo do mês</strong>
      <p className="text-ds-ink-muted">{summary.documents} de {summary.receipts} {summary.receipts === 1 ? "pessoa com documento" : "pessoas com documento"} disponível.{summary.complete ? "" : " Resumo parcial: a regional passou do limite de leitura."}</p>
      <div className="flex flex-wrap gap-2">{SUMMARY_PHASES.map((phase) => <StatusPill key={phase} variant={TRACKING_PHASE_VARIANT[phase]}>{TRACKING_PHASE_LABEL[phase]} · {summary.phases[phase] ?? 0}</StatusPill>)}</div>
      {summary.cases.total ? <p className="text-ds-ink-muted">Conversas encerradas: {summary.cases.total}
        {" "}({Object.entries(summary.cases.byOutcome).map(([key, count]) => `${CASE_OUTCOME_LABEL[key] ?? key}: ${count}`).join("; ")}).
        {summary.cases.rectifyRubrics ? ` Rubricas a retificar: ${summary.cases.rectifyRubrics} (${Object.entries(summary.cases.byRuleClass).map(([key, count]) => `${RULE_CLASS_LABEL[key] ?? key}: ${count}`).join("; ")}).` : ""}</p> : null}
      {summary.pendingRequests.length ? <div><strong className="block">Retificações em aberto</strong>
        <p className="text-xs text-ds-ink-muted">Pedidos já no Portal do Contador. A pessoa não assina nem recusa até chegar o recibo corrigido ou o RH decidir manter como está.</p>
        {summary.pendingRequests.map((item) => <LiftRow key={item.id} selected={keeping?.id === item.id} onClick={() => { setKeeping(item); setKeepReason(""); setKeepError(null); }}>
          <span className="flex items-center gap-3"><PersonAvatar name={item.displayName} size={28} /><span className="min-w-0 flex-1 truncate">{item.displayName} · {item.name}</span>
            <span className="text-xs text-ds-ink-muted">{daysWaiting(item.openedAt) === 0 ? "hoje" : `há ${daysWaiting(item.openedAt)} ${daysWaiting(item.openedAt) === 1 ? "dia" : "dias"}`}</span></span></LiftRow>)}</div> : null}
      {summary.refused.length ? <div><strong className="block">Recusas</strong>
        {summary.refused.map((item) => <LiftRow key={item.uid} selected={refusal?.uid === item.uid} onClick={() => setRefusal(item)}>
          <span className="flex items-center gap-3"><PersonAvatar name={item.displayName} size={28} /><span className="min-w-0 flex-1 truncate">{item.displayName}</span>
            <span className="text-xs text-ds-ink-muted">{item.refusedAt ? formatChatMoment(item.refusedAt) : "sem horário gravado"}</span></span></LiftRow>)}</div> : null}
    </div> : null}
    {loading ? <p role="status" className="text-sm">Consultando…</p> : null}
    {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
    {!loading && !people.length && !error ? <p className="text-sm text-ds-ink-muted">Nenhuma pessoa com recibo nesta regional ainda.</p> : null}
    <div className="border-t border-ds-divider">{sorted.map((person) => <LiftRow key={person.uid} selected={selected?.uid === person.uid} onClick={() => setSelected(person)}>
      <span className="flex items-center gap-3"><PersonAvatar name={person.displayName} size={36} />
        <span className="min-w-0 flex-1"><strong className="block truncate">{person.displayName}</strong></span>
        <StatusPill variant={TRACKING_PHASE_VARIANT[person.tracking.phase]}>{TRACKING_PHASE_LABEL[person.tracking.phase]}</StatusPill></span>
    </LiftRow>)}</div>
    {cursor ? <Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void load(cursor)}>Continuar lista</Button> : null}
    <SidePanel open={!!keeping} onOpenChange={(open) => { if (!open) setKeeping(null); }} kicker="Retificação em aberto" title={keeping?.displayName ?? "Pessoa"}
      subtitle={keeping ? `${keeping.name} · ${keeping.code}` : undefined} className="w-[540px]">
      {keeping ? <div className="space-y-3 text-sm">
        <p className="text-ds-ink-muted">Pedido aberto em {formatChatMoment(keeping.openedAt)}. Se o recibo não será corrigido, registre o motivo para liberar a assinatura desta pessoa (quando não houver outra rubrica em aberto). O motivo será enviado à colaboradora, na conversa e por aviso, e fica gravado.</p>
        <label className="block font-semibold">Motivo
          <textarea className="mt-1 min-h-20 w-full rounded-ds-sm border border-ds-border p-2 text-sm font-normal text-ds-ink" value={keepReason} maxLength={500} disabled={keepBusy}
            onChange={(event) => setKeepReason(event.target.value)} /></label>
        {keepError ? <p role="alert" className="text-ds-danger">{keepError}</p> : null}
        <Button type="button" disabled={keepBusy || keepReason.trim().length < 5} onClick={() => void keepAsIs()}>Manter como está</Button>
      </div> : null}
    </SidePanel>
    <SidePanel open={!!refusal} onOpenChange={(open) => { if (!open) setRefusal(null); }} kicker="Recusa do documento" title={refusal?.displayName ?? "Pessoa"}
      subtitle={refusal?.refusedAt ? formatChatMoment(refusal.refusedAt) : undefined} className="w-[540px]">
      {refusal ? <div className="space-y-3 text-sm"><p className="text-ds-ink-muted">Motivo escrito pela colaboradora ao recusar:</p>
        <p className="whitespace-pre-wrap rounded-ds-btn bg-ds-neutral-bg px-3 py-2">{refusal.reason || "Nenhum motivo foi informado pela titular."}</p>
        <Button asChild size="xs" variant="ds-secondary"><Link href={`/dashboard/documents/collaborators?employee=${encodeURIComponent(refusal.uid)}`}>Ver no Acervo</Link></Button></div> : null}
    </SidePanel>
    <SidePanel open={!!selected} onOpenChange={(open) => { if (!open) setSelected(null); }} kicker="Pagamento e assinatura" title={selected?.displayName ?? "Pessoa"}
      subtitle={selected ? TRACKING_PHASE_LABEL[selected.tracking.phase] : undefined} className="w-[540px]">
      {selected ? <div className="space-y-4 text-sm">
        <ol aria-label="Linha do tempo" className="space-y-3">{selected.tracking.steps.map((step) => <li key={step.key} className="flex items-start gap-3">
          <span aria-hidden="true" className={cn("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-white", step.reached ? "bg-ds-ok" : "bg-ds-neutral-bg")}>{step.reached ? <Check className="h-3 w-3" strokeWidth={3} /> : null}</span>
          <span><strong className={step.reached ? "text-ds-ink" : "text-ds-ink-muted"}>{step.label}</strong>
            <span className="block text-xs text-ds-ink-muted">{step.reached ? (step.at ? formatChatMoment(step.at) : "sem horário gravado") : "ainda não"}</span></span></li>)}</ol>
        {selected.tracking.phase === "paid_document_pending" ? <p className="rounded-ds-btn bg-ds-warn-bg px-3 py-2 text-ds-warn">Pagamento confirmado. Disponibilize o documento na etapa Entrega e assinatura para a colaboradora poder assinar.</p> : null}
        {selected.tracking.phase === "rectification_pending" ? <p className="rounded-ds-btn bg-ds-warn-bg px-3 py-2 text-ds-warn">Há rubrica a retificar. O pedido já está no Portal do Contador. A assinatura fica travada até chegar o recibo corrigido ou o RH manter o recibo como está (veja o Resumo do mês).</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="xs" variant="ds-secondary" onClick={() => { setSelected(null); onOpenConversations(); }}>Abrir conversas</Button>
          {selected.tracking.phase === "signed" || selected.tracking.phase === "refused"
            ? <Button asChild size="xs" variant="ds-secondary"><Link href={`/dashboard/documents/collaborators?employee=${encodeURIComponent(selected.uid)}`}>Ver no Acervo</Link></Button> : null}
        </div>
      </div> : null}
    </SidePanel>
  </section>;
}
