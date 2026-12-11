"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { FileText, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LiftRow } from "@/components/patterns/lift-row";
import { PanelSection, SidePanel } from "@/components/patterns/side-panel";
import { StatusPill, type StatusPillVariant } from "@/components/ui/status-pill";
import { portalRequest } from "./client";
import {
  PAYROLL_PORTAL, mergePortalItems, payrollPortalUrl, portalDateTime, portalErrorText, readPortalPayroll,
  type FileKind, type FileResult, type PortalFile, type PortalFilesPage, type PortalPeoplePage,
} from "./payroll-portal-client";
import { usePayrollPortalPage } from "./use-payroll-portal-page";

const fileTitle: Record<FileKind, string> = { statement: "Extratos da folha", receipt: "Recibos de pagamento" };
const attachLabel: Record<FileKind, string> = { statement: "Anexar novo extrato", receipt: "Anexar recibos" };
const maxBytes = 15 * 1024 * 1024;
const fileKey = (file: PortalFile) => file.protocol;
const mergeFiles = (old: PortalFilesPage, next: PortalFilesPage): PortalFilesPage =>
  ({ ...next, files: mergePortalItems(old.files, next.files, fileKey) });

export type UploadAttempt = { kind: FileKind; operationId: string; filename: string; size: number; fromHistory?: boolean; pdf?: File };
export type UploadAttempts = Partial<Record<FileKind, UploadAttempt>>;

function fileStatus(status: string): { label: string; variant: StatusPillVariant } {
  switch (status) {
    case "receiving": return { label: "Recebimento em andamento", variant: "info" };
    case "archive_failed": return { label: "Falha no arquivamento", variant: "danger" };
    case "awaiting_selection": return { label: "Aguardando seleção pelo RH", variant: "info" };
    case "composing": return { label: "Em composição", variant: "info" };
    case "awaiting_review": return { label: "Em revisão pelo RH", variant: "info" };
    case "approved": return { label: "Aprovado pelo RH", variant: "ok" };
    case "superseded": return { label: "Substituído", variant: "neutral" };
    default: return { label: "Situação a consultar com o RH", variant: "neutral" };
  }
}

function HistoryList({ cycleId, kind, allowed, onResume, onExpired }: {
  cycleId: string; kind: FileKind; allowed: boolean; onResume: (file: PortalFile) => void; onExpired: () => void;
}) {
  const read = useCallback((signal: AbortSignal, cursor?: string) =>
    readPortalPayroll<PortalFilesPage>({ view: "files", cycleId, kind, cursor }, signal), [cycleId, kind]);
  const { data, error, loading, load } = usePayrollPortalPage(read, mergeFiles, onExpired);
  const [selected, setSelected] = useState("");
  return <PanelSection title={fileTitle[kind]}>
    <div className="space-y-3 px-3 py-2 text-sm">
      {loading ? <p role="status">Carregando arquivos…</p> : null}
      {error ? <div className="space-y-2"><p role="alert" className="text-ds-danger">{portalErrorText(error, "Não foi possível consultar os arquivos.")}</p>
        <Button type="button" variant="ds-secondary" size="sm" onClick={() => void load()}>Atualizar arquivos</Button></div> : null}
      {!loading && !error && data && !data.files.length && !data.nextCursor ? <p className="text-ds-ink-muted">Nenhum arquivo anexado.</p> : null}
      {[...(data?.files ?? [])].sort((a, b) => b.version - a.version).map((file) => {
        const status = fileStatus(file.status);
        const expanded = selected === file.protocol;
        return <div key={file.protocol}>
          <LiftRow selected={expanded} aria-expanded={expanded} onClick={() => setSelected(expanded ? "" : file.protocol)} className="flex gap-2">
            <FileText aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ds-ink-muted" />
            <div className="min-w-0 space-y-1"><p className="break-all font-bold">{file.filename}</p>
              <p className="text-xs text-ds-ink-muted">Versão {file.version} · {portalDateTime(file.createdAt)}</p>
              <StatusPill variant={status.variant}>{status.label}</StatusPill>{file.selected ? <span className="ml-2 text-xs">Versão atual</span> : null}
            </div>
          </LiftRow>
          {expanded ? <div className="space-y-2 px-4 py-2 text-xs">
            <p className="break-all">Protocolo {file.protocol}</p>
            {Number.isFinite(file.size) ? <p>{(file.size / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} KiB</p> : null}
            {allowed && file.operationId && ["archive_failed", "receiving"].includes(file.status) ? <Button type="button" variant="ds-secondary" size="sm"
              onClick={() => onResume(file)}>Retomar com o mesmo PDF</Button> : null}
          </div> : null}
        </div>;
      })}
      {data?.nextCursor ? <Button type="button" variant="ds-secondary" size="sm" disabled={loading}
        onClick={() => void load(data.nextCursor!)}>{kind === "statement" ? "Carregar mais extratos" : "Carregar mais recibos"}</Button> : null}
    </div>
  </PanelSection>;
}

export function PayrollPortalFiles({ page, attempts, setAttempt, onChanged, onExpired }: {
  page: PortalPeoplePage; attempts: UploadAttempts;
  setAttempt: (kind: FileKind, attempt: UploadAttempt | null) => void;
  onChanged: () => void; onExpired: () => void;
}) {
  const { cycle, coverage, uploads } = page;
  const [panel, setPanel] = useState<"history" | "attach" | null>(null);
  const [kind, setKind] = useState<FileKind>("statement");
  const [picked, setPicked] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<FileResult | null>(null);
  const [canReplace, setCanReplace] = useState(false);
  const [discardable, setDiscardable] = useState(false);
  const upload = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const errorFocus = useRef<HTMLParagraphElement>(null);
  const errorId = useId();
  useEffect(() => () => upload.current?.abort(), []);

  const uploadKind = uploads.receipt ? "receipt" : uploads.statement ? "statement" : null;
  const attempt = attempts[kind];
  const file = attempt?.pdf ?? picked;
  const receipts = cycle.approvedStatement;
  const allowed = !!uploadKind && coverage.complete;

  function openAttach(next: FileKind) {
    setKind(next);
    setPicked(null);
    setError("");
    setCanReplace(false);
    setDiscardable(false);
    setPanel("attach");
  }

  function resume(row: PortalFile) {
    if (!row.operationId) return;
    const prior = attempts[row.kind];
    if (!prior || prior.operationId !== row.operationId)
      setAttempt(row.kind, { kind: row.kind, operationId: row.operationId, filename: row.filename, size: row.size, fromHistory: true });
    openAttach(row.kind);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!file || upload.current || !coverage.complete || !uploads[kind]) return;
    const filename = file.name.trim();
    if (!/^[^/\\\x00-\x1f\x7f]+\.pdf$/i.test(filename) || filename.length > 160 || !file.size || file.size > maxBytes) {
      setError("Escolha um PDF de até 15 MiB, com nome válido.");
      field.current?.focus();
      return;
    }
    if (attempt && (filename !== attempt.filename || file.size !== attempt.size)) {
      setError("Escolha o mesmo PDF da tentativa anterior, com o mesmo nome e tamanho.");
      field.current?.focus();
      return;
    }
    const frozen = { kind, filename, size: file.size, operationId: attempt?.operationId ?? crypto.randomUUID(), fromHistory: attempt?.fromHistory, pdf: file };
    setAttempt(kind, frozen);
    const controller = new AbortController();
    upload.current = controller;
    setSending(true);
    setError("");
    setCanReplace(false);
    setResult(null);
    setDiscardable(false);
    try {
      const response = await portalRequest<FileResult>(payrollPortalUrl(PAYROLL_PORTAL + "/upload", {
        cycleId: cycle.cycleId, kind, filename, operationId: frozen.operationId,
      }), undefined, { pdf: file, signal: controller.signal, requestId: frozen.operationId });
      if (controller.signal.aborted) return;
      setResult(response);
      if (response.status !== "receiving" && response.status !== "archive_failed") setAttempt(kind, null);
      setPanel(null);
      onChanged();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const status = (cause as { status?: number })?.status;
      if (status === 401) onExpired();
      setCanReplace(status === 400 || status === 413 || status === 422 || frozen.fromHistory === true && status === 409);
      setError(portalErrorText(cause, "O envio não foi confirmado. Tente novamente com o mesmo PDF.", frozen.operationId));
      if (status === 409 && (cause as { code?: string }).code === "DP_PAYROLL_PORTAL_UPLOAD_RESERVATION_CHANGED") {
        try {
          const fresh = await readPortalPayroll<PortalPeoplePage>({ view: "people", cycleId: cycle.cycleId, limit: 1 }, controller.signal);
          if (!controller.signal.aborted && fresh.cycle.cycleId === cycle.cycleId && fresh.coverage.complete && fresh.uploads[kind]) {
            setCanReplace(true);
            setDiscardable(true);
            setError("A liberação mudou. Descarte esta tentativa para iniciar outro envio. O registro anterior permanece no histórico.");
          }
        } catch (refreshError) {
          if ((refreshError as { status?: number }).status === 401) onExpired();
        }
      }
      requestAnimationFrame(() => (field.current ?? errorFocus.current)?.focus());
    } finally {
      if (upload.current === controller) upload.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  return <>
    <section aria-label="Revisão dos documentos" className="flex flex-wrap items-center justify-between gap-3 rounded-ds-card border border-ds-border bg-ds-surface px-4 py-3">
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <h2 className="text-sm font-extrabold">{receipts ? "Revisão dos recibos" : "Revisão do extrato"}</h2>
        <p className="text-xs text-ds-ink-muted">{receipts ? "Extrato aprovado pelo RH." : "A revisão dos recibos começa após a aprovação do extrato pelo RH."}</p>
        {!coverage.complete ? <p role="status" className="text-xs text-ds-warn">
          {coverage.authorizedPeople} de {coverage.totalPeople} colaboradores liberados. Você pode consultar as pessoas liberadas. O RH precisa completar as liberações para receber o lote regional.
        </p> : !allowed ? <p className="text-xs text-ds-ink-muted">O ciclo não está recebendo arquivos nesta etapa.</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ds-secondary" onClick={() => setPanel("history")}>Arquivos e versões</Button>
        {allowed && uploadKind ? <Button type="button" variant="primary-modal" onClick={() => openAttach(uploadKind)}>
          <Paperclip aria-hidden className="h-4 w-4" />{attempts[uploadKind] ? "Retomar envio de PDF" : attachLabel[uploadKind]}
        </Button> : null}
      </div>
    </section>
    {result ? <p role="status" className="break-words rounded-ds-md border border-ds-border bg-ds-surface p-3 text-sm">
      Versão {result.version} · {fileStatus(result.status).label}.
    </p> : null}
    <SidePanel open={panel === "history"} onOpenChange={(open) => { if (!open) setPanel(null); }} title="Arquivos e versões" subtitle={cycle.regionName}>
      {panel === "history" ? (["statement", "receipt"] as const).map((item) => <HistoryList key={item} cycleId={cycle.cycleId} kind={item}
        allowed={coverage.complete && uploads[item] && !attempts[item]} onResume={resume} onExpired={onExpired} />) : null}
    </SidePanel>
    <SidePanel open={panel === "attach"} onOpenChange={(open) => { if (!open && !sending) setPanel(null); }} title={attachLabel[kind]} subtitle={cycle.regionName}>
      {panel === "attach" ? <form onSubmit={(event) => void submit(event)} className="space-y-3 text-sm">
        <p>Escolha um único PDF de até 15 MiB e 1.000 páginas para a regional.</p>
        {attempt ? <p className="break-all">Para retomar, use o mesmo PDF da tentativa anterior: {attempt.filename}.</p> : null}
        {!coverage.complete || !uploads[kind] ? <p role="alert" className="text-ds-danger">O envio está indisponível para esta etapa ou cobertura.</p> : null}
        {attempt?.pdf ? <p className="break-all font-semibold">{attempt.pdf.name}</p> : <label className="block space-y-1 font-semibold">Arquivo PDF
          <Input ref={field} type="file" accept=".pdf,application/pdf" disabled={sending} aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
            onChange={(event) => { setPicked(event.target.files?.[0] ?? null); setError(""); }} />
        </label>}
        {error ? <p id={errorId} ref={errorFocus} tabIndex={-1} role="alert" className="text-ds-danger">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ds-ghost" disabled={sending} onClick={() => setPanel(null)}>Fechar</Button>
          {canReplace || attempt && !attempt.pdf ? <Button type="button" variant="ds-secondary" disabled={sending} onClick={() => {
            if (discardable) setAttempt(kind, null);
            else if (attempt?.pdf && canReplace) setAttempt(kind, attempt.fromHistory ? { ...attempt, pdf: undefined } : null);
            setPicked(null);
            if (field.current) field.current.value = "";
            setError(""); setCanReplace(false); setDiscardable(false);
          }}>{discardable ? "Descartar tentativa" : canReplace && attempt?.pdf ? attempt.fromHistory ? "Escolher novamente o mesmo PDF" : "Escolher outro PDF" : "Limpar seleção"}</Button> : null}
          <Button type="submit" variant="primary-modal" disabled={!file || sending || !coverage.complete || !uploads[kind]}>
            {sending ? "Enviando PDF…" : attempt ? "Retomar envio" : "Enviar PDF"}
          </Button>
        </div>
      </form> : null}
    </SidePanel>
  </>;
}
