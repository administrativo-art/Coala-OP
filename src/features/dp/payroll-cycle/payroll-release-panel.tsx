"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { SidePanel } from "@/components/patterns/side-panel";
import { errorMessageOf } from "@/components/patterns/panel-form";

type Request = <T>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) => Promise<T>;
type Ready = { cycleId: string; uid: string; receiptVersionId: string; receiptHash: string; visualHash: string;
  closureVersion: number; expectedCycleRevision: number; existingStatus: string | null };

export function PayrollReleasePanel({ cycleId, uid, displayName, competence, regionName, request, onReleased }: {
  cycleId: string; uid: string; displayName: string; competence: string; regionName: string; request: Request; onReleased: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [attempt, setAttempt] = useState<Record<string, unknown> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const read = async () => {
    setOpen(true); setBusy(true); setError(""); setReady(null); setConfirm(false);
    try { const result = await request<Ready>(`/api/dp/payroll-cycles/previews?${new URLSearchParams({ cycleId, uid })}`,
      { fallbackError: "Não foi possível conferir a prontidão desta pessoa." }); setReady(result); }
    catch (cause) { setError(errorMessageOf(cause, "A prévia pessoal está bloqueada.")); }
    finally { setBusy(false); }
  };
  const release = async () => {
    if (!ready || ready.existingStatus) return;
    const frozen = attempt ?? { cycleId: ready.cycleId, uid: ready.uid, receiptVersionId: ready.receiptVersionId,
      receiptHash: ready.receiptHash, visualHash: ready.visualHash, closureVersion: ready.closureVersion,
      expectedCycleRevision: ready.expectedCycleRevision, operationId: crypto.randomUUID() };
    setAttempt(frozen); setBusy(true); setError("");
    try { await request("/api/dp/payroll-cycles/previews", { method: "POST", json: frozen,
      fallbackError: "Liberação não confirmada. Confira a operação antes de tentar novamente." });
      setAttempt(null); setConfirm(false); setNotice("Prévia disponibilizada para esta pessoa. A assinatura será uma decisão pessoal posterior.");
      await onReleased(); await read(); }
    catch (cause) { setError(errorMessageOf(cause, "Não foi possível disponibilizar a prévia.")); }
    finally { setBusy(false); }
  };
  return <><Button type="button" variant="ds-secondary" size="sm" onClick={() => void read()}>Conferir disponibilização</Button>
    <SidePanel open={open} onOpenChange={setOpen} kicker="Prévia pessoal" title={displayName} subtitle={`${regionName} · ${competence.slice(5, 7)}/${competence.slice(0, 4)}`}>
      <div className="space-y-3 text-sm">
        {busy && !ready ? <p role="status">Conferindo recibo, fechamento e responsabilidades…</p> : null}
        {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
        {notice ? <p role="status" className="text-ds-success">{notice}</p> : null}
        {ready ? <><p>Recibo conferido · versão {ready.receiptVersionId ? "atual" : "indisponível"}. Fechamento completo da pessoa: versão {ready.closureVersion}.</p>
          <p>Esta liberação congela o ponto, o recibo e as explicações públicas desta competência somente para {displayName}. Pagamento e comprovante seguem independentes.</p>
          {ready.existingStatus ? <p role="status">Prévia já disponibilizada. Situação: {ready.existingStatus === "available" ? "disponível" : ready.existingStatus}.</p>
            : confirm ? <InlineConfirm message={`Disponibilizar o contracheque de ${displayName} para ${competence.slice(5, 7)}/${competence.slice(0, 4)}?`} confirmLabel="Disponibilizar para a pessoa" onConfirm={() => void release()} onCancel={() => setConfirm(false)} loading={busy} />
              : <Button type="button" disabled={busy} onClick={() => setConfirm(true)}>Revisar liberação individual</Button>}</> : null}
        {attempt && error ? <p>Uma tentativa foi preservada nesta sessão. Confira a fonte antes de nova operação.</p> : null}
      </div>
    </SidePanel></>;
}
