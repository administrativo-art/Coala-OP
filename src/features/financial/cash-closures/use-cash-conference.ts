"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import type { CashConferenceDto } from "./conference-dto";

type Attempt = { state: "failed" | "superseded" | "completed"; attemptedAt: string; code?: string };
type Snapshot = { closureId: string; dto: CashConferenceDto | null; sourceKey: string; loadedAt: string | null; error: string | null; busy: boolean; attempt: Attempt | null };
type Observation = { status: "stored" | "unchanged" | "superseded" | "source_unavailable"; dto: CashConferenceDto; attempt: Attempt };

export function useCashConference(closureId: string | null, sourceKey: string) {
  const api = useAuthenticatedApi();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const sequence = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const currentSource = useRef(sourceKey);
  useEffect(() => { currentSource.current = sourceKey; }, [sourceKey]);

  const request = useCallback(async (id: string, observe = false) => {
    const version = ++sequence.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const requestedSource = currentSource.current;
    try {
      const endpoint = `/api/financial/cash-closures/${encodeURIComponent(id)}/daily-conference`;
      const response = observe ? await api<Observation>(endpoint, { method: "POST", json: {}, signal: abort.signal }) : null;
      const dto = response?.dto ?? await api<CashConferenceDto>(endpoint, { signal: abort.signal });
      if (version !== sequence.current || abort.signal.aborted) return;
      if (dto.version !== 1 || dto.closureId !== id || dto.informationalOnly !== true || !Array.isArray(dto.operators)) throw new Error("INVALID_CONFERENCE_RESPONSE");
      setSnapshot({ closureId: id, dto, sourceKey: requestedSource, loadedAt: new Date().toISOString(), error: null, busy: false, attempt: response?.attempt ?? null });
    } catch {
      if (version !== sequence.current || abort.signal.aborted) return;
      setSnapshot(previous => ({ closureId: id, dto: previous?.closureId === id ? previous.dto : null,
        sourceKey: previous?.closureId === id ? previous.sourceKey : requestedSource, loadedAt: previous?.closureId === id ? previous.loadedAt : null,
        error: observe ? "Não foi possível consultar as fontes. A comparação anterior foi preservada." : "Não foi possível carregar a ficha. A contagem continua disponível.",
        busy: false, attempt: observe ? { state: "failed", attemptedAt: new Date().toISOString() } : null }));
    }
  }, [api]);

  const cancel = useCallback(() => { sequence.current++; controller.current?.abort(); }, []);
  useEffect(() => {
    if (closureId) void request(closureId);
    return cancel;
  }, [closureId, request, cancel]);

  const reload = useCallback((observe = false) => {
    if (!closureId) return;
    setSnapshot(previous => ({ closureId, dto: previous?.closureId === closureId ? previous.dto : null,
      sourceKey: previous?.closureId === closureId ? previous.sourceKey : sourceKey, loadedAt: previous?.closureId === closureId ? previous.loadedAt : null,
      error: null, busy: true, attempt: previous?.closureId === closureId ? previous.attempt : null }));
    void request(closureId, observe);
  }, [closureId, request, sourceKey]);
  const visible = snapshot?.closureId === closureId ? snapshot : null;
  return { dto: visible?.dto ?? null, loading: !!closureId && (!visible || visible.busy), error: visible?.error ?? null,
    attempt: visible?.attempt ?? null, loadedAt: visible?.loadedAt ?? null,
    outdated: !!visible?.dto && visible.sourceKey !== sourceKey, reload };
}
export type CashConferenceResource = ReturnType<typeof useCashConference>;
