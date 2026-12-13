"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { useAuth } from "@/hooks/use-auth";
import { CentsInput } from "@/features/financial/cash-closures/components/cents-input";
import { formatBRL } from "@/features/financial/cash-closures/money";
import type { CashCountingSessionOperator } from "../types";
import { countDateInput, countRecordActor, countRecordTime, depositCountError, depositCountErrorCode, formatCountDate, parseCountDate, type DepositCountAvailability, type DepositCountCapabilities, type DepositCountCatalog, type DepositCountRegistration } from "../deposit-count-presentation";

export function DepositCountEntryDialog({ sessionId, unit, capabilities, onClose, onRegistered }: {
  sessionId: string; unit: { id: string; name: string }; capabilities: DepositCountCapabilities;
  onClose: () => void; onRegistered: (result: DepositCountRegistration) => void | Promise<void>;
}) {
  const api = useAuthenticatedApi(), { firebaseUser } = useAuth();
  const [dateText, setDateText] = useState("");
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
  const catalogCache = useRef<DepositCountCatalog | null>(null), catalogReload = useRef(0);
  const refDate = parseCountDate(dateText, caps.earliestRefDate);
  const endpoint = `/api/financial/cash-counting-sessions/${encodeURIComponent(sessionId)}/operators`;
  useEffect(() => { setCaps(capabilities); }, [capabilities]);
  useEffect(() => {
    if (!refDate || catalogCache.current && catalogReload.current === reload) return;
    const abort = new AbortController(), sequence = ++request.current;
    setLoading(true); setError(""); setCatalog(null);
    void api<DepositCountCatalog>(`${endpoint}?${new URLSearchParams({ kioskId: unit.id, refDate, limit: "100" })}`, { signal: abort.signal }).then(value => {
      if (sequence !== request.current || abort.signal.aborted) return;
      catalogCache.current = value; catalogReload.current = reload; setCatalog(value); setCaps(value.capabilities);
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
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] min-w-0 max-w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto rounded-2xl sm:max-w-[560px]" onOpenAutoFocus={event => { event.preventDefault(); dateRef.current?.focus(); }}>
    <DialogHeader className="min-w-0 pr-5"><DialogTitle className="break-words leading-6">Contar malote · {unit.name}</DialogTitle><DialogDescription>Informe a data do malote, escolha o operador e registre o dinheiro físico. O fundo que ficou no caixa não é descontado deste valor.</DialogDescription></DialogHeader>
    {notice && <p role="status" className="flex items-start gap-2 rounded-xl bg-ds-ok-bg p-3 text-sm text-ds-ok"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{notice}</p>}
    {receipt && <Button asChild type="button" variant="outline" size="sm"><Link href={`/dashboard/financial/cash-closures/sessions/${encodeURIComponent(receipt.sessionId)}`}>Ver sessão original</Link></Button>}
    {!caps.registrationEnabled && <p role="status" className="rounded-xl bg-ds-warn-bg p-3 text-sm text-ds-alert-ink">O registro está indisponível no momento. Seus dados foram preservados. <Button type="button" variant="ghost" size="sm" onClick={() => setReload(value => value + 1)}>Atualizar disponibilidade</Button></p>}
    <form className="min-w-0 space-y-5" onSubmit={event => { event.preventDefault(); void register(); }}>
      <div><label htmlFor="deposit-ref-date" className="mb-1.5 block text-xs font-bold">Data do malote</label><Input ref={dateRef} id="deposit-ref-date" inputMode="numeric" autoComplete="off" placeholder="DD/MM/AAAA" value={dateText} disabled={saving} onChange={event => { setDateText(countDateInput(event.target.value)); setOperatorId(""); setAmount(null); setAvailability(null); setError(""); }} /><p className="mt-1 text-xs text-ds-ink-muted">A data impressa no malote, a partir de {formatCountDate(caps.earliestRefDate)}.</p>{dateText.length === 10 && !refDate && <p className="mt-1 text-xs text-ds-danger">Informe uma data válida, dentro do período permitido e que não seja futura.</p>}</div>
      {refDate && <div><label id="deposit-operator-label" className="mb-1.5 block text-xs font-bold">Operador</label>{loading && !catalog ? <p role="status" className="text-sm text-ds-ink-muted">Carregando operadores…</p> : <><Select value={operatorId} disabled={saving || loading || !catalog} onValueChange={value => { setOperatorId(value); setAmount(null); setAvailability(null); setError(""); }}><SelectTrigger ref={operatorRef} aria-labelledby="deposit-operator-label"><SelectValue placeholder="Escolha o operador" /></SelectTrigger><SelectContent>{catalog?.operators.map(row => <SelectItem key={row.operatorId} value={row.operatorId}>{row.name}</SelectItem>)}</SelectContent></Select>{catalog?.operators.length === 0 && <p className="mt-1 text-xs text-ds-ink-muted">Nenhum operador disponível nesta unidade.</p>}{catalog?.nextOperatorCursor && <Button type="button" variant="ghost" size="sm" disabled={loading || saving} onClick={() => void loadMore()}>Carregar mais operadores</Button>}</>}</div>}
      {checking && <p role="status" className="text-sm text-ds-ink-muted">Consultando a contagem deste operador…</p>}
      {availability?.state === "available" && <div ref={amountRef}><label className="mb-1.5 block text-xs font-bold">Valor físico contado no malote</label><CentsInput value={amount} onChange={value => { setAmount(value); setError(""); }} disabled={saving} ariaLabel="Valor físico contado no malote" className="h-12 border-ds-border-input bg-ds-surface font-mono text-lg text-ds-ink placeholder:text-transparent" /><p className="mt-1 text-xs text-ds-ink-muted">Registre exatamente o dinheiro contado. R$ 0,00 é válido; campo vazio não é zero.</p></div>}
      {existing && <div className="space-y-2 rounded-xl border border-ds-border bg-ds-input p-3 text-sm"><strong>Contagem já registrada · {formatBRL(existing.countedCashCents)}</strong><p>{countRecordTime(existing)} · {countRecordActor(existing, firebaseUser?.uid)}</p><p>O vínculo original será mantido. Este valor não será somado novamente.</p><Button asChild type="button" variant="outline" size="sm"><Link href={`/dashboard/financial/cash-closures/sessions/${encodeURIComponent(existing.sessionId)}`}>Ver sessão original</Link></Button><Button type="button" variant="ghost" size="sm" onClick={reset}>Nova contagem</Button></div>}
      {availability?.state === "legacy_bound" && <p role="status" className="rounded-xl bg-ds-warn-bg p-3 text-sm text-ds-alert-ink">Há um vínculo financeiro anterior para este malote. Confira a contagem original antes de continuar; nenhum valor novo foi incluído.</p>}
      {availability?.state === "human_draft" && <div className="space-y-2 rounded-xl border border-ds-border bg-ds-input p-3 text-sm"><strong>Contagem humana anterior · {formatBRL(availability.draft.countedCashCents)}</strong><p>Usar essa contagem preserva o valor, a autoria e o horário originais.</p><Button type="button" variant="outline" disabled={!caps.registrationEnabled || saving} onClick={() => void register(true)}>Usar contagem anterior</Button></div>}
      {error && <div role="alert" className="space-y-2 text-sm text-ds-danger"><p>{error}</p>{!catalog || !availability && !!operatorId ? <Button type="button" variant="outline" size="sm" onClick={() => setReload(value => value + 1)}>Tentar novamente</Button> : null}</div>}
      <div className="flex justify-end gap-2 border-t border-ds-border pt-4"><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Fechar</Button>{availability?.state === "available" && <Button type="submit" disabled={saving || checking || !caps.registrationEnabled || amount === null}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Registrar contagem</Button>}</div>
    </form>
  </DialogContent></Dialog>;
}
