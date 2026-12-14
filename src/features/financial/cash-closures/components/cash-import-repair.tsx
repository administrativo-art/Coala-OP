"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import type { ImportRepairPreview, ImportRepairReceipt } from "../import-repair";
import { conferenceChannel, conferenceMoney, conferenceTime } from "../conference-presentation";
import { receiptRefreshIsSafe, repairComparableAmounts, repairErrorMessage, repairReasonLabel } from "../import-repair-presentation";

type Props={closureId:string; operatorNames:Record<string,string>; draftPending:boolean; disabled:boolean; getScope:()=>string; beginApply:()=>null|(()=>void); onRepaired:()=>Promise<boolean>};
export function CashImportRepair({closureId,operatorNames,draftPending,disabled,getScope,beginApply,onRepaired}:Props) {
 const api=useAuthenticatedApi(),alive=useRef(true),sequence=useRef(0),pending=useRef(false),unlock=useRef<null|(()=>void)>(null);
 const [preview,setPreview]=useState<{value:ImportRepairPreview;scope:string;at:string}|null>(null),[busy,setBusy]=useState<"preview"|"apply"|"receipt"|"refresh"|null>(null),[message,setMessage]=useState(""),[failed,setFailed]=useState(false),[uncertain,setUncertain]=useState(false),[receiptHash,setReceiptHash]=useState<string|null>(null),[receipt,setReceipt]=useState<ImportRepairReceipt|null>(null),[receiptNeedsRefresh,setReceiptNeedsRefresh]=useState(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;sequence.current++;unlock.current?.();};},[]);
 const previous=!!preview&&preview.scope!==getScope();
 async function request(apply:boolean) {
  if(pending.current||disabled||(!apply&&(uncertain||receiptNeedsRefresh))||(apply&&(draftPending||failed||previous||!preview?.value.eligible||uncertain)))return;
  const scope=getScope(),version=++sequence.current,attemptedHash=preview?.value.previewHash;
  if(apply){const release=beginApply();if(!release)return;unlock.current=release;setReceiptHash(attemptedHash!);setReceipt(null);}
  pending.current=true;setBusy(apply?"apply":"preview");setMessage("");
  try {
   if(apply){
    const result=await api<{outcome:"applied"|"already_applied";requiresRecheck?:true}>(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/repair-import`,{method:"POST",json:{action:"apply",previewHash:preview!.value.previewHash}});
    if(!alive.current||sequence.current!==version||getScope()!==scope)return;
    if(!["applied","already_applied"].includes(result.outcome))throw new Error("INVALID_REPAIR_RESPONSE");
    setFailed(true);await onRepaired();
    if(alive.current)setMessage("Importação atualizada. Confira as fontes novamente; isso não certifica igualdade com o PDV.");
   } else {
    const result=await api<{outcome:"preview";preview:ImportRepairPreview}>(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/repair-import`,{method:"POST",json:{action:"preview"}});
    if(!alive.current||sequence.current!==version||getScope()!==scope)return;
    if(result.outcome!=="preview"||result.preview.closureId!==closureId||!Array.isArray(result.preview.rows))throw new Error("INVALID_REPAIR_RESPONSE");
    setPreview({value:result.preview,scope,at:new Date().toISOString()});setFailed(false);setUncertain(false);
   }
  }catch(error){if(alive.current&&sequence.current===version){const state=repairErrorMessage(error,apply);setMessage(state.message);setFailed(true);setUncertain(state.uncertain);if(state.uncertain)setReceiptHash(attemptedHash!);}}
  finally{unlock.current?.();unlock.current=null;pending.current=false;if(alive.current&&sequence.current===version)setBusy(null);}
 }
 async function refreshConfirmedReceipt() {
  if(pending.current||disabled||draftPending||receipt?.status!=="applied")return;
  const release=beginApply();if(!release)return;
  unlock.current=release;pending.current=true;setBusy("refresh");
  try {const refreshed=await onRepaired();if(alive.current){setReceiptNeedsRefresh(!refreshed);setMessage(refreshed?"Recibo confirmado. Confira as fontes novamente.":"Recibo confirmado. Suas alterações foram mantidas; salve antes de atualizar a ficha.");}}
  finally {unlock.current?.();unlock.current=null;pending.current=false;if(alive.current)setBusy(null);}
 }
 async function consultReceipt() {
  if(pending.current||disabled||!receiptHash)return;
  const originalHash=receiptHash,scope=getScope(),wasDraftPending=draftPending,version=++sequence.current;
  pending.current=true;setBusy("receipt");setMessage("");
  try {
   const result=await api<ImportRepairReceipt>(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/repair-import`,{method:"POST",json:{action:"receipt",previewHash:originalHash}});
   if(!alive.current||version!==sequence.current)return;
   if(result.outcome!=="receipt"||result.previewHash!==originalHash||!["applied","not_found"].includes(result.status))throw new Error("INVALID_RECEIPT_RESPONSE");
   setReceipt(result);
   if(result.status==="not_found"){setMessage("Recibo ainda não encontrado. O resultado continua incerto. Consulte novamente mais tarde; não reaplique agora.");return;}
   setUncertain(false);setFailed(true);setReceiptNeedsRefresh(true);
   const release=receiptRefreshIsSafe(wasDraftPending,scope,getScope())?beginApply():null;
   if(!release){setMessage(`Reparo confirmado pelo recibo de ${conferenceTime(result.appliedAt)}. Suas alterações foram mantidas; salve antes de atualizar a ficha.`);return;}
   unlock.current=release;const refreshed=await onRepaired();
   if(alive.current&&version===sequence.current){setReceiptNeedsRefresh(!refreshed);setMessage(refreshed?"Reparo confirmado pelo recibo. Confira as fontes novamente.":"Reparo confirmado. Salve as alterações antes de atualizar a ficha.");}
  }catch{if(alive.current&&version===sequence.current)setMessage("Não foi possível consultar o recibo. O resultado permanece incerto; consulte novamente antes de reaplicar.");}
  finally{unlock.current?.();unlock.current=null;pending.current=false;if(alive.current&&version===sequence.current)setBusy(null);}
 }

 return <div className="mt-3 space-y-3 border-t border-ds-border pt-3" aria-label="Reparo da importação do dia"><div className="flex flex-wrap items-center gap-2"><Button type="button" variant="outline" size="sm" disabled={!!busy||disabled||uncertain||receiptNeedsRefresh} onClick={()=>void request(false)}>{busy==="preview"?"Consultando prévia…":"Ver prévia da importação"}</Button><p className="text-xs text-ds-ink-muted">Reparo do dia inteiro: todos os operadores e canais aparecem abaixo.</p></div>{message&&<p role="status" className="text-xs text-ds-alert-ink">{message}{preview&&` Prévia anterior de ${conferenceTime(preview.at)} preservada.`}</p>}{uncertain&&<Button type="button" variant="outline" size="sm" disabled={!!busy||disabled} onClick={()=>void consultReceipt()}>{busy==="receipt"?"Consultando recibo…":"Consultar recibo do reparo"}</Button>}{receiptNeedsRefresh&&<Button type="button" variant="outline" size="sm" disabled={!!busy||disabled||draftPending} onClick={()=>void refreshConfirmedReceipt()}>Atualizar ficha após salvar</Button>}{preview&&<div className="space-y-3"><p className="text-xs font-semibold">Prévia de {conferenceTime(preview.at)} · {preview.value.rows.length} canais · {new Set(preview.value.rows.map(row=>row.operatorId)).size} operadores</p>{previous&&<p className="text-xs text-ds-alert-ink">Os dados ou o rascunho mudaram. Gere uma nova prévia.</p>}<p className="text-xs text-ds-ink-muted">Dinheiro: posição com troco, suprimentos e sangrias, antes da retirada do fundo. Outros canais: vendas brutas. Valores oficiais, declarados e contagens humanas são preservados.</p><ul className="space-y-2">{preview.value.rows.map(row=>{const amounts=repairComparableAmounts(row);return <li key={row.lineId} className="rounded-lg border border-ds-border bg-ds-input p-3 text-xs"><p className="font-semibold">{operatorNames[row.operatorId]??`Operador PDV ${row.operatorId}`} · {conferenceChannel(row.channel)}</p><dl className="mt-2 grid gap-1 sm:grid-cols-3"><div><dt>Base aplicada</dt><dd className="font-mono">{conferenceMoney(amounts.applied)}</dd></div><div><dt>Candidata consultada</dt><dd className="font-mono">{conferenceMoney(amounts.candidate)}</dd></div><div><dt>PDV oficial</dt><dd className="font-mono">{conferenceMoney(amounts.official)}</dd></div></dl>{row.channel==="cash"&&<p className="mt-1 text-ds-ink-muted">Vendas em dinheiro: {conferenceMoney(row.appliedSalesCents)} → {conferenceMoney(row.candidateSalesCents)}.</p>}{row.legacyApplied&&<p className="mt-1 text-ds-ink-muted">Agregado legado · não comprova quais cupons foram importados.</p>}<p className="mt-1">{row.eligible?"Elegível para atualizar a importação":row.reasons.map(reason=>repairReasonLabel[reason]).join(" · ")||"Sem atualização da importação"}</p></li>;})}</ul>{preview.value.reasons.length>0&&<p className="text-xs text-ds-ink-muted">{preview.value.reasons.map(reason=>repairReasonLabel[reason]).join(" · ")}</p>}<Button type="button" variant="ds-secondary" size="sm" disabled={!preview.value.eligible||draftPending||!!busy||disabled||previous||failed||uncertain} onClick={()=>void request(true)}>{busy==="apply"?"Aplicando reparo…":"Aplicar reparo elegível"}</Button>{draftPending&&<p className="text-xs text-ds-alert-ink">Salve o rascunho antes de aplicar o reparo.</p>}</div>}</div>;
}
