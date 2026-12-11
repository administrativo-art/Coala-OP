"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { SidePanel } from "@/components/patterns/side-panel";
import { payrollPortalUrl, portalMonthLabel, type RhPayrollRequest } from "@/features/service-portal/payroll-portal-client";
import { releasePayrollPreviewSchema } from "./model";
import { payrollReviewError } from "./payroll-delivery-review";

const path = "/api/dp/payroll-cycles/previews";
const digest = releasePayrollPreviewSchema.shape.receiptHash;
const readiness = releasePayrollPreviewSchema.omit({ operationId: true }).extend({
  expectedPreviewRevision: z.number().int().nonnegative(),
  existingPreviewId: digest,
  existingStatus: z.literal("available").nullable(),
  replacesPreview: z.boolean(),
}).refine((value) => value.existingStatus === null
  ? value.expectedPreviewRevision === 0 && !value.replacesPreview
  : value.expectedPreviewRevision > 0);
const releaseResult = z.object({ previewId: digest, previewHash: digest, replayed: z.boolean() });
type Ready = z.infer<typeof readiness>;
type ReleaseInput = z.infer<typeof releasePayrollPreviewSchema>;
type Published = { edition: number; previous: number | null };

export function PayrollReleasePanel({ cycleId, uid, displayName, competence, regionName, request, onReleased, onStatus }: {
  cycleId: string; uid: string; displayName: string; competence: string; regionName: string; request: RhPayrollRequest; onReleased: () => Promise<void>;
  onStatus?: (status: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<"read" | "publish" | null>(null);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [material, setMaterial] = useState(false);
  const [published, setPublished] = useState<Published | null>(null);
  const attempt = useRef<ReleaseInput | null>(null);
  const active = useRef<AbortController | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const month = portalMonthLabel(competence);
  useEffect(() => () => active.current?.abort(), []);

  async function read() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    attempt.current = null;
    setOpen(true);
    setBusy("read");
    setError("");
    setReady(null);
    setPublished(null);
    setConfirm(false);
    setBlocked(false);
    setMaterial(false);
    try {
      const result = readiness.safeParse(await request<unknown>(payrollPortalUrl(path, { cycleId, uid }), {
        signal: controller.signal, fallbackError: "Não foi possível conferir a prontidão desta pessoa.",
      }));
      if (controller.signal.aborted) return;
      if (!result.success || result.data.cycleId !== cycleId || result.data.uid !== uid)
        throw new Error("A conferência da prévia veio incompleta. Atualize antes de disponibilizar.");
      setReady(result.data);
      if (result.data.existingStatus && !result.data.replacesPreview) onStatus?.(result.data.existingStatus);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const issue = payrollReviewError(cause, "A prévia pessoal está bloqueada.");
      setError(issue.message);
      setMaterial(issue.material);
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  async function release() {
    if (!ready || !confirm || ready.existingStatus && !ready.replacesPreview || published || blocked || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const input = attempt.current ?? { cycleId: ready.cycleId, uid: ready.uid, receiptVersionId: ready.receiptVersionId,
      receiptHash: ready.receiptHash, visualHash: ready.visualHash, closureVersion: ready.closureVersion,
      expectedCycleRevision: ready.expectedCycleRevision, expectedPreviewRevision: ready.expectedPreviewRevision,
      operationId: crypto.randomUUID() };
    attempt.current = input;
    setBusy("publish");
    setError("");
    try {
      const result = releaseResult.safeParse(await request<unknown>(path, { method: "POST", json: input, signal: controller.signal,
        fallbackError: "A disponibilização ficou sem confirmação." }));
      if (controller.signal.aborted) return;
      if (!result.success) throw new Error("O resultado da disponibilização veio incompleto. Confira a edição disponível.");
      attempt.current = null;
      setConfirm(false);
      setPublished({ edition: ready.expectedPreviewRevision + 1, previous: ready.replacesPreview ? ready.expectedPreviewRevision : null });
      onStatus?.("available");
      await onReleased();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const issue = payrollReviewError(cause, "A disponibilização ficou sem confirmação.");
      setError(issue.message);
      setMaterial(issue.material);
      if (!issue.retryable) {
        attempt.current = null;
        setConfirm(false);
        setBlocked(true);
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  const replacing = ready?.replacesPreview;
  const previous = ready?.expectedPreviewRevision ?? 0;
  const next = previous + 1;
  return <>
    <Button ref={opener} type="button" variant="ds-secondary" size="sm" disabled={!!busy} onClick={() => void read()}>
      Conferir disponibilização
    </Button>
    <SidePanel open={open} onOpenChange={(value) => {
      if (value || busy === "publish" && !published) return;
      active.current?.abort();
      active.current = null;
      setBusy(null);
      setOpen(false);
      requestAnimationFrame(() => opener.current?.focus());
    }} kicker="Prévia pessoal" title={displayName} subtitle={`${regionName} · ${month}`}>
      <div className="min-w-0 space-y-3 text-sm">
        {busy === "read" ? <p role="status">Conferindo o recibo vigente e a edição pessoal…</p> : null}
        {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
        {published ? <div role="status" className="space-y-1 text-ds-ok">
          <p>Prévia já disponibilizada para {displayName} · edição {published.edition}.</p>
          {published.previous ? <p>A edição anterior {published.previous} permanece no histórico.</p> : null}
        </div> : null}
        {ready && !published ? <>
          <p>Recibo vigente conferido. Fechamento completo da pessoa · versão {ready.closureVersion}.</p>
          {replacing ? <p>A nova edição {next} ficará disponível para {displayName} em {month}. A edição anterior {previous} permanece no histórico.</p>
            : ready.existingStatus ? <p role="status">Prévia já disponibilizada · edição {previous}.</p>
              : <p>Disponibilize o ponto, o recibo e as explicações das rubricas desta competência para {displayName}.</p>}
          {!blocked && (!ready.existingStatus || replacing) ? confirm
            ? <InlineConfirm className="flex-wrap" message={replacing
              ? `Disponibilizar a edição ${next} no lugar da edição ${previous} do contracheque de ${displayName} em ${month}?`
              : `Disponibilizar o contracheque de ${displayName} para ${month}?`}
              confirmLabel={attempt.current ? "Retomar disponibilização" : replacing ? "Confirmar substituição" : "Disponibilizar para a pessoa"}
              loading={busy === "publish"} loadingLabel="Disponibilizando…" onConfirm={() => void release()}
              onCancel={() => {
                if (attempt.current) void read();
                else setConfirm(false);
              }} />
            : <Button type="button" variant="primary-modal" onClick={() => setConfirm(true)}>
              {replacing ? "Revisar substituição" : "Revisar liberação individual"}
            </Button> : null}
        </> : null}
        {error && !material && !attempt.current ? <Button type="button" variant="ds-secondary" disabled={!!busy}
          onClick={() => void read()}>Atualizar conferência</Button> : null}
      </div>
    </SidePanel>
  </>;
}
