"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, MessageCircle } from "lucide-react";

import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { saveFile } from "@/features/dp/rep-p/marking-ui";
import { useAuth } from "@/hooks/use-auth";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { cn } from "@/lib/utils";
import { OwnPayrollChat } from "./own-payroll-chat";
import { brl, canAsk, canDecide, conversationIsOpen, monthTitle, refusalReasonIssue, signatureIsReconciling, signatureLabel, signaturePill, stageOf, type OwnReceiptLine } from "./own-payroll-model";

type ListItem = { competence: string; previewId: string; previewHash: string; signatureStatus: string; conversationStatus: string };
type Detail = { status: string; previewId?: string; previewHash?: string; employerCnpj?: string | null; conversationStatus?: string; signatureStatus?: string;
  printed?: { lines: OwnReceiptLine[]; totals: Array<{ label: string; amountCents: number | null }>; bases: Array<{ label: string; amountCents: number | null }> } };
type SignatureState = { status: string; rectificationPending: boolean; rectification?: { rubrics: Array<{ code: string; name: string; since: string }> } | null; decisions?: Array<{ code: string; name: string; reason: string; at: string }>; providerState: string | null; signedAvailable: boolean };

/**
 * "Recibo de salário" da colaboradora: meses em acordeão; o mês aberto mostra o recibo em papel (cabeçalho rosa, rubricas que
 * explicam e levam à conversa) e, ao lado, as etapas em cartões — só a etapa atual fica em rosa. Assinar passa por uma
 * confirmação antes de criar qualquer documento no provedor; recusar pede o motivo e também confirma.
 */
export function OwnPayrollPage() {
  const { firebaseUser, user } = useAuth();
  const getIdToken = useCallback(() => firebaseUser?.getIdToken() ?? Promise.resolve(null), [firebaseUser]);
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [items, setItems] = useState<ListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openMonth, setOpenMonth] = useState<string | null>(null);
  const epoch = useRef(0);
  const request = useCallback(<T,>(path: string, init: { method?: string; json?: unknown; fallbackError: string; responseType?: "blob" } = { fallbackError: "Falha na operação." }) =>
    authenticatedApiRequest<T>(path, { ...init, getIdToken }), [getIdToken]);
  const loadList = useCallback(async () => {
    if (!firebaseUser) return; const mine = ++epoch.current; setError(null);
    try {
      const result = await request<{ items: ListItem[] }>(`/api/collaborator/payroll/previews?${new URLSearchParams({ view: "list", year: String(year) })}`,
        { fallbackError: "Não foi possível carregar seus recibos." });
      if (mine === epoch.current) setItems([...result.items].sort((a, b) => b.competence.localeCompare(a.competence)));
    } catch (cause) { if (mine === epoch.current) setError(errorMessageOf(cause, "Não foi possível carregar seus recibos.")); }
  }, [firebaseUser, request, year]);
  useEffect(() => { setItems(null); setOpenMonth(null); void loadList(); }, [loadList]);
  const person = { name: user?.username || "Você", photoUrl: user?.avatarUrl ?? null };
  return <PageContainer variant="default" className="space-y-5 py-6">
    <div><p className="mb-1 text-xs font-black uppercase tracking-wide text-ds-accent-ink">Meu painel</p>
      <PageHeader title="Recibo de salário" description="Confira seu recibo, tire dúvidas com o RH e assine depois que o salário for pago."
        actions={<div className="flex items-center gap-2"><Button type="button" size="xs" variant="ds-secondary" aria-label="Ano anterior" onClick={() => setYear((value) => value - 1)}>‹</Button>
          <strong className="min-w-12 text-center text-sm" aria-live="polite">{year}</strong>
          <Button type="button" size="xs" variant="ds-secondary" aria-label="Próximo ano" onClick={() => setYear((value) => value + 1)}>›</Button></div>} /></div>
    {error ? <p role="alert" className="text-sm font-semibold text-ds-danger">{error}</p> : null}
    {!items && !error ? <p role="status" className="text-sm text-ds-ink-muted">Carregando seus recibos…</p> : null}
    {items && !items.length ? <p className="rounded-ds-card border border-dashed border-ds-border-input px-5 py-12 text-center text-sm text-ds-ink-muted">Nenhum recibo liberado em {year}.</p> : null}
    <div className="space-y-3">{(items ?? []).map((item) => {
      const expanded = openMonth === item.competence;
      return <section key={item.competence} className="overflow-hidden rounded-ds-card border border-ds-border bg-white">
        <h2><button type="button" aria-expanded={expanded} aria-controls={`recibo-${item.competence}`} onClick={() => setOpenMonth(expanded ? null : item.competence)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ds-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ds-accent">
          <span className="min-w-0 flex-1 text-sm font-extrabold text-ds-ink">{monthTitle(item.competence)}</span>
          {conversationIsOpen(item.conversationStatus) ? <StatusPill variant="info">Conversa aberta</StatusPill> : null}
          <StatusPill variant={signaturePill(item.signatureStatus)}>{signatureLabel(item.signatureStatus)}</StatusPill>
          <ChevronDown aria-hidden="true" className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")} /></button></h2>
        {expanded ? <div id={`recibo-${item.competence}`}><OwnPayrollMonth item={item} request={request} getIdToken={getIdToken} person={person} onChanged={() => void loadList()} /></div> : null}
      </section>;
    })}</div>
  </PageContainer>;
}

function OwnPayrollMonth({ item, request, getIdToken, person, onChanged }: { item: ListItem; getIdToken: () => Promise<string | null>; person: { name: string; photoUrl: string | null };
  request: <T>(path: string, init?: { method?: string; json?: unknown; fallbackError: string; responseType?: "blob" }) => Promise<T>; onChanged: () => void }) {
  const { competence } = item;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [signature, setSignature] = useState<SignatureState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [preselected, setPreselected] = useState<string[]>([]);
  const [explained, setExplained] = useState<string | null>(null);
  const [confirmSign, setConfirmSign] = useState(false);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [confirmRefuse, setConfirmRefuse] = useState(false);
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const opId = (key: string) => { if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() }; return attempt.current.id; };
  const load = useCallback(async () => {
    setError(null);
    try {
      const query = new URLSearchParams({ view: "detail", competence, previewId: item.previewId });
      const [nextDetail, nextSignature] = await Promise.all([
        request<Detail>(`/api/collaborator/payroll/previews?${query}`, { fallbackError: "Não foi possível abrir este recibo." }),
        request<SignatureState>(`/api/collaborator/payroll/signature?${new URLSearchParams({ competence, previewId: item.previewId })}`, { fallbackError: "Não foi possível consultar a assinatura." }),
      ]);
      setDetail(nextDetail); setSignature(nextSignature);
    } catch (cause) { setError(errorMessageOf(cause, "Não foi possível abrir este recibo.")); }
  }, [competence, item.previewId, request]);
  useEffect(() => { void load(); }, [load]);

  const lines = useMemo(() => detail?.printed?.lines ?? [], [detail]);
  const signatureStatus = signature?.status ?? item.signatureStatus;
  const conversationOpen = conversationIsOpen(detail?.conversationStatus ?? item.conversationStatus);
  const rectificationPending = Boolean(signature?.rectificationPending);
  const stage = stageOf({ signatureStatus, conversationOpen, rectificationPending, asked: false });
  const reasonIssue = reasonTouched || reason ? refusalReasonIssue(reason) : null;
  const decide = async (body: Record<string, unknown>, key: string) => {
    if (!detail?.previewHash) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      return await request<{ status: string; link?: string }>("/api/collaborator/payroll/signature", { method: "POST",
        json: { ...body, competence, expectedPreviewHash: detail.previewHash, operationId: opId(key) }, fallbackError: "Não foi possível concluir. Tente de novo." });
    } catch (cause) { setError(errorMessageOf(cause, "Não foi possível concluir.")); await load(); return undefined; }
    finally { setBusy(false); }
  };
  const sign = async () => {
    const result = await decide({ action: "sign" }, "sign"); setConfirmSign(false);
    if (!result) return;
    await load(); onChanged();
    if (result.link) window.location.assign(result.link);
  };
  const continueSigning = async () => {
    setBusy(true); setError(null);
    try {
      const result = await request<{ link: string }>(`/api/collaborator/payroll/signature?${new URLSearchParams({ competence, previewId: item.previewId, view: "link" })}`,
        { fallbackError: "O link de assinatura ainda não está disponível." });
      window.location.assign(result.link);
    } catch (cause) { setError(errorMessageOf(cause, "O link de assinatura ainda não está disponível.")); setBusy(false); }
  };
  const refuse = async () => {
    const result = await decide({ action: "refuse", reason: reason.trim() }, `refuse:${reason.trim()}`); setConfirmRefuse(false);
    if (!result) return;
    setRefusing(false); setReason(""); setNotice("Sua recusa foi registrada e o documento da recusa foi gerado."); await load(); onChanged();
  };
  const download = async (view: "signed" | "refusal", name: string) => {
    setBusy(true); setError(null);
    try {
      const blob = await request<Blob>(`/api/collaborator/payroll/signature?${new URLSearchParams({ competence, previewId: item.previewId, view })}`, { responseType: "blob", fallbackError: "Não foi possível baixar o documento." });
      saveFile(new File([blob], name, { type: "application/pdf" }));
    } catch (cause) { setError(errorMessageOf(cause, "Não foi possível baixar o documento.")); }
    finally { setBusy(false); }
  };
  const askAbout = (line: OwnReceiptLine) => {
    if (!line.code) return;
    setPreselected((old) => old.includes(line.code!) ? old : [...old, line.code!]); setChatOpen(true);
  };
  const receiptRubrics = useMemo(() => lines.filter((line) => line.code).map((line) => ({ code: line.code as string, name: line.description })), [lines]);
  if (!detail && !error) return <p role="status" className="px-4 py-6 text-sm text-ds-ink-muted">Abrindo o recibo…</p>;
  if (detail && detail.status === "not_available") return <p className="px-4 py-6 text-sm text-ds-ink-muted">Este recibo ainda não está disponível.</p>;
  const card = (n: number, key: "review" | "talk" | "sign", title: string, body: React.ReactNode) => <li key={key}
    aria-current={stage === key ? "step" : undefined}
    className={cn("flex items-start gap-3 rounded-ds-btn-lg border p-3", stage === key ? "border-ds-accent bg-ds-accent-soft" : "border-ds-border bg-white")}>
    <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold", stage === key ? "bg-ds-accent text-white" : "bg-ds-neutral-bg text-ds-neutral")}>{n}</span>
    <div className="min-w-0 flex-1 space-y-2"><p className="text-sm font-extrabold text-ds-ink">{title}</p>{body}</div>
    <ChevronRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-ds-ink-muted" /></li>;
  const finished = signatureStatus === "signed" || signatureStatus === "refused";
  const asking = canAsk(signatureStatus, conversationOpen), deciding = canDecide(signatureStatus);
  return <div className="grid gap-5 border-t border-ds-divider p-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
    <article aria-label={`Recibo de ${monthTitle(competence)}`} className="overflow-hidden rounded-ds-card border border-ds-border bg-white">
      <header className="bg-ds-accent px-4 py-3 text-white"><p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] opacity-90">Recibo de pagamento de salário</p>
        <p className="text-base font-extrabold">{monthTitle(competence)}</p></header>
      <ul className="divide-y divide-ds-divider">{lines.map((line, index) => {
        const key = `${line.code ?? "x"}-${index}`, isOpen = explained === key;
        return <li key={key}>
          <button type="button" aria-expanded={isOpen} onClick={() => setExplained(isOpen ? null : key)} className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-ds-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ds-accent">
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-ds-ink">{line.description}</span>{line.reference ? <span className="text-xs text-ds-ink-muted">Referência {line.reference}</span> : null}</span>
            <span className={cn("shrink-0 font-bold tabular-nums", line.side === "deduction" ? "text-ds-danger" : "text-ds-ink")}>{line.side === "deduction" ? "− " : ""}{brl(line.amountCents)}</span></button>
          {isOpen ? <div className="space-y-2 bg-ds-warm px-4 py-3 text-sm">
            <p className="text-ds-ink">{line.publicExplanation ?? "O RH ainda não escreveu uma explicação para esta rubrica."}</p>
            {line.code && asking ? <Button type="button" size="xs" variant="ds-secondary" onClick={() => askAbout(line)}><MessageCircle aria-hidden="true" className="h-3.5 w-3.5" />Perguntar sobre esta rubrica</Button> : null}
          </div> : null}</li>;
      })}</ul>
      {detail?.printed?.totals.length ? <dl className="space-y-1 border-t border-ds-divider bg-ds-warm px-4 py-3 text-sm">{detail.printed.totals.map((total) => <div key={total.label} className="flex justify-between gap-3">
        <dt className="text-ds-ink-muted">{total.label}</dt><dd className="font-bold tabular-nums text-ds-ink">{brl(total.amountCents)}</dd></div>)}</dl> : null}
    </article>
    <div className="space-y-3">
      {error ? <p role="alert" className="text-sm font-semibold text-ds-danger">{error}</p> : null}
      {notice ? <p role="status" className="text-sm font-semibold text-ds-ok">{notice}</p> : null}
      <ol aria-label="Etapas do recibo" className="space-y-3">
        {card(1, "review", "Conferir o recibo", <p className="text-sm text-ds-ink-muted">Toque numa rubrica para ver a explicação. Se algo não bater, pergunte ao RH.</p>)}
        {card(2, "talk", "Tirar dúvidas", <>
          <p className="text-sm text-ds-ink-muted">{conversationOpen ? "Há uma conversa aberta. Encerre a conversa para poder assinar." : rectificationPending ? `Há uma correção em andamento${signature?.rectification?.rubrics.length ? ` (${signature.rectification.rubrics.map((item) => `${item.name}, desde ${new Date(item.since).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" })}`).join("; ")})` : ""}. Você poderá assinar quando o recibo corrigido estiver pronto ou quando o RH decidir manter o recibo como está.` : "Sem dúvidas? Pode seguir para a assinatura."}</p>
          {signature?.decisions?.length ? <ul aria-label="Decisões do RH sobre o recibo" className="space-y-1 text-sm">{signature.decisions.map((item) => <li key={item.code} className="rounded-ds-btn bg-ds-neutral-bg px-3 py-2">
            <strong>{item.name}:</strong> o RH conferiu e decidiu manter o recibo como foi pago. Motivo: {item.reason}</li>)}</ul> : null}
          {asking ? <Button type="button" size="xs" variant="ds-secondary" onClick={() => setChatOpen(true)}><MessageCircle aria-hidden="true" className="h-3.5 w-3.5" />{conversationOpen ? "Continuar conversa" : "Falar com o RH"}</Button> : null}</>)}
        {card(3, "sign", "Assinar", <>
          {signatureStatus === "signed" ? <><p className="text-sm text-ds-ink-muted">Você assinou este recibo.</p>
            <Button type="button" size="xs" variant="ds-secondary" loading={busy} disabled={!signature?.signedAvailable} onClick={() => void download("signed", `recibo-${competence}-assinado.pdf`)}>Baixar documento assinado</Button></>
            : signatureStatus === "refused" ? <><p className="text-sm text-ds-ink-muted">Você recusou assinar este recibo.</p>
              <Button type="button" size="xs" variant="ds-secondary" loading={busy} onClick={() => void download("refusal", `recusa-${competence}.pdf`)}>Baixar documento da recusa</Button></>
            : signatureIsReconciling(signatureStatus) ? <p role="status" className="text-sm text-ds-ink-muted">Estamos preparando o documento para assinatura. Se continuar assim por muito tempo, fale com o RH.</p>
            : signatureStatus === "sent" ? <><p className="text-sm text-ds-ink-muted">A assinatura já foi iniciada. Para recusar agora, use a página de assinatura.</p>
              <Button type="button" size="xs" loading={busy} onClick={() => void continueSigning()}>Continuar a assinatura</Button></>
            : !deciding ? <p role="status" className="text-sm text-ds-ink-muted">Este recibo não está disponível para decisão agora. Fale com o RH se precisar de ajuda.</p>
            : <>
              <p className="text-sm text-ds-ink-muted">O documento para assinar fica disponível depois que o salário for pago. Ele reúne o contracheque, o espelho de ponto e o comprovante do pagamento. <Link href="/dashboard/collaborator/time-recording" className="font-bold text-ds-accent-ink underline">Ver meu espelho de ponto</Link>.</p>
              {confirmSign
                ? <InlineConfirm message="Tem certeza que quer assinar? Assinar confirma que você viu o documento (contracheque, espelho de ponto e comprovante do pagamento); você ainda pode contestar valores e horas. Ao confirmar, você segue para a página de assinatura." confirmLabel="Sim, quero assinar" loadingLabel="Preparando…" loading={busy}
                  onConfirm={() => void sign()} onCancel={() => setConfirmSign(false)} />
                : <div className="flex flex-wrap gap-2"><Button type="button" size="xs" disabled={busy || conversationOpen || rectificationPending || refusing} onClick={() => setConfirmSign(true)}>Assinar o recibo</Button>
                  <Button type="button" size="xs" variant="ds-secondary" disabled={busy || conversationOpen || rectificationPending || refusing} onClick={() => setRefusing(true)}>Recusar assinatura</Button></div>}
              {refusing ? <div className="space-y-2 rounded-ds-btn-lg border border-ds-border bg-white p-3">
                <label className="block text-xs font-bold text-ds-ink-muted">Por que você não quer assinar? (opcional)
                  <textarea className="mt-1 min-h-24 w-full rounded-ds-sm border border-ds-border p-2 text-sm font-normal text-ds-ink" value={reason} aria-invalid={Boolean(reasonIssue)} aria-describedby="motivo-recusa-ajuda"
                    onChange={(event) => { setReason(event.target.value); setReasonTouched(true); setConfirmRefuse(false); }} /></label>
                <p id="motivo-recusa-ajuda" className="text-xs text-ds-ink-muted">Você pode deixar em branco. O RH e o financeiro autorizados leem este motivo, se você escrever. Ele vai no documento da recusa, assinado pela empresa, com data e hora, e não pode ser alterado depois. Não escreva dados de saúde (se for sobre atestado, cite só a data), religião, sindicato, opinião política nem de outras pessoas.</p>
                {reasonIssue ? <p role="alert" className="text-sm text-ds-danger">{reasonIssue}</p> : null}
                {confirmRefuse
                  ? <InlineConfirm message="Registrar a recusa? O documento da recusa é gerado e a recusa não pode ser desfeita." confirmLabel="Registrar recusa" loadingLabel="Registrando…" loading={busy}
                    onConfirm={() => void refuse()} onCancel={() => setConfirmRefuse(false)} />
                  : <div className="flex gap-2"><Button type="button" size="xs" disabled={busy || Boolean(refusalReasonIssue(reason))} onClick={() => setConfirmRefuse(true)}>Revisar recusa</Button>
                    <Button type="button" size="xs" variant="ds-secondary" onClick={() => { setRefusing(false); setReason(""); setReasonTouched(false); }}>Voltar</Button></div>}
              </div> : null}</>}
        </>)}
      </ol>
    </div>
    {detail?.previewHash && detail.previewId ? <OwnPayrollChat open={chatOpen} onOpenChange={setChatOpen} competence={competence} previewId={detail.previewId} previewHash={detail.previewHash}
      title={monthTitle(competence)} person={person} receiptRubrics={receiptRubrics} preselected={preselected} onPreselect={setPreselected} getIdToken={getIdToken}
      onChanged={() => { void load(); onChanged(); }} /> : null}
  </div>;
}
