"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import type { PendingItem } from "./pending-days";

export type { PendingItem };

/** Dias com pendência do próprio colaborador; relê quando `reloadKey` muda e ao voltar para a janela. */
export function usePendingDays(enabled: boolean, reloadKey = 0) {
  const { firebaseUser } = useAuth();
  const [items, setItems] = useState<PendingItem[]>([]);
  const [focus, setFocus] = useState(0);
  useEffect(() => {
    const refresh = () => setFocus((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  useEffect(() => {
    if (!enabled || !firebaseUser) return;
    let cancelled = false;
    authenticatedApiRequest<{ items: PendingItem[] }>("/api/dp/time-recording/pending-days",
      { getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível carregar as pendências." })
      .then((result) => { if (!cancelled) setItems(result.items); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, firebaseUser, reloadKey, focus]);
  return items;
}
