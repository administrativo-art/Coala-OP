"use client";

import { CheckCircle2, Clock3, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cashCountOrigin } from "../stone-count-origin";
import type { CashClosureLine } from "../types";

export function StoneCountSource({ line, manualPending, canOverride, onManualOverride }: {
  line: CashClosureLine;
  manualPending: boolean;
  canOverride: boolean;
  onManualOverride: () => void;
}) {
  if (!["credit_card", "debit_card", "pix"].includes(line.channel)) return null;
  const origin = cashCountOrigin(line);
  const stone = origin.kind === "stone";
  const stale = origin.kind === "stone_stale";
  return <div className="mt-1.5 space-y-1 text-[10px] leading-4" aria-live="polite">
    <p className={cn("flex items-start gap-1 font-semibold", manualPending || stale ? "text-ds-alert-ink" : stone ? "text-ds-info" : "text-ds-ink-muted")}>
      {manualPending || stale ? <Clock3 className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" /> : stone ? <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" /> : origin.kind === "human" ? <UserRound className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" /> : null}
      <span>{manualPending ? "Contagem manual · aguardando salvar" : origin.label}</span>
    </p>
    {stone && !manualPending && <p className="text-ds-ink-muted">Captura de vendas; não confirma crédito bancário.</p>}
    {origin.kind === "human" && origin.proof && <p className="text-ds-ink-muted">Conferência Stone anterior preservada.</p>}
    {(stone || stale) && canOverride && !manualPending && <Button type="button" variant="link" size="sm" className="h-auto whitespace-normal p-0 text-left text-[10px] font-semibold leading-4" onClick={onManualOverride} aria-label={`Usar contagem manual em ${line.channelLabel} para ${line.operatorName}`}>Usar contagem manual</Button>}
  </div>;
}
