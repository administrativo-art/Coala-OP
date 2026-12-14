"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { useAuth } from "@/hooks/use-auth";
import { CentsInput } from "@/features/financial/cash-closures/components/cents-input";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/features/financial/cash-closures/money";
import { todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import type { CashCountingSessionOperator } from "../types";
import { countDateInput, countRecordActor, countRecordTime, depositCountError, depositCountErrorCode, formatCountDate, parseCountDate, type DepositCountAvailability, type DepositCountCapabilities, type DepositCountCatalog, type DepositCountRegistration } from "../deposit-count-presentation";

export function DepositCountEntryDialog({ sessionId, unit, capabilities, initialDate, onClose, onRegistered }: {
  initialDate?: string | null;
  sessionId: string; unit: { id: string; name: string }; capabilities: DepositCountCapabilities;
  onClose: () => void; onRegistered: (result: DepositCountRegistration) => void | Promise<void>;
}) {
  const api = useAuthenticatedApi(), { firebaseUser } = useAuth();
  const [dateText, setDateText] = useState(() => (initialDate ? formatCountDate(initialDate) : ""));
  const [operatorId, setOperatorId] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [catalog, setCatalog] = useState<DepositCountCatalog | null>(null);
  const [availability, setAvailability] = useState<DepositCountAvailability | null>(null);
  const [caps, setCaps] = useState(capabilities);
  const [loading, setLoading] = useState(false), [checking, setChecking] = useState(false), [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState<CashCountingSessionOperator | null>(null);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const dateRef = useRef<HTMLInputElement>(null), operatorRef = useRef<HTMLButtonElement>(null), amountRef = useRef<HTMLDivElement>(null);
  const request = useRef(0), submitting = useRef(false);
  const catalogCache = useRef<DepositCountCatalog | null>(null), catalogReload = useRef(0), catalogDate = useRef("");
  const refDate = parseCountDate(dateText, caps.earliestRefDate);
  const endpoint = `/api/financial/cash-counting-sessions/${encodeURIComponent(sessionId)}/operators`;
  useEffect(() => { setCaps(capabilities); }, [capabilities]);
  useEffect(() => {
    if (!refDate || catalogCache.current && catalogReload.current === reload && catalogDate.current === refDate) return;
    const abort = new AbortController(), sequence = ++request.current;
    setLoading(true); setError(""); setCatalog(null);
    void api<DepositCountCatalog>(`${endpoint}?${new URLSearchParams({ kioskId: unit.id, refDate, limit: "100" })}`, { signal: abort.signal }).then(value => {
      if (sequence !== request.current || abort.signal.aborted) return;
      catalogCache.current = value; catalogReload.current = reload; catalogDate.current = refDate; setCatalog(value); setCaps(value.capabilities);
      requestAnimationFrame(() => operatorRef.current?.focus());
    }).catch(caught => { if (!abort.signal.aborted) setError(depositCountError(caught)); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => { abort.abort(); request.current++; };
  }, [api, endpoint, unit.id, refDate, reload]);
  useEffect(() => {
    if (!refDate || !operatorId) return;
    const abort = new AbortController();
    setChecking(true); setAvailability(null); setError("");
    void api<DepositCountCatalog>(`${endpoint}?${new URLSearchParams({ kioskId: unit.id, refDate, operatorId, limit: "100" })}`, { signal: abort.signal }).then(value => {
      if (abort.signal.aborted) return;
      setAvailability(value.availability); setCaps(value.capabilities);
      if (value.availability?.state === "available") requestAnimationFrame(() => amountRef.current?.querySelector("input")?.focus());
    }).catch(caught => { if (!abort.signal.aborted) setError(depositCountError(caught)); })
      .finally(() => { if (!abort.signal.aborted) setChecking(false); });
    return () => abort.abort();
  }, [api, endpoint, unit.id, refDate, operatorId, reload]);

  useEffect(() => { if (refDate && catalogCache.current && !operatorId) requestAnimationFrame(() => operatorRef.current?.focus()); }, [refDate, operatorId]);

  const reset = useCallback(() => {
    request.current++; setDateText(""); setOperatorId(""); setAmount(null); setAvailability(null); setError("");
    requestAnimationFrame(() => dateRef.current?.focus());
  }, []);
  async function loadMore() {
    if (!catalog?.nextOperatorCursor || !refDate) return;
    setLoading(true); setError("");
    const sequence = request.current;
    try {
      const next = await api<DepositCountCatalog>(`${endpoint}?${new URLSearchParams({ kioskId: unit.id, refDate, limit: "100", afterOperatorId: catalog.nextOperatorCursor })}`);
      if (sequence !== request.current) return;
      setCatalog(current => current ? { ...next, availability: current.availability, operators: [...new Map([...current.operators, ...next.operators].map(row => [row.operatorId, row])).values()] } : next);
      setCaps(next.capabilities);
    } catch (caught) { setError(depositCountError(caught)); } finally { setLoading(false); }
  }
  async function register(adopt = false) {
    if (submitting.current || !caps.registrationEnabled || !refDate || !operatorId) return;
    const draft = availability?.state === "human_draft" ? availability.draft : null;
    const countedCashCents = adopt ? draft?.countedCashCents : amount;
    if (countedCashCents == null || !Number.isSafeInteger(countedCashCents) || countedCashCents < 0 || (adopt && !draft) || (!adopt && availability?.state !== "available")) return;
    submitting.current = true; setSaving(true); setError("");
    try {
      const result = await api<DepositCountRegistration>(endpoint, { method: "POST", json: { kioskId: unit.id, refDate, operatorId, countedCashCents,
        ...(adopt && draft ? { adoptDraft: { closureId: draft.closureId, lineId: draft.lineId, fingerprint: draft.fingerprint } } : {}) } });
      setCaps(result.capabilities);
      setReceipt(result.outcome === "registered" ? null : result.record);
      setNotice(result.outcome === "registered" ? `Contagem registrada: ${result.record.operatorName} · ${formatCountDate(result.record.refDate ?? result.record.closureDate)} · ${formatBRL(result.record.countedCashCents)}.` : `Contagem já registrada: ${result.record.operatorName} · ${formatCountDate(result.record.refDate ?? result.record.closureDate)} · ${formatBRL(result.record.countedCashCents)}. ${countRecordTime(result.record)} · ${countRecordActor(result.record, firebaseUser?.uid)}. O vínculo original foi preservado, sem somar novamente.`);
      reset();
      try { await onRegistered(result); } catch { setNotice(previous => `${previous} Recarregue a lista para ver os totais atualizados.`); }
    } catch (caught) { if (depositCountErrorCode(caught) === "DEPOSIT_COUNT_NOT_ENABLED") setCaps(previous => ({ ...previous, registrationEnabled: false })); setError(depositCountError(caught)); } finally { submitting.current = false; setSaving(false); }
  }
  const existing = availability && "record" in availability ? availability.record : null;
  const countSteps = [
    { label: "Data", done: refDate !== null },
    { label: "Operador", done: refDate !== null && operatorId !== "" },
    { label: "Valor contado", done: availability?.state === "available" && amount !== null },
  ];
  const currentStep = Math.max(0, countSteps.findIndex(step => !step.done));
  const today = todayInClosureTimezone();
  const [viewMonth, setViewMonth] = useState(() => (refDate ?? today).slice(0, 7));
  useEffect(() => { if (refDate) setViewMonth(refDate.slice(0, 7)); }, [refDate]);
  function pickDate(iso: string) { setDateText(formatCountDate(iso)); setOperatorId(""); setAmount(null); setAvailability(null); setError(""); }
  const shiftIso = (days: number) => { const base = new Date(`${today}T12:00:00Z`); base.setUTCDate(base.getUTCDate() - days); return base.toISOString().slice(0, 10); };
  const quickDates = [{ label: "Ontem", iso: shiftIso(1) }, { label: "Há 7 dias", iso: shiftIso(7) }, ...(initialDate ? [{ label: "Último malote", iso: initialDate }] : [])].filter(item => item.iso >= caps.earliestRefDate && item.iso <= today);
  const [year, month] = viewMonth.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(), daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  const moveMonth = (delta: number) => { const next = new Date(Date.UTC(year, month - 1 + delta, 1)); setViewMonth(next.toISOString().slice(0, 7)); };
  const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent hideClose className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] min-w-0 max-w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] gap-0 overflow-y-auto rounded-[26px] p-0 sm:max-w-[880px] sm:p-0" onOpenAutoFocus={event => { event.preventDefault(); requestAnimationFrame(() => dateRef.current?.focus()); }}>
    <DialogHeader className="min-w-0 gap-0 space-y-0 bg-ds-dark px-7 pb-[18px] pt-6 text-left text-ds-on-dark">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-accent-kicker">Contagem para depósito</p>
          <DialogTitle className="mt-1 break-words text-[22px] font-extrabold leading-7 text-ds-on-dark">Contar malote<span className="sr-only"> · {unit.name}</span></DialogTitle>
          <p aria-hidden="true" className="mt-0.5 text-sm font-bold text-ds-on-dark-sub">{unit.name}</p>
        </div>
        <button type="button" aria-label="Fechar janela" disabled={saving} onClick={onClose} className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-white/10 text-ds-on-dark transition-colors hover:bg-white/20 disabled:opacity-50"><X className="h-4 w-4" /></button>
      </div>
      <DialogDescription className="mt-1.5 max-w-[640px] text-[13px] leading-5 text-ds-on-dark-sub">Informe a data do malote, escolha entre os operadores que fecharam caixa naquele dia e registre o dinheiro físico. O fundo que ficou no caixa não é descontado deste valor.</DialogDescription>
      <ol aria-label="Etapas da contagem" className="mt-3.5 flex flex-wrap gap-2">{countSteps.map((step, index) => <li key={step.label} aria-current={index === currentStep ? "step" : undefined} className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-bold", step.done ? "border-ds-on-dark-ok/40 bg-white/5 text-ds-on-dark-ok" : index === currentStep ? "border-white/30 bg-white/10 text-ds-on-dark" : "border-white/10 text-ds-on-dark-muted")}><span aria-hidden="true">{step.done ? "✓" : index + 1}</span>{step.label}</li>)}</ol>
    </DialogHeader>
    <form className="min-w-0" onSubmit={event => { event.preventDefault(); void register(); }}>
    <div className="grid min-w-0 border-t border-ds-border md:grid-cols-[330px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3 px-7 py-5">
        <label htmlFor="deposit-ref-date" className="flex items-center gap-2 text-xs font-extrabold text-ds-ink-2"><span aria-hidden="true" className={cn("grid h-5 w-5 place-items-center rounded-full text-[11px]", refDate ? "bg-ds-ok text-white" : "bg-ds-muted")}>{refDate ? "✓" : 1}</span>Data do malote</label>
        <Input ref={dateRef} id="deposit-ref-date" inputMode="numeric" autoComplete="off" placeholder="DD/MM/AAAA" maxLength={10} value={dateText} disabled={saving} className="h-[42px] rounded-[10px] border-ds-border-input bg-ds-surface" onChange={event => { setDateText(countDateInput(event.target.value)); setOperatorId(""); setAmount(null); setAvailability(null); setError(""); }} />
        <p className="text-xs text-ds-ink-muted">A data impressa no malote, a partir de {formatCountDate(caps.earliestRefDate)}, nunca no futuro.</p>
        {dateText.length === 10 && !refDate && <p className="text-xs text-ds-danger">Informe uma data válida, dentro do período permitido e que não seja futura.</p>}
        <div className="rounded-[14px] border border-ds-border bg-ds-surface p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[13px] font-extrabold"><button type="button" aria-label="Mês anterior" disabled={saving} onClick={() => moveMonth(-1)} className="grid h-6 w-6 place-items-center rounded-md hover:bg-ds-muted">‹</button><span>{monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)}</span><button type="button" aria-label="Próximo mês" disabled={saving} onClick={() => moveMonth(1)} className="grid h-6 w-6 place-items-center rounded-md hover:bg-ds-muted">›</button></div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
            {["D", "S", "T", "Q", "Q", "S", "S"].map((day, index) => <b key={index} className="py-0.5 text-[9.5px] text-ds-ink-muted">{day}</b>)}
            {Array.from({ length: firstWeekday }, (_, index) => <span key={`blank-${index}`} />)}
            {Array.from({ length: daysInMonth }, (_, index) => { const iso = `${viewMonth}-${String(index + 1).padStart(2, "0")}`, allowed = iso >= caps.earliestRefDate && iso <= today;
              return <button key={iso} type="button" disabled={!allowed || saving} aria-label={formatCountDate(iso)} aria-pressed={iso === refDate} onClick={() => pickDate(iso)} className={cn("rounded-lg py-1.5 font-bold transition-colors", iso === refDate ? "bg-ds-modal text-white" : allowed ? "hover:bg-ds-modal-soft" : "cursor-default text-ds-ink-faint/50")}>{index + 1}</button>; })}
          </div>
        </div>
        {quickDates.length > 0 && <div className="flex flex-wrap gap-1.5">{quickDates.map(item => <button key={item.label} type="button" disabled={saving} onClick={() => pickDate(item.iso)} className="rounded-full border border-ds-border bg-ds-surface px-[11px] py-[5px] text-xs font-bold hover:border-ds-modal">{item.label}</button>)}</div>}
      </div>
      <div className="min-w-0 space-y-5 border-t border-ds-border bg-ds-input px-7 py-5 md:border-l md:border-t-0">
        {notice && <p role="status" className="flex items-start gap-2 rounded-xl bg-ds-ok-bg p-3 text-sm text-ds-ok"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{notice}</p>}
        {receipt && <Button asChild type="button" variant="outline" size="sm"><Link href={`/dashboard/financial/cash-counting-sessions/${encodeURIComponent(receipt.sessionId)}`}>Ver sessão original</Link></Button>}
        {!caps.registrationEnabled && <p role="status" className="rounded-xl bg-ds-warn-bg p-3 text-sm text-ds-alert-ink">O registro está indisponível no momento. Seus dados foram preservados. <Button type="button" variant="ghost" size="sm" onClick={() => setReload(value => value + 1)}>Atualizar disponibilidade</Button></p>}
        <section className={cn(!refDate && "opacity-40")}>
          <p id="deposit-operator-label" className="mb-2 flex items-center gap-2 text-xs font-extrabold text-ds-ink-2"><span aria-hidden="true" className={cn("grid h-5 w-5 place-items-center rounded-full text-[11px]", operatorId ? "bg-ds-ok text-white" : "bg-ds-muted")}>{operatorId ? "✓" : 2}</span>Operador</p>
          {!refDate ? <p className="rounded-xl border border-dashed border-ds-border p-3 text-[13px] text-ds-ink-muted">Escolha a data para ver os operadores.</p>
            : loading && !catalog ? <p role="status" className="text-sm text-ds-ink-muted">Carregando operadores…</p>
            : <>
              <div role="radiogroup" aria-labelledby="deposit-operator-label" className="grid gap-2 sm:grid-cols-2">
                {catalog?.operators.map(row => { const selected = row.operatorId === operatorId;
                  return <button key={row.operatorId} ref={selected ? operatorRef : undefined} type="button" role="radio" aria-checked={selected} aria-label={row.name} disabled={saving || loading} onClick={() => { setOperatorId(row.operatorId); setAmount(null); setAvailability(null); setError(""); }}
                    className={cn("flex min-w-0 items-center gap-2.5 rounded-xl border bg-ds-surface p-2.5 text-left transition-colors", selected ? "border-ds-modal bg-ds-modal-soft" : "border-ds-border hover:border-ds-modal")}>
                    <span aria-hidden="true" className={cn("grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] text-xs font-extrabold", selected ? "bg-ds-modal text-white" : "bg-ds-muted")}>{initials(row.name)}</span>
                    <span className="min-w-0 flex-1"><b className="block truncate text-[13.5px]">{row.name}</b><small className="text-[11.5px] text-ds-ink-muted">{selected && availability ? (availability.state === "available" ? "Sem contagem" : "Já contado") : "Trabalhou nesta data"}</small></span>
                    {selected && availability && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold", availability.state === "available" ? "bg-ds-ok-bg text-ds-ok" : "bg-ds-warn-bg text-ds-warn")}>{availability.state === "available" ? "Livre" : "Contado"}</span>}
                  </button>; })}
              </div>
              {catalog?.operators.length === 0 && <p className="mt-1 text-xs text-ds-ink-muted">Nenhum operador fechou caixa nesta unidade em {formatCountDate(refDate)}. Confira a data impressa no malote.</p>}
              {catalog?.nextOperatorCursor && <Button type="button" variant="ghost" size="sm" disabled={loading || saving} onClick={() => void loadMore()}>Carregar mais operadores</Button>}
            </>}
        </section>
        {checking && <p role="status" className="text-sm text-ds-ink-muted">Consultando a contagem deste operador…</p>}
        <section className={cn(availability?.state !== "available" && !existing && "opacity-40")}>
          <p className="mb-2 flex items-center gap-2 text-xs font-extrabold text-ds-ink-2"><span aria-hidden="true" className={cn("grid h-5 w-5 place-items-center rounded-full text-[11px]", availability?.state === "available" && amount !== null ? "bg-ds-ok text-white" : "bg-ds-muted")}>{availability?.state === "available" && amount !== null ? "✓" : 3}</span>Valor físico contado</p>
          {availability?.state === "available" ? <div ref={amountRef}><CentsInput value={amount} onChange={value => { setAmount(value); setError(""); }} disabled={saving} ariaLabel="Valor físico contado no malote" className="h-[60px] rounded-[10px] border-ds-modal bg-ds-surface font-mono text-2xl font-bold text-ds-ink shadow-[0_0_0_3px_var(--ds-modal-accent-soft)] placeholder:text-transparent" /><p className="mt-1.5 text-xs text-ds-ink-muted">Digite 3300 ou cole “33,00”. R$ 0,00 é válido; vazio não é zero.</p></div>
            : !existing && <p className="rounded-xl border border-dashed border-ds-border p-3 text-[13px] text-ds-ink-muted">{operatorId ? "Aguarde a conferência do operador." : "Escolha o operador para informar o valor."}</p>}
          {existing && <div className="overflow-hidden rounded-2xl border border-ds-border bg-ds-surface text-sm"><div className="bg-ds-warn-bg px-3.5 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-warn">Contagem já registrada</div><div className="space-y-2 p-3.5"><strong className="block font-mono text-2xl">{formatBRL(existing.countedCashCents)}</strong><p className="text-ds-ink-muted">{countRecordTime(existing)} · {countRecordActor(existing, firebaseUser?.uid)}</p><p>O vínculo original será mantido. Este valor não será somado novamente.</p><div className="flex gap-2"><Button asChild type="button" variant="outline" size="sm"><Link href={`/dashboard/financial/cash-counting-sessions/${encodeURIComponent(existing.sessionId)}`}>Ver sessão original</Link></Button><Button type="button" variant="ghost" size="sm" onClick={reset}>Nova contagem</Button></div></div></div>}
        </section>
        {availability?.state === "legacy_bound" && <p role="status" className="rounded-xl bg-ds-warn-bg p-3 text-sm text-ds-alert-ink">Há um vínculo financeiro anterior para este malote. Confira a contagem original antes de continuar; nenhum valor novo foi incluído.</p>}
        {availability?.state === "human_draft" && <div className="space-y-2 rounded-xl border border-ds-border bg-ds-surface p-3 text-sm"><strong>Contagem humana anterior · {formatBRL(availability.draft.countedCashCents)}</strong><p>Usar essa contagem preserva o valor, a autoria e o horário originais.</p><Button type="button" variant="outline" disabled={!caps.registrationEnabled || saving} onClick={() => void register(true)}>Usar contagem anterior</Button></div>}
        {error && <div role="alert" className="space-y-2 text-sm text-ds-danger"><p>{error}</p>{!catalog || !availability && !!operatorId ? <Button type="button" variant="outline" size="sm" onClick={() => setReload(value => value + 1)}>Tentar novamente</Button> : null}</div>}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ds-border bg-ds-surface px-7 py-3.5"><span className="text-xs text-ds-ink-muted">Nada será gravado até você registrar.</span><div className="flex gap-2"><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button>{availability?.state === "available" && <Button type="submit" variant="primary-modal" disabled={saving || checking || !caps.registrationEnabled || amount === null}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Registrar contagem</Button>}</div></div>
    </form>
  </DialogContent></Dialog>;
}
