"use client";

import { useCallback, useEffect, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";
import { StatusPill } from "@/components/ui/status-pill";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { errorMessageOf } from "@/components/patterns/panel-form";

type PackageState = { closure: { status: string; version: number } | null;
  package: { status: "sending" | "sent" | "signed" | "refused" | "failed"; sentAt: string | null; signedAt: string | null; lastError: string | null } | null };
const labels = { sending: "Envio antigo em andamento", sent: "Assinatura antiga pendente", signed: "Assinado no fluxo antigo",
  refused: "Recusado no fluxo antigo", failed: "Falha no fluxo antigo" };
const dateBR = (value: string) => new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" });

/** Histórico somente leitura do pacote antigo; novas assinaturas nascem da prévia pessoal no Coala Go. */
export function ClosingPackageCard({ firebaseUser, competence, employeeUid }: { firebaseUser: FirebaseUser | null; competence: string; employeeUid: string; onChanged?: () => void }) {
  const [state, setState] = useState<PackageState | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setState(await authenticatedApiRequest<PackageState>(`/api/dp/time-recording/closing-packages?${new URLSearchParams({ competence, employeeUid })}`,
      { getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null), fallbackError: "Não foi possível consultar o histórico." })); }
    catch (cause) { setError(errorMessageOf(cause, "Histórico indisponível.")); }
  }, [firebaseUser, competence, employeeUid]);
  useEffect(() => { void load(); }, [load]);
  if (!state?.package && !error) return null;
  return <div className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface p-3 text-sm">
    <strong>Pacote anterior do fechamento</strong>
    {state?.package ? <><StatusPill variant={state.package.status === "signed" ? "ok" : state.package.status === "refused" ? "danger" : "neutral"}>
      {labels[state.package.status]}</StatusPill>
      {state.package.sentAt ? <p>Enviado em {dateBR(state.package.sentAt)}.</p> : null}
      {state.package.signedAt ? <p>Assinado em {dateBR(state.package.signedAt)}.</p> : null}</> : null}
    <p className="text-ds-ink-muted">Novos contracheques são disponibilizados individualmente na Folha regional. A pessoa decide assinatura ou recusa no Coala Go, após a conversa.</p>
    {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
  </div>;
}
