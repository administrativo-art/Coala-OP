"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, LockKeyhole, Store } from "lucide-react";

import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { PageHero } from "@/components/patterns/page-hero";
import { PageContainer } from "@/components/layout/page-container";
import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import type { CashCountingSession } from "../types";
import { CashControlNavigation } from "@/features/financial/cash-closures/components/cash-control-navigation";

type Unit = { id: string; name: string; pdvFilialId: string | null };

export function CashCountingSessionNewPage() {
  const router = useRouter();
  const { firebaseUser, permissions, user } = useAuth();
  const api = useAuthenticatedApi();
  const { toast } = useToast();
  const [units, setUnits] = useState<Unit[]>([]);
  const [sessions, setSessions] = useState<CashCountingSession[]>([]);
  const [selectedUnits, setSelectedUnits] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;
    void Promise.all([
      api<{ units?: Unit[] }>("/api/financial/cash-closures/overview", { fallbackError: "Falha ao carregar unidades." }),
      api<{ sessions?: CashCountingSession[] }>("/api/financial/cash-counting-sessions", { fallbackError: "Falha ao carregar sessões." }),
    ])
      .then(([unitPayload, sessionPayload]) => {
        if (!active) return;
        setUnits(unitPayload.units ?? []);
        setSessions(sessionPayload.sessions ?? []);
      })
      .catch((error) => toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao carregar unidades." }))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, firebaseUser, toast]);

  const lockByUnitId = useMemo(() => {
    const result = new Map<string, CashCountingSession>();
    for (const session of sessions.filter((item) => item.status === "open")) {
      for (const kioskId of session.kioskIds) result.set(kioskId, session);
    }
    return result;
  }, [sessions]);
  async function createSession() {
    setWorking(true);
    try {
      const payload = await api<{ session: CashCountingSession }>("/api/financial/cash-counting-sessions", {
        method: "POST",
        json: { kioskIds: selectedUnits },
      });
      router.push(`/dashboard/financial/cash-counting-sessions/${payload.session.id}`);
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao abrir sessão." });
    } finally {
      setWorking(false);
    }
  }

  if (!permissions.financial?.cashClosures?.approve) return null;
  const available = units.filter((unit) => !lockByUnitId.has(unit.id));
  const allSelected = available.length > 0 && available.every((unit) => selectedUnits.includes(unit.id));
  const selectedNames = units.filter((unit) => selectedUnits.includes(unit.id)).map((unit) => unit.name.replace(/^Quiosque /, ""));
  const count = selectedUnits.length;
  return <PageContainer variant="compact" surface className="space-y-5 pb-10">
    <CashControlNavigation crumbs={[
      { label: "Contagem para depósito", href: "/dashboard/financial/cash-counting-sessions" },
      { label: "Nova sessão" },
    ]} />
    <PageHero kicker="Financeiro · Fechamento do caixa" title="Abrir sessão de contagem" subtitle="Selecione as unidades. A data de cada malote será informada durante a contagem." chips={<StatusPill variant="neutral">Responsável: você</StatusPill>} />
    <section className="overflow-hidden rounded-[22px] border border-ds-border bg-ds-warm" aria-label="Unidades da sessão">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-ds-border px-[22px] pb-3.5 pt-[18px]">
        <div><h2 className="text-lg font-extrabold">Unidades da sessão</h2><p className="mt-0.5 text-sm text-ds-ink-muted">Uma unidade fica indisponível para outras sessões até esta contagem ser finalizada.</p></div>
        {!loading && available.length > 1 && <Button type="button" variant="link" size="sm" onClick={() => setSelectedUnits(allSelected ? [] : available.map((unit) => unit.id))}>{allSelected ? "Limpar seleção" : `Selecionar todas as disponíveis (${available.length})`}</Button>}
      </header>
      {loading ? <div role="status" aria-label="Carregando unidades" className="grid gap-3 px-[22px] pb-[22px] pt-[18px] sm:grid-cols-2">{[0, 1, 2, 3].map((item) => <div key={item} className="h-[84px] animate-pulse rounded-2xl bg-gradient-to-r from-[#efece5] via-[#f8f6f1] to-[#efece5] motion-reduce:animate-none" />)}</div>
        : units.length === 0 ? <p className="m-[22px] rounded-[18px] border-[1.5px] border-dashed border-ds-border p-[30px] text-center text-sm leading-relaxed text-ds-ink-muted">Nenhuma unidade disponível para contagem.<br />Confira se seu perfil tem unidades vinculadas.</p>
        : <div className="grid gap-3 px-[22px] pb-[22px] pt-[18px] sm:grid-cols-2">{units.map((unit) => {
          const lockedBy = lockByUnitId.get(unit.id);
          const checked = selectedUnits.includes(unit.id);
          if (lockedBy) return <div key={unit.id} className="flex min-h-[84px] items-center gap-3.5 rounded-2xl border border-ds-border bg-ds-muted px-4 py-3.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#e6e3dc] text-ds-ink-muted"><LockKeyhole className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0 flex-1"><b className="block truncate text-[14.5px]">{unit.name}</b><small className="mt-0.5 block text-[12.5px] font-semibold text-ds-ink-faint">Em contagem por {lockedBy.openedByName}</small></span>
            <span className="grid justify-items-end gap-1.5"><StatusPill variant="neutral">Em contagem</StatusPill><Link href={`/dashboard/financial/cash-counting-sessions/${encodeURIComponent(lockedBy.id)}`} className="text-xs font-bold text-ds-accent-ink hover:underline">Ver sessão</Link></span>
          </div>;
          return <button key={unit.id} type="button" role="checkbox" aria-checked={checked} onClick={() => setSelectedUnits((current) => checked ? current.filter((id) => id !== unit.id) : [...current, unit.id])}
            className={cn("relative flex min-h-[84px] items-center gap-3.5 rounded-2xl border bg-white px-4 py-3.5 text-left transition-[box-shadow,background-color] duration-[180ms] hover:shadow-[0_6px_16px_rgba(21,21,28,.08)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent-ink", checked ? "border-ds-accent-ink bg-ds-accent-soft/50 shadow-[inset_3px_0_0_var(--ds-accent-ink)]" : "border-ds-border")}>
            <span aria-hidden="true" className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-md border text-xs font-black text-white", checked ? "border-ds-accent-ink bg-ds-accent-ink" : "border-ds-border-input bg-white")}>{checked ? "✓" : ""}</span>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-ds-accent-soft text-ds-accent-ink"><Store className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0 flex-1"><b className="block truncate text-[14.5px]">{unit.name}</b><small className="mt-0.5 block text-[12.5px] font-semibold text-ds-ink-faint">Disponível para contagem</small></span>
            <StatusPill variant="ok">Disponível</StatusPill>
          </button>;
        })}</div>}
    </section>

    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] bg-ds-dark px-5 py-4 text-white">
      <span className="min-w-0"><b className="block text-[15px]">{count === 0 ? "Nenhuma unidade selecionada" : count === 1 ? "1 unidade selecionada" : `${count} unidades selecionadas`}</b><span className={cn("block text-xs", count === 0 ? "text-ds-on-dark-sub" : "text-ds-on-dark-2")}>{count === 0 ? "Escolha ao menos uma unidade para abrir a sessão." : selectedNames.join(" · ")}</span></span>
      <Button variant="primary-page" size="md" disabled={working || count === 0 || loading} onClick={() => void createSession()}>{working && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{working ? "Abrindo…" : `Abrir sessão${count ? ` com ${count} ${count === 1 ? "unidade" : "unidades"}` : ""}`}</Button>
    </div>
  </PageContainer>;
}
