"use client";

import { Button } from "@/components/ui/button";
import { StatusPill, type StatusPillVariant } from "@/components/ui/status-pill";

import type { PayrollPersonStatus, PayrollReadiness } from "../time-bank/payroll-readiness";

const PENDING_PILL: Record<Exclude<PayrollPersonStatus["status"], "ready">, { label: string; variant: StatusPillVariant }> = {
  missing: { label: "Sem apuração", variant: "warn" },
  failed: { label: "Falhou", variant: "danger" },
  outdated: { label: "Desatualizada", variant: "danger" },
  review: { label: "A conferir", variant: "warn" },
};

/**
 * Apuração da versão fechada: uma conclusão, a contagem e só as pessoas que pedem atenção.
 * `readiness` deve ser da competência, regional e versão em tela; sem ela, nada é declarado pronto.
 */
export function ClosurePayrollCard({ readiness, version, readError, actionError, selectedUid, nameOf, canManage, listing, retrying, onDownload, onRefresh, onRetry }: {
  readiness: PayrollReadiness | null;
  version: number;
  readError: string;
  actionError: string;
  /** Com uma pessoa aberta, o detalhe é só o dela; na visão da regional, de todas as pendentes. */
  selectedUid: string | null;
  nameOf: (uid: string) => string;
  canManage: boolean;
  listing: boolean;
  retrying: string | null;
  onDownload: () => void;
  onRefresh: () => void;
  onRetry: (uid: string) => void;
}) {
  const total = readiness?.total ?? 0;
  const ready = Boolean(readiness?.ready && total && readiness.readyCount === total);
  const headline = !readiness ? readError ? "Apuração não conferida" : `Conferindo a versão ${version}…`
    : !total ? "Sem pessoas para lançamento nesta versão" : ready ? "Pronta para o contador" : "Há pendências antes de enviar ao contador";
  const pending = (readiness?.people ?? []).filter((person) => person.status !== "ready" && (!selectedUid || person.uid === selectedUid));
  const done = selectedUid ? [] : (readiness?.people ?? []).filter((person) => person.status === "ready");
  // Com pendência na regional, quem está olhando uma pessoa pronta precisa saber que o problema não é dela.
  const selectedDone = !ready && Boolean(selectedUid && readiness?.people.some((person) => person.uid === selectedUid && person.status === "ready"));
  const error = readError || actionError;
  return (
    <section aria-label="Apuração para a folha" className="rounded-ds-card border border-ds-border bg-ds-surface">
      <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-muted">Apuração para a folha</h3>
          <div role="status" className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-base font-black text-ds-ink">{headline}</span>
            {total ? <StatusPill variant={ready ? "ok" : "warn"}>{readiness!.readyCount} de {total} {total === 1 ? "pessoa pronta" : "pessoas prontas"}</StatusPill> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ds-ghost" size="sm" className="min-h-11 sm:min-h-0" disabled={Boolean(retrying)} onClick={onRefresh}>Atualizar apuração</Button>
          {canManage && total ? <Button variant="ds-secondary" size="sm" className="min-h-11 sm:min-h-0" disabled={listing} loading={listing} loadingLabel="Gerando…"
            onClick={onDownload}>Baixar lista do contador</Button> : null}
        </div>
      </div>
      {error ? <p role="alert" className="border-t border-ds-divider px-4 py-2 text-sm text-ds-danger">{error}</p> : null}
      {selectedDone ? <p className="border-t border-ds-divider px-4 py-2 text-sm text-ds-ink-muted">{nameOf(selectedUid!)} está com a apuração concluída.</p> : null}
      {pending.length ? <ul className="border-t border-ds-divider px-4">
        {pending.map((person) => {
          const pill = PENDING_PILL[person.status as keyof typeof PENDING_PILL];
          return <li key={person.uid} className="flex flex-col gap-2 border-b border-ds-divider py-2.5 last:border-0 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-ds-ink">{nameOf(person.uid)} <StatusPill variant={pill.variant}>{pill.label}</StatusPill></p>
              <p className="mt-0.5 text-sm text-ds-ink-muted">{person.reason}</p>
            </div>
            {canManage && (person.status === "failed" || person.status === "missing") ?
              <Button size="sm" variant="ds-secondary" className="min-h-11 self-start sm:min-h-0 sm:self-auto" disabled={Boolean(retrying)} onClick={() => onRetry(person.uid)}>
                {retrying === person.uid ? "Apurando…" : person.status === "failed" ? "Repetir apuração" : "Apurar esta pessoa"}</Button> : null}
          </li>;
        })}
      </ul> : null}
      {done.length ? <details className="border-t border-ds-divider px-4 py-2">
        <summary className="cursor-pointer text-sm font-semibold text-ds-ink-muted">Ver quem está pronto ({done.length})</summary>
        <ul className="mt-1.5 space-y-0.5 text-sm text-ds-ink">{done.map((person) => <li key={person.uid}>{nameOf(person.uid)}</li>)}</ul>
      </details> : null}
    </section>
  );
}
