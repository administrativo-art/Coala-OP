"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatBRL } from "../money";
import type { CashClosureOperator } from "../types";
import type { CashCountingSessionOperator } from "../../cash-counting-sessions/types";
import { countRecordActor, countRecordTime } from "../../cash-counting-sessions/deposit-count-presentation";

export function DepositCountAuditSource({ record, operator, currentUid }: { record?: CashCountingSessionOperator; operator: CashClosureOperator | null; currentUid?: string }) {
  const state = operator?.depositCountAuditState ?? "unknown";
  return <section aria-label="Fonte da contagem para depósito" className="space-y-2 rounded-xl border border-ds-border bg-ds-input p-4 text-sm">
    <h3 className="font-bold">Contagem física registrada · somente consulta</h3>
    {record ? <><p className="font-mono text-lg font-semibold">{formatBRL(record.countedCashCents)}</p><p className="text-xs text-ds-ink-muted">{countRecordTime(record)} · {countRecordActor(record, currentUid)}</p><p className="text-xs text-ds-ink-muted">Revisão {record.version}. O dinheiro permanece vinculado à sessão original. Conferir a auditoria não inclui outro depósito.</p><Button asChild size="sm" variant="outline"><Link href={`/dashboard/financial/cash-closures/sessions/${encodeURIComponent(record.sessionId)}`}>Ver contagem original</Link></Button></> : <p role="status" className="text-ds-alert-ink">A contagem atual ainda não foi confirmada. Recarregue antes de conferir a auditoria.</p>}
    {state === "stale" ? <p role="status" className="rounded-lg bg-ds-warn-bg p-3 text-xs font-semibold text-ds-alert-ink">A contagem foi corrigida após a auditoria. A conferência anterior está preservada e precisa ser refeita com a revisão atual.</p> : state === "current" && operator?.status === "approved" ? <p className="text-xs font-semibold text-ds-ok">Esta revisão está conferida na auditoria.</p> : <p className="text-xs text-ds-ink-muted">A auditoria desta revisão ainda não está confirmada.</p>}
    {operator?.approvedDepositCountReference && <p className="text-xs text-ds-ink-muted">Auditoria anterior: {formatBRL(operator.countedCashCents)} · revisão {operator.approvedDepositCountReference.version}. Esta referência histórica não aprova uma correção posterior.</p>}
  </section>;
}
