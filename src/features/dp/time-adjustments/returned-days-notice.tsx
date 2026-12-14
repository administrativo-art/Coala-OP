"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { usePendingDays } from "@/features/dp/time-review/use-pending-days";

/** Aviso fixo na tela inicial do colaborador: fica enquanto houver dia com pendência, e os dias se acumulam. */
export function ReturnedDaysNotice() {
  const items = usePendingDays(true);
  if (!items.length) return null;
  return (
    <section role="alert" aria-label="Pendências do ponto" className="flex flex-wrap items-center gap-3 rounded-ds-card border border-ds-warn/30 bg-ds-warn-bg px-4 py-3">
      <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-ds-warn" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-ds-ink">{items.length === 1 ? "Você tem 1 dia com pendência no ponto" : `Você tem ${items.length} dias com pendência no ponto`}</p>
        <p className="text-xs text-ds-ink-2">{items.map((item) => `${item.date.slice(8, 10)}/${item.date.slice(5, 7)}`).join(", ")}. O aviso fica até você tratar todos.</p>
      </div>
      <Button asChild variant="primary-page" size="sm"><Link href="/dashboard/collaborator/time-recording">Resolver</Link></Button>
    </section>
  );
}
