"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { PageContainer } from "@/components/layout/page-container";
import { PageHero } from "@/components/patterns/page-hero";
import { SidePanel } from "@/components/patterns/side-panel";
import { LiftRow } from "@/components/patterns/lift-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/status-pill";
import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { AuthenticatedApiError } from "@/lib/authenticated-api-client";
import type { CashAuditConfig } from "./contract";
import type { CashAuditDecisionDto } from "./contract";
import { RuleEditor } from "./rule-editor";

type Unit = { id: string; name: string; pdvFilialId?: string | null };
type Window = { id: string; from: string; through: string; status: string; pending: number; pendingDays: number; processed: number; visits: number; modelReservations: number; resumeAt: string | null; reason: string | null };
type Decision = CashAuditDecisionDto;
type Detail = { window: Window; pendingDays: { day: string; reason: string; attempts: number; nextRetryAt: string | null }[]; decisions: Decision[]; nextCursor: string | null };
type ConfigResponse = { revision: number; config: CashAuditConfig } | null;
type Saga = { sourceId: string; status: string; reason: string | null; version: number; expenseId: string };

const status: Record<string, { label: string; variant: "ok" | "warn" | "danger" | "info" }> = {
  processing: { label: "Em exame", variant: "info" }, needs_review: { label: "Revisão necessária", variant: "warn" },
  uncertain: { label: "Prova incerta", variant: "danger" }, budget_exhausted: { label: "Limite atingido", variant: "warn" },
  complete: { label: "Resolvido", variant: "ok" }, verified: { label: "Comprovado", variant: "ok" },
};
function pill(value: string) { const item = status[value] ?? { label: "Pendente", variant: "neutral" as const }; return <StatusPill variant={item.variant}>{item.label}</StatusPill>; }
function civil(value: string | null | undefined) { return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : "—"; }
function shiftCivilDay(value: string, days: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function windowLabel(window: Window) { return `${civil(window.from)} a ${civil(shiftCivilDay(window.through, -1))}`; }
function firstCoverage(runDate: string) {
  const from = shiftCivilDay(runDate, -15);
  const through = shiftCivilDay(runDate, -1);
  return from && through ? `${civil(from)} a ${civil(through)}` : null;
}
function moment(value: string | null | undefined) { return value ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" }).format(new Date(value)) : "—"; }
function explain(value: string | null | undefined) {
  if (!value) return "Sem motivo informado";
  const labels: Record<string, string> = { MISSING_CLOSURE: "Fechamento ainda não encontrado", MISSING_EVIDENCE: "Foto ou documento ausente", COUNT_RECHECK_UNCERTAIN: "Entrada da contagem ainda não comprovada", MODEL_BUDGET_EXHAUSTED: "Limite de análise atingido", ADMIN_RECHECK: "Rechecagem solicitada",
    OCCURRENCE_SERVICE_PROOF_REQUIRED: "Despesa direta em revisão. Falta comprovação fiscal independente da natureza do serviço.",
  };
  if (value === "CASH_AUDIT_OCCURRENCE_SERVICE_PROOF_REQUIRED") return labels.OCCURRENCE_SERVICE_PROOF_REQUIRED;
  return labels[value] ?? value.replaceAll("_", " ").toLocaleLowerCase("pt-BR");
}
function errorText(error: unknown) {
  if (error instanceof AuthenticatedApiError && error.status === 403) return "Você não tem permissão para esta ação.";
  if (error instanceof AuthenticatedApiError && error.status === 409) return "Os dados mudaram ou a prova ainda não foi confirmada. Atualize antes de tentar novamente.";
  return error instanceof Error ? error.message : "Não foi possível concluir. Tente novamente.";
}
const field = "rounded-lg border border-ds-border bg-ds-input px-3 py-2 text-sm text-ds-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent";
const blankConfig: CashAuditConfig = { enabled: false, unitIds: [], firstRunDate: "", intervalDays: 15, timeZone: "America/Belem",
  pageDays: 1, maxModelCalls: 100, maxCycleVisits: 1000, maxWindowVisits: 1500, maxMonthlyVisits: 3000,
  maxCycleModelCalls: 1000, maxWindowModelCalls: 1000, maxMonthlyModelCalls: 2000, rulesVersion: "", approvedRules: [] };
const money = (cents: number | null) => cents === null ? "Valor indisponível" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

export function CashAuditPage() {
  const { firebaseUser, permissions, isDefaultAdmin } = useAuth();
  const api = useAuthenticatedApi();
  const allowed = permissions.financial?.cashClosures?.view === true;
  const [units, setUnits] = useState<Unit[]>([]);
  const [unitId, setUnitId] = useState("");
  const [windows, setWindows] = useState<Window[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [config, setConfig] = useState<ConfigResponse>(null);
  const [draft, setDraft] = useState<CashAuditConfig | null>(null);
  const [saga, setSaga] = useState<Saga | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [fileUrl, setFileUrl] = useState<string | null>(null);

  const loadWindows = useCallback(async (id: string, cursor?: string) => {
    const params = new URLSearchParams({ unitId: id }); if (cursor) params.set("cursor", cursor);
    const page = await api<{ windows: Window[]; nextCursor: string | null }>(`/api/financial/cash-audit/windows?${params}`);
    setWindows(current => cursor ? [...current, ...page.windows] : page.windows); setNextCursor(page.nextCursor);
  }, [api]);
  const loadDetail = useCallback(async (id: string, runId: string, cursor?: string) => {
    const params = new URLSearchParams({ unitId: id }); if (cursor) params.set("cursor", cursor);
    const page = await api<Detail>(`/api/financial/cash-audit/windows/${encodeURIComponent(runId)}?${params}`);
    setDetail(current => cursor && current ? { ...page, decisions: [...current.decisions, ...page.decisions] } : page);
  }, [api]);
  const loadConfig = useCallback(async () => { const value = await api<ConfigResponse>("/api/financial/cash-audit/config"); setConfig(value); setDraft(value?.config ?? null); }, [api]);
  useEffect(() => {
    if (!firebaseUser || !allowed) return;
    let cancelled = false;
    const unitsRequest = isDefaultAdmin
      ? api<{ items: Unit[] }>("/api/financial/cash-audit/catalog?kind=units").then(payload => payload.items)
      : api<{ units: Unit[] }>("/api/financial/cash-closures/overview").then(payload => payload.units.filter(item => item.pdvFilialId));
    void unitsRequest.then(async available => {
      if (cancelled) return;
      setUnits(available); setUnitId(available[0]?.id ?? "");
      if (available[0]) await loadWindows(available[0].id);
      if (isDefaultAdmin) await loadConfig();
    }).catch(e => { if (!cancelled) setError(errorText(e)); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [firebaseUser, allowed, isDefaultAdmin, api, loadWindows, loadConfig]);
  async function task(action: () => Promise<void>) {
    setBusy(true); setError(""); setMessage("");
    try { await action(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function saveConfig() {
    if (!draft || !draft.firstRunDate || draft.unitIds.length === 0) { setError("Escolha a primeira data e pelo menos uma unidade."); return; }
    await task(async () => {
      const payload = { ...draft };
      delete (payload as Partial<CashAuditConfig>).rulesVersion;
      const saved = await api<Exclude<ConfigResponse, null>>("/api/financial/cash-audit/config", { method: "PUT", json: { expectedRevision: config?.revision ?? 0, config: payload } });
      setConfig(saved); setDraft(saved.config); setMessage("Configuração salva. A situação atual aparece abaixo.");
    });
  }
  async function refresh() { if (!unitId) return; await task(async () => { await loadWindows(unitId); if (selected) await loadDetail(unitId, selected); setMessage("Consulta atualizada."); }); }
  async function openDocument(row: Decision) {
    if (row.document.status !== "available" || !row.document.url) return;
    await task(async () => {
      const blob = await api<Blob>(row.document.url!, { responseType: "blob", fallbackError: "Não foi possível abrir o arquivo autorizado." });
      const url = URL.createObjectURL(blob);
      setFileUrl(previous => { if (previous) URL.revokeObjectURL(previous); return url; });
    });
  }
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);
  if (!allowed) return <PageContainer variant="default" surface><p role="alert" className="p-6">Seu perfil não tem acesso à auditoria de caixa.</p></PageContainer>;
  return <PageContainer variant="wide" surface className="space-y-5 pb-10">
    <PageHero kicker="Financeiro · Auditoria de caixa" title="Auditoria quinzenal" leading={null} subtitle="Acompanhe a cobertura dos dias e as sangrias resolvidas. Uma foto recebida não conclui a auditoria." actions={<Button variant="outline" asChild><Link href="/dashboard/financial/cash-closures">Conferir caixa diário</Link></Button>} />
    {error && <p role="alert" className="rounded-xl border border-ds-danger bg-ds-danger-bg p-3 text-sm text-ds-danger">{error}</p>}
    {message && <p role="status" className="rounded-xl border border-ds-ok bg-ds-ok-bg p-3 text-sm text-ds-ok">{message}</p>}
    {loading ? <p role="status">Carregando auditoria…</p> : <>
      <section className="space-y-4 rounded-2xl border border-ds-border bg-ds-surface p-4 sm:p-6" aria-label="Períodos de auditoria">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-bold text-ds-ink">Períodos</h2><p className="text-sm text-ds-ink-2">Cada período examina até quinze dias; pendências seguem abertas.</p></div><div className="flex gap-2"><Button variant="outline" onClick={() => void refresh()} disabled={busy || !unitId}>Atualizar períodos</Button>{isDefaultAdmin && <Button onClick={() => void task(async () => { await api("/api/financial/cash-audit/windows", { method: "POST", json: { unitId } }); await loadWindows(unitId); setMessage("Execução solicitada. Confira o estado atualizado do período."); })} disabled={busy || !unitId || !config?.config.enabled}>Executar lote agora</Button>}</div></div>
        <div className="grid max-w-sm gap-1 text-sm font-semibold"><label htmlFor="cash-audit-period-unit">Unidade</label><div className="relative"><select id="cash-audit-period-unit" className={`${field} w-full appearance-none pr-12`} value={unitId} onChange={event => { const id = event.target.value; setUnitId(id); setWindows([]); setSelected(null); setDetail(null); void task(() => loadWindows(id)); }}><option value="">Selecione a unidade</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3 h-4 w-4" /></div></div>
        {!unitId ? <p>Nenhuma unidade de caixa disponível.</p> : windows.length === 0 ? <p>Nenhum período registrado nesta unidade.</p> : <ul className="space-y-2">{windows.map(window => <li key={window.id}><LiftRow selected={selected === window.id} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl text-left" onClick={() => { setSelected(window.id); setDetail(null); void task(() => loadDetail(unitId, window.id)); }} aria-label={`Abrir período de ${windowLabel(window)}`}><span className="font-semibold">{windowLabel(window)}</span>{pill(window.status)}<span className="text-sm">{window.processed ?? 0} casos examinados · {window.pending ?? 0} pendências · {window.pendingDays ?? 0} dias pendentes</span><span className="text-xs text-ds-ink-2">{window.visits ?? 0} visitas · {window.modelReservations ?? 0} análises reservadas{window.resumeAt ? ` · próxima tentativa ${moment(window.resumeAt)}` : ""}</span></LiftRow></li>)}</ul>}
        {nextCursor && <Button variant="outline" disabled={busy} onClick={() => void task(() => loadWindows(unitId, nextCursor))}>Carregar mais períodos</Button>}
      </section>
      {selected && <SidePanel open={!saga && !fileUrl} onOpenChange={open => { if (!open) { setSelected(null); setDetail(null); } }} kicker="Auditoria quinzenal" title="Detalhe do período">{!detail ? <p role="status">Carregando detalhe…</p> : <><p>{pill(detail.window.status)} · {detail.window.processed ?? 0} casos examinados · {detail.window.pending ?? 0} pendências. {explain(detail.window.reason)}</p>{detail.pendingDays.length > 0 && <div><h3 className="font-semibold">Dias pendentes</h3><ul className="list-inside list-disc text-sm">{detail.pendingDays.map(day => <li key={day.day}>{civil(day.day)} · {explain(day.reason)} · {day.attempts} tentativas · próxima {moment(day.nextRetryAt)}</li>)}</ul></div>}<h3 className="font-semibold">Sangrias examinadas</h3>{detail.decisions.length === 0 ? <p>Nenhuma sangria examinada nesta página.</p> : <ul className="space-y-2">{detail.decisions.map(row => <li key={row.sourceId} className="space-y-2 rounded-xl border border-ds-border p-3 text-sm"><div className="flex flex-wrap items-center gap-2"><strong>{civil(row.day)}</strong>{pill(row.state)}<strong>{money(row.amountCents)}</strong><span>{explain(row.reason)}</span></div><dl className="grid gap-2 sm:grid-cols-2"><div><dt className="font-semibold">Original informado no PDV</dt><dd>{row.originLiteral || "Não informado"}</dd></div><div><dt className="font-semibold">Tratamento comprovado</dt><dd>{row.treatedName || row.treatedDescription ? `${row.treatedName ?? ""} · ${row.treatedDescription ?? ""}` : "Sem tratamento comprovado"}</dd></div><div><dt className="font-semibold">Classificação</dt><dd>{row.classification.kind === "direct_expense" ? "Despesa direta" : row.classification.kind === "stock_purchase" ? "Compra de estoque" : "Pendente"}{row.classification.description ? ` · ${row.classification.description}` : ""}</dd></div><div><dt className="font-semibold">Origem da decisão</dt><dd>{row.decisionOrigin === "approved_rule" ? "Regra aprovada" : row.decisionOrigin === "documented_occurrence" ? "Ocorrência documentada" : "Aguardando prova"}</dd></div><div><dt className="font-semibold">Operador</dt><dd>{row.operatorState === "approved" ? "Fechado" : row.operatorState === "missing" ? "Não encontrado" : "Pendente ou em análise"}</dd></div></dl><p>Documento: {row.document.status === "available" ? "disponível no Acervo" : row.document.status === "forbidden" ? "sem permissão para consultar" : row.document.status === "invalid" ? "referência inválida, exige conferência" : "não comprovado"} · Despesa: {row.expenseId ? "registrada" : "não registrada"}</p><div className="flex flex-wrap gap-2">{row.document.status === "available" && <Button size="sm" variant="outline" onClick={() => void openDocument(row)}>Abrir arquivo autorizado</Button>}{row.state !== "verified" && <Link className="text-ds-accent-ink underline" href={`${row.manualReference.url}?sourceId=${encodeURIComponent(row.manualReference.sourceId)}`}>Abrir sangria no fechamento</Link>}{isDefaultAdmin && row.state === "uncertain" && <Button size="sm" variant="outline" onClick={() => void task(async () => { const value = await api<Saga>(`/api/financial/cash-audit/sagas/${row.sourceId}`); setSaga(value); setReason(""); })}>Rever prova da contagem</Button>}</div></li>)}</ul>}{detail.nextCursor && <Button variant="outline" disabled={busy} onClick={() => void task(() => loadDetail(unitId, selected, detail.nextCursor!))}>Carregar mais sangrias</Button>}</>}</SidePanel>}
      {fileUrl && <SidePanel open onOpenChange={open => { if (!open) setFileUrl(null); }} kicker="Acervo" title="Documento autorizado"><iframe title="Documento autorizado" src={fileUrl} className="h-[70vh] w-full" /><Button variant="outline" onClick={() => setFileUrl(null)}>Fechar documento</Button></SidePanel>}
      {saga && <section className="space-y-3 rounded-2xl border border-ds-border bg-ds-surface p-4 sm:p-6" aria-label="Revalidação da prova"><h2 className="text-lg font-bold">Revalidar prova da contagem</h2><p>Estado atual: {explain(saga.reason)}. A despesa existente permanece vinculada. A rechecagem exige prova da contagem já registrada; não cria nova entrada nem segunda despesa.</p><label className="grid gap-1 text-sm font-semibold">Justificativa da rechecagem<textarea className={field} minLength={10} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label><div className="flex gap-2"><Button disabled={busy || reason.trim().length < 10} onClick={() => void task(async () => { const value = await api<Saga>(`/api/financial/cash-audit/sagas/${saga.sourceId}`, { method: "POST", json: { expectedVersion: saga.version, reason: reason.trim() } }); setSaga(value); setMessage(value.status === "verified" ? "Prova revalidada pelo servidor." : "Rechecagem registrada; a prova continua pendente."); if (selected) await loadDetail(unitId, selected); })}>Revalidar prova</Button><Button variant="outline" onClick={() => setSaga(null)}>Fechar</Button></div></section>}
      {isDefaultAdmin && <section className="space-y-4 rounded-2xl border border-ds-border bg-ds-surface p-4 sm:p-6" aria-label="Configuração da auditoria"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Configuração da rotina</h2><Button variant="outline" disabled={busy} onClick={() => void task(loadConfig)}>Atualizar configuração</Button></div>{!draft ? <><p>A rotina ainda não foi configurada. Escolha as unidades, a primeira data e os limites aprovados. O cadastro começa suspenso.</p><Button variant="outline" onClick={() => setDraft(blankConfig)}>Preparar configuração</Button></> : <><p>Intervalo fixo de 15 dias · disparo às 04h no fuso de Belém. Primeira execução: {civil(draft.firstRunDate)}. {firstCoverage(draft.firstRunDate) ? `Período inicial coberto: ${firstCoverage(draft.firstRunDate)}.` : "Escolha a data do primeiro disparo para ver o período coberto."} A data de execução não é o dia da sangria. Nenhuma configuração inicial é gravada automaticamente.</p><label className="grid max-w-sm gap-1 text-sm font-semibold">Primeira execução da auditoria<Input type="date" value={draft.firstRunDate} onChange={event => setDraft({ ...draft, firstRunDate: event.target.value })} /></label><fieldset className="space-y-1"><legend className="text-sm font-semibold">Unidades autorizadas</legend><div className="flex flex-wrap gap-3">{units.map(unit => <label key={unit.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.unitIds.includes(unit.id)} onChange={event => setDraft({ ...draft, unitIds: event.target.checked ? [...draft.unitIds, unit.id] : draft.unitIds.filter(id => id !== unit.id) })} />{unit.name}</label>)}</div></fieldset><label className="grid max-w-sm gap-1 text-sm font-semibold">Classificação<select className={field} value={draft.classificationPolicy ?? "legacy"} onChange={event => setDraft({ ...draft, classificationPolicy: event.target.value === "documented_occurrence_v1" ? "documented_occurrence_v1" : undefined, enabled: event.target.value === "legacy" && draft.approvedRules.length === 0 ? false : draft.enabled })}><option value="legacy">Somente regras aprovadas</option><option value="documented_occurrence_v1">Por ocorrência documentada</option></select></label><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={draft.enabled} disabled={draft.approvedRules.length === 0 && draft.classificationPolicy !== "documented_occurrence_v1"} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />Rotina habilitada</label><p className="text-xs text-ds-ink-2">A política por ocorrência pode registrar compras comprovadas pela nota e pela contagem já concluída. Despesas diretas por ocorrência ficam em revisão até haver comprovação fiscal independente. Regras aprovadas existentes têm prioridade; sem esta política, habilitar exige regras. Suspender não remove pendências.</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{([ ["pageDays", "Dias por chamada", 1, 15], ["maxModelCalls", "Análises por chamada", 0, 100], ["maxCycleVisits", "Visitas por ciclo", 750, 3000], ["maxWindowVisits", "Visitas por período", 750, 3000], ["maxMonthlyVisits", "Visitas por mês", 750, 6000], ["maxCycleModelCalls", "Análises por ciclo", 2, 2000], ["maxWindowModelCalls", "Análises por período", 2, 2000], ["maxMonthlyModelCalls", "Análises por mês", 2, 4000] ] as const).map(([key, label, min, max]) => <label key={key} className="grid gap-1 text-sm font-semibold">{label}<Input type="number" min={min} max={max} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: Number(event.target.value) })} /></label>)}</div><RuleEditor units={units.filter(unit => draft.unitIds.includes(unit.id))} rules={draft.approvedRules} firstRunDate={draft.firstRunDate} onChange={approvedRules => setDraft({ ...draft, approvedRules })} /><div className="flex gap-2"><Button disabled={busy || Boolean(config && JSON.stringify(draft) === JSON.stringify(config.config))} onClick={() => void saveConfig()}>Salvar configuração</Button><Button variant="outline" disabled={busy} onClick={() => setDraft(config?.config ?? null)}>Descartar alterações</Button></div></>}</section>}
    </>}
  </PageContainer>;
}
