"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Download, Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PageHero } from "@/components/patterns/page-hero";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill } from "@/components/ui/status-pill";
import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { formatBRL } from "../cash-closures/money";
import { Input } from "@/components/ui/input";
import { CASH_COUNTING_COIN_VALUES_CENTS, CASH_COUNTING_DENOMINATION_VALUES_CENTS, CASH_COUNTING_NOTE_VALUES_CENTS, type CashCountingSession } from "../cash-counting-sessions/types";
import type { InterCobrancaDocument } from "./inter-cobranca";
import { cashDepositBatchReference, cashDepositDenominationRows } from "./references";
import { CASH_DEPOSIT_MAX_CENTS, type CashDepositBatch } from "./types";
import { formatShortDate, quantityRecord, sessionQuantityRecord, type InterReadiness } from "./cash-deposits-page";
import { depositFlowStep, DEPOSIT_FLOW_STEPS, DEPOSIT_FLOW_NOW, daysUntil, previewBagSplit, sessionBatchesOf } from "./deposit-flow";
import { CountingKanbanReturn } from "../cash-counting-sessions/components/counting-kanban-return";
import { countingSessionHref } from "../cash-counting-sessions/navigation";

type DepositsPayload = { batches: CashDepositBatch[]; cobrancas: InterCobrancaDocument[]; inter: InterReadiness; countingSessions: CashCountingSession[] };

const PRE_ISSUE = ["open", "locked", "failed", "cancelled"];

function DenCard({ valueCents, kind, quantities, setQuantities, disabled }: { valueCents: number; kind: "note" | "coin"; quantities: Record<number, number>; setQuantities: React.Dispatch<React.SetStateAction<Record<number, number>>>; disabled: boolean }) {
  const label = `${kind === "note" ? "Cédula" : "Moeda"} de ${formatBRL(valueCents)}`;
  return <label className="rounded-[14px] border border-ds-border bg-ds-muted px-3 py-[11px] transition-colors duration-150 focus-within:border-ds-accent/20 focus-within:bg-ds-accent-soft">
    <span className="block text-xs font-bold text-ds-ink-muted">{label}</span>
    <Input className="mt-2 bg-white" type="number" inputMode="numeric" min={0} step={1} disabled={disabled} aria-label={`Quantidade de ${kind === "note" ? "cédulas" : "moedas"} de ${formatBRL(valueCents)}`} value={quantities[valueCents] ?? 0}
      onChange={event => setQuantities(current => ({ ...current, [valueCents]: Math.max(0, Number.parseInt(event.target.value || "0", 10) || 0) }))} />
    <span className="mt-1 block text-right font-mono text-xs text-ds-ink-faint">{formatBRL(valueCents * (quantities[valueCents] ?? 0))}</span>
  </label>;
}

const ASSEMBLY_HOW_TO = [
  { title: "Separe as cédulas", text: "Em cada malote, pegue exatamente as quantidades indicadas." },
  { title: "Marque como montado", text: "Quando o malote estiver pronto, confirme. Ele fica pronto para emitir o boleto." },
  { title: "Emita o boleto", text: "Escolha o vencimento e emita. Depois, o boleto pode ser baixado a qualquer momento." },
];
const HOW_TO = [
  { title: "Junte o dinheiro", text: "Separe todo o dinheiro desta sessão, deixando as cédulas (notas) de um lado e as moedas do outro." },
  { title: "Conte e digite", text: "Conte quantas de cada valor você tem e digite aqui. Exemplo: 3 notas de R$ 50." },
  { title: "Confira e confirme", text: "O total que você digitou precisa ser igual ao esperado. Quando bater, é só confirmar." },
];

export function DepositSessionFlow({ sessionId }: { sessionId: string }) {
  const api = useAuthenticatedApi();
  const { permissions } = useAuth();
  const { toast } = useToast();
  const [session, setSession] = useState<CashCountingSession | null>(null);
  const [payload, setPayload] = useState<DepositsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [viewStep, setViewStep] = useState<number | null>(null);
  const [quantities, setQuantities] = useState(() => quantityRecord(CASH_COUNTING_DENOMINATION_VALUES_CENTS));
  const [dueMode, setDueMode] = useState<Record<string, string | null>>({});
  const [cancelTarget, setCancelTarget] = useState<CashDepositBatch | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [sessionResponse, deposits] = await Promise.all([
        api<{ session: CashCountingSession }>(`/api/financial/cash-counting-sessions/${encodeURIComponent(sessionId)}`),
        api<DepositsPayload>(`/api/financial/cash-deposits?sessionId=${encodeURIComponent(sessionId)}`),
      ]);
      setSession(sessionResponse.session);
      setPayload(deposits);
      setQuantities(current => (sessionResponse.session.status === "counted" ? current : sessionQuantityRecord(sessionResponse.session)));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao carregar a sessão."); }
    finally { setLoading(false); }
  }, [api, sessionId]);
  useEffect(() => { void load(); }, [load]);

  const batches = useMemo(() => (session && payload ? sessionBatchesOf(payload.batches, sessionId) : []), [payload, session, sessionId]);
  const cobrancaByBatch = useMemo(() => new Map((payload?.cobrancas ?? []).map(item => [item.batchId, item])), [payload]);
  const truncated = !!session && session.batchIds.length > batches.length;
  const current = session ? depositFlowStep(session, batches) : 0;
  const step = Math.min(viewStep ?? current, current);

  async function act(key: string, run: () => Promise<unknown>, success?: string) {
    setBusy(key);
    try { await run(); if (success) toast({ title: success }); await load(); }
    catch (cause) { toast({ variant: "destructive", title: cause instanceof Error ? cause.message : "A operação não foi concluída." }); }
    finally { setBusy(null); }
  }
  const post = (path: string, json?: unknown) => api(path, { method: "POST", json: json ?? {} });

  async function downloadPdf(batch: CashDepositBatch) {
    await act(`pdf-${batch.id}`, async () => {
      const blob = await api<Blob>(`/api/financial/cash-deposits/${encodeURIComponent(batch.id)}/pdf`, { responseType: "blob" });
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = `boleto-${cashDepositBatchReference(batch)}.pdf`; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
  }

  if (loading) return <div className="space-y-5"><CountingKanbanReturn /><p role="status" className="text-sm text-ds-ink-muted">Carregando a sessão…</p></div>;
  if (error || !session || !payload) return <div className="space-y-5"><CountingKanbanReturn /><p role="alert" className="text-sm text-ds-confirm-ink">{error || "Sessão não encontrada."}</p></div>;

  const noteTotal = CASH_COUNTING_NOTE_VALUES_CENTS.reduce((sum, value) => sum + value * (quantities[value] ?? 0), 0);
  const coinTotal = CASH_COUNTING_COIN_VALUES_CENTS.reduce((sum, value) => sum + value * (quantities[value] ?? 0), 0);
  const physicalTotal = noteTotal + coinTotal;
  const diff = physicalTotal - session.depositEligibleCents;
  const previewBags = previewBagSplit(noteTotal, CASH_DEPOSIT_MAX_CENTS);
  const canIssue = permissions.financial.cashDeposits.issue === true;
  if (session.status === "open" || session.status === "cancelled") return <div className="space-y-5"><CountingKanbanReturn /><p className="text-sm text-ds-ink-2">{session.status === "open" ? "Esta sessão ainda está em contagem." : "Esta sessão foi cancelada."} <Link href={countingSessionHref(session.id)} className="font-bold text-ds-accent-ink hover:underline">Abrir a sessão</Link></p></div>;

  const heroTitle = DEPOSIT_FLOW_STEPS[step].label;
  return <div className="space-y-5">
    <CountingKanbanReturn />
    <PageHero smallTitle kicker="Financeiro · Contagem para depósito" title={heroTitle} subtitle={<>Sessão <span className="font-mono">{session.id.slice(0, 8)}</span> · {session.kioskNames.join(" · ")}</>}
      actions={<Button asChild variant="on-dark-secondary" size="md"><Link href={countingSessionHref(session.id)}>Ver contagem</Link></Button>} />
    <nav aria-label="Etapas do depósito" className="space-y-2">
    <ol aria-label="Etapas do depósito" className="grid gap-2 sm:grid-cols-3">
      {DEPOSIT_FLOW_STEPS.map((item, index) => {
        const done = index < current || session.status === "completed";
        const reachable = index <= current;
        return <li key={item.id}><button type="button" disabled={!reachable} aria-current={index === step ? "step" : undefined} onClick={() => setViewStep(index)}
          className={cn("flex w-full items-center gap-3 rounded-ds-card border px-3.5 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60", index === step ? "border-ds-accent bg-ds-accent-soft" : "border-ds-border bg-ds-surface hover:border-ds-accent-soft")}>
          <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-extrabold", done ? "bg-ds-ok text-white" : index === step ? "bg-ds-accent text-white" : "bg-ds-muted text-ds-ink-2")}>{done ? <Check className="h-4 w-4" aria-hidden /> : index + 1}</span>
          <span className="min-w-0"><strong className="block truncate text-[13.5px] text-ds-ink">{item.label}</strong><span className="block text-[12px] leading-4 text-ds-ink-muted">{item.hint}</span></span>
        </button></li>;
      })}
    </ol>
    {step > 0 && <Button type="button" variant="ds-secondary" size="md" className="min-h-11" disabled={busy !== null} onClick={() => setViewStep(step - 1)}><ArrowLeft className="mr-2 h-4 w-4" aria-hidden />Etapa anterior</Button>}
    <div className="grid gap-x-6 gap-y-1 rounded-ds-card border border-ds-border bg-ds-surface px-4 py-3 text-[12.5px] text-ds-ink-2 md:grid-cols-2">
      <p><strong className="text-ds-ink">Agora:</strong> {DEPOSIT_FLOW_NOW[step].now}</p>
      <p><strong className="text-ds-ink">Depois:</strong> {DEPOSIT_FLOW_NOW[step].next}</p>
    </div>
    </nav>

    {truncated && <p role="alert" className="rounded-xl border border-ds-alert-border bg-ds-warn-bg px-4 py-3 text-sm text-ds-alert-ink">Alguns malotes desta sessão não vieram na lista carregada. Atualize a página; se continuar, procure o malote em Depósitos/boletos.</p>}
    {!canIssue && session.status !== "completed" && step < 2 && <p role="status" className="rounded-ds-card border border-ds-border bg-ds-surface p-4 text-sm text-ds-ink-muted">Seu perfil permite consultar esta sessão. Para confirmar a composição ou emitir boletos, é necessária a permissão de emissão.</p>}

    {step === 0 && <section aria-labelledby="composition-title" className="space-y-4">
      <h2 id="composition-title" className="sr-only">Composição física</h2>
      {session.status !== "counted" ? <p className="rounded-ds-card border border-ds-border bg-ds-surface p-5 text-sm font-semibold text-ds-ok">Composição confirmada. {formatBRL(session.noteTotalCents)} em cédulas formaram os malotes.</p> : <>
        <ol aria-label="Como fazer" className="grid gap-3 rounded-ds-card border border-ds-border bg-ds-surface p-4 md:grid-cols-3">{HOW_TO.map((item, index) => <li key={item.title} className="flex gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ds-dark text-[12px] font-extrabold text-ds-on-dark">{index + 1}</span><div><strong className="block text-[13.5px]">{item.title}</strong><p className="text-[12.5px] leading-5 text-ds-ink-muted">{item.text}</p></div></li>)}</ol>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(300px,.8fr)]">
          <div className="space-y-4">
            <div className="rounded-ds-card border border-ds-border bg-ds-surface p-5"><div className="mb-1 flex items-baseline justify-between"><h3 className="text-[16px] font-extrabold">Cédulas</h3><strong className="font-mono text-sm text-ds-ok">{formatBRL(noteTotal)}</strong></div><p className="mb-3 text-[12.5px] text-ds-ink-muted">Cédulas são as notas de papel. Elas vão para o banco.</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{CASH_COUNTING_NOTE_VALUES_CENTS.map(value => <DenCard key={value} valueCents={value} kind="note" quantities={quantities} setQuantities={setQuantities} disabled={busy !== null || !canIssue} />)}</div></div>
            <div className="rounded-ds-card border border-ds-border bg-ds-surface p-5"><div className="mb-1 flex items-baseline justify-between"><h3 className="text-[16px] font-extrabold">Moedas</h3><strong className="font-mono text-sm text-ds-warn">{formatBRL(coinTotal)}</strong></div><p className="mb-3 text-[12.5px] text-ds-ink-muted">Moedas ficam com você e esperam a troca por cédulas.</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{CASH_COUNTING_COIN_VALUES_CENTS.map(value => <DenCard key={value} valueCents={value} kind="coin" quantities={quantities} setQuantities={setQuantities} disabled={busy !== null || !canIssue} />)}</div></div>
          </div>
          <div className="space-y-4 lg:sticky lg:top-4">
            <div className="space-y-3 rounded-ds-card border border-ds-border bg-ds-surface p-5" aria-label="Conferência">
              <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-ink-faint">Conferência</p>
              <dl className="space-y-1.5 text-[13.5px]"><div className="flex justify-between"><dt className="text-ds-ink-muted">Esperado</dt><dd className="font-mono font-bold">{formatBRL(session.depositEligibleCents)}</dd></div><div className="flex justify-between"><dt className="text-ds-ink-muted">Total físico</dt><dd className="font-mono font-bold">{formatBRL(physicalTotal)}</dd></div><div className="flex justify-between"><dt className="text-ds-ink-muted">Diferença</dt><dd className={cn("font-mono font-bold", diff === 0 ? "text-ds-ok" : "text-ds-warn")}>{formatBRL(diff)}</dd></div></dl>
              <div className="h-2.5 overflow-hidden rounded-full bg-ds-divider" aria-hidden><div className="h-full rounded-full bg-ds-dark transition-[width] duration-200" style={{ width: `${Math.min(100, session.depositEligibleCents > 0 ? (physicalTotal / session.depositEligibleCents) * 100 : 0)}%` }} /></div>
              <p role="status" className={cn("text-[12.5px] font-bold", diff === 0 ? "text-ds-ok" : "text-ds-warn")}>{diff === 0 ? "O total físico é igual ao esperado. Pode confirmar." : diff < 0 ? `Faltam ${formatBRL(-diff)} para chegar ao valor esperado.` : `Sobram ${formatBRL(diff)} em relação ao valor esperado.`}</p>
              <Button variant="primary-page" className="w-full" disabled={busy !== null || !canIssue || diff !== 0}
                onClick={() => void act("compose", () => post(`/api/financial/cash-counting-sessions/${encodeURIComponent(session.id)}/denominations`, { denominations: CASH_COUNTING_DENOMINATION_VALUES_CENTS.map(valueCents => ({ valueCents, quantity: quantities[valueCents] ?? 0 })) }), "Composição física confirmada")}>
                {busy === "compose" && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}Confirmar composição</Button>
            </div>
            <div className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface p-5">
              <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-ink-faint">O que vai acontecer</p>
              {previewBags.length === 0 ? <p className="text-[12.5px] text-ds-ink-muted">Digite as cédulas para ver os malotes que serão formados.</p> : <ul className="space-y-2">{previewBags.map((value, index) => <li key={index}><div className="flex justify-between text-[13px] font-semibold"><span>Malote {index + 1}</span><span className="font-mono">{formatBRL(value)}</span></div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ds-muted" aria-hidden><div className="h-full rounded-full bg-ds-ink-faint" style={{ width: `${(value / CASH_DEPOSIT_MAX_CENTS) * 100}%` }} /></div></li>)}</ul>}
              <div className="flex justify-between border-t border-ds-divider pt-2 text-[12.5px]"><span>Cédulas (vão para o banco)</span><strong className="font-mono">{formatBRL(noteTotal)}</strong></div>
              <div className="flex justify-between text-[12.5px]"><span>Moedas (ficam com você)</span><strong className="font-mono">{formatBRL(coinTotal)}</strong></div>
            </div>
          </div>
        </div>
      </>}
    </section>}

    {step === 1 && <section aria-labelledby="assembly-title" className="space-y-4">
      <h2 id="assembly-title" className="sr-only">Montagem e emissão</h2>
      <div className="rounded-ds-card border border-ds-border bg-ds-surface p-5">
        <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-ink-faint">Entenda a montagem</p>
        <h3 className="mt-1 text-[18px] font-extrabold">O que é a montagem e emissão?</h3>
        <p className="mb-4 mt-1 text-[13px] leading-5 text-ds-ink-muted">As cédulas que você contou foram divididas em {batches.length} {batches.length === 1 ? "malote" : "malotes"}. Para cada um, o sistema já diz quantas cédulas de cada valor colocar dentro. Você só separa essas quantidades, sem contar nem somar de novo.</p>
        <ol className="grid gap-3 md:grid-cols-3">{ASSEMBLY_HOW_TO.map((item, index) => <li key={item.title} className="flex gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-ds-dark text-[12px] font-extrabold text-ds-on-dark">{index + 1}</span><div><strong className="block text-[13.5px]">{item.title}</strong><p className="text-[12.5px] leading-5 text-ds-ink-muted">{item.text}</p></div></li>)}</ol>
      </div>
      {!payload.inter.ready && <p className="rounded-xl border border-ds-alert-border bg-ds-warn-bg px-4 py-3 text-sm text-ds-alert-ink">{payload.inter.reason ?? "Integração com o Inter indisponível."}</p>}
      <div className="grid gap-3 lg:grid-cols-2">{batches.map(batch => {
        const cobranca = cobrancaByBatch.get(batch.id), issued = !PRE_ISSUE.includes(batch.status), custom = dueMode[batch.id] ?? null;
        const rows = cashDepositDenominationRows(batch.denominations, "note"), noteCount = rows.reduce((sum, row) => sum + row.quantity, 0);
        const pill = batch.status === "paid" ? <StatusPill variant="ok">Pago</StatusPill> : issued ? <StatusPill variant="info">Boleto emitido</StatusPill> : batch.assembledAt ? <StatusPill variant="warn">Pronto para emitir</StatusPill> : <StatusPill variant="neutral">A montar</StatusPill>;
        const minDue = payload.inter.issueSettings?.minimumDueDate, maxDue = payload.inter.issueSettings?.maximumDueDate;
        return <article key={batch.id} className="min-w-0 space-y-3 overflow-hidden rounded-ds-card border border-ds-border bg-ds-surface p-4">
          <header className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="text-[16px] font-semibold">Malote {batch.sequence}</h3><p className="mt-1 font-mono text-[18px] font-semibold">{formatBRL(batch.totalCents)}</p></div>{pill}</header>
          <p className="text-[12px] text-ds-ink-muted">{noteCount} {noteCount === 1 ? "cédula" : "cédulas"} · separe estas quantidades:</p>
          <ul className="space-y-1.5 text-[14px]">{rows.map(row => <li key={row.valueCents} className="grid grid-cols-[auto_1fr_auto] items-baseline gap-2"><span className="text-[15px] font-semibold">{row.quantity} ×</span><span className="text-ds-ink-2">{formatBRL(row.valueCents)}</span><span className="font-mono text-[12px] text-ds-ink-faint">{formatBRL(row.totalCents)}</span></li>)}</ul>
          {batch.status === "failed" && <p role="alert" className="text-[12.5px] font-semibold text-ds-confirm-ink">O Inter não emitiu o boleto. {batch.bankWarning ?? ""}</p>}
          {batch.status === "cancelled" && <p className="text-[12.5px] font-semibold text-ds-confirm-ink">Boleto cancelado. Emita novamente quando quiser.</p>}
          {issued ? <div className="space-y-2">
            <p className="text-[13px] font-bold text-ds-ok">{batch.status === "paid" ? "Boleto pago" : "Boleto emitido · aguardando pagamento"}</p>
            {cobranca && <p className="text-[12.5px]"><span className="text-ds-ink-muted">Vencimento </span><strong>{formatShortDate(cobranca.dataVencimento)}</strong></p>}
            <div className="flex flex-wrap gap-2">
              {cobranca && ["issued", "paid", "marked_received"].includes(cobranca.status) && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void downloadPdf(batch)}><Download className="mr-1.5 h-4 w-4" aria-hidden />Baixar boleto (PDF)</Button>}
              {batch.status !== "paid" && cobranca?.codigoSolicitacao && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void act(`refresh-${batch.id}`, () => post(`/api/financial/cash-deposits/${encodeURIComponent(batch.id)}/refresh`), "Situação atualizada")}><RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />Consultar no Inter</Button>}
            </div>
            {batch.status !== "paid" && permissions.financial.cashDeposits.cancel === true && cobranca?.codigoSolicitacao && ["requested", "issued", "marked_received"].includes(cobranca.status) && <Button variant="danger-link" size="xs" className="px-0" onClick={() => setCancelTarget(batch)}>Cancelar boleto</Button>}
          </div> : !batch.assembledAt ? <div className="space-y-2">
            <Button variant="primary-modal" disabled={!canIssue || busy !== null} onClick={() => void act(`asm-${batch.id}`, () => post(`/api/financial/cash-deposits/${encodeURIComponent(batch.id)}/assemble`))}>{busy === `asm-${batch.id}` && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}Malote {batch.sequence} montado</Button>
            <p className="text-[12px] text-ds-ink-muted">Marque quando tiver separado as cédulas acima.</p>
            <Button variant="primary-page" className="w-full" disabled>Emitir boleto</Button>
          </div> : <div className="space-y-3">
            <div className="grid gap-1 text-[13px]"><span className="text-ds-ink-muted">Vencimento</span>
              {custom === null ? <><strong>{formatShortDate(payload.inter.issueSettings?.dueDate)}</strong><span className="text-[12px] text-ds-ink-muted">Automático: {payload.inter.issueSettings?.dueBusinessDays ?? 7} dias úteis.</span><Button variant="link" size="xs" className="justify-self-start px-0" onClick={() => setDueMode(m => ({ ...m, [batch.id]: payload.inter.issueSettings?.dueDate ?? "" }))}>Escolher outra data</Button></>
                : <><Input type="date" aria-label={`Vencimento do malote ${batch.sequence}`} value={custom} min={minDue} max={maxDue} onChange={event => setDueMode(m => ({ ...m, [batch.id]: event.target.value }))} className="max-w-[200px] bg-white" /><span className="text-[12px] text-ds-ink-muted">Entre hoje e {formatShortDate(maxDue)}.</span><Button variant="link" size="xs" className="justify-self-start px-0" onClick={() => setDueMode(m => ({ ...m, [batch.id]: null }))}>Usar o automático</Button></>}
            </div>
            <p className="text-[12px] text-ds-ink-muted">Pagador: {payload.inter.payer ? payload.inter.payer.name : "institucional, configurado no Inter"}.</p>
            <Button variant="primary-page" className="w-full" disabled={!canIssue || !payload.inter.ready || busy !== null || (custom !== null && !custom)}
              onClick={() => void act(`issue-${batch.id}`, () => post(`/api/financial/cash-deposits/${encodeURIComponent(batch.id)}/issue`, custom ? { dueDate: custom } : {}), "Boleto enviado ao Inter")}>
              {busy === `issue-${batch.id}` && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{batch.status === "cancelled" || batch.status === "failed" ? "Reemitir boleto" : "Emitir boleto"}</Button>
          </div>}
        </article>;
      })}</div>
    </section>}

    {step === 2 && <section aria-labelledby="payment-title" className="space-y-4">
      <h2 id="payment-title" className="sr-only">Pagamento</h2>
      <p className="rounded-xl border border-ds-info/20 bg-ds-info-bg px-4 py-3 text-[13px] text-ds-info">Quando o Inter confirma o pagamento de um boleto, o malote passa para <strong>Pago</strong>. A contagem é concluída automaticamente com o pagamento de todos os malotes.</p>
      {session.status === "completed" && <p className="rounded-xl border border-ds-ok/30 bg-ds-ok-bg px-4 py-3 text-sm font-bold text-ds-ok">Todos os malotes foram pagos. A contagem desta sessão foi concluída.</p>}
      <ul className="grid gap-3">{batches.map(batch => {
        const cobranca = cobrancaByBatch.get(batch.id), paid = batch.status === "paid", left = cobranca ? daysUntil(cobranca.dataVencimento) : null;
        const canCancel = !paid && permissions.financial.cashDeposits.cancel === true && cobranca?.codigoSolicitacao && ["requested", "issued", "marked_received"].includes(cobranca.status);
        const due = cobranca?.dataVencimento ? new Date(`${cobranca.dataVencimento}T12:00:00Z`) : null;
        const month = due ? new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" }).format(due).replace(".", "") : "";
        const paidDate = batch.paidAt ? new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Belem" }).format(new Date(batch.paidAt)) : "";
        return <li key={batch.id} className={cn("grid min-w-0 items-center gap-4 rounded-ds-card border bg-ds-surface p-4 sm:grid-cols-[88px_minmax(0,1fr)_auto]", paid ? "border-ds-ok/40" : "border-ds-border")}>
          <div aria-hidden className={cn("flex flex-col items-center rounded-xl border px-2 py-2 text-center", paid ? "border-ds-ok/30 bg-ds-ok-bg text-ds-ok" : "border-ds-border bg-ds-muted text-ds-ink")}>
            <span className="text-[10.5px] font-extrabold uppercase tracking-wide">{paid ? "Pago" : month || "—"}</span>
            <span className="text-[26px] font-extrabold leading-8">{paid ? "✓" : due ? String(due.getUTCDate()).padStart(2, "0") : "—"}</span>
            <span className="text-[11px] text-ds-ink-muted">{paid ? paidDate : left === null ? "sem boleto" : left < 0 ? `há ${-left} ${-left === 1 ? "dia" : "dias"}` : left === 0 ? "hoje" : `em ${left} ${left === 1 ? "dia" : "dias"}`}</span>
          </div>
          <div className="min-w-0 space-y-1"><h3 className="text-[15px] font-extrabold">Malote {batch.sequence}</h3><p className="font-mono text-[17px] font-extrabold">{formatBRL(batch.totalCents)}</p>
            <div className="flex flex-wrap items-center gap-2">{paid ? <StatusPill variant="ok">Pago</StatusPill> : <StatusPill variant="info">Aguardando pagamento</StatusPill>}{cobranca && <span className="text-[12px] text-ds-ink-muted">{paid ? `Pago em ${formatShortDate(batch.paidAt?.slice(0, 10))}` : `Vence em ${formatShortDate(cobranca.dataVencimento)}`}</span>}</div></div>
          <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-stretch">
            {cobranca && ["issued", "paid", "marked_received"].includes(cobranca.status) && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void downloadPdf(batch)}><Download className="mr-1.5 h-4 w-4" aria-hidden />Baixar boleto (PDF)</Button>}
            {!paid && cobranca?.codigoSolicitacao && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void act(`refresh-${batch.id}`, () => post(`/api/financial/cash-deposits/${encodeURIComponent(batch.id)}/refresh`), "Situação atualizada")}><RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />Consultar no Inter</Button>}
            {canCancel && <Button variant="danger-link" size="xs" onClick={() => setCancelTarget(batch)}>Cancelar boleto</Button>}
          </div>
        </li>;
      })}</ul>
    </section>}

    {session.coinReturnedToTillCents > 0 && <p className="rounded-xl border border-ds-border bg-ds-muted px-4 py-3 text-[13px] text-ds-ink-2">Moedas desta sessão: {formatBRL(session.coinReturnedToTillCents)} voltam ao caixa{session.coinPendingExchangeCents > 0 ? `; ${formatBRL(session.coinPendingExchangeCents)} aguardam troca por cédulas` : ""}. Elas não impedem a conclusão da contagem.</p>}

    <Dialog open={cancelTarget !== null} onOpenChange={open => { if (!open) { setCancelTarget(null); setCancelReason(""); } }}>
      <DialogContent className="rounded-2xl sm:max-w-[460px]">
        <DialogHeader><DialogTitle>Cancelar boleto</DialogTitle><DialogDescription>O motivo é obrigatório e será enviado ao banco.</DialogDescription></DialogHeader>
        <Textarea aria-label="Motivo do cancelamento" maxLength={50} value={cancelReason} onChange={event => setCancelReason(event.target.value)} />
        <DialogFooter><Button variant="outline" onClick={() => setCancelTarget(null)}>Voltar</Button>
          <Button variant="destructive" disabled={busy !== null || cancelReason.trim().length < 3} onClick={() => { const target = cancelTarget; if (!target) return; void act(`cancel-${target.id}`, () => post(`/api/financial/cash-deposits/${encodeURIComponent(target.id)}/cancel`, { reason: cancelReason.trim() }), "Cancelamento processado").then(() => { setCancelTarget(null); setCancelReason(""); }); }}>Cancelar boleto</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
