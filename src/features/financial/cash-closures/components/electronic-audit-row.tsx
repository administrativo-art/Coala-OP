"use client";
import Link from "next/link";
import type { ElectronicChannelAudit } from "../electronic-audit";
import { conferenceChannel, conferenceMoney, conferenceTime } from "../conference-presentation";
import { electronicAuditLabel } from "../import-repair-presentation";
import { cn } from "@/lib/utils";
export function ElectronicAuditRow({ channel, audit }: { channel:string; audit?:ElectronicChannelAudit }) {
 return <section aria-label={`Consulta de ${conferenceChannel(channel)}`} className="space-y-2 border-b border-ds-border px-4 py-3.5 last:border-b-0"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">{conferenceChannel(channel)}</strong><p className="text-sm"><span className="text-xs text-ds-ink-muted">Valor PDV </span><span className="font-mono">{conferenceMoney(audit?.expectedPdvCents)}</span></p></div><p className={cn("text-xs font-semibold",audit?.state==="confirmed"&&!!audit.proof&&audit.expectedPdvCents!==null?"text-ds-ok":"text-ds-ink-muted")}>{electronicAuditLabel(audit)}</p><p className="text-[11px] text-ds-ink-muted">Bruto capturado; a conciliação de vendas não comprova recebimento bancário. Este canal não é contagem física do malote.</p>{audit?.state==="confirmed"&&audit.proof&&<details className="text-xs"><summary className="cursor-pointer">Prova da conciliação</summary><p className="mt-1 text-ds-ink-muted">Stone · {conferenceMoney(audit.proof.grossAmountCents)} bruto · {audit.proof.factCount} registros · {conferenceTime(audit.proof.checkedAt)}</p></details>}<Link href="/dashboard/financial/sales-reconciliation" className="inline-block text-xs font-semibold text-ds-accent-ink hover:underline">Ver conciliação de vendas</Link></section>;
}
