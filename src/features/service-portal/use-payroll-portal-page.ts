"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Cursor = { nextCursor: string | null };
type ReadPage<T> = (signal: AbortSignal, cursor?: string) => Promise<T>;

/** Scope is owned by the keyed caller. Within it, only the current read may update the view. */
export function usePayrollPortalPage<T extends Cursor>(
  read: ReadPage<T>, merge: (previous: T, next: T) => T, onExpired?: () => void, onInvalidated?: () => void,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async (cursor?: string) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError(null);
    try {
      let append = !!cursor;
      let next: T;
      try {
        next = await read(controller.signal, cursor);
      } catch (cause) {
        if (!cursor || (cause as { status?: number } | null)?.status !== 400) throw cause;
        if (controller.signal.aborted) return;
        // A cursor is tied to the current authorized coverage. Never keep a
        // previous page visible after the server invalidates that context.
        setData(null);
        onInvalidated?.();
        append = false;
        next = await read(controller.signal);
      }
      if (!controller.signal.aborted) setData((previous) => append && previous ? merge(previous, next) : next);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = (cause as { status?: number } | null)?.status;
      if (status === 401 || status === 403 || status === 404 || status === 409) {
        setData(null);
        onInvalidated?.();
      }
      if (status === 401) onExpired?.();
      setError(cause);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [merge, onExpired, onInvalidated, read]);

  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [load]);

  return { data, error, loading, load, setData };
}
