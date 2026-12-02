"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import type { DayCorrection } from "./day-corrections";

const shiftMonth = (month: string, delta: number) => {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};
const dateBR = (value: string) => value.split("-").reverse().join("/");

/**
 * Aviso fixo na tela inicial do colaborador: fica até ele responder todos os dias que o RH devolveu. Consulta o mês atual
 * e os dois anteriores (a devolução costuma ser do mês que acabou de fechar) com a mesma leitura do Registro de ponto.
 */
export function ReturnedDaysNotice() {
  const { firebaseUser } = useAuth();
  const [items, setItems] = useState<DayCorrection[]>([]);
  useEffect(() => {
    if (!firebaseUser) return;
    let cancelled = false;
    const current = new Date().toLocaleDateString("en-CA", { timeZone: "America/Fortaleza" }).slice(0, 7);
    Promise.all([0, -1, -2].map((delta) => authenticatedApiRequest<{ items: DayCorrection[] }>(
      `/api/dp/time-recording/day-corrections?month=${shiftMonth(current, delta)}`,
      { getIdToken: () => firebaseUser.getIdToken(), fallbackError: "" }).then((result) => result.items).catch(() => [] as DayCorrection[])))
      .then((lists) => { if (!cancelled) setItems(lists.flat().filter((item) => item.status === "requested").sort((a, b) => a.workDate.localeCompare(b.workDate))); });
    return () => { cancelled = true; };
  }, [firebaseUser]);
  if (!items.length) return null;
  const first = items[0];
  return (
    <section role="alert" aria-label="Dias devolvidos para correção" className="flex flex-wrap items-center gap-3 rounded-ds-card border border-ds-caution/30 bg-ds-caution-bg px-4 py-3">
      <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-ds-caution" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-ds-ink">{items.length === 1 ? "O RH devolveu 1 dia do seu ponto" : `O RH devolveu ${items.length} dias do seu ponto`}</p>
        <p className="text-xs text-ds-ink-2">{items.map((item) => dateBR(item.workDate).slice(0, 5)).join(", ")}. Confira, justifique ou corrija. Este aviso some quando você responder a todos.</p>
      </div>
      <Button asChild variant="primary-page" size="sm"><Link href={`/dashboard/collaborator/time-recording?month=${first.workDate.slice(0, 7)}`}>Tratar agora</Link></Button>
    </section>
  );
}
