"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { saveFile } from "@/features/dp/rep-p/marking-ui";
import { portalDateTime } from "./payroll-portal-client";
import { PortalRequestError, portalRequest } from "./client";
import type { DeliveredClosureContent, ProviderClosureRow } from "./closure-types";
import { ProviderClosureContentView } from "./closure-content";

const statusLabels: Record<ProviderClosureRow['status'], string> = {
  awaiting_accountant_seal: 'Aguardando confirmação da remessa pelo RH',
  available: 'Disponível', reopened: 'Competência reaberta — aguardando liberação do RH',
  outdated: 'Nova versão em preparação pelo RH', employment_changed: 'Vínculo em conferência pelo RH',
};
export function PortalClosures({ grantId, onExpired }: { grantId: string; onExpired?: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [rows, setRows] = useState<ProviderClosureRow[] | null>(null);
  const [content, setContent] = useState<DeliveredClosureContent | null>(null);
  const [releaseId, setReleaseId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function beginRead() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    return controller.signal;
  }
  async function load() {
    const signal = beginRead();
    setBusy(true); setError(""); setContent(null);
    try {
      const next = await portalRequest<ProviderClosureRow[]>("/api/service-portal/closures?grantId=" + encodeURIComponent(grantId), undefined, { signal });
      if (!signal.aborted) setRows(next);
    }
    catch (cause) { if (signal.aborted) return; if (cause instanceof PortalRequestError && cause.status === 401) onExpired?.(); setRows(null); setError(cause instanceof Error ? cause.message : "Não foi possível consultar os fechamentos."); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  async function open(id: string) {
    const signal = beginRead();
    setBusy(true); setError(""); setContent(null);
    try {
      const next = await portalRequest<DeliveredClosureContent>("/api/service-portal/closures", { grantId, releaseId: id, action: "open" }, { signal });
      if (signal.aborted) return;
      setContent(next);
      setReleaseId(id);
    } catch (cause) { if (signal.aborted) return; if (cause instanceof PortalRequestError && cause.status === 401) onExpired?.(); setError(cause instanceof Error ? cause.message : "Não foi possível abrir o fechamento."); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  async function download() {
    const signal = beginRead();
    setBusy(true); setError("");
    try {
      const pdf = await portalRequest<Blob>("/api/service-portal/closures", { grantId, releaseId, action: "download_payslip" }, { responseType: "blob", signal });
      if (signal.aborted) return;
      saveFile(new File([pdf], content!.payslipFilename ?? "contracheque-" + content!.competence + ".pdf", { type: "application/pdf" }));
    } catch (cause) { if (signal.aborted) return; if (cause instanceof PortalRequestError && cause.status === 401) onExpired?.(); setError(cause instanceof Error ? cause.message : "Não foi possível baixar o documento."); }
    finally { if (!signal.aborted) setBusy(false); }
  }
  return <section className="space-y-4 pt-2" aria-label="Fechamentos por colaborador">
    <Button variant="ds-secondary" size="sm" disabled={busy} onClick={() => { setExpanded(!expanded); if (!expanded) void load(); }}>
      Consultar colaboradores
    </Button>
    {expanded ? <div className="space-y-4">
      {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
      {busy ? <p role="status" className="text-sm">Consultando fechamento…</p> : null}
      {rows && !rows.length ? <p className="text-sm text-ds-ink-muted">O RH ainda não disponibilizou fechamentos individuais nesta competência.</p> : null}
      {rows ? <div className="divide-y divide-ds-border">{rows.map((row) => <article key={row.releaseId} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div><h4 className="font-semibold">{row.employeeName}</h4>{row.cpfMasked ? <p className="text-sm text-ds-ink-muted">CPF {row.cpfMasked}</p> : null}<p className="text-sm text-ds-ink-muted">Versão {row.closureVersion} · {statusLabels[row.status]}</p>{row.releasedAt ? <p className="text-xs text-ds-ink-muted">Preparado em {portalDateTime(row.releasedAt)}</p> : null}</div>
        {row.status === "available" ? <Button variant="ds-secondary" size="sm" disabled={busy} onClick={() => void open(row.releaseId)}>Abrir fechamento</Button> : null}
      </article>)}</div> : null}
      {content ? <section className="space-y-5 rounded-ds-card border border-ds-border p-4">
        <div className="flex justify-end"><Button variant="ds-ghost" size="sm" disabled={busy} onClick={() => setContent(null)}>Fechar consulta</Button></div>
        {content.deliveryInstruction ? <p role="status" className="text-sm font-medium">{content.deliveryInstruction}</p> : null}
        <ProviderClosureContentView content={content} />
        {content.documents.some((document) => document.kind === "payslip") ? <section className="space-y-2 border-t border-ds-border pt-4">
          <h4 className="font-bold">Documento disponibilizado</h4><Button variant="ds-secondary" disabled={busy} onClick={() => void download()}>Baixar contracheque</Button>
        </section> : null}
      </section> : null}
    </div> : null}
  </section>;
}
