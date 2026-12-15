"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { formatBRL } from "@/features/financial/cash-closures/money";
import { PageContainer } from "@/components/layout/page-container";
import { PageHero } from "@/components/patterns/page-hero";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { CashDepositsPage } from "@/features/financial/cash-deposits/cash-deposits-page";
import { DepositSessionFlow } from "@/features/financial/cash-deposits/deposit-session-flow";
import { countingHubView, countingSessionHref } from "../navigation";
import { DEFAULT_KANBAN_PERIOD, KANBAN_PERIODS, type KanbanPeriod } from "../kanban-period";
import { CountingKanban, type KanbanBatch } from "./counting-kanban";
import type { CashCountingSession } from "../types";
import { CountingKanbanReturn } from "./counting-kanban-return";

function CountingSessions() {
 const api=useAuthenticatedApi(), {permissions}=useAuth(), search=useSearchParams();
 const [sessions,setSessions]=useState<CashCountingSession[]>([]),[batches,setBatches]=useState<KanbanBatch[]|null>(null),[coins,setCoins]=useState<Array<{kioskName:string;pendingExchangeCents:number}>|null>(null),[coinsOpen,setCoinsOpen]=useState(false), [unit,setUnit]=useState("__all__"),[period,setPeriod]=useState<KanbanPeriod>(DEFAULT_KANBAN_PERIOD),[cancelledOpen,setCancelledOpen]=useState(false),[error,setError]=useState(""),[loading,setLoading]=useState(true);
 const load=useCallback(async()=>{setLoading(true);setError("");try{const canDeposits=permissions.financial?.cashDeposits?.view===true;
  // Sessions and units paint the board first; the boletos list only refines the phases afterwards.
  if(canDeposits)void api<{batches?:KanbanBatch[];coinBalances?:Array<{kioskName:string;pendingExchangeCents:number}>}>("/api/financial/cash-deposits").then(deposits=>{setBatches(deposits.batches??[]);setCoins(deposits.coinBalances??[]);},()=>{setBatches(null);setCoins(null);});else{setBatches(null);setCoins(null);}
  const list=await api<{sessions:CashCountingSession[]}>("/api/financial/cash-counting-sessions");
  setSessions(list.sessions??[]);}catch(e){setError(e instanceof Error?e.message:"Falha ao carregar sessões.");}finally{setLoading(false);}},[api,permissions.financial?.cashDeposits?.view]);
 useEffect(()=>{void load();},[load]);
 const units=useMemo(()=>[...new Map(sessions.flatMap(s=>s.kioskIds.map((id,i)=>[id,s.kioskNames[i]??id] as const))).entries()].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name,"pt-BR")),[sessions]);
 const bank=permissions.financial?.cashDeposits?.view===true, scoped=unit==="__all__"?sessions:sessions.filter(s=>s.kioskIds.includes(unit)), cancelled=scoped.filter(s=>s.status==="cancelled");
 const money=useMemo(()=>{if(!batches)return null;const sum=(f:(b:KanbanBatch)=>boolean)=>batches.filter(f).reduce((t,b)=>t+(b.totalCents??0),0),cutoff=Date.now()-30*86_400_000;
  const waiting=sum(b=>["open","locked","failed"].includes(b.status)),issued=sum(b=>["issuing","issued"].includes(b.status)),paid=sum(b=>b.status==="paid"&&Date.parse(b.paidAt??"")>=cutoff);
  return{inBags:waiting+issued,waiting,issued,paid};},[batches]);
 const coinTotal=(coins??[]).reduce((t,c)=>t+c.pendingExchangeCents,0), coinRows=(coins??[]).filter(c=>c.pendingExchangeCents>0);
 const chip=(label:string,cents:number)=><span key={label} className="inline-flex h-[34px] items-center gap-2 rounded-full border border-white/[.14] px-3.5 text-[13px] font-bold text-ds-on-dark-2"><b className="font-ds-mono text-[13px] text-ds-on-dark">{formatBRL(cents)}</b>{label}</span>;
 return <><PageHero smallTitle kicker="Financeiro" title="Contagem para depósito" subtitle="Do registro dos malotes ao boleto pago." chips={money&&bank?<>{chip("cédulas em malotes",money.inBags)}{chip("aguardando boleto",money.waiting)}{chip("boleto emitido",money.issued)}{chip("pago nos últimos 30 dias",money.paid)}{chip("moedas retidas",coinTotal)}</>:undefined} actions={<><Button type="button" variant="on-dark-secondary" aria-label="Atualizar contagens" title="Atualizar contagens" disabled={loading} onClick={()=>void load()}><RefreshCw className={loading?"h-4 w-4 animate-spin":"h-4 w-4"}/></Button>{permissions.financial.cashClosures.approve&&<Button asChild variant="primary-page"><Link href="/dashboard/financial/cash-counting-sessions/new">Nova sessão de contagem</Link></Button>}</>}/>
 <div className="space-y-4"><div className="flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label="Filtros do quadro"><Select value={unit} onValueChange={setUnit}><SelectTrigger aria-label="Unidade" className="h-10 w-auto min-w-44 gap-3"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="__all__">Todas as unidades</SelectItem>{units.map(u=><SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}</SelectContent></Select><Select value={period} onValueChange={v=>setPeriod(v as KanbanPeriod)}><SelectTrigger aria-label="Período das concluídas" className="h-10 w-auto min-w-44 gap-3"><SelectValue/></SelectTrigger><SelectContent>{KANBAN_PERIODS.map(p=><SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}</SelectContent></Select><span className="text-xs text-ds-ink-faint">O período vale só para a coluna Concluída.</span></div>{error&&<p role="alert">{error}</p>}{loading?<p role="status">Carregando sessões…</p>:<><CountingKanban sessions={scoped} batches={batches} canSeeDeposits={bank} period={period}/>{cancelled.length>0&&<div className="px-1"><button type="button" aria-expanded={cancelledOpen} onClick={()=>setCancelledOpen(o=>!o)} className="text-[13px] text-ds-ink-muted underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent">{cancelled.length} {cancelled.length===1?"sessão cancelada":"sessões canceladas"} · {cancelledOpen?"Ocultar":"Ver"}</button>{cancelledOpen&&<ul aria-label="Sessões canceladas" className="mt-2 divide-y divide-ds-divider rounded-2xl bg-ds-surface px-4">{cancelled.map(s=><li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5 text-sm"><span className="font-bold text-ds-ink">{s.kioskNames.join(" · ")||"Sessão de contagem"}</span><span className="text-xs text-ds-ink-faint">Aberta em {new Date(s.openedAt).toLocaleDateString("pt-BR",{timeZone:"America/Belem"})} · Cancelada</span></li>)}</ul>}</div>}</>}</div>{bank&&coins&&<div className="sticky bottom-4 z-20 mt-2"><div className="relative">{coinsOpen&&<div role="region" aria-label="Moedas por unidade" className="absolute bottom-full left-0 right-0 mb-2 rounded-2xl bg-ds-dark p-4 text-ds-on-dark shadow-xl"><p className="mb-2 text-xs font-extrabold uppercase tracking-[0.14em] text-ds-accent-kicker">Moedas aguardando troca por unidade</p>{coinRows.length===0?<p className="text-sm text-ds-on-dark-sub">Nenhuma moeda aguardando troca.</p>:<ul className="space-y-1.5">{coinRows.map(c=><li key={c.kioskName} className="flex items-center justify-between gap-3 text-sm"><span>{c.kioskName}</span><b className="font-ds-mono">{formatBRL(c.pendingExchangeCents)}</b></li>)}</ul>}</div>}<div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-ds-dark px-5 py-3 text-ds-on-dark shadow-[0_10px_30px_rgba(21,21,28,.25)]"><span className="flex items-baseline gap-3"><span className="text-sm font-bold text-ds-on-dark-sub">Moedas aguardando troca</span><b className="font-ds-mono text-lg">{formatBRL(coinTotal)}</b></span><span className="flex flex-wrap items-center gap-2"><Button type="button" variant="on-dark-secondary" size="sm" aria-expanded={coinsOpen} onClick={()=>setCoinsOpen(open=>!open)}>Ver por unidade</Button></span></div></div></div>}</>;
}
export function CashCountingHub() {
 const {permissions}=useAuth(),search=useSearchParams();
 const count=permissions.financial?.cashClosures?.view===true, bank=permissions.financial?.cashDeposits?.view===true;
 const view=countingHubView(count,bank,search.get("aba")), deposits=view==="deposits";
 if(view==="denied")return <p>Seu perfil não possui acesso a esta área.</p>;
 const requestedSession=search.get("aba")==="depositos"?search.get("sessionId"):null;
 if(count&&!bank&&requestedSession)return <PageContainer variant="wide" surface className="space-y-5 pb-10">
  <CountingKanbanReturn />
  <PageHero smallTitle kicker="Financeiro" title="Consulta de depósitos" subtitle="Acesso aos depósitos e boletos da sessão." />
  <p role="alert" aria-label="Acesso aos depósitos" className="rounded-ds-card border border-ds-alert-border bg-ds-warn-bg p-4 text-sm text-ds-alert-ink">Seu perfil não possui permissão para consultar depósitos e boletos. Você pode consultar a ficha da contagem.</p>
  <Button asChild variant="ds-secondary"><Link href={countingSessionHref(requestedSession)}>Ver contagem</Link></Button>
 </PageContainer>;
 const sessionFlow=count&&bank&&requestedSession;
 if(sessionFlow)return <PageContainer variant="wide" surface className="space-y-5 pb-10"><DepositSessionFlow sessionId={search.get("sessionId")!}/></PageContainer>;
 return <PageContainer variant="wide" surface className="space-y-5 pb-10">{deposits?<><PageHero smallTitle kicker="Financeiro" title="Depósitos e boletos" subtitle="Visão global de depósitos, moedas e ajustes das unidades autorizadas." /><CashDepositsPage embedded focusSessionId={search.get("sessionId")??undefined}/></>:<CountingSessions/>}</PageContainer>;
}
