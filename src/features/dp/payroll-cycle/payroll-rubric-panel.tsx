"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/patterns/side-panel";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";

type Request = <T>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) => Promise<T>;
type Target = { entryId: string; lineIndex: number; code: string; description: string; side: string; employerCnpj: string };
type Rubric = { status: "unconfirmed" | "needs_reconfirmation" | "confirmed"; version: number; explanation?: string; confirmedAt?: string };
export function PayrollRubricPanel({ open, onClose, cycleId, version, statementHash, target, canConfirm, request, onConfirmed }: {
  open: boolean; onClose: () => void; cycleId: string; version: number; statementHash: string; target: Target | null;
  canConfirm: boolean; request: Request; onConfirmed: () => void;
}) {
  const [rubric, setRubric] = useState<Rubric | null>(null);
  const [explanation, setExplanation] = useState("");
  const [channel, setChannel] = useState("email");
  const [confirmedAt, setConfirmedAt] = useState("");
  const [reference, setReference] = useState("");
  const [reconfirmationReason, setReconfirmationReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!open || !target) return;
    let active = true;
    setRubric(null); setError(""); setAttempt(null); setConfirm(false); setExplanation(""); setReference(""); setConfirmedAt("");
    const params = new URLSearchParams({ cycleId, version: String(version), statementHash, entryId: target.entryId, lineIndex: String(target.lineIndex) });
    request<Rubric>(`/api/dp/payroll-cycles/rubrics?${params}`, { fallbackError: "Não foi possível ler a rubrica." })
      .then((result) => { if (active) setRubric(result); })
      .catch((cause) => { if (active) setError(errorMessageOf(cause, "Não foi possível ler a rubrica.")); });
    return () => { active = false; };
  }, [open, target, cycleId, version, statementHash, request]);
  const save = async () => {
    if (!target || !rubric) return;
    const frozen = attempt ?? { cycleId, version, statementHash, entryId: target.entryId, lineIndex: target.lineIndex,
      expectedVersion: rubric.version, explanation: explanation.trim(), accountantConfirmed: true,
      channel, confirmedAt: new Date(confirmedAt).toISOString(), confirmationReference: reference.trim(),
      ...(rubric.status === "needs_reconfirmation" ? { reconfirmationReason: reconfirmationReason.trim() } : {}), operationId: crypto.randomUUID() };
    setAttempt(frozen); setBusy(true); setError("");
    try {
      await request("/api/dp/payroll-cycles/rubrics", { method: "POST", json: frozen, fallbackError: "Não foi possível confirmar a rubrica." });
      setAttempt(null); setConfirm(false); onConfirmed(); onClose();
    } catch (cause) { setError(errorMessageOf(cause, "Não foi possível confirmar a rubrica.")); }
    finally { setBusy(false); }
  };
  return <SidePanel open={open} onOpenChange={(value) => { if (!value) onClose(); }} kicker="Catálogo contábil" title={target ? `${target.code} · ${target.description}` : "Rubrica"}
    subtitle="Código, descrição e lado vieram do extrato do contador; esta confirmação não calcula impostos ou valores.">
    {target ? <div className="space-y-4 text-sm"><p>CNPJ impresso: {target.employerCnpj} · {target.side === "earning" ? "Provento" : "Desconto"}</p>
      {!rubric && !error ? <p role="status">Carregando confirmação…</p> : null}
      {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
      {rubric ? <p>Situação: {rubric.status === "confirmed" ? "Confirmada" : rubric.status === "needs_reconfirmation" ? "Mudança exige reconfirmação" : "Sem confirmação"}{rubric.explanation ? ` · ${rubric.explanation}` : ""}</p> : null}
      {canConfirm && rubric && rubric.status !== "confirmed" ? <>
        <label className="block">Explicação simples da rubrica<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={explanation} onChange={(event) => { setExplanation(event.target.value); setAttempt(null); }} /></label>
        {rubric.status === "needs_reconfirmation" ? <label className="block">Motivo da reconfirmação<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={reconfirmationReason} onChange={(event) => { setReconfirmationReason(event.target.value); setAttempt(null); }} /></label> : null}
        <label className="block">Canal da confirmação<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={channel} onChange={(event) => setChannel(event.target.value)}><option value="email">E-mail</option><option value="phone">Telefone</option><option value="meeting">Reunião</option><option value="other">Outro</option></select></label>
        <label className="block">Data e hora da confirmação<input type="datetime-local" className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={confirmedAt} onChange={(event) => setConfirmedAt(event.target.value)} /></label>
        <label className="block">Referência da confirmação<input className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={reference} onChange={(event) => { setReference(event.target.value); setAttempt(null); }} /></label>
        {confirm ? <InlineConfirm message="Registrar a confirmação humana do contador para este código?" confirmLabel="Confirmar rubrica" loading={busy} onConfirm={() => void save()} onCancel={() => setConfirm(false)} />
          : <Button type="button" disabled={busy || explanation.trim().length < 20 || reference.trim().length < 8 || !confirmedAt || rubric.status === "needs_reconfirmation" && reconfirmationReason.trim().length < 20} onClick={() => setConfirm(true)}>Revisar confirmação</Button>}
      </> : null}</div> : null}
  </SidePanel>;
}
