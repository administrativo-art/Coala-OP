"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/status-pill";
import { Textarea } from "@/components/ui/textarea";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import { breakDecisionFacts, breakDecisionStatus, suggestedBreakMinutes } from "../time-bank/break-decision-model";
import type { BreakDecisionsView } from "../time-bank/service.server";

const endpoint = "/api/dp/time-recording/time-bank";
const dayMonth = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}`;
const asInput = (minutes: number | null) => minutes === null ? "" : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
const parseTime = (value: string) => {
  const match = value.trim().match(/^(\d{1,2}):([0-5]\d)$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const KINDS = { intrajornada: "Intervalo de descanso e refeição", interjornada: "Descanso de 11h entre jornadas" } as const;
type Item = BreakDecisionsView["items"][number];

function Decision({ item, canDecide, busy, onDecide }: { item: Item; canDecide: boolean; busy: boolean;
  onDecide: (item: Item, minutes: number, reason: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState(() => asInput(suggestedBreakMinutes(item)));
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const name = `${KINDS[item.restKind]} de ${dayMonth(item.date)}`;
  async function decide(pay: boolean) {
    const minutes = pay ? parseTime(time) : 0;
    if (pay && !minutes) return setProblem("Informe o tempo a pagar em horas e minutos, como 0:40.");
    if (reason.trim().length < 10) return setProblem("Escreva o motivo com ao menos 10 caracteres.");
    setProblem("");
    if (await onDecide(item, minutes!, reason.trim())) { setOpen(false); setReason(""); }
  }
  return <li className="space-y-2 px-4 py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-bold text-ds-ink">{name}</p>
      <StatusPill variant={item.decision || item.systemMinutes && !item.required ? "ok" : item.required ? "danger" : "warn"}>{breakDecisionStatus(item)}</StatusPill>
    </div>
    <p className="text-xs text-ds-ink-muted">{breakDecisionFacts(item).join(" ")}</p>
    {item.decision?.reason ? <p className="text-xs text-ds-ink-2">Motivo (interno): {item.decision.reason}</p> : null}
    {canDecide && !open ? <Button size="sm" variant="ds-secondary" aria-label={`Decidir ${name}`} onClick={() => setOpen(true)}>{item.decision ? "Alterar decisão" : "Decidir"}</Button> : null}
    {open ? <div className="space-y-2">
      <label className="block max-w-[180px] text-sm">Tempo a pagar (h:mm)<Input aria-label={`Tempo a pagar de ${name}`} className="font-ds-mono" inputMode="numeric" placeholder="0:40" value={time} onChange={(event) => setTime(event.target.value)} /></label>
      <label className="block text-sm">Motivo<Textarea aria-label={`Motivo de ${name}`} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      {problem ? <p role="alert" className="text-xs font-semibold text-ds-danger">{problem}</p> : null}
      <p className="text-xs text-ds-ink-muted">O motivo é interno do DP: não vai para o colaborador, para o espelho nem para o contador. O que for pago vai ao contador com o adicional, em linha própria. As batidas não mudam.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary-page" disabled={busy} onClick={() => void decide(true)}>Pagar este tempo</Button>
        <Button size="sm" variant="ds-secondary" disabled={busy} onClick={() => void decide(false)}>Não pagar</Button>
        <Button size="sm" variant="ds-ghost" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
      </div>
    </div> : null}
  </li>;
}

/** Mês fechado: o DP decide o que pagar de intervalo e de descanso entre jornadas. Some quando não há o que decidir. */
export function BreakDecisionCard({ firebaseUser, competence, employeeUid, refreshKey, onSaved }: {
  firebaseUser: FirebaseUser | null; competence: string; employeeUid: string; refreshKey: number; onSaved: () => void;
}) {
  const [view, setView] = useState<BreakDecisionsView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const load = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      setView(await authenticatedApiRequest<BreakDecisionsView>(`${endpoint}?breaksOf=${competence}&employeeUid=${encodeURIComponent(employeeUid)}`,
        { getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível consultar os intervalos." }));
      setError("");
    } catch (cause) { setView(null); setError(errorMessageOf(cause, "Não foi possível consultar os intervalos.")); }
  }, [firebaseUser, competence, employeeUid]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  async function decide(item: Item, minutes: number, reason: string) {
    if (!firebaseUser || !view?.closureVersion) return false;
    const payload = { action: "decide_break", employeeUid, date: item.date, restKind: item.restKind, minutes, reason, expectedVersion: view.closureVersion, expectedDecisionId: item.decision?.id ?? null };
    const body = JSON.stringify(payload);
    if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      await authenticatedApiRequest(endpoint, { method: "POST", json: { ...payload, operationId: attempt.current.id },
        getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível registrar a decisão." });
      attempt.current = null;
      await load();
      onSaved();
      return true;
    } catch (cause) { await load(); setError(errorMessageOf(cause, "Não foi possível registrar a decisão.")); return false; }
    finally { setBusy(false); }
  }
  if (!error && !view?.items?.length) return null;
  return <section aria-label="Intervalo e descanso" className="overflow-hidden rounded-ds-card border border-ds-border bg-ds-surface">
    <header className="border-b border-ds-divider px-4 py-3">
      <h4 className="text-sm font-black text-ds-ink">Intervalo e descanso</h4>
      {view && !view.canDecide ? <p className="text-xs text-ds-ink-muted">Decidir exige permissão de fechamento e de análise de ajustes, e não vale para o próprio ponto.</p> : null}
    </header>
    {error ? <p role="alert" className="px-4 py-2 text-sm text-ds-danger">{error}</p> : null}
    <ul className="divide-y divide-ds-divider">
      {view?.items?.map((item) => <Decision key={`${view.closureVersion}-${item.date}-${item.restKind}-${item.decision?.at ?? ""}`} item={item} canDecide={view.canDecide} busy={busy} onDecide={decide} />)}
    </ul>
  </section>;
}
