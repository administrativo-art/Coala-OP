"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { CentsInput } from "@/features/financial/cash-closures/components/cents-input";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { formatBRL } from "@/features/financial/cash-closures/money";
import { depositCountError, formatCountDate } from "../deposit-count-presentation";
import type { CashCountingSessionOperator } from "../types";

export function DepositCountCorrectionDialog({ record, enabled, onClose, onCorrected }: { record: CashCountingSessionOperator; enabled: boolean; onClose: () => void; onCorrected: () => void | Promise<void> }) {
  const api = useAuthenticatedApi(), pending = useRef(false);
  const [amount, setAmount] = useState<number | null>(record.countedCashCents), [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState("");
  async function save() {
    if (!enabled || pending.current || amount === null || !record.version || reason.trim().length < 3) return;
    pending.current = true; setSaving(true); setError("");
    try {
      await api(`/api/financial/cash-counting-sessions/${encodeURIComponent(record.sessionId)}/operators/${encodeURIComponent(record.id)}/correction`, {
        method: "POST", json: { expectedVersion: record.version, countedCashCents: amount, reason: reason.trim() },
      });
      await onCorrected(); onClose();
    } catch (caught) { setError(depositCountError(caught)); } finally { pending.current = false; setSaving(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="max-h-[calc(100dvh-2rem)] min-w-0 max-w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto rounded-2xl sm:max-w-[500px]">
    <DialogHeader><DialogTitle>Corrigir contagem</DialogTitle><DialogDescription>{record.operatorName} · {formatCountDate(record.refDate ?? record.closureDate)}. A correção preserva o histórico e exige nova composição se ela já tiver sido preparada. Contagens com histórico de emissão exigem tratamento financeiro próprio.</DialogDescription></DialogHeader>
    <p className="text-sm text-ds-ink-muted">Valor registrado: <strong className="font-mono">{formatBRL(record.countedCashCents)}</strong></p>
    <div><label className="mb-1.5 block text-xs font-bold">Valor físico correto</label><CentsInput value={amount} onChange={setAmount} disabled={saving} ariaLabel="Valor físico correto" /></div>
    <label className="block text-xs font-bold">Motivo da correção<Textarea className="mt-1.5" value={reason} maxLength={500} disabled={saving} onChange={event => setReason(event.target.value)} /></label>
    {error && <p role="alert" className="text-sm text-ds-danger">{error}</p>}
    <DialogFooter><Button variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button><Button disabled={!enabled || saving || amount === null || reason.trim().length < 3} onClick={() => void save()}>{saving ? "Salvando…" : "Confirmar correção"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
