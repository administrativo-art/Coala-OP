"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";

type Request = <T>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) => Promise<T>;
type Source = { channel?: string; sourceId: string; filename: string | null; emailSubject: string | null; receivedAt: string | null; status: string;
  size: number | null; pageCount: number | null; sha256: string | null; versionId: string | null };
export type StatementSourceVersion = { statementHash?: string | null; channel?: string; versionId: string; version: number; status: string; pageCount: number | null; current: boolean; approved: boolean; sourceIds: string[] };
type Pending = { version: number; operationId: string; expectedRevision: number; sourceIds: string[]; status: string };
type List = { sources: Source[]; nextCursor: string | null; versions: StatementSourceVersion[]; nextVersionCursor: number | null; pendingComposition: Pending | null };
const url = (cycleId: string, params: Record<string, string | number | undefined>) => {
  const query = new URLSearchParams({ cycleId, view: "list", limit: "25" });
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  return `/api/dp/payroll-cycles/statement/sources?${query}`;
};
const dateBR = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Belem" }) : "Data indisponível";

export function PayrollStatementSources({ cycleId, revision, canCompose, request, onVersion, onChange, onActiveVersion, onSources, onPending }: {
  cycleId: string; revision: number; canCompose: boolean; request: Request; onVersion: (version: number) => void; onChange: () => Promise<void>;
  onActiveVersion?: (version: StatementSourceVersion | null) => void; onSources?: (sources: Source[]) => void; onPending?: (pending: boolean) => void;
}) {
  const [list, setList] = useState<List | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [sourceCursor, setSourceCursor] = useState<string | null>(null);
  const [versionCursor, setVersionCursor] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ sourceId: string; filename: string | null; pageCount: number; page: { pageNumber: number; text: string } } | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [attempt, setAttempt] = useState<{ sourceIds: string[]; operationId: string; expectedRevision: number } | null>(null);
  const generation = useRef(0);
  const load = useCallback(async (kind: "initial" | "sources" | "versions" = "initial", cursor?: string | number) => {
    const expectedGeneration = generation.current;
    setBusy(true); setError("");
    try {
      const result = await request<List>(url(cycleId, { cursor: kind === "sources" ? String(cursor) : undefined,
        versionCursor: kind === "versions" ? Number(cursor) : undefined }), { fallbackError: "Não foi possível carregar as origens do extrato." });
      if (expectedGeneration !== generation.current) return;
      setList((old) => kind === "sources" && old ? { ...result, sources: [...old.sources, ...result.sources], versions: old.versions, nextVersionCursor: old.nextVersionCursor }
        : kind === "versions" && old ? { ...result, versions: [...old.versions, ...result.versions], sources: old.sources, nextCursor: old.nextCursor } : result);
      if (kind !== "versions") { setSourceCursor(result.nextCursor); onSources?.(result.sources); }
      if (kind !== "sources") setVersionCursor(result.nextVersionCursor);
      if (kind === "initial") {
        const active = result.versions.find((item) => item.current);
        onActiveVersion?.(active ?? null);
        onPending?.(!!result.pendingComposition);
        if (active) onVersion(active.version);
        setSelected((old) => result.pendingComposition?.sourceIds ?? old);
      }
    } catch (cause) { if (expectedGeneration === generation.current) setError(errorMessageOf(cause, "Não foi possível carregar as origens.")); }
    finally { if (expectedGeneration === generation.current) setBusy(false); }
  }, [cycleId, onVersion, onActiveVersion, onSources, onPending, request]);
  useEffect(() => { setList(null); setPreview(null); setAttempt(null); setSelected([]); void load(); return () => { generation.current += 1; }; }, [load]);
  const showSource = async (sourceId: string, page: number) => {
    const expectedGeneration = generation.current;
    setBusy(true); setError("");
    try {
      const result = await request<typeof preview>(`/api/dp/payroll-cycles/statement/sources?${new URLSearchParams({ cycleId, view: "page", sourceId, page: String(page) })}`,
        { fallbackError: "Não foi possível ler a página original." });
      if (expectedGeneration !== generation.current) return;
      setPreview(result); setPreviewPage(page);
    } catch (cause) { if (expectedGeneration === generation.current) setError(errorMessageOf(cause, "Não foi possível ler a origem.")); }
    finally { if (expectedGeneration === generation.current) setBusy(false); }
  };
  const compose = async () => {
    const frozen = list?.pendingComposition ? { sourceIds: list.pendingComposition.sourceIds,
      expectedRevision: list.pendingComposition.expectedRevision, operationId: list.pendingComposition.operationId }
      : attempt ?? { sourceIds: selected, expectedRevision: revision, operationId: crypto.randomUUID() };
    setAttempt(frozen); setBusy(true); setError("");
    try {
      await request("/api/dp/payroll-cycles/statement/sources", { method: "POST", json: { cycleId, ...frozen },
        fallbackError: "A composição não foi confirmada. Recarregue a operação pendente antes de nova seleção." });
      setConfirm(false); setAttempt(null); setSelected([]); await onChange(); await load();
    } catch (cause) { setError(errorMessageOf(cause, "A composição não pôde ser confirmada.")); await load(); }
    finally { setBusy(false); }
  };
  const refresh = async () => {
    setBusy(true);
    setError("");
    try {
      await onChange();
      await load();
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível atualizar o ciclo."));
    } finally {
      setBusy(false);
    }
  };
  const chosen = list?.sources.filter((item) => selected.includes(item.sourceId)) ?? [];
  const bytes = chosen.reduce((sum, item) => sum + (item.size ?? 0), 0);
  const canSelect = selected.length > 0 && selected.length <= 6 && chosen.length === selected.length
    && chosen.every((item) => item.status === "stored" && item.size !== null && item.pageCount !== null)
    && bytes <= 25 * 1024 * 1024 && chosen.reduce((sum, item) => sum + (item.pageCount ?? 0), 0) <= 1000;
  return <section aria-label="Origens e versões do extrato" className="space-y-3">
    <div className="flex items-center justify-between gap-2"><h4 className="font-semibold">Origens recebidas e versões</h4><Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void refresh()}>Atualizar</Button></div>
    {busy ? <p role="status" className="text-sm">Carregando origens…</p> : null}
    {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
    {list?.pendingComposition ? <p role="status" className="rounded-ds-sm bg-ds-input p-3 text-sm">Composição em andamento. Retome a mesma seleção e operação; não inicie outro conjunto.</p> : null}
    {list && !list.sources.length && !busy && !error ? <p className="text-sm text-ds-ink-muted">Nenhum original recebido ainda.</p> : null}
    <div className="space-y-1">{list?.sources.map((source) => <div key={source.sourceId} className="rounded-ds-sm border border-ds-border p-3 text-sm">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" disabled={!canCompose || !!list.pendingComposition || source.status !== "stored"} checked={selected.includes(source.sourceId)}
        onChange={(event) => { setAttempt(null); setSelected((old) => event.target.checked ? [...old, source.sourceId] : old.filter((id) => id !== source.sourceId)); }} />
        <span><strong>{source.filename || "PDF sem nome"}</strong><span className="block text-ds-ink-muted">{source.channel === "portal" ? "Portal do contador" : source.emailSubject || "Sem assunto"} · {dateBR(source.receivedAt)} · {source.pageCount ?? "?"} página(s) · {source.size === null ? "tamanho indisponível" : `${(source.size / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MiB`}</span></span></label>
      <Button type="button" variant="ds-secondary" size="sm" disabled={busy || source.status !== "stored"} onClick={() => void showSource(source.sourceId, 1)}>Ler origem</Button>
    </div>)}</div>
    {sourceCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void load("sources", sourceCursor)}>Mais origens</Button> : null}
    {preview ? <div className="rounded-ds-sm bg-ds-input p-3 text-sm"><strong>{preview.filename || "Original"} · página {preview.page.pageNumber} de {preview.pageCount}</strong>
      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-xs">{preview.page.text}</pre>
      <div className="flex gap-2">{previewPage > 1 ? <Button type="button" variant="ds-secondary" onClick={() => void showSource(preview.sourceId, previewPage - 1)}>Anterior</Button> : null}
        {previewPage < preview.pageCount ? <Button type="button" variant="ds-secondary" onClick={() => void showSource(preview.sourceId, previewPage + 1)}>Próxima</Button> : null}</div></div> : null}
    {canCompose ? <div className="space-y-2"><p className="text-sm">Selecione até 6 PDFs, somando no máximo 25 MiB. Confira todas as páginas de cada origem antes de montar o conjunto.</p>
      {list?.pendingComposition ? <Button type="button" disabled={busy} onClick={() => setConfirm(true)}>Retomar composição pendente</Button>
        : <Button type="button" disabled={busy || !canSelect} onClick={() => setConfirm(true)}>Revisar conjunto selecionado</Button>}
      {confirm ? <InlineConfirm message={`Compor ${list?.pendingComposition?.sourceIds.length ?? selected.length} original(is) em um extrato regional?`} confirmLabel="Compor extrato" onConfirm={() => void compose()} onCancel={() => setConfirm(false)} loading={busy} /> : null}</div> : null}
    <div className="space-y-1"><h5 className="text-sm font-semibold">Versões</h5>{list?.versions.map((version) => <div key={version.versionId} className="flex items-center justify-between gap-3 border-b border-ds-divider py-2 text-sm"><span>Versão {version.version} · {version.current ? "atual" : "histórica"}{version.approved ? " · aprovada" : ""} · {version.pageCount ?? "?"} página(s)</span>
      <Button type="button" variant="ds-secondary" size="sm" onClick={() => onVersion(version.version)}>Abrir versão</Button></div>)}
      {versionCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void load("versions", versionCursor)}>Mais versões</Button> : null}</div>
  </section>;
}
