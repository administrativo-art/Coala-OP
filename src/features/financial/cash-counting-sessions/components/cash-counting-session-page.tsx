"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, ChevronDown, Loader2, Plus, RefreshCw, RotateCcw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHero } from "@/components/patterns/page-hero";
import { PanelField, SidePanel } from "@/components/patterns/side-panel";
import { StatusPill } from "@/components/ui/status-pill";
import { PageContainer } from "@/components/layout/page-container";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import { formatBRL } from "@/features/financial/cash-closures/money";
import { CountingKanbanReturn } from "./counting-kanban-return";
import { countingDepositHref } from "../navigation";

import type { CashCountingSession, CashCountingSessionOperator } from "../types";
import { DepositCountEntryDialog } from "./deposit-count-entry-dialog";
import { DepositCountCorrectionDialog } from "./deposit-count-correction-dialog";
import { applyDepositRegistration, formatCountDate, countRecordActor, countRecordTime, createDepositSessionReadGuard, registeredCountSummary, unitRegisteredCount, type DepositCountCapabilities, type DepositCountRegistration } from "../deposit-count-presentation";

type OperatorCursor = { finalizedAt: string; id: string };
type Payload = {
  session: CashCountingSession;
  operators: CashCountingSessionOperator[];
  nextOperatorCursor: OperatorCursor | null;
  capabilities: DepositCountCapabilities;
};
type Unit = { id: string; name: string };

const STATUS_LABEL: Record<CashCountingSession["status"], string> = {
  open: "Contagem em andamento",
  counted: "Contagem finalizada",
  deposit_ready: "Contagem finalizada",
  completed: "Contagem finalizada",
  cancelled: "Cancelada",
};

function weekdayLabel(iso: string) { return new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`)).replace("-feira", ""); }

export function CashCountingSessionPage({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const { firebaseUser, isDefaultAdmin, permissions } = useAuth();
  const canViewSession = permissions.financial?.cashClosures?.view === true;
  // Session/unit access is checked by the GET; consultation and issuance remain separate.
  const canViewDeposits = permissions.financial.cashDeposits.view === true;
  const api = useAuthenticatedApi();
  const { toast } = useToast();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [finishedHere, setFinishedHere] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [working, setWorking] = useState(false);
  const [correction, setCorrection] = useState<CashCountingSessionOperator | null>(null);
  const [dialogUnit, setDialogUnit] = useState<Unit | null>(null);
  const [dialogDate, setDialogDate] = useState<string | null>(null);
  const [detail, setDetail] = useState<CashCountingSessionOperator | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [query, setQuery] = useState("");
  const [unitFilter, setUnitFilter] = useState("all");
  const [openFinalizedDates, setOpenFinalizedDates] = useState<Set<string>>(new Set());
  const readGuard = useMemo(() => createDepositSessionReadGuard(), []);

  const load = useCallback(async (background = false) => {
    if (!canViewSession) return;
    const request = readGuard.beginFull();
    setLoadError("");
    setRefreshing(true);
    setLoadingMore(false);
    if (!background) setLoading(true);
    try {
      const next = await api<Payload>(`/api/financial/cash-counting-sessions/${sessionId}`);
      setData(current => readGuard.commit(request, current, () => next));
    } catch {
      if (readGuard.isCurrent(request)) setLoadError("Não foi possível carregar a sessão. Tente novamente.");
    } finally {
      if (readGuard.endFull(request)) setRefreshing(false);
      if (readGuard.isCurrent(request)) setLoading(false);
    }
  }, [api, sessionId, readGuard, canViewSession]);
  useEffect(() => { void load(); return () => readGuard.invalidate(); }, [load, readGuard]);

  async function loadMoreOperators() {
    if (!canViewSession || !data?.nextOperatorCursor) return;
    const request = readGuard.beginPage();
    if (request === null) return;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams({
        limit: "100",
        afterFinalizedAt: data.nextOperatorCursor.finalizedAt,
        afterId: data.nextOperatorCursor.id,
      });
      const next = await api<Payload>(`/api/financial/cash-counting-sessions/${sessionId}?${params}`);
      setData((current) => readGuard.commit(request, current, () => current ? {
        session: next.session,
        operators: Array.from(new Map([...current.operators, ...next.operators].map((operator) => [operator.id, operator])).values()),
        nextOperatorCursor: next.nextOperatorCursor,
        capabilities: next.capabilities,
      } : next));
    } catch (error) {
      if (readGuard.isCurrent(request)) toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao carregar mais operadores." });
    } finally {
      if (readGuard.isCurrent(request)) setLoadingMore(false);
    }
  }

  async function acceptRegistration(result: DepositCountRegistration) {
    readGuard.invalidate();
    setLoadingMore(false); setLoading(false); setRefreshing(false);
    if (result.session.id !== sessionId || result.record.sessionId !== sessionId) { await load(true); return; }
    setData(current => current ? applyDepositRegistration(current, result, sessionId) : current);
  }

  async function finishSession() {
    setWorking(true);
    try {
      const { session: finishedSession } = await api<{ session: CashCountingSession }>(`/api/financial/cash-counting-sessions/${sessionId}/finish`, { method: "POST", json: {} });
      // An older read must not put the successfully finalized session back into `open`.
      readGuard.invalidate();
      setData(current => current && finishedSession.id === sessionId ? { ...current, session: finishedSession } : current);
      setConfirmFinish(false);
      if (canViewDeposits) {
        toast({ title: "Contagem encerrada. Informe agora as cédulas e moedas." });
        router.push(countingDepositHref(sessionId));
      } else {
        setFinishedHere(true);
        toast({ title: "Contagem finalizada." });
        await load(true);
      }
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao encerrar a contagem." });
    } finally {
      setWorking(false);
    }
  }

  async function cancelSession() {
    setWorking(true);
    try {
      await api(`/api/financial/cash-counting-sessions/${sessionId}/cancel`, {
        method: "POST",
        json: { reason: cancelReason },
      });
      toast({ title: "Sessão cancelada e unidades liberadas." });
      setCancelOpen(false);
      await load(true);
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao cancelar a sessão." });
    } finally {
      setWorking(false);
    }
  }

  const units = useMemo<Unit[]>(() => {
    if (!data) return [];
    return data.session.kioskIds.map((id, index) => ({ id, name: data.session.kioskNames[index] ?? id }));
  }, [data]);

  // Warm the server cache with the most likely bag date so the modal opens with its operators ready.
  const warmKiosk = units.length === 1 ? units[0].id : data?.session.lastDraftKioskId ?? null;
  const warmDate = data?.session.lastDraftDate ?? (() => { const base = new Date(`${todayInClosureTimezone()}T12:00:00Z`); base.setUTCDate(base.getUTCDate() - 1); return base.toISOString().slice(0, 10); })();
  const canWarm = !!data && data.session.status === "open" && permissions.financial?.cashClosures?.approve === true && data.capabilities.registrationEnabled && !!warmKiosk && warmDate >= data.capabilities.earliestRefDate;
  useEffect(() => {
    if (!canWarm || !warmKiosk || !data) return;
    const abort = new AbortController();
    void api(`/api/financial/cash-counting-sessions/${encodeURIComponent(data.session.id)}/operators?${new URLSearchParams({ kioskId: warmKiosk, refDate: warmDate, limit: "100" })}`, { signal: abort.signal }).catch(() => undefined);
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWarm, warmKiosk, warmDate, data?.session.id, api]);

  if (!canViewSession) return null;
  const loadFailure = <div role="alert" aria-label="Carregamento da sessão" className="space-y-3 rounded-ds-card border border-ds-alert-border bg-ds-warn-bg p-4 text-sm text-ds-alert-ink">
    <p>{loadError || "Não foi possível carregar a sessão. Tente novamente."}</p>
    <Button type="button" variant="ds-secondary" disabled={refreshing} onClick={() => void load(!loading && !!data)}>Tentar novamente</Button>
  </div>;
  if (loading || !data) return <PageContainer variant="wide" surface className="space-y-5 pb-10">
    <CountingKanbanReturn />
    <PageHero kicker="Financeiro · Contagem para depósito" title="Sessão de contagem" subtitle="Consulte os malotes registrados na sessão." />
    {loading ? <p role="status" aria-label="Carregamento da sessão" className="flex items-center gap-2 text-sm text-ds-ink-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Carregando a sessão…</p> : loadFailure}
  </PageContainer>;
  const { session, operators } = data;
  const canManageSession = session.openedBy === firebaseUser?.uid
    || isDefaultAdmin
    || permissions.financial.cashClosures.reopen;
  const canCount = permissions.financial.cashClosures.approve && canManageSession;
  const searchText = query.trim().toLowerCase();
  const filtering = searchText !== "" || unitFilter !== "all";
  const visibleOperators = operators.filter(operator => (unitFilter === "all" || operator.kioskId === unitFilter)
    && (searchText === "" || operator.operatorName.toLowerCase().includes(searchText) || operator.closureDate.split("-").reverse().join("/").includes(searchText)));
  const registrationOpen = session.status === "open" && canCount && data.capabilities.registrationEnabled;
  const finalizedByDate = (() => {
    const grouped = new Map<string, CashCountingSessionOperator[]>();
    for (const operator of visibleOperators) grouped.set(operator.closureDate, [...(grouped.get(operator.closureDate) ?? []), operator]);
    return [...grouped.entries()].sort(([a], [b]) => b.localeCompare(a));
  })();


  return <PageContainer variant="wide" surface className="space-y-5 pb-10">
    <CountingKanbanReturn />
    {loadError && loadFailure}
    {finishedHere && !canViewDeposits && <p role="status" aria-label="Resultado da finalização" className="rounded-ds-card border border-ds-border bg-ds-ok-bg p-4 text-sm font-semibold text-ds-ok">Contagem finalizada. A sessão continua disponível para consulta. A preparação do depósito será feita por um perfil autorizado.</p>}
    <PageHero
      kicker="Financeiro · Contagem para depósito"
      title="Sessão de contagem"
      subtitle="Registre os malotes por unidade."
      chips={<><StatusPill variant={session.status === "completed" ? "ok" : session.status === "cancelled" ? "neutral" : "warn"}>{STATUS_LABEL[session.status]}</StatusPill><StatusPill variant="neutral">Responsável: {session.openedByName}</StatusPill><StatusPill variant="neutral">{units.length === 1 ? units[0].name : `${units.length} unidades`}</StatusPill></>}
      actions={<>
        <Button variant="on-dark-secondary" size="md" aria-label="Atualizar sessão" title="Atualizar sessão" disabled={working || loadingMore} onClick={() => void load(true)}><RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} /></Button>
        {session.status === "open" && canCount && (units.length > 1
          ? <DropdownMenu><DropdownMenuTrigger asChild><Button variant="primary-page" size="md" disabled={!data.capabilities.registrationEnabled}><Plus className="mr-2 h-4 w-4" />Contar malote<ChevronDown className="ml-2 h-4 w-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuLabel>Contar em</DropdownMenuLabel>{units.map(unit => { const count = unitRegisteredCount(session, unit.id); return <DropdownMenuItem key={unit.id} onSelect={() => setDialogUnit(unit)}><span className="flex-1">{unit.name}</span><span className="ml-4 text-xs text-ds-ink-faint">{count === null ? `${operators.filter(operator => operator.kioskId === unit.id).length} carregadas` : `${count} contagens`}</span></DropdownMenuItem>; })}</DropdownMenuContent></DropdownMenu>
          : <Button variant="primary-page" size="md" disabled={!data.capabilities.registrationEnabled} onClick={() => setDialogUnit(units[0] ?? null)}><Plus className="mr-2 h-4 w-4" />Contar malote</Button>)}
        {session.status !== "open" && session.status !== "cancelled" && canViewDeposits && <Button asChild variant="primary-page" size="md"><Link href={countingDepositHref(session.id)}>Ir para depósitos<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>}
      </>}
    />

    {session.status === "open" && canCount && !data.capabilities.registrationEnabled && <p role="status" className="rounded-xl bg-ds-warn-bg p-3 text-sm text-ds-alert-ink">O registro de novas contagens está indisponível no momento. As contagens existentes continuam disponíveis.</p>}
    {session.status === "open" && !canCount && <div className="rounded-xl border border-ds-alert-border bg-ds-warn-bg px-4 py-3 text-sm text-ds-alert-ink">Você pode acompanhar esta sessão, mas somente o responsável ou quem possui permissão para reabrir sessões alheias pode fazer a contagem.</div>}

    {session.status !== "open" && session.status !== "cancelled" && canViewDeposits && <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-ds-border bg-ds-ok-bg px-5 py-4"><span><strong className="block text-[15px] font-black text-ds-ok">Sessão de contagem finalizada.</strong><span className="mt-1 block text-xs font-semibold text-ds-ok">A composição de cédulas e moedas, a montagem e emissão dos boletos e o pagamento continuam em Depósitos.</span></span><Button asChild variant="primary-page" size="md"><Link href={countingDepositHref(session.id)}>Ir para depósitos<ArrowRight className="ml-2 h-4 w-4" /></Link></Button></div>}

    {session.status === "open" && canCount && registrationOpen && session.lastDraftDate && session.lastDraftKioskId && units.some(unit => unit.id === session.lastDraftKioskId) && <div className="resume-bar group flex flex-wrap items-center justify-between gap-3.5 rounded-[18px] border border-ds-border bg-ds-warm py-3 pl-3.5 pr-4">
      <span className="flex min-w-0 items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ds-accent-soft text-ds-accent-ink"><RotateCcw className="resume-icon h-4 w-4" aria-hidden /></span><span className="min-w-0"><strong className="block text-sm font-extrabold">Retomar de onde parou: malote de {formatCountDate(session.lastDraftDate)}</strong><span className="block truncate text-xs text-ds-ink-muted">{units.length > 1 ? `${units.find(unit => unit.id === session.lastDraftKioskId)?.name} · ` : ""}última atividade{session.lastDraftUpdatedAt ? ` em ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" }).format(new Date(session.lastDraftUpdatedAt))}` : ""}</span></span></span>
      <Button variant="outline" className="hover:border-ds-accent hover:bg-ds-accent-soft hover:text-ds-accent-ink" onClick={() => { setDialogDate(session.lastDraftDate); setDialogUnit(units.find(unit => unit.id === session.lastDraftKioskId) ?? null); }}>Continuar de {formatCountDate(session.lastDraftDate)}<ArrowRight className="resume-arrow ml-2 h-4 w-4" aria-hidden /></Button>
    </div>}

    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,.8fr)]">
      <Card className="rounded-[18px] border-0 bg-ds-warm shadow-none">
        <CardHeader className="border-b border-ds-border"><div className="flex flex-wrap items-end justify-between gap-3"><div><CardTitle className="text-base font-black">Contagens registradas</CardTitle><p className="text-sm text-ds-ink-muted">{registeredCountSummary(session.finalizedOperatorCount, finalizedByDate.length, !!data.nextOperatorCursor)}</p></div></div>
          <div className="flex flex-wrap items-center gap-2 pt-3"><div className="relative min-w-[220px] flex-1 sm:max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ds-ink-faint" /><Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar data ou operador…" aria-label="Buscar contagens carregadas" className="pl-9" /></div>
            {units.length > 1 && <div role="group" aria-label="Filtrar por unidade" className="flex flex-wrap gap-1.5">{[{ id: "all", name: "Todas" }, ...units].map(unit => <button key={unit.id} type="button" aria-pressed={unitFilter === unit.id} onClick={() => setUnitFilter(unit.id)} className={cn("inline-flex h-8 items-center rounded-full border px-3 text-xs font-bold transition-colors", unitFilter === unit.id ? "border-ds-dark bg-ds-dark text-white" : "border-ds-border bg-white text-ds-ink-muted hover:bg-ds-muted")}>{unit.name}</button>)}</div>}
          </div>
          {filtering && <p className="pt-2 text-xs font-semibold text-ds-ink-faint">Busca e filtro valem só para as contagens já carregadas.</p>}
        </CardHeader>
        <CardContent className="space-y-3 p-4">
          {operators.length === 0 ? <div className="space-y-3 py-6 text-center"><p className="text-sm text-ds-ink-muted">Nenhuma contagem registrada nesta sessão.</p>{registrationOpen && units.length === 1 && <Button variant="primary-page" size="md" onClick={() => setDialogUnit(units[0])}><Plus className="mr-2 h-4 w-4" />Contar malote</Button>}</div>
            : visibleOperators.length === 0 ? <p className="py-6 text-center text-sm text-ds-ink-muted">Nenhuma contagem carregada corresponde à busca.</p> : <div className="space-y-2">{finalizedByDate.map(([closureDate, dateOperators]) => {
            const expanded = filtering || openFinalizedDates.has(closureDate);
            return <div key={closureDate}><button type="button" aria-expanded={expanded} aria-label={`Malote de ${closureDate.split("-").reverse().join("/")}`} className="mx-2 mt-2.5 flex w-[calc(100%-1rem)] items-center justify-between gap-3 rounded-xl bg-transparent px-3.5 py-3 text-left transition-colors hover:bg-ds-muted" onClick={() => setOpenFinalizedDates((current) => { const next = new Set(current); if (next.has(closureDate)) next.delete(closureDate); else next.add(closureDate); return next; })}><span className="flex items-center gap-3"><ChevronDown className={cn("h-4 w-4 shrink-0 text-ds-ink-faint transition-transform", !expanded && "-rotate-90")} /><strong className="flex items-baseline gap-2 text-[19px] font-extrabold uppercase">{closureDate.split("-").reverse().join("/")}<small className="text-xs font-bold tracking-[0.06em] text-ds-ink-faint">{weekdayLabel(closureDate)}</small></strong></span><span className="flex items-center gap-3"><span className="text-xs font-semibold text-ds-ink-faint">{dateOperators.length} {dateOperators.length === 1 ? "contagem" : "contagens"}{data.nextOperatorCursor ? " · parcial" : ""}</span><strong className="font-mono text-[15px] font-bold text-ds-accent-ink">{formatBRL(dateOperators.reduce((total, operator) => total + operator.countedCashCents, 0))}</strong></span></button>{expanded && <div className="divide-y divide-ds-border px-5">{dateOperators.map((operator) => <div key={operator.id} className="flex flex-wrap items-center gap-3 py-3 transition-[background-color,box-shadow] duration-200 hover:relative hover:z-[3] hover:-mx-2 hover:rounded-[14px] hover:bg-white hover:px-2 hover:shadow-[0_6px_16px_rgba(21,21,28,.10)] focus-within:bg-white"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ds-ok-bg text-[11px] font-black text-ds-ok">{operator.operatorName.split(" ").slice(0, 2).map((part) => part[0]).join("")}</span><button type="button" aria-label={`Ver detalhes da contagem de ${operator.operatorName}`} onClick={() => setDetail(operator)} className="min-w-0 flex-1 rounded-md text-left transition-colors hover:text-ds-accent-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent"><strong className="block truncate text-sm">{operator.operatorName}</strong><span className="mt-0.5 block text-xs font-semibold text-ds-ink-faint">{operator.kioskName} · {countRecordTime(operator)} · {countRecordActor(operator, firebaseUser?.uid)}</span></button><span className="rounded-full bg-ds-ok-bg px-2.5 py-1 text-[10.5px] font-black text-ds-ok">{operator.countedBy && operator.countedAt ? "Contado" : "Registro legado"}</span><strong className="font-mono text-sm">{formatBRL(operator.countedCashCents)}</strong>{operator.source === "manual_deposit" && operator.version && canCount && (isDefaultAdmin || permissions.financial.cashClosures.reopen) && data.capabilities.registrationEnabled && <Button size="sm" variant="outline" onClick={() => setCorrection(operator)}>Corrigir</Button>}</div>)}</div>}</div>;
          })}</div>}
          {data.nextOperatorCursor && <div className="flex justify-center border-t border-ds-border pt-3"><Button variant="outline" disabled={loadingMore || refreshing} onClick={() => void loadMoreOperators()}>{loadingMore && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Carregar mais operadores</Button></div>}
        </CardContent>
      </Card>

      <aside aria-label="Resumo da sessão" className="space-y-3">
        <div className="rounded-[18px] border border-ds-border bg-ds-warm p-5">
          <p className="text-xs font-extrabold text-ds-ink-faint">{units.length > 1 ? "Total da sessão · elegível para depósito" : "Elegível para depósito"}</p>
          <strong className="mt-1 block font-mono text-[26px] font-bold tabular-nums text-ds-ok">{formatBRL(session.depositEligibleCents)}</strong>
          <span className="mt-1 block text-xs font-semibold text-ds-ink-faint">{session.finalizedOperatorCount === 0 ? "Nenhuma contagem" : `${session.finalizedOperatorCount} ${session.finalizedOperatorCount === 1 ? "contagem" : "contagens"}${units.length > 1 ? " · todas as unidades" : ""}`}</span>
          {session.dreOnlyCashCents > 0 && <dl className="mt-3 space-y-1 border-t border-ds-border pt-3 text-xs font-semibold text-ds-ink-muted"><div className="flex justify-between gap-3"><dt>Contado no total</dt><dd className="font-mono font-bold text-ds-ink">{formatBRL(session.countedCashCents)}</dd></div><div className="flex justify-between gap-3"><dt>Somente DRE (não deposita)</dt><dd className="font-mono font-bold text-ds-warn">{formatBRL(session.dreOnlyCashCents)}</dd></div></dl>}
        </div>
        {session.status === "open" && canCount && <div className="space-y-3 rounded-[18px] border border-ds-border bg-ds-warm p-5">
          {confirmFinish
            ? <div role="alertdialog" aria-label="Confirmar finalização" className="space-y-3"><strong className="block text-sm font-black">Finalizar a contagem?</strong><p className="text-sm text-ds-ink-muted">{session.finalizedOperatorCount} {session.finalizedOperatorCount === 1 ? "contagem" : "contagens"} · <b className="text-ds-ok">{formatBRL(session.depositEligibleCents)}</b> ficam registrados para a composição do depósito. Não será possível registrar novos malotes nesta sessão.</p><div className="flex flex-wrap justify-end gap-2"><Button variant="outline" size="sm" disabled={working} onClick={() => setConfirmFinish(false)}>Voltar</Button><Button variant="primary-modal" size="sm" disabled={working} onClick={() => void finishSession()}>{working && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{canViewDeposits ? "Finalizar e ir para Depósitos" : "Finalizar contagem"}</Button></div></div>
            : <><Button variant="primary-modal" size="md" className="w-full" disabled={working || session.finalizedOperatorCount === 0} onClick={() => setConfirmFinish(true)}><CheckCircle2 className="mr-2 h-4 w-4" />Finalizar sessão de contagem</Button>{session.finalizedOperatorCount === 0 && <span className="block text-xs font-semibold text-ds-ink-faint">Registre ao menos uma contagem para finalizar.</span>}<span className="block text-xs text-ds-ink-muted">{canViewDeposits ? "Depois de finalizar, a composição de cédulas e moedas, a montagem e emissão dos boletos e o pagamento continuam em Depósitos." : "Depois de finalizar, a sessão continua disponível para consulta. Um perfil com acesso a depósitos dará continuidade."}</span></>}
          {session.finalizedOperatorCount === 0 && !confirmFinish && <Button variant="danger-link" size="sm" disabled={working} onClick={() => setCancelOpen(true)}>Cancelar sessão</Button>}
        </div>}
      </aside>
    </div>

    {dialogUnit && canCount && <DepositCountEntryDialog key={`${dialogUnit.id}-${dialogDate ?? ""}`} sessionId={session.id} unit={dialogUnit} capabilities={data.capabilities} initialDate={dialogDate} onClose={() => { setDialogUnit(null); setDialogDate(null); }} onRegistered={acceptRegistration} />}
    <SidePanel open={detail !== null} onOpenChange={open => { if (!open) setDetail(null); }} kicker={`Contagem · ${detail?.kioskName ?? ""}`} title={detail?.operatorName ?? ""} subtitle={detail ? `Malote de ${formatCountDate(detail.closureDate)}` : undefined}
      highlights={detail && <div><p className="font-mono">{formatBRL(detail.countedCashCents)}</p></div>}>
      {detail && <>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4">
          <PanelField label="Situação">{detail.countedBy && detail.countedAt ? "Contado" : "Registro legado"}</PanelField>
          <PanelField label="Unidade">{detail.kioskName}</PanelField>
          <PanelField label="Contado em">{detail.countedAt ? countRecordTime(detail).replace("Contado em ", "") : "não comprovado"}</PanelField>
          <PanelField label="Contado por">{countRecordActor(detail, firebaseUser?.uid)}</PanelField>
          <PanelField label="Versão">{detail.version ?? "—"}</PanelField>
          <PanelField label="Elegível para depósito">{detail.depositPolicy === "dre_only" ? "Somente DRE" : formatBRL(detail.depositEligibleCents)}</PanelField>
        </div>
        {detail.source === "manual_deposit" && detail.version && canCount && (isDefaultAdmin || permissions.financial.cashClosures.reopen) && data.capabilities.registrationEnabled && <Button variant="outline" className="self-start" onClick={() => { setCorrection(detail); setDetail(null); }}>Corrigir valor</Button>}
      </>}
    </SidePanel>

    {correction && <DepositCountCorrectionDialog record={correction} enabled={data.capabilities.registrationEnabled} onClose={() => setCorrection(null)} onCorrected={() => load(true)} />}

    <Dialog open={cancelOpen} onOpenChange={setCancelOpen}><DialogContent><DialogHeader><DialogTitle>Cancelar sessão vazia</DialogTitle><DialogDescription>O cancelamento libera imediatamente as unidades para outra sessão.</DialogDescription></DialogHeader><Textarea value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Motivo do cancelamento" /><DialogFooter><Button variant="outline" onClick={() => setCancelOpen(false)}>Voltar</Button><Button variant="destructive" disabled={working || cancelReason.trim().length < 3} onClick={() => void cancelSession()}>Cancelar sessão</Button></DialogFooter></DialogContent></Dialog>
  </PageContainer>;
}
