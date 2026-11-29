"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { Textarea } from "@/components/ui/textarea";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import { warningChecked, type AbonoMark, type ClosureMarksView, type MarkStamp } from "./closure-marks";

const ENDPOINT = "/api/dp/time-recording/closures";
// Instante gravado em UTC: a data mostrada é a do fuso do negócio.
const markDate = (instant: string) => new Date(instant).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" });

export type ClosureMarkChange =
  | { action: "markMonth"; checked: boolean }
  | { action: "markWarning"; date: string; incidents: string[]; checked: boolean }
  | { action: "markAbono"; date: string; checked: boolean; reason?: string };

/** Conferências da pessoa no mês. `view` fica nula quando a consulta não é permitida ou falha: os controles somem. */
export function useClosureMarks(firebaseUser: FirebaseUser | null, competence: string, employeeUid: string, dataKey: number) {
  const [view, setView] = useState<ClosureMarksView | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const request = useRef(0);
  const read = useCallback(async () => {
    if (!firebaseUser) return;
    const current = ++request.current;
    try {
      const value = await authenticatedApiRequest<ClosureMarksView>(`${ENDPOINT}?${new URLSearchParams({ competence, marksOf: employeeUid })}`,
        { getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível ler as conferências." });
      if (current === request.current) setView(value && typeof value.revision === "number" ? value : null);
    } catch { if (current === request.current) setView(null); }
  }, [firebaseUser, competence, employeeUid]);
  useEffect(() => { setView(null); }, [competence, employeeUid]);
  useEffect(() => { void read(); }, [read, dataKey, reloadKey]);

  const act = useCallback(async (change: ClosureMarkChange) => {
    if (!firebaseUser || !view) return;
    try {
      await authenticatedApiRequest(ENDPOINT, { method: "POST", getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível registrar a conferência.",
        json: { ...change, ...(change.action === "markMonth" ? { competence } : {}), employeeUid, operationId: crypto.randomUUID(), expectedRevision: view.revision } });
    } finally {
      // Sucesso ou conflito: a próxima ação precisa da revisão atual.
      await read();
    }
  }, [firebaseUser, view, competence, employeeUid, read]);

  return { view, act, reload: () => setReloadKey((value) => value + 1) };
}

function useSending() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (run: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try { await run(); return true; }
    catch (cause) { setError(errorMessageOf(cause, fallback)); return false; }
    finally { setBusy(false); }
  };
  return { busy, error, send };
}

export type DayCheckState =
  | { kind: "warning"; incidents: string[]; checked: MarkStamp | null; canMark: boolean }
  | { kind: "absence"; abono: AbonoMark | null; canAbonar: boolean };

export function dayCheckState(view: ClosureMarksView | null, date: string, row: { kind: string; incidents: string[] } | null): DayCheckState | null {
  if (!view || !row) return null;
  if (row.kind === "automatic_absence") return { kind: "absence", abono: view.abonos[date] ?? null, canAbonar: view.canAbonar };
  if (row.kind === "warning" && row.incidents.length) return { kind: "warning", incidents: row.incidents, checked: warningChecked(view, date, row.incidents), canMark: view.canMark };
  return null;
}

export function DayCheckCard({ date, state, act, onAbonoChanged }: {
  date: string; state: DayCheckState; act: (change: ClosureMarkChange) => Promise<void>;
  /** O abono muda a folha e o banco: quem embute relê o mês. */
  onAbonoChanged: () => void;
}) {
  const { busy, error, send } = useSending();
  const [writing, setWriting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  const box = "space-y-2 rounded-ds-btn-lg border border-ds-border bg-ds-surface px-4 py-3";
  const problem = error ? <p role="alert" className="text-sm font-semibold text-ds-danger">{error}</p> : null;

  if (state.kind === "warning") {
    const mark = (checked: boolean) => send(() => act({ action: "markWarning", date, incidents: state.incidents, checked }), "Não foi possível registrar a conferência.");
    return <div className={box}>
      {state.checked ? <div className="flex flex-wrap items-center gap-2">
        <StatusPill variant="ok">Aviso conferido em {markDate(state.checked.at)}</StatusPill>
        {state.canMark ? <Button type="button" variant="ds-secondary" size="sm" disabled={busy} onClick={() => void mark(false)}>Desmarcar aviso</Button> : null}
      </div> : state.canMark ? <Button type="button" variant="ds-secondary" size="sm" disabled={busy} onClick={() => void mark(true)}>Marcar aviso como conferido</Button>
        : <p className="text-sm text-ds-ink-muted">Aviso ainda sem conferência.</p>}
      <p className="text-xs text-ds-ink-muted">É só um registro de que você viu. Não muda batidas, cálculo nem o que trava.</p>
      {problem}
    </div>;
  }

  const change = async (checked: boolean) => {
    if (await send(() => act({ action: "markAbono", date, checked, ...(checked ? { reason: reason.trim() } : {}) }), "Não foi possível registrar o abono.")) {
      setWriting(false); setRemoving(false); setReason(""); onAbonoChanged();
    }
  };
  return <div className={box}>
    {state.abono ? <>
      <StatusPill variant="ok">Falta abonada em {markDate(state.abono.at)} · não desconta</StatusPill>
      <p className="text-sm text-ds-ink-2">Motivo: {state.abono.reason}</p>
      {state.canAbonar && !removing ? <Button type="button" variant="ds-secondary" size="sm" disabled={busy} onClick={() => setRemoving(true)}>Voltar a descontar</Button> : null}
      {removing ? <InlineConfirm message="A falta volta a ser injustificada e a descontar na folha. A troca fica no histórico." confirmLabel="Voltar a descontar" loadingLabel="Gravando…"
        cancelLabel="Manter abono" loading={busy} onCancel={() => setRemoving(false)} onConfirm={() => void change(false)} /> : null}
    </> : <>
      <p className="text-sm text-ds-ink-2"><strong className="text-ds-ink">Falta automática:</strong> hoje conta como injustificada e desconta na folha.</p>
      {!state.canAbonar ? <p className="text-xs text-ds-ink-muted">Abonar exige permissão para fechar o ponto e analisar ajustes, com o mês aberto, e não vale para o próprio ponto.</p>
        : !writing ? <Button type="button" variant="ds-secondary" size="sm" onClick={() => setWriting(true)}>Não descontar (abonar)</Button> : <>
          <label className="block text-xs font-bold text-ds-ink" htmlFor={`abono-${date}`}>Motivo do abono</label>
          <Textarea id={`abono-${date}`} value={reason} maxLength={1000} disabled={busy} onChange={(event) => setReason(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary-page" size="sm" disabled={busy || reason.trim().length < 10} onClick={() => void change(true)}>Abonar este dia</Button>
            <Button type="button" variant="ds-ghost" size="sm" disabled={busy} onClick={() => setWriting(false)}>Cancelar</Button>
          </div>
          <p className="text-xs text-ds-ink-muted">O dia deixa de ser descontado na folha (conta como abonado), sem criar batida. Fica registrado com seu nome e o motivo.</p>
        </>}
    </>}
    {problem}
  </div>;
}

export function MonthCheckedControl({ view, act, ended }: { view: ClosureMarksView; act: (change: ClosureMarkChange) => Promise<void>; ended: boolean }) {
  const { busy, error, send } = useSending();
  const mark = (checked: boolean) => void send(() => act({ action: "markMonth", checked }), "Não foi possível registrar a conferência.");
  return <div className="flex flex-wrap items-center gap-2 border-t border-ds-divider pt-2">
    {view.monthChecked ? <>
      <StatusPill variant="ok">Mês conferido em {markDate(view.monthChecked.at)}</StatusPill>
      {view.canMark ? <Button type="button" variant="ds-ghost" size="sm" disabled={busy} onClick={() => mark(false)}>Desmarcar mês</Button> : null}
    </> : view.canMark && ended ? <Button type="button" variant="ds-secondary" size="sm" disabled={busy} onClick={() => mark(true)}>Marcar mês como conferido</Button>
      : <span className="text-xs text-ds-ink-muted">{ended ? "Mês sem marca de conferido." : "A marca de mês conferido fica disponível quando o mês terminar."}</span>}
    <span className="text-xs text-ds-ink-muted">Só registro: não trava nem libera o fechamento.</span>
    {error ? <p role="alert" className="basis-full text-sm font-semibold text-ds-danger">{error}</p> : null}
  </div>;
}
