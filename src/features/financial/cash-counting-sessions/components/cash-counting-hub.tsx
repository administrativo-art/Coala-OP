"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageContainer } from "@/components/layout/page-container";
import { PageHero } from "@/components/patterns/page-hero";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { CashDepositsPage } from "@/features/financial/cash-deposits/cash-deposits-page";
import { DepositSessionFlow } from "@/features/financial/cash-deposits/deposit-session-flow";
import { CashClosuresSessionsTab } from "@/features/financial/cash-closures/components/cash-closures-sessions-tab";
import { todayInClosureTimezone } from "@/features/financial/cash-closures/date";
import { countingHubView } from "../navigation";
import { CountingKanban, type KanbanBatch } from "./counting-kanban";
import type { CashCountingSession } from "../types";

function CountingSessions() {
 const api=useAuthenticatedApi(), {permissions}=useAuth();
 const [sessions,setSessions]=useState<CashCountingSession[]>([]),[batches,setBatches]=useState<KanbanBatch[]|null>(null), [units,setUnits]=useState<Array<{id:string;name:string}>>([]), [unit,setUnit]=useState("__all__"),[error,setError]=useState(""),[loading,setLoading]=useState(true);
 const load=useCallback(async()=>{setLoading(true);setError("");try{const canDeposits=permissions.financial?.cashDeposits?.view===true;const [list,catalog,deposits]=await Promise.all([api<{sessions:CashCountingSession[]}>("/api/financial/cash-counting-sessions"),api<{units:Array<{id:string;name:string}>}>("/api/financial/cash-closures/overview"),canDeposits?api<{batches?:KanbanBatch[]}>("/api/financial/cash-deposits").catch(()=>null):Promise.resolve(null)]);setBatches(deposits?(deposits.batches??[]):null);setSessions(list.sessions??[]);setUnits(catalog.units??[]);}catch(e){setError(e instanceof Error?e.message:"Falha ao carregar sessões.");}finally{setLoading(false);}},[api,permissions.financial?.cashDeposits?.view]);
 useEffect(()=>{void load();},[load]);
 return <div className="space-y-4"><div className="flex flex-wrap gap-3"><Select value={unit} onValueChange={setUnit}><SelectTrigger aria-label="Unidade" className="w-full sm:w-72"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="__all__">Todas as unidades</SelectItem>{units.map(u=><SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}</SelectContent></Select><Button variant="outline" disabled={loading} onClick={()=>void load()}>Atualizar contagens</Button>{permissions.financial.cashClosures.approve&&<Button asChild><Link href="/dashboard/financial/cash-counting-sessions/new">Nova sessão de contagem</Link></Button>}</div>{error&&<p role="alert">{error}</p>}{loading?<p role="status">Carregando sessões…</p>:<><CountingKanban sessions={unit==="__all__"?sessions:sessions.filter(s=>s.kioskIds.includes(unit))} batches={batches} canSeeDeposits={permissions.financial?.cashDeposits?.view===true}/><CashClosuresSessionsTab showActive={false} sessions={unit==="__all__"?sessions:sessions.filter(s=>s.kioskIds.includes(unit))} units={units} summariesByUnit={[]} summariesLoading={false} today={todayInClosureTimezone()} scopeKioskIds={unit==="__all__"?null:new Set([unit])} showWaiting={false}/></>}</div>;
}
export function CashCountingHub() {
 const {permissions}=useAuth(),search=useSearchParams();
 const count=permissions.financial?.cashClosures?.view===true, bank=permissions.financial?.cashDeposits?.view===true;
 const view=countingHubView(count,bank,search.get("aba")), deposits=view==="deposits";
 if(view==="denied")return <p>Seu perfil não possui acesso a esta área.</p>;
 const params=new URLSearchParams(search.toString());params.set("aba","depositos");
 const counts=new URLSearchParams(search.toString());counts.delete("aba");counts.delete("sessionId");
 const sessionFlow=deposits&&search.get("sessionId");
 if(sessionFlow)return <PageContainer variant="wide" surface className="space-y-5 pb-10"><DepositSessionFlow sessionId={search.get("sessionId")!}/></PageContainer>;
 return <PageContainer variant="wide" surface className="space-y-5 pb-10"><PageHero title="Contagem para depósito" kicker="Financeiro" subtitle="Contagens e depósitos em dinheiro."/><nav aria-label="Contagem para depósito" className="flex flex-wrap gap-2">{count&&<Button asChild variant={deposits?"outline":"default"}><Link href={`/dashboard/financial/cash-counting-sessions?${counts}`}>Contagens</Link></Button>}{bank&&<Button asChild variant={deposits?"default":"outline"}><Link href={`/dashboard/financial/cash-counting-sessions?${params}`}>Depósitos/boletos</Link></Button>}</nav>{deposits?<><p className="text-sm text-ds-ink-muted">Visão global de depósitos, moedas e ajustes das unidades autorizadas. A sessão em foco identifica a composição; os totais abaixo abrangem todo o histórico exibido.</p><CashDepositsPage embedded focusSessionId={search.get("sessionId")??undefined}/></>:<CountingSessions/>}</PageContainer>;
}
