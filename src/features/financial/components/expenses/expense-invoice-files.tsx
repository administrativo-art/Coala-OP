"use client";

import { useEffect, useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import type { ExpenseInvoiceRef } from "@/features/financial/inbox/expense-invoice-link.server";

export function ExpenseInvoiceFiles({ expenseId, showEmpty = false }: {
  expenseId: string;
  showEmpty?: boolean;
}) {
  const api = useAuthenticatedApi();
  const { permissions, isDefaultAdmin } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<ExpenseInvoiceRef[]>([]);
  const [loading, setLoading] = useState(true);
  const canRead = isDefaultAdmin || Boolean(permissions.financial?.view
    && permissions.financial?.expenses?.view && permissions.financial?.inbox?.view);

  useEffect(() => {
    if (!canRead) return;
    let disposed = false;
    setLoading(true);
    void api<{ references: ExpenseInvoiceRef[] }>(`/api/financial/expenses/${encodeURIComponent(expenseId)}/invoice-files`)
      .then((result) => { if (!disposed) setFiles(result.references); })
      .catch((cause: unknown) => { if (!disposed) setError(cause instanceof Error ? cause.message : "Não foi possível consultar as notas fiscais."); })
      .finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [api, canRead, expenseId]);

  if (!canRead) return <p className="my-3 text-xs text-muted-foreground">O acesso às notas recebidas exige permissão de consulta à caixa de cobranças.</p>;
  if (loading) return <p role="status" className="my-3 text-xs text-muted-foreground">Carregando notas fiscais…</p>;
  if (!files.length) return error ? <p role="alert" className="my-3 text-sm text-destructive">{error}</p>
    : showEmpty ? <p className="text-xs text-muted-foreground">Nenhum documento vinculado.</p> : null;

  async function download(reference: ExpenseInvoiceRef) {
    setBusy(reference.key);
    setError("");
    try {
      const path = `/api/financial/expenses/${encodeURIComponent(expenseId)}/invoice-files/${encodeURIComponent(reference.messageId)}/${encodeURIComponent(reference.fileId)}`;
      const blob = await api<Blob>(path, { responseType: "blob" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `nota-fiscal-${(reference.invoiceNumber || reference.dpsNumber || "documento").replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível abrir a nota fiscal.");
    } finally {
      setBusy(null);
    }
  }

  return <div className="my-3 space-y-2">
    <p className="text-sm font-semibold text-ds-ink">Notas fiscais adicionais</p>
    {files.map((reference) => <div key={reference.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ds-border bg-ds-surface p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ds-ink">{reference.invoiceNumber ? `Nota fiscal ${reference.invoiceNumber}` : "Nota fiscal"}</p>
        {reference.fiscalCompetence && /^\d{4}-(0[1-9]|1[0-2])$/.test(reference.fiscalCompetence) && <p className="text-xs text-muted-foreground">
          Competência da nota: {new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${reference.fiscalCompetence}-01T12:00:00Z`))}
        </p>}
      </div>
      <Button type="button" variant="ds-secondary" size="sm" disabled={busy !== null || !canRead} onClick={() => void download(reference)}>
        {busy === reference.key ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}
        {busy === reference.key ? "Abrindo nota…" : "Baixar nota"}
      </Button>
    </div>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}
