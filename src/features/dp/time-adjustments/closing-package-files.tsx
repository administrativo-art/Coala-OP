"use client";

import { useEffect, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { saveFile } from "@/features/dp/rep-p/marking-ui";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import type { ClosingPackageFileEntry, ClosingPackageFileKind } from "./closing-package.server";

const FILES: Record<ClosingPackageFileKind, string> = { sent: "PDF do envio (sem assinatura do colaborador)", signed: "PDF assinado", company_signature: "Assinatura da empresa (.p7s)" };
const STATUS: Record<string, string> = { sending: "enviando", sent: "aguardando assinatura", signed: "assinado", refused: "recusado", failed: "falha no envio", cancelled: "cancelado" };
const whenBR = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;

/** Arquivos para auditoria: o que foi enviado em cada versão do mês. Sem permissão ou sem envio, não aparece. */
export function ClosingPackageFiles({ firebaseUser, competence, employeeUid, reloadKey = 0 }: { firebaseUser: FirebaseUser | null; competence: string; employeeUid: string; reloadKey?: number }) {
  const key = `${competence}/${employeeUid}`;
  const [loaded, setLoaded] = useState<{ key: string; entries: ClosingPackageFileEntry[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/dp/time-recording/closing-packages/files?competence=${competence}&employeeUid=${encodeURIComponent(employeeUid)}`;
  useEffect(() => {
    if (!firebaseUser) return;
    let cancelled = false;
    setError(null);
    authenticatedApiRequest<{ entries: ClosingPackageFileEntry[] }>(url, { getIdToken: () => firebaseUser.getIdToken(), fallbackError: "Não foi possível listar os arquivos." })
      .then((result) => { if (!cancelled) setLoaded({ key, entries: result.entries }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [firebaseUser, url, key, reloadKey]);

  async function download(entry: ClosingPackageFileEntry, file: ClosingPackageFileKind) {
    setBusy(`${entry.version}/${entry.attempt}/${file}`);
    setError(null);
    try {
      const blob = await authenticatedApiRequest<Blob>(`${url}&version=${entry.version}&attempt=${entry.attempt}&file=${file}`,
        { getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null), responseType: "blob", fallbackError: "Não foi possível baixar o arquivo." });
      const name = `fechamento-${competence}-v${entry.version}-envio${entry.attempt}-${file}.${file === "company_signature" ? "pdf.p7s" : "pdf"}`;
      saveFile(new File([blob], name, { type: blob.type }));
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível baixar o arquivo."));
    } finally {
      setBusy(null);
    }
  }

  if (loaded?.key !== key || !loaded.entries.length) return null;
  return (
    <div className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface p-3">
      <p className="text-sm font-extrabold text-ds-ink">Arquivos para auditoria</p>
      <ul className="space-y-2">
        {loaded.entries.map((entry) => (
          <li key={`${entry.version}/${entry.attempt}`} className="space-y-1 border-t border-ds-divider pt-2 first:border-0 first:pt-0">
            <p className="text-xs text-ds-ink-muted">Versão {entry.version} · envio {entry.attempt} · {STATUS[entry.status] ?? entry.status}
              {entry.signedAt ? ` em ${whenBR(entry.signedAt)}` : entry.sentAt ? ` · enviado em ${whenBR(entry.sentAt)}` : ""}{entry.current ? "" : " · substituído"}</p>
            <div className="flex flex-wrap gap-2">
              {entry.files.map((file) => <Button key={file} type="button" variant="ds-secondary" size="sm" disabled={busy !== null}
                loading={busy === `${entry.version}/${entry.attempt}/${file}`} loadingLabel="Baixando…" onClick={() => void download(entry, file)}>{FILES[file]}</Button>)}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-ds-ink-muted">Cada download fica registrado com seu nome.</p>
      {error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
    </div>
  );
}
