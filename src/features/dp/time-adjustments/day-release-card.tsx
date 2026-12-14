"use client";

import { BreakReleaseChoice } from "./break-release-choice";

import { useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import type { ServerDayRelease } from "./closure-person-record-model";

const REASONS = ["Conferido com a liderança", "Falha do equipamento comprovada", "Colaborador desligado"];
const OTHER = "other";

/** Alerta que trava, com o que o servidor exige para liberar; `done` depois de liberar nesta abertura. */
export type DayReleaseState = ServerDayRelease & { done: boolean };

/** Liberação do dia dentro do modal: a mesma do fechamento. Fica recolhida e não altera batida. */
export function DayReleaseCard({ release, competence, employeeUid, firebaseUser, onReleased }: {
  release: DayReleaseState; competence: string; employeeUid: string; firebaseUser: FirebaseUser | null; onReleased: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState<number>();
  const [choice, setChoice] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (!firebaseUser) return;
    const justification = detail.trim();
    if (release.requiresBreakDecision && (minutes === undefined || !Number.isInteger(minutes) || minutes < 0 || minutes > 120)) { setError("Defina o pagamento do intervalo."); return; }
    if (!choice) { setError("Escolha o motivo."); return; }
    if (justification.length < 10) { setError("Escreva a justificativa do RH com ao menos 10 caracteres."); return; }
    setBusy(true); setError(null);
    try {
      await authenticatedApiRequest("/api/dp/time-recording/closures", { method: "POST",
        json: { action: "justifyAlert", competence, expectedVersion: release.expectedVersion, employeeUid, fingerprint: release.fingerprint, ...(release.requiresBreakDecision ? { breakMinutes: minutes } : {}),
          reason: (choice === OTHER ? justification : `${choice}. ${justification}`).slice(0, 1000) },
        getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível liberar o dia." });
      onReleased();
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível liberar o dia."));
    } finally { setBusy(false); }
  }

  return (
    <section aria-label="Liberar o dia" className="space-y-2 rounded-ds-btn-lg border border-ds-border bg-ds-surface px-4 py-3">
      {release.done ? <p role="status" className="text-sm font-bold text-ds-ok">Alerta liberado. As batidas não mudaram.</p>
        : !release.canRelease ? <p className="text-sm text-ds-ink-muted">Este alerta aguarda a justificativa de um revisor autorizado.</p>
          : !open ? <Button type="button" variant="ds-secondary" size="sm" onClick={() => setOpen(true)}>Liberar o dia sem correção</Button>
            : <>
              <Select value={choice} onValueChange={(value) => { setChoice(value); setError(null); }}>
                <SelectTrigger aria-label="Motivo da liberação"><SelectValue placeholder="Escolha um motivo" /></SelectTrigger>
                <SelectContent>{REASONS.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}<SelectItem value={OTHER}>Outro (descrever)</SelectItem></SelectContent>
              </Select>
              {release.requiresBreakDecision ? <BreakReleaseChoice value={minutes} onChange={setMinutes} /> : release.calculatedBreakMinutes ? <p>Intervalo calculado: {release.calculatedBreakMinutes} min a pagar.</p> : null}
              <Textarea aria-label="Justificativa do RH" value={detail} maxLength={900} className="min-h-16" placeholder="Justificativa do RH (mínimo de 10 caracteres)"
                onChange={(event) => { setDetail(event.target.value); setError(null); }} />
              {error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="primary-page" size="sm" loading={busy} loadingLabel="Liberando…" onClick={() => void send()}>Liberar este dia</Button>
                <Button type="button" variant="ds-ghost" size="sm" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
              </div>
              <p className="text-xs text-ds-ink-muted">Liberar não muda as batidas. Fica registrado com seu nome e a justificativa.</p>
            </>}
    </section>
  );
}
